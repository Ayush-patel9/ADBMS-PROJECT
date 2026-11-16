#!/usr/bin/env python3
"""Run selected JOB SQL files on the instrumented PostgreSQL server."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_QUERY_DIR = ROOT / "queries" / "job"
DEFAULT_LOG = Path(os.environ.get("PG_SERVER_LOG", "/tmp/adbms-candidate-job.log"))
PSQL = ROOT / "postgres-debug-install" / "bin" / "psql"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("queries", nargs="*", help="query IDs; default: SQL files without existing PG outputs")
    parser.add_argument("--query-dir", type=Path, default=DEFAULT_QUERY_DIR)
    parser.add_argument("--host", default=os.environ.get("PGHOST", "localhost"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PGPORT", "5434")))
    parser.add_argument("--user", default=os.environ.get("PGUSER", "ayushpatel"))
    parser.add_argument("--database", default=os.environ.get("PGDATABASE", "job"))
    parser.add_argument("--server-log", type=Path, default=DEFAULT_LOG)
    parser.add_argument("--overwrite", action="store_true", help="replace existing PG log/plan artifacts for explicitly selected queries")
    args = parser.parse_args()

    if args.queries:
        queries = args.queries
    else:
        queries = sorted(
            path.stem for path in args.query_dir.glob("*.sql")
            if not (ROOT / "data" / "logs" / f"pg_{path.stem}.jsonl").exists()
            and not (ROOT / "data" / "plans" / f"pg_{path.stem}.json").exists()
        )
    if not queries:
        print("no unrecorded SQL queries found; pass query IDs to run explicitly")
        return 0

    for query in queries:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", query):
            parser.error(f"invalid query ID: {query!r}")
        sql_path = args.query_dir / f"{query}.sql"
        if not sql_path.is_file():
            parser.error(f"SQL file not found: {sql_path}")
        log_path = ROOT / "data" / "logs" / f"pg_{query}.jsonl"
        plan_path = ROOT / "data" / "plans" / f"pg_{query}.json"
        existing = [path for path in (log_path, plan_path) if path.exists()]
        if existing and not args.overwrite:
            parser.error("refusing to replace existing artifacts: " + ", ".join(map(str, existing)) + "; pass --overwrite to replace")

        sql = sql_path.read_text().strip().rstrip(";")
        offset = args.server_log.stat().st_size if args.server_log.exists() else 0
        command = [
            str(PSQL), "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
            "-h", args.host, "-p", str(args.port), "-U", args.user, "-d", args.database, "-c",
            f"SET application_name='{query}'; SET geqo=off; "
            "SET join_collapse_limit=20; SET from_collapse_limit=20; "
            f"SET pg_prune_log=on; EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {sql};",
        ]
        result = subprocess.run(command, check=True, capture_output=True, text=True)
        plan = json.loads(result.stdout)
        plan_path.parent.mkdir(parents=True, exist_ok=True)
        plan_path.write_text(json.dumps(plan, indent=2) + "\n")

        records = []
        if not args.server_log.exists():
            raise RuntimeError(f"PostgreSQL server log not found: {args.server_log}")
        with args.server_log.open(encoding="utf-8", errors="replace") as stream:
            stream.seek(offset)
            for line in stream:
                marker = line.find('{"engine":"pg"')
                if marker < 0:
                    continue
                record = json.loads(line[marker:].strip())
                if record.get("query") == query:
                    records.append(record)
        if not records:
            raise RuntimeError(f"no PostgreSQL pruning events extracted for {query}; check pg_prune_log and server log path")
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_path.write_text("".join(json.dumps(record, separators=(",", ":")) + "\n" for record in records))
        root = plan[0]["Plan"]
        print(f"{query}: {len(records)} JSONL events; root={root['Node Type']}; cost={root['Total Cost']}; rows={root['Plan Rows']}; execution_ms={plan[0].get('Execution Time')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
