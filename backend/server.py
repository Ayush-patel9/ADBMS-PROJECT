from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

import psycopg
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
EVENT_LIMIT = 20_000
TIMEOUT_MS = 30_000
DIST = ROOT / "ui/live-app/dist"
LIVE_LOGS = ROOT / "data/logs/live"
LIVE_PLANS = ROOT / "data/plans/live"
_CALCITE_CLASSPATH: str | None = None

app = FastAPI(title="ADBMS Live Optimizer", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["content-type"],
)


class OptimizeRequest(BaseModel):
    sql: str


def validate_select(statement: str) -> str:
    query = statement.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Enter a SELECT query.")
    query = query[:-1].rstrip() if query.endswith(";") else query
    if not re.match(r"(?is)^(select|with)\b", query):
        raise HTTPException(status_code=400, detail="Only SELECT queries are supported.")
    return query


def normalize_pg_event(record: dict[str, Any]) -> dict[str, Any]:
    extra = record.get("extra") or {}
    op = record.get("op", "Unknown")
    action = extra.get("action")
    event = record.get("event")
    reason = record.get("reason")

    if op == "RunHeader":
        event_type = "run_header"
        status = None
    elif op == "JoinSearchLevelStart":
        event_type = "level_start"
        status = None
    elif op == "JoinSearchLevel":
        event_type = "level_end"
        status = None
    elif op == "PathPrecheck" and event == "rule_fired":
        event_type = "precheck"
        status = "precheck_passed" if action == "passed" else "considered"
    elif op == "MakeJoinRel":
        event_type = "relation_candidate"
        status = None
    elif extra.get("path_id") or op == "PathPrecheck":
        event_type = "path_event"
        if reason == "precheck_reject" or action == "rejected":
            status = "rejected"
        elif event == "pruned" and action == "removed":
            status = "removed"
        elif event == "pruned":
            status = "rejected"
        elif action == "accepted" or (event == "retained" and extra.get("snapshot")):
            status = "accepted" if action == "accepted" else "final"
        elif event == "chosen":
            status = "final"
        else:
            status = "generated"
    else:
        event_type = "context"
        status = None

    path_id = extra.get("path_id")
    children = extra.get("children")
    if not isinstance(children, dict):
        children = None
    return {
        "engine": "pg",
        "seq": record.get("seq"),
        "type": event_type,
        "status": status,
        "path_id": path_id,
        "op": op,
        "relation_set": record.get("set", "{}"),
        "level": record.get("level", 0),
        "children": children,
        "startup_cost": record.get("startup_cost"),
        "total_cost": record.get("cost"),
        "rows": record.get("rows"),
        "join_order": record.get("join_order", ""),
        "dominated_by": record.get("dominated_by"),
        "reason": reason,
        "extra": extra,
    }


