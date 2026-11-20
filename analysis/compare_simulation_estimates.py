#!/usr/bin/env python3
"""Compare PostgreSQL and Calcite row estimates for the isolated Faker query."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def canonical_set(value: str) -> str:
    aliases = sorted(alias.strip().lower() for alias in value.strip("{}").split(",") if alias.strip())
    return "{" + ",".join(aliases) + "}"


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def explain_nodes(node: dict):
    yield node
    for child in node.get("Plans", []):
        yield from explain_nodes(child)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--query", default="enrollment_path")
    args = parser.parse_args()
    query = args.query
    pg = read_jsonl(ROOT / "data/logs" / f"pg_{query}.jsonl")
    calcite = read_jsonl(ROOT / "data/logs" / f"calcite_{query}.jsonl")
    explain_doc = json.loads((ROOT / "data/plans" / f"pg_{query}.json").read_text())
    explain_root = explain_doc[0]["Plan"] if isinstance(explain_doc, list) else explain_doc["Plan"]

    pg_base: dict[str, float] = {}
    pg_filtered: dict[str, float] = {}
    pg_joins: dict[str, float] = {}
    for event in pg:
        if event.get("rows") is None or event.get("event") not in {"generated", "retained", "chosen"}:
            continue
        relation_set = canonical_set(event["set"])
        if event.get("level") == 1 and event.get("op") == "SeqScan":
            base = event.get("extra", {}).get("base_rows")
            if base is not None:
                pg_base[relation_set] = float(base)
                if float(event["rows"]) < float(base):
                    pg_filtered[relation_set] = float(event["rows"])
        elif event.get("level", 0) > 1:
            pg_joins[relation_set] = float(event["rows"])

    calc_base: dict[str, float] = {}
    calc_filtered: dict[str, float] = {}
    calc_joins: dict[str, float] = {}
    calc_aggregates: dict[str, float] = {}
    for event in calcite:
        if event.get("rows") is None:
            continue
        relation_set = canonical_set(event["set"])
        op = event.get("op", "")
        if event.get("event") == "generated" and op == "JdbcTableScan":
            calc_base[relation_set] = float(event["rows"])
        if event.get("event") == "generated" and op in {"LogicalFilter", "EnumerableCalc"} and len(relation_set.strip("{}").split(",")) == 1:
            calc_filtered[relation_set] = float(event["rows"])
        if event.get("event") == "generated" and event.get("level", 0) > 1 and "Join" in op:
            calc_joins[relation_set] = float(event["rows"])
        if event.get("event") in {"chosen", "generated"} and "Aggregate" in op:
            calc_aggregates[relation_set] = float(event["rows"])

    output = ROOT / "data/simulation/estimates_alignment.csv"
    output.parent.mkdir(parents=True, exist_ok=True)
    fields = ["query", "node_kind", "relation_set", "postgres_rows", "calcite_rows", "percent_difference", "status"]
    rows: list[dict] = []

    def add(kind: str, relation_set: str, pg_rows: float | None, calc_rows: float | None) -> None:
        pct = abs(pg_rows - calc_rows) / pg_rows * 100 if pg_rows not in (None, 0) and calc_rows is not None else None
        rows.append({"query": query, "node_kind": kind, "relation_set": relation_set,
                     "postgres_rows": pg_rows, "calcite_rows": calc_rows,
                     "percent_difference": round(pct, 4) if pct is not None else "",
                     "status": "matched" if pct is not None else "unknown"})

    for relation_set, pg_rows in sorted(pg_base.items()):
        add("base_scan", relation_set, pg_rows, calc_base.get(relation_set))
    for relation_set, pg_rows in sorted(pg_filtered.items()):
        add("filtered_scan_candidate", relation_set, pg_rows, calc_filtered.get(relation_set))
    for relation_set, pg_rows in sorted(pg_joins.items()):
        add("join_set", relation_set, pg_rows, calc_joins.get(relation_set))

    aggregate = next((node for node in explain_nodes(explain_root)
                      if "Aggregate" in node.get("Node Type", "") and node.get("Plan Rows") is not None), None)
    if aggregate is not None:
        aliases = sorted({node.get("Alias", "").lower() for node in explain_nodes(aggregate)
                          if node.get("Alias")})
        relation_set = "{" + ",".join(aliases) + "}"
        add("aggregate_output", relation_set, float(aggregate["Plan Rows"]), calc_aggregates.get(relation_set))

    with output.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    matched = sum(row["status"] == "matched" for row in rows)
    print(f"wrote {output} ({len(rows)} pairs; matched={matched}; unknown={len(rows) - matched})")


if __name__ == "__main__":
    main()
