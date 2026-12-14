from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import tempfile
import time
import uuid
from queue import SimpleQueue
from threading import Lock, Thread
from pathlib import Path
from typing import Any, Callable, Iterator

import psycopg
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from backend import pglab, workspace
from backend.config import EVENT_LIMIT, TIMEOUT_MS, calcite_model, connection_kwargs
from backend.workspace import PlannerMode, PlannerSettings
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
DIST = Path(os.environ.get("ADBMS_UI_DIST", ROOT / "target/studio-ui"))
LIVE_DATA = workspace.live_data_root()
LIVE_LOGS = LIVE_DATA / "logs/live"
LIVE_PLANS = LIVE_DATA / "plans/live"
LIVE_STATS = LIVE_DATA / "stats/live"
_CALCITE_CLASSPATH: str | None = None
LOGGER = logging.getLogger(__name__)
PG_LAB_BENCHMARK = Lock()
Publish = Callable[[dict[str, Any]], None]

app = FastAPI(title="ADBMS Live Optimizer", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["content-type"],
)


class OptimizeRequest(BaseModel):
    sql: str
    compact: bool = False
    settings: PlannerSettings = Field(default_factory=PlannerSettings)


def validate_select(statement: str) -> str:
    query = statement.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Enter a SELECT query.")
    query = query[:-1].rstrip() if query.endswith(";") else query
    first = re.sub(r"(?s)^(?:\s+|--[^\n]*(?:\n|$)|/\*.*?\*/)*", "", query)
    if not re.match(r"(?i)^(select|with)\b", first):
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
    elif event == "chosen" and extra.get("source") == "cheapest_total_path":
        event_type = "chosen"
        status = "final"
    elif extra.get("path_id") or op == "PathPrecheck":
        event_type = "path_event"
        if event == "generated":
            status = "generated"
        elif reason == "precheck_reject" or action == "rejected":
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


class PgTraceNormalizer:
    """Resolve reused path pointers as planner notices arrive."""

    def __init__(self) -> None:
        self.candidates_by_pointer: dict[str, str] = {}
        self.next_candidate = 0
        self.pending_precheck: tuple[tuple[Any, ...], str] | None = None

    def add(self, record: dict[str, Any]) -> dict[str, Any]:
        event = normalize_pg_event(record)
        extra = record.get("extra") or {}
        pointer = extra.get("path_id")
        action = extra.get("action")
        precheck = event["op"] == "PathPrecheck" and event["type"] == "path_event"
        precheck_key = (event["relation_set"], event["startup_cost"], event["total_cost"])
        if precheck and event["status"] == "rejected" and self.pending_precheck and self.pending_precheck[0] == precheck_key:
            candidate_id = self.pending_precheck[1]
            self.pending_precheck = None
        elif precheck or (event["type"] == "path_event" and pointer and action == "considered"):
            self.next_candidate += 1
            candidate_id = f"pg-{self.next_candidate}"
            if precheck and event["status"] == "generated":
                self.pending_precheck = (precheck_key, candidate_id)
            if pointer:
                self.candidates_by_pointer[str(pointer)] = candidate_id
        else:
            candidate_id = self.candidates_by_pointer.get(str(pointer)) if pointer else None
        children = extra.get("children") if isinstance(extra.get("children"), dict) else {}
        sides = ("input",) if "input" in children else ("outer", "inner")
        child_ids = [self.candidates_by_pointer.get(str(children.get(side))) if children.get(side) else None
                     for side in sides] if children else []
        dominated_pointer = record.get("dominated_by")
        event["candidate_id"] = candidate_id
        event["child_candidate_ids"] = child_ids
        event["dominated_by_candidate_id"] = (self.candidates_by_pointer.get(str(dominated_pointer))
                                                if dominated_pointer else None)
        return event


