#!/usr/bin/env python3
"""Run the three JOB queries on the instrumented PostgreSQL server."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QUERIES = ("1a", "2a", "3a")
PSQL = ROOT / "postgres-debug-install/bin/psql"
LOG = Path(os.environ.get("PG_SERVER_LOG", "/tmp/adbms-candidate-job.log"))


def main() -> int:
    for query in QUERIES:
        sql = (ROOT / "queries/job" / f"{query}.sql").read_text().strip().rstrip(";")
        offset = LOG.stat().st_size
        command = [
            str(PSQL), "-X", "-qAt", "-h", "localhost", "-p", "5434",
            "-U", os.environ.get("PGUSER", "ayushpatel"), "-d", "job", "-c",
            f"SET application_name='{query}'; SET geqo=off; "
            "SET join_collapse_limit=20; SET from_collapse_limit=20; "
            f"SET pg_prune_log=on; EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {sql};",
        ]
        result = subprocess.run(command, check=True, capture_output=True, text=True)
        plan = json.loads(result.stdout)
        plan_path = ROOT / "data/plans" / f"pg_{query}.json"
        plan_path.write_text(json.dumps(plan, indent=2) + "\n")

        with LOG.open(encoding="utf-8", errors="replace") as stream:
            stream.seek(offset)
            raw_lines = stream.readlines()
        records = []
        for line in raw_lines:
            marker = line.find('{"engine":"pg"')
            if marker < 0:
                continue
            record = json.loads(line[marker:].strip())
            if record.get("query") == query:
                records.append(record)
        if not records:
            raise RuntimeError(f"no PostgreSQL pruning events extracted for {query}")
        log_path = ROOT / "data/logs" / f"pg_{query}.jsonl"
        log_path.write_text("".join(json.dumps(record, separators=(",", ":")) + "\n"
                                     for record in records))
        print(f"{query}: {len(records)} JSONL events; plan saved to {plan_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
