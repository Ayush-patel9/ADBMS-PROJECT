#!/usr/bin/env python3
"""Create reproducible node-level cardinality and root-plan summaries."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path


def walk(plan: dict, query: str, parent: str = ""):
    node_id = plan.get("Node Type", "Unknown")
    node = {
        "query": query,
        "node_type": node_id,
        "relation": plan.get("Relation Name", ""),
        "alias": plan.get("Alias", ""),
        "estimated_rows": plan.get("Plan Rows"),
        "actual_rows": plan.get("Actual Rows"),
        "loops": plan.get("Actual Loops"),
        "startup_cost": plan.get("Startup Cost"),
        "total_cost": plan.get("Total Cost"),
        "parent_node": parent,
    }
    estimated, actual = node["estimated_rows"], node["actual_rows"]
    node["q_error"] = (
        max(estimated / actual, actual / estimated)
        if estimated is not None and actual not in (None, 0) and estimated != 0
        else (1.0 if estimated == actual == 0 else "")
    )
    yield node
    for child in plan.get("Plans", []):
        yield from walk(child, query, node_id)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plans-dir", type=Path, default=Path("data/plans"))
    parser.add_argument("--output-dir", type=Path, default=Path("data/results"))
    parser.add_argument("queries", nargs="*", help="query IDs; default: SQL queries with captured PG plans")
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)

    root_rows, node_rows = [], []
    query_ids = args.queries or sorted(
        path.stem for path in Path("queries/job").glob("*.sql")
        if (args.plans_dir / f"pg_{path.stem}.json").exists()
    )
    if not query_ids:
        raise SystemExit("no captured PostgreSQL plans found for the available SQL queries")
    for query in query_ids:
        plan = json.loads((args.plans_dir / f"pg_{query}.json").read_text())[0]
        root = plan["Plan"]
        root_rows.append({
            "query": query,
            "root_node": root.get("Node Type"),
            "estimated_cost": root.get("Total Cost"),
            "estimated_rows": root.get("Plan Rows"),
            "execution_ms": plan.get("Execution Time"),
            "planning_ms": plan.get("Planning Time"),
        })
        node_rows.extend(walk(root, query))

    for filename, rows in (("pg_plan_summary.csv", root_rows), ("pg_node_estimates.csv", node_rows)):
        with (args.output_dir / filename).open("w", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(rows[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        print(f"wrote {args.output_dir / filename} ({len(rows)} rows)")


if __name__ == "__main__":
    main()