def normalize_pg_events(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalizer = PgTraceNormalizer()
    return [normalizer.add(record) for record in records]


def compact_pg_event(event: dict[str, Any]) -> dict[str, Any] | None:
    if event["type"] not in ("path_event", "chosen"):
        return None
    event["extra"] = {key: event["extra"][key] for key in ("source", "required_outer", "input_path")
                      if key in event["extra"]}
    return event


def live_schema(plan: dict[str, Any], cur: Any) -> str:
    def referenced_schemas(node: dict[str, Any]) -> set[str]:
        schemas = {node["Schema"]} if node.get("Schema") else set()
        for child in node.get("Plans", []):
            schemas.update(referenced_schemas(child))
        return schemas

    schemas = referenced_schemas(plan)
    if len(schemas) > 1:
        raise HTTPException(status_code=400, detail="Live Calcite currently supports tables from one PostgreSQL schema per query.")
    if schemas:
        return schemas.pop()
    cur.execute("SELECT current_schema()")
    return str(cur.fetchone()[0])


def write_live_pg_inputs(cur: Any, schema: str, run_id: str, raw_events: list[dict[str, Any]], plan: dict[str, Any]) -> tuple[Path, Path, Path]:
    stats_dir = LIVE_STATS / run_id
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


def final_memo_snapshot(dump: str) -> tuple[dict[str, list[int]], list[int]]:
    """Read final RelSet membership and distinct expressions leading a subset."""
    sets: dict[str, set[int]] = {}
    winners: set[int] = set()
    members: set[int] | None = None
    for line in dump.splitlines():
        if match := re.match(r"^Set#(\d+),", line):
            members = sets.setdefault(match[1], set())
        elif members is not None and (match := re.match(r"^\t\trel#(\d+):", line)):
            members.add(int(match[1]))
        elif members is not None and (match := re.match(r"^\trel#\d+:RelSubset#.*?, best=rel#(\d+)\b", line)):
            winners.add(int(match[1]))
    return {key: sorted(ids) for key, ids in sets.items()}, sorted(winners)


def normalize_calcite_event(record: dict[str, Any], compact: bool) -> dict[str, Any] | None:
    extra = record.get("extra") or {}
    op = record.get("op", "Unknown")
    event = record.get("event")
    reason = record.get("reason")
    event_type = ("subset_winner" if extra.get("source") == "subset_winner" else
                  "node_registered" if event == "generated" and not extra.get("source") else
                  "rule_fired" if event == "rule_fired" else
                  "duplicate_dropped" if event == "pruned" and reason == "duplicate" else
                  "pruned" if event == "pruned" and reason == "cost_bound" else
                  "best_changed" if event == "chosen" else
                  "memo_snapshot" if op == "MemoStats" else "context")
    if compact and event_type in ("rule_fired", "context"):
        return None
    return {"engine": "calcite", "seq": record.get("seq"), "type": event_type,
            "node_id": extra.get("node_id"), "set_id": extra.get("set_id", record.get("set")),
            "op": op, "input_node_ids": extra.get("input_node_ids", []),
            "input_set_ids": extra.get("input_set_ids", []), "join_order": record.get("join_order", ""),
            "level": record.get("level", 0), "cost": record.get("cost"), "rows": record.get("rows"),
            "producing_rule": extra.get("rule"), "old_best_node_id": extra.get("old_best_node_id"),
            "new_best_node_id": extra.get("new_best_node_id"), "old_best_cost": extra.get("old_best_cost"),
            "new_best_cost": extra.get("new_best_cost"), "reason": reason, "extra": extra}


def tail_calcite_log(path: Path, proc: subprocess.Popen, deadline: float) -> Iterator[list[dict[str, Any]]]:
    offset = 0
    while True:
        finished = proc.poll() is not None
        if time.monotonic() >= deadline and not finished:
            raise HTTPException(status_code=408, detail=f"Calcite planning exceeded the {TIMEOUT_MS / 1000:g} second request limit.")
        batch = []
        if path.exists():
            with path.open("rb") as source:
                source.seek(offset)
                for line in source:
                    if not line.endswith(b"\n"):
                        break
                    batch.append(json.loads(line))
                    offset += len(line)
                    if len(batch) == 256:
                        yield batch
                        batch = []
        if batch:
            yield batch
        if finished:
            return
        time.sleep(0.025)


def run_calcite_live(sql_text: str, run_id: str, stats_dir: Path, pg_log: Path, pg_plan: Path,
                     deadline: float, connection: dict, schema: str, mode: PlannerMode, compact: bool = False,
                     publish: Publish | None = None) -> tuple[list[dict[str, Any]], str, bool, bool]:
    with tempfile.TemporaryDirectory(prefix="adbms-live-") as tmp:
        sql_dir = Path(tmp)
        (sql_dir / f"{run_id}.sql").write_text(sql_text)
        model_file = sql_dir / "model.json"
        model_file.write_text(json.dumps(calcite_model(schema, stats_dir / "pg_stats.json", connection)))
        calcite_log = LIVE_LOGS / f"calcite_{run_id}.jsonl"
        calcite_plan = LIVE_PLANS / f"calcite_{run_id}.txt"
        env = os.environ.copy()
        env.update({"ADBMS_QUERY_DIR": str(sql_dir), "ADBMS_STATS_DIR": str(stats_dir),
                    "ADBMS_CALCITE_MODEL": str(model_file), "ADBMS_CALCITE_MODE": mode,
                    "ADBMS_LIVE_PG_LOG": str(pg_log), "ADBMS_LIVE_PG_PLAN": str(pg_plan),
                    "ADBMS_LIVE_CALCITE_LOG": str(calcite_log), "ADBMS_PLAN_DIR": str(LIVE_PLANS),
                    "ADBMS_LOG_DIR": str(LIVE_LOGS)})
        command = ["java", "-cp", calcite_classpath(), "org.example.JobCalciteRunner", run_id, "live"]
        events: list[dict[str, Any]] = []
        truncated = False
        with (tempfile.TemporaryFile(mode="w+t") as stdout,
              tempfile.TemporaryFile(mode="w+t") as stderr,
              subprocess.Popen(command, cwd=ROOT, env=env, stdout=stdout, stderr=stderr) as proc):
            try:
                for records in tail_calcite_log(calcite_log, proc, deadline):
                    batch = []
                    for record in records:
                        event = normalize_calcite_event(record, compact)
                        if event is None:
                            continue
                        if len(events) >= EVENT_LIMIT and event["type"] != "memo_snapshot":
                            truncated = True
                            continue
                        events.append(event)
                        if event["type"] != "memo_snapshot":
                            batch.append(event)
                    if batch and publish:
                        publish({"type": "calcite_events", "events": batch})
            finally:
                if proc.poll() is None:
                    proc.kill()
            stdout.seek(0)
            stderr.seek(0)
            error_output = stderr.read()
            if proc.returncode != 0:
                error_text = (error_output or stdout.read() or "Calcite could not plan the query.").strip()
                (LIVE_LOGS / f"calcite_{run_id}.error.log").write_text(error_text + "\n")
                message = error_text.splitlines()
                detail = next((line for line in reversed(message)
                               if "Caused by:" in line or "Exception" in line or "Error:" in line),
                              next((line for line in message if line.strip()), "Calcite could not plan the query."))
                raise HTTPException(status_code=400, detail=f"Calcite could not plan this query: {detail[-500:]}")
        debug_lines = [line for line in error_output.splitlines()
                       if "PG_ROWCOUNT_PROVIDER_" in line or "PG_COST_PROVIDER_" in line]
        (stats_dir / "calcite_debug.log").write_text("\n".join(debug_lines) + ("\n" if debug_lines else ""))
        rowcount_provider_called = any("PG_ROWCOUNT_PROVIDER_CALLED" in line for line in debug_lines)
    plan = calcite_plan.read_text() if calcite_plan.exists() else ""
    plan = calcite_plan_with_memo(plan, events, compact)
    if publish and events and events[-1]["type"] == "memo_snapshot":
        publish({"type": "calcite_events", "events": [events[-1]]})
    return events, plan, truncated, rowcount_provider_called


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


def calcite_plan_with_memo(plan: str, events: list[dict[str, Any]], compact: bool) -> str:
    chosen, marker, dump = plan.partition("=== VOLCANO MEMO DUMP ===")
    if marker and events and events[-1]["type"] == "memo_snapshot":
        membership, best = final_memo_snapshot(dump)
        if membership:
            events[-1]["extra"]["memo_membership"] = membership
            events[-1]["extra"]["memo_best_rel_ids"] = best
    return chosen.rstrip() if compact else plan


@app.get("/examples")
def examples() -> list[dict[str, Any]]:
    return workspace.examples()


def live_enabled() -> bool:
    return os.environ.get("ADBMS_ARCHIVE_ONLY") != "1"


@app.get("/studio/settings")
def studio_settings() -> dict[str, Any]:
    return {"join_methods": {key: label for key, (_, label) in workspace.JOIN_METHODS.items()},
            "defaults": PlannerSettings().model_dump(), "live_enabled": live_enabled()}


@app.get("/studio/runs")
def list_runs() -> list[dict[str, Any]]:
    return workspace.list_runs()


@app.get("/studio/runs/{run_id}")
def load_run(run_id: str) -> dict[str, Any]:
    if not re.fullmatch(r"[0-9a-f]{12}", run_id) or (result := workspace.get_run(run_id)) is None:
        raise HTTPException(status_code=404, detail="Saved run not found.")
    result["pg_lab_configured"] = bool(os.environ.get("ADBMS_PGLAB_DSN") and live_enabled())
    return result


@app.get("/studio/replays/{workload}/{query_id}/{mode}")
def replay_run(workload: str, query_id: str, mode: PlannerMode) -> dict[str, Any]:
    example = next((item for item in examples() if item["id"] == f"{workload}/{query_id}"), None)
    if not example or mode not in example["replay_modes"]:
        raise HTTPException(status_code=404, detail="This query has no capture for the selected planner mode.")
    pg_log, pg_plan_file, calcite_log, calcite_plan_file = workspace.replay_paths(query_id, mode)
    snapshot = workspace.DATA / "queries" / workload / f"{query_id}.sql"
    query = snapshot.read_text() if snapshot.is_file() else example["sql"]
    run_id = f"archive/{example['id']}/{mode}"
    normalizer = PgTraceNormalizer()
    pg_events, calcite_events = [], []
    pg_truncated = calcite_truncated = False
    pg_settings = None
    try:
        for record in workspace.trace_records(pg_log):
            if record.get("op") == "RunHeader":
                pg_settings = {key: value for key, value in record.get("extra", {}).items()
                               if key in ("geqo", "join_collapse_limit", "from_collapse_limit")}
            event = compact_pg_event(normalizer.add(record))
            if event is not None:
                if len(pg_events) == EVENT_LIMIT:
                    pg_truncated = True
                    break
                pg_events.append(event)
        for record in workspace.trace_records(calcite_log):
            event = normalize_calcite_event(record, True)
            if event is None:
                continue
            if len(calcite_events) >= EVENT_LIMIT and event["type"] != "memo_snapshot":
                calcite_truncated = True
                continue
            calcite_events.append(event)
        explain = json.loads(pg_plan_file.read_text())
        explain = explain[0] if isinstance(explain, list) else explain
        pg_plan = explain["Plan"]
        calcite_plan = calcite_plan_with_memo(calcite_plan_file.read_text(), calcite_events, True)
    except (OSError, ValueError, KeyError, IndexError):
        LOGGER.exception("Could not read archived run %s", run_id)
        raise HTTPException(status_code=422, detail="The archived capture is incomplete or unreadable.")
    return {"run_id": run_id, "sql": query, "pg_events": pg_events, "calcite_events": calcite_events,
            "pg_plan": pg_plan, "calcite_plan": calcite_plan, "truncated": pg_truncated or calcite_truncated,
            "capture_limits": {"pg": pg_truncated, "calcite": calcite_truncated},
            "pg_execution": {key: explain[key] for key in ("Planning Time", "Execution Time") if key in explain},
            "metadata": {"run_id": run_id, "source": "archive", "label": example["label"],
                         "workload": workload, "query_fingerprint": workspace.query_fingerprint(query),
                         "settings": {"calcite_mode": mode, "disabled_pg_joins": None},
                         "pg_settings": pg_settings}}


def live_query(request: OptimizeRequest) -> str:
    if not live_enabled():
        raise HTTPException(status_code=503, detail="Studio is running in archive-only mode.")
    return validate_select(request.sql)


@app.post("/optimize")
def optimize(request: OptimizeRequest) -> dict[str, Any]:
    return optimize_query(live_query(request), request.compact, uuid.uuid4().hex[:12], request.settings)


@app.post("/optimize/stream")
def optimize_stream(request: OptimizeRequest) -> StreamingResponse:
    query = live_query(request)
    run_id = uuid.uuid4().hex[:12]
    messages: SimpleQueue[dict[str, Any]] = SimpleQueue()

    def worker() -> None:
        try:
            result = optimize_query(query, True, run_id, request.settings, messages.put)
            complete = {key: value for key, value in result.items() if key not in ("pg_events", "calcite_events", "pg_plan")}
            messages.put({"type": "complete", **complete})
        except HTTPException as exc:
            messages.put({"type": "error", "detail": exc.detail})
        except Exception:
            LOGGER.exception("Plan stream failed for run %s", run_id)
            messages.put({"type": "error", "detail": "The planner stream failed."})

    def stream() -> Iterator[str]:
        Thread(target=worker, daemon=True).start()
        yield json.dumps({"type": "start", "run_id": run_id}) + "\n"
        while True:
            message = messages.get()
            yield json.dumps(message, separators=(",", ":"), allow_nan=False) + "\n"
            if message["type"] in ("complete", "error"):
                break

    return StreamingResponse(stream(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@app.post("/benchmarks/pg-lab/{run_id}")
def benchmark_pg_lab(run_id: str) -> dict[str, Any]:
    dsn = os.environ.get("ADBMS_PGLAB_DSN")
    if not dsn or not live_enabled():
        raise HTTPException(status_code=503, detail="No pg_lab benchmark server is configured.")
    if not re.fullmatch(r"[0-9a-f]{12}", run_id):
        raise HTTPException(status_code=404, detail="Benchmark run not found.")
    run_dir = LIVE_STATS / run_id
    inputs = run_dir / "pg_lab_query.json"
    if not inputs.is_file():
        raise HTTPException(status_code=404, detail="Run a supported built-in query before benchmarking.")
    if not PG_LAB_BENCHMARK.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="A pg_lab benchmark is already running.")
    try:
        spec = json.loads(inputs.read_text())
        pg_plan = json.loads((LIVE_PLANS / f"pg_{run_id}.json").read_text())["Plan"]
        target = pglab.calcite_target((LIVE_PLANS / f"calcite_{run_id}.txt").read_text(), pg_plan)
        if target is None:
            raise ValueError("The selected plan cannot be expressed as pg_lab hints.")
        result = pglab.benchmark(dsn, spec["sql"], target, spec["schema"])
        (run_dir / "pg_lab_benchmark.json").write_text(json.dumps(result, indent=2) + "\n")
        return result
    except psycopg.errors.QueryCanceled:
        raise HTTPException(status_code=408, detail="A pg_lab benchmark statement exceeded 30 seconds.")
    except psycopg.OperationalError:
        raise HTTPException(status_code=503, detail="The configured pg_lab server could not be reached.")
    except psycopg.Error as exc:
        raise HTTPException(status_code=422, detail=exc.diag.message_primary or "pg_lab could not run the benchmark.")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    finally:
        PG_LAB_BENCHMARK.release()


def optimize_query(query: str, compact: bool, run_id: str, settings: PlannerSettings, publish: Publish | None = None) -> dict[str, Any]:
    started = time.monotonic()
    connection = connection_kwargs()
    raw_events: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []
    pending: list[dict[str, Any]] = []
    normalizer = PgTraceNormalizer()
    last_flush = started
    truncated = False
    stats_dir: Path | None = None
    pg_log: Path | None = None
    pg_plan_file: Path | None = None
    schema = ""

    def flush_pg() -> None:
        nonlocal last_flush
        if publish and pending:
            publish({"type": "pg_events", "events": pending.copy()})
            pending.clear()
            last_flush = time.monotonic()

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
            event = normalizer.add(record)
            if compact:
                event = compact_pg_event(event)
            if event is not None:
                events.append(event)
                if publish:
                    pending.append(event)
                    if len(pending) >= 128 or (len(pending) >= 2 and time.monotonic() - last_flush >= 0.025):
                        flush_pg()
        else:
            truncated = True

    try:
        with psycopg.connect(**connection) as conn:
            conn.add_notice_handler(on_notice)
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute("SELECT set_config('statement_timeout', %s, true)", (f"{TIMEOUT_MS}ms",))
                cur.execute("SET LOCAL geqo = off")
                cur.execute("SET LOCAL join_collapse_limit = 20")
                cur.execute("SET LOCAL from_collapse_limit = 20")
                for method, (setting, _) in workspace.JOIN_METHODS.items():
                    cur.execute("SELECT set_config(%s, %s, true)",
                                (setting, "off" if method in settings.disabled_pg_joins else "on"))
                cur.execute("SET LOCAL client_min_messages = log")
                cur.execute("SELECT set_config('application_name', %s, true)", (f"adbms-live-{run_id}",))
                # Enable only for the actual query plan: even a SELECT used for
                # setup would otherwise enter instrumentation with stale planner state.
                cur.execute("SET LOCAL pg_prune_log = on")
                cur.execute(sql.SQL("EXPLAIN (VERBOSE, FORMAT JSON) ") + sql.SQL(query), prepare=True)
                flush_pg()
                explain_row = cur.fetchone()
                pg_plan = explain_row[0]
                if isinstance(pg_plan, str):
                    pg_plan = json.loads(pg_plan)
                if isinstance(pg_plan, list):
                    pg_plan = pg_plan[0].get("Plan", pg_plan[0])
                if publish:
                    publish({"type": "pg_plan", "plan": pg_plan})
                # The instrumentation keeps planner-local pointers for event IDs;
                # disable it before issuing metadata queries on this connection.
                cur.execute("SET LOCAL pg_prune_log = off")
                schema = live_schema(pg_plan, cur)
                stats_dir, pg_log, pg_plan_file = write_live_pg_inputs(cur, schema, run_id, raw_events, pg_plan)
    except psycopg.errors.QueryCanceled:
        raise HTTPException(status_code=408, detail=f"Query planning exceeded the {TIMEOUT_MS / 1000:g} second limit.")
    except psycopg.errors.SyntaxError as exc:
        raise HTTPException(status_code=400, detail=f"SQL parse error: {exc.diag.message_primary}")
    except psycopg.Error as exc:
        message = getattr(exc.diag, "message_primary", None) or str(exc).splitlines()[0]
        raise HTTPException(status_code=400, detail=f"PostgreSQL could not plan this query: {message}")

    assert stats_dir is not None and pg_log is not None and pg_plan_file is not None
    calcite_events, calcite_plan, calcite_truncated, rowcount_provider_called = run_calcite_live(
        query, run_id, stats_dir, pg_log, pg_plan_file, started + TIMEOUT_MS / 1000,
        connection, schema, settings.calcite_mode, compact, publish)
    metadata = workspace.live_metadata(query, run_id, settings, schema)
    pg_lab_eligible = metadata["workload"] is not None and pglab.calcite_target(calcite_plan, pg_plan) is not None
    if pg_lab_eligible:
        (stats_dir / "pg_lab_query.json").write_text(json.dumps({"sql": query, "schema": schema}))
    result = {"run_id": run_id, "sql": query, "pg_events": events, "calcite_events": calcite_events,
              "pg_plan": pg_plan, "calcite_plan": calcite_plan,
              "truncated": truncated or calcite_truncated, "calcite_status": "complete",
              "capture_limits": {"pg": truncated, "calcite": calcite_truncated},
              "schema": schema, "calcite_rowcount_provider_called": rowcount_provider_called,
              "pg_lab_eligible": pg_lab_eligible,
              "pg_lab_configured": bool(os.environ.get("ADBMS_PGLAB_DSN")), "metadata": metadata}
    if compact:
        workspace.save_run(result)
    else:
        # Replay uses the same event shape and final memo metadata as the streaming UI.
        compact_events = [value for event in events if (value := compact_pg_event(event.copy())) is not None]
        stripped_events = [event for event in calcite_events if event["type"] not in ("rule_fired", "context")]
        workspace.save_run({**result, "pg_events": compact_events, "calcite_events": stripped_events,
                            "calcite_plan": calcite_plan.partition("=== VOLCANO MEMO DUMP ===")[0].rstrip()})
    return result


if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="live-ui")