def normalize_pg_events(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Resolve reused PostgreSQL path pointers into unique per-run candidate IDs."""
    candidates_by_pointer: dict[str, str] = {}
    next_candidate = 0
    normalized: list[dict[str, Any]] = []
    for record in records:
        event = normalize_pg_event(record)
        extra = record.get("extra") or {}
        pointer = extra.get("path_id")
        action = extra.get("action")
        is_precheck_reject = event["type"] == "path_event" and event["reason"] == "precheck_reject"
        if event["type"] == "path_event" and ((pointer and action == "considered") or is_precheck_reject):
            next_candidate += 1
            candidate_id = f"pg-{next_candidate}"
            if pointer:
                candidates_by_pointer[str(pointer)] = candidate_id
        else:
            candidate_id = candidates_by_pointer.get(str(pointer)) if pointer else None
        children = extra.get("children") if isinstance(extra.get("children"), dict) else {}
        child_ids = [candidates_by_pointer.get(str(children.get(side))) if children.get(side) else None
                     for side in ("outer", "inner")]
        dominated_pointer = record.get("dominated_by")
        event["candidate_id"] = candidate_id
        event["child_candidate_ids"] = child_ids if children else []
        event["dominated_by_candidate_id"] = (candidates_by_pointer.get(str(dominated_pointer))
                                                if dominated_pointer else None)
        normalized.append(event)
    return normalized


def connection_kwargs() -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "host": os.environ.get("PGHOST", "localhost"),
        "port": int(os.environ.get("PGPORT", "5434")),
        "user": os.environ.get("PGUSER", "ayushpatel"),
        "dbname": os.environ.get("PGDATABASE", "job"),
        "connect_timeout": 3,
    }
    if os.environ.get("PGPASSWORD"):
        kwargs["password"] = os.environ["PGPASSWORD"]
    return kwargs


def live_schema(statement: str, cur: Any) -> str:
    explicit = {m.group(1).replace('"', '').lower() for m in re.finditer(
        r'(?i)(?:from|join)\s+(?:"([^".]+)"|([a-z_][\w$]*))\s*\.', statement)
        for _ in [0] if m.group(1)}
    # Include the unquoted schema capture without confusing unqualified table names.
    for match in re.finditer(r"(?i)(?:from|join)\s+([a-z_][\w$]*)\s*\.", statement):
        explicit.add(match.group(1).lower())
    if len(explicit) > 1:
        raise HTTPException(status_code=400, detail="Live Calcite currently supports joins within one PostgreSQL schema.")
    if explicit:
        return next(iter(explicit))
    cur.execute("SELECT current_schema()")
    return str(cur.fetchone()[0])


def write_live_pg_inputs(cur: Any, schema: str, run_id: str, raw_events: list[dict[str, Any]], plan: dict[str, Any]) -> tuple[Path, Path, Path]:
    stats_dir = ROOT / "data/stats/live" / run_id
    stats_dir.mkdir(parents=True, exist_ok=True)
    LIVE_LOGS.mkdir(parents=True, exist_ok=True)
    LIVE_PLANS.mkdir(parents=True, exist_ok=True)
    cur.execute("""
        SELECT c.relname, c.reltuples::float8, c.relpages::float8
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname=%s AND c.relkind IN ('r','p') ORDER BY c.relname
    """, (schema,))
    relations = [{"table": row[0], "reltuples": row[1], "relpages": row[2], "columns": {}}
                 for row in cur.fetchall()]
    by_table = {rel["table"]: rel for rel in relations}
    cur.execute("""
        SELECT tablename, attname, null_frac, n_distinct, most_common_vals::text,
               most_common_freqs, histogram_bounds::text, correlation
        FROM pg_stats WHERE schemaname=%s ORDER BY tablename, attname
    """, (schema,))
    for table, column, null_frac, n_distinct, mcvs, mcfreqs, histogram, correlation in cur.fetchall():
        if table in by_table:
            by_table[table]["columns"][column] = {
                "null_frac": null_frac, "n_distinct": n_distinct,
                "most_common_vals": mcvs, "most_common_freqs": mcfreqs,
                "histogram_bounds": histogram, "correlation": correlation,
            }
    params = ["seq_page_cost", "random_page_cost", "cpu_tuple_cost", "cpu_index_tuple_cost",
              "cpu_operator_cost", "effective_cache_size", "work_mem"]
    cur.execute("SELECT name, setting FROM pg_settings WHERE name = ANY(%s)", (params,))
    cost_params = {name: float(value) if re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value) else value
                   for name, value in cur.fetchall()}
    stats_file = stats_dir / "pg_stats.json"
    (stats_dir / "pg_cost_params.json").write_text(json.dumps({"parameters": cost_params}, indent=2))
    stats_file.write_text(json.dumps({"relations": relations}, indent=2, default=str))
    pg_log = LIVE_LOGS / f"pg_{run_id}.jsonl"
    pg_log.write_text("".join(json.dumps(event, separators=(",", ":"), default=str) + "\n" for event in raw_events))
    pg_plan = LIVE_PLANS / f"pg_{run_id}.json"
    pg_plan.write_text(json.dumps({"Plan": plan}, indent=2))
    model = {
        "version": "1.0", "defaultSchema": schema,
        "schemas": [{"name": schema, "type": "custom", "factory": "org.example.StatsJdbcSchemaFactory",
                     "operand": {"jdbcDriver": "org.postgresql.Driver",
                                 "jdbcUrl": f"jdbc:postgresql://{os.environ.get('PGHOST','localhost')}:{os.environ.get('PGPORT','5434')}/{os.environ.get('PGDATABASE','job')}",
                                 "jdbcUser": os.environ.get("PGUSER", "ayushpatel"),
                                 "jdbcPassword": os.environ.get("PGPASSWORD", ""),
                                 "jdbcSchema": schema, "statsFile": str(stats_file)}}]
    }
    model_file = stats_dir / "model.json"
    model_file.write_text(json.dumps(model, indent=2))
    return stats_dir, pg_log, pg_plan


def calcite_classpath() -> str:
    global _CALCITE_CLASSPATH
    if _CALCITE_CLASSPATH is not None:
        return _CALCITE_CLASSPATH
    classpath_file = ROOT / "target/calcite.classpath"
    if not classpath_file.exists():
        try:
            subprocess.run(["mvn", "-q", "-DskipTests", "compile", "dependency:build-classpath",
                            f"-Dmdep.outputFile={classpath_file}"], cwd=ROOT, check=True,
                           capture_output=True, text=True, timeout=TIMEOUT_MS / 1000)
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=503, detail="Calcite is not built yet; run the Maven compile/classpath command first.")
        except subprocess.CalledProcessError as exc:
            detail = (exc.stderr or exc.stdout or "Maven failed")[-1200:]
            raise HTTPException(status_code=503, detail=f"Could not build the Calcite runner: {detail}")
    dependencies = classpath_file.read_text().strip()
    _CALCITE_CLASSPATH = os.pathsep.join([str(ROOT / "target/classes"), dependencies])
    return _CALCITE_CLASSPATH


def run_calcite_live(sql_text: str, run_id: str, stats_dir: Path, pg_log: Path, pg_plan: Path,
                     remaining_seconds: float) -> tuple[list[dict[str, Any]], str, bool, bool]:
    with tempfile.TemporaryDirectory(prefix="adbms-live-") as tmp:
        sql_dir = Path(tmp)
        (sql_dir / f"{run_id}.sql").write_text(sql_text)
        calcite_log = LIVE_LOGS / f"calcite_{run_id}.jsonl"
        calcite_plan = LIVE_PLANS / f"calcite_{run_id}.txt"
        env = os.environ.copy()
        env.update({"ADBMS_QUERY_DIR": str(sql_dir), "ADBMS_STATS_DIR": str(stats_dir),
                    "ADBMS_CALCITE_MODEL": str(stats_dir / "model.json"),
                    "ADBMS_LIVE_PG_LOG": str(pg_log), "ADBMS_LIVE_PG_PLAN": str(pg_plan),
                    "ADBMS_LIVE_CALCITE_LOG": str(calcite_log), "ADBMS_PLAN_DIR": str(LIVE_PLANS),
                    "ADBMS_LOG_DIR": str(LIVE_LOGS)})
        try:
            proc = subprocess.run(["java", "-cp", calcite_classpath(), "org.example.JobCalciteRunner", run_id, "live"],
                                  cwd=ROOT, env=env, capture_output=True, text=True,
                                  timeout=max(1, remaining_seconds))
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=408, detail="Calcite planning exceeded the 30 second request limit.")
        if proc.returncode != 0:
            error_text = (proc.stderr or proc.stdout or "Calcite could not plan the query.").strip()
            (LIVE_LOGS / f"calcite_{run_id}.error.log").write_text(error_text + "\n")
            message = error_text.splitlines()
            detail = next((line for line in reversed(message)
                           if "Caused by:" in line or "Exception" in line or "Error:" in line),
                          next((line for line in message if line.strip()), "Calcite could not plan the query."))
            raise HTTPException(status_code=400, detail=f"Calcite could not plan this query: {detail[-500:]}")
        debug_lines = [line for line in (proc.stderr or "").splitlines()
                       if "PG_ROWCOUNT_PROVIDER_" in line or "PG_COST_PROVIDER_" in line]
        (stats_dir / "calcite_debug.log").write_text("\n".join(debug_lines) + ("\n" if debug_lines else ""))
        rowcount_provider_called = any("PG_ROWCOUNT_PROVIDER_CALLED" in line for line in debug_lines)
    events: list[dict[str, Any]] = []
    truncated = False
    with calcite_log.open() as source:
        for line in source:
            if len(events) >= EVENT_LIMIT:
                truncated = True
                break
            record = json.loads(line)
            extra = record.get("extra") or {}
            op = record.get("op", "Unknown")
            event = record.get("event")
            reason = record.get("reason")
            event_type = ("node_registered" if event == "generated" else
                          "rule_fired" if event == "rule_fired" else
                          "duplicate_dropped" if event == "pruned" and reason == "duplicate" else
                          "best_changed" if event == "chosen" else
                          "memo_snapshot" if op == "MemoStats" else "context")
            events.append({"engine": "calcite", "seq": record.get("seq"), "type": event_type,
                           "node_id": extra.get("node_id"), "set_id": extra.get("set_id", record.get("set")),
                           "op": op, "input_node_ids": extra.get("input_node_ids", []),
                           "input_set_ids": extra.get("input_set_ids", []),
                           "join_order": record.get("join_order", ""),
                           "level": record.get("level", 0),
                           "cost": record.get("cost"), "rows": record.get("rows"),
                           "producing_rule": extra.get("rule"),
                           "old_best_node_id": extra.get("old_best_node_id"),
                           "new_best_node_id": extra.get("new_best_node_id"),
                           "old_best_cost": extra.get("old_best_cost"),
                           "new_best_cost": extra.get("new_best_cost"),
                           "reason": reason, "extra": extra})
    return events, calcite_plan.read_text() if calcite_plan.exists() else "", truncated, rowcount_provider_called


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/examples")
def examples() -> list[dict[str, str]]:
    return [
        {"id": "adbms_sim", "label": "Faker demo: five-table join",
         "sql": (ROOT / "queries/simulation/enrollment_path.sql").read_text()},
        {"id": "job_1a", "label": "JOB query 1a",
         "sql": (ROOT / "queries/job/1a.sql").read_text()},
    ]


@app.post("/optimize")
def optimize(request: OptimizeRequest) -> dict[str, Any]:
    query = validate_select(request.sql)
    started = time.monotonic()
    run_id = uuid.uuid4().hex[:12]
    raw_events: list[dict[str, Any]] = []
    truncated = False
    stats_dir: Path | None = None
    pg_log: Path | None = None
    pg_plan_file: Path | None = None
    schema = ""

    def on_notice(diag: Any) -> None:
        nonlocal truncated
        message = getattr(diag, "message_primary", None) or ""
        start = message.find('{"engine":"pg"')
        if start < 0:
            return
        try:
            record = json.loads(message[start:])
        except json.JSONDecodeError:
            return
        if len(raw_events) < EVENT_LIMIT:
            raw_events.append(record)
        else:
            truncated = True

    try:
        with psycopg.connect(**connection_kwargs()) as conn:
            conn.add_notice_handler(on_notice)
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute("SELECT set_config('statement_timeout', %s, true)", (f"{TIMEOUT_MS}ms",))
                cur.execute("SET LOCAL geqo = off")
                cur.execute("SET LOCAL join_collapse_limit = 20")
                cur.execute("SET LOCAL from_collapse_limit = 20")
                cur.execute("SET LOCAL client_min_messages = log")
                cur.execute("SELECT set_config('application_name', %s, true)", (f"adbms-live-{run_id}",))
                # Enable only for the actual query plan: even a SELECT used for
                # setup would otherwise enter instrumentation with stale planner state.
                cur.execute("SET LOCAL pg_prune_log = on")
                cur.execute(sql.SQL("EXPLAIN (FORMAT JSON) {} ").format(sql.SQL(query)))
                explain_row = cur.fetchone()
                pg_plan = explain_row[0]
                if isinstance(pg_plan, str):
                    pg_plan = json.loads(pg_plan)
                if isinstance(pg_plan, list):
                    pg_plan = pg_plan[0].get("Plan", pg_plan[0])
                # The instrumentation keeps planner-local pointers for event IDs;
                # disable it before issuing metadata queries on this connection.
                cur.execute("SET LOCAL pg_prune_log = off")
                schema = live_schema(query, cur)
                stats_dir, pg_log, pg_plan_file = write_live_pg_inputs(cur, schema, run_id, raw_events, pg_plan)
    except psycopg.errors.QueryCanceled:
        raise HTTPException(status_code=408, detail="Query planning exceeded the 30 second limit.")
    except psycopg.errors.SyntaxError as exc:
        raise HTTPException(status_code=400, detail=f"SQL parse error: {exc.diag.message_primary}")
    except psycopg.Error as exc:
        message = getattr(exc.diag, "message_primary", None) or str(exc).splitlines()[0]
        raise HTTPException(status_code=400, detail=f"PostgreSQL could not plan this query: {message}")

    events = normalize_pg_events(raw_events)
    assert stats_dir is not None and pg_log is not None and pg_plan_file is not None
    calcite_events, calcite_plan, calcite_truncated, rowcount_provider_called = run_calcite_live(
        query, run_id, stats_dir, pg_log, pg_plan_file, TIMEOUT_MS / 1000 - (time.monotonic() - started))
    return {"run_id": run_id, "pg_events": events, "calcite_events": calcite_events,
            "pg_plan": pg_plan, "calcite_plan": calcite_plan,
            "truncated": truncated or calcite_truncated, "calcite_status": "complete",
            "schema": schema, "calcite_rowcount_provider_called": rowcount_provider_called}


if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="live-ui")
