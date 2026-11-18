from __future__ import annotations

import json
import os
import re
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
    raw_events: list[dict[str, Any]] = []
    truncated = False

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
                cur.execute("SET LOCAL pg_prune_log = on")
                cur.execute("SET LOCAL client_min_messages = log")
                cur.execute("SELECT set_config('application_name', %s, true)", ("adbms-live",))
                cur.execute(sql.SQL("EXPLAIN (FORMAT JSON) {} ").format(sql.SQL(query)))
                explain_row = cur.fetchone()
                pg_plan = explain_row[0]
                if isinstance(pg_plan, str):
                    pg_plan = json.loads(pg_plan)
                if isinstance(pg_plan, list):
                    pg_plan = pg_plan[0].get("Plan", pg_plan[0])
    except psycopg.errors.QueryCanceled:
        raise HTTPException(status_code=408, detail="Query planning exceeded the 30 second limit.")
    except psycopg.errors.SyntaxError as exc:
        raise HTTPException(status_code=400, detail=f"SQL parse error: {exc.diag.message_primary}")
    except psycopg.Error as exc:
        message = getattr(exc.diag, "message_primary", None) or str(exc).splitlines()[0]
        raise HTTPException(status_code=400, detail=f"PostgreSQL could not plan this query: {message}")

    events = [normalize_pg_event(event) for event in raw_events]
    return {"pg_events": events, "calcite_events": [], "pg_plan": pg_plan,
            "truncated": truncated, "calcite_status": "Calcite live execution is not enabled yet."}


if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="live-ui")
