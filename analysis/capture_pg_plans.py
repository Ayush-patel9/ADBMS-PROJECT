#!/usr/bin/env python3
"""Run and save JSON EXPLAIN ANALYZE plans for the selected JOB queries."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=os.environ.get("PGHOST", "localhost"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PGPORT", "5434")))
    parser.add_argument("--user", default=os.environ.get("PGUSER"))
    parser.add_argument("--database", default=os.environ.get("PGDATABASE", "job"))
    parser.add_argument("--query-dir", type=Path, default=Path("queries/job"))
    parser.add_argument("--output-dir", type=Path, default=Path("data/plans"))
    parser.add_argument("--psql", default="psql")
    parser.add_argument("queries", nargs="*", help="query IDs; default: SQL files without an existing plan")
    parser.add_argument("--overwrite", action="store_true", help="replace existing plan files for explicitly selected queries")
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    queries = args.queries or sorted(
        path.stem for path in args.query_dir.glob("*.sql")
        if not (args.output_dir / f"pg_{path.stem}.json").exists()
    )
    for query_name in queries:
        query_path = args.query_dir / f"{query_name}.sql"
        if not query_path.is_file():
            parser.error(f"SQL file not found: {query_path}")
        output_path = args.output_dir / f"pg_{query_name}.json"
        if output_path.exists() and not args.overwrite:
            parser.error(f"refusing to replace existing plan {output_path}; pass --overwrite to replace")
        query = query_path.read_text().strip().rstrip(";") + ";"
        sql = (
            "SET geqo = off;\n"
            "SET join_collapse_limit = 8;\n"
            "EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON)\n"
            f"{query}"
        )
        command = [args.psql, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"]
        if args.host:
            command += ["-h", args.host]
        if args.port:
            command += ["-p", str(args.port)]
        if args.user:
            command += ["-U", args.user]
        command += ["-d", args.database, "-c", sql]
        result = subprocess.run(
            command, check=True, text=True, capture_output=True, env=os.environ.copy()
        )
        plan = json.loads(result.stdout)
        output_path.write_text(json.dumps(plan, indent=2) + "\n")
        root = plan[0]["Plan"]
        print(
            f"{query_name}: wrote {output_path}; root={root['Node Type']}; "
            f"cost={root['Total Cost']}; rows={root['Plan Rows']}; "
            f"execution_ms={plan[0].get('Execution Time')}"
        )


if __name__ == "__main__":
    main()
