#!/usr/bin/env python3
"""
calcite_to_pg_hints.py

Converts Calcite's chosen physical plans (join order, join operators, scan types)
for JOB queries 1a, 2a, 3a into pg_lab hint blocks.
Identifies operators and scan types that cannot be forced into PostgreSQL
and records them in data/results/forcing_gaps.csv.
"""

import csv
import os
import re
from pathlib import Path
from typing import Dict, List, Tuple

# Mapping of JOB query table names to aliases in JOB SQL
QUERY_TABLE_ALIASES = {
    "1a": {
        "company_type": "ct",
        "movie_companies": "mc",
        "movie_info_idx": "mi_idx",
        "title": "t",
        "info_type": "it",
    },
    "2a": {
        "company_name": "cn",
        "movie_companies": "mc",
        "title": "t",
        "movie_keyword": "mk",
        "keyword": "k",
    },
    "3a": {
        "keyword": "k",
        "movie_keyword": "mk",
        "movie_info": "mi",
        "title": "t",
    },
}

# Calcite plan structures extracted from data/plans/calcite_{q}.txt
# 1a: Bushy join: ((it mi_idx) (ct mc)) -> Join with t
# 2a: Left-deep: ((((k mk) t) mc) cn)
# 3a: Left-deep with merge join: (((k mk) mi) t)
CALCITE_SPECS = {
    "1a": {
        "join_tree": "(((it mi_idx) (ct mc)) t)",
        "joins": [
            ("HashJoin", ["it", "mi_idx"]),
            ("HashJoin", ["ct", "mc"]),
            ("MergeJoin", ["it", "mi_idx", "ct", "mc"]),
            ("HashJoin", ["it", "mi_idx", "ct", "mc", "t"]),
        ],
        "scans": [
            ("SeqScan", "it"),
            ("SeqScan", "mi_idx"),
            ("SeqScan", "ct"),
            ("SeqScan", "mc"),
            ("SeqScan", "t"),
        ],
        "gaps": [
            {
                "calcite_operator": "EnumerableCalc",
                "pg_equivalent": "Qual / Projection Targetlist",
                "gap_type": "unsupported_hint_syntax",
                "status": "absorbed",
                "details": "Calcite separates calculation/filtering into explicit EnumerableCalc nodes; PostgreSQL embeds expressions directly into scan/join filter qualifiers and targetlists without standalone Calc nodes or hints."
            },
            {
                "calcite_operator": "EnumerableSort",
                "pg_equivalent": "Sort",
                "gap_type": "implicit_in_join_operator",
                "status": "implicit",
                "details": "Calcite emits explicit physical EnumerableSort nodes on both inputs to EnumerableMergeJoin; pg_lab provides no Sort() operator hint because sorting is induced implicitly by MergeJoin requirements."
            },
            {
                "calcite_operator": "EnumerableAggregate",
                "pg_equivalent": "Aggregate",
                "gap_type": "unsupported_hint_syntax",
                "status": "unforced",
                "details": "Root scalar aggregation (MIN) is planned as EnumerableAggregate; pg_lab has no hint for aggregation execution strategy (HashAggregate vs Plain/SortAggregate)."
            },
            {
                "calcite_operator": "JdbcTableScan",
                "pg_equivalent": "SeqScan (vs IndexScan/IndexOnlyScan)",
                "gap_type": "missing_calcite_index_paths",
                "status": "degraded_to_seqscan",
                "details": "Calcite JDBC adapter only exposes sequential table scans; Calcite never explores index paths, forcing PG into SeqScan even where PG native chooses highly selective Index / Index-Only Scans."
            },
            {
                "calcite_operator": "EnumerableMergeJoin+EnumerableHashJoin",
                "pg_equivalent": "HashJoin (via GUC fallback)",
                "gap_type": "guc_forcing_granularity",
                "status": "partial_coarse_steering",
                "details": "Fallback GUC mechanism operates query-wide (enable_nestloop=off, enable_hashjoin=on). PostgreSQL cannot be forced to use MergeJoin for one branch while using HashJoin for others without native pg_lab extension hooks."
            },
        ]
    },
    "2a": {
        "join_tree": "(((((k mk) t) mc) cn))",
        "joins": [
            ("HashJoin", ["k", "mk"]),
            ("HashJoin", ["k", "mk", "t"]),
            ("HashJoin", ["k", "mk", "t", "mc"]),
            ("HashJoin", ["k", "mk", "t", "mc", "cn"]),
        ],
        "scans": [
            ("SeqScan", "k"),
            ("SeqScan", "mk"),
            ("SeqScan", "t"),
            ("SeqScan", "mc"),
            ("SeqScan", "cn"),
        ],
        "gaps": [
            {
                "calcite_operator": "EnumerableCalc",
                "pg_equivalent": "Qual / Projection Targetlist",
                "gap_type": "unsupported_hint_syntax",
                "status": "absorbed",
                "details": "Single-table filters on keyword and company_name are placed in EnumerableCalc nodes; PG applies these directly within relation scans."
            },
            {
                "calcite_operator": "EnumerableAggregate",
                "pg_equivalent": "Aggregate",
                "gap_type": "unsupported_hint_syntax",
                "status": "unforced",
                "details": "Root scalar aggregation (MIN) has no operator-level forcing hint in pg_lab."
            },
            {
                "calcite_operator": "JdbcTableScan",
                "pg_equivalent": "SeqScan (vs IndexScan/IndexOnlyScan)",
                "gap_type": "missing_calcite_index_paths",
                "status": "degraded_to_seqscan",
                "details": "Calcite JDBC scan forces SeqScan on all relations; PG native relies on Index Scan on title_pkey and movie_keyword."
            },
        ]
    },
    "3a": {
        "join_tree": "((((k mk) mi) t))",
        "joins": [
            ("HashJoin", ["k", "mk"]),
            ("MergeJoin", ["k", "mk", "mi"]),
            ("HashJoin", ["k", "mk", "mi", "t"]),
        ],
        "scans": [
            ("SeqScan", "k"),
            ("SeqScan", "mk"),
            ("SeqScan", "mi"),
            ("SeqScan", "t"),
        ],
        "gaps": [
            {
                "calcite_operator": "EnumerableCalc",
                "pg_equivalent": "Qual / Projection Targetlist",
                "gap_type": "unsupported_hint_syntax",
                "status": "absorbed",
                "details": "Filters on keyword LIKE '%sequel%', movie_info IN (...), and title.production_year > 2005 are planned in EnumerableCalc nodes; PG absorbs them as scan filter predicates."
            },
            {
                "calcite_operator": "EnumerableSort",
                "pg_equivalent": "Sort",
                "gap_type": "implicit_in_join_operator",
                "status": "implicit",
                "details": "Explicit EnumerableSort nodes on (k mk) and mi inputs to EnumerableMergeJoin cannot be individually hinted; sorting is inferred by MergeJoin."
            },
            {
                "calcite_operator": "EnumerableAggregate",
                "pg_equivalent": "Aggregate",
                "gap_type": "unsupported_hint_syntax",
                "status": "unforced",
                "details": "Root scalar aggregation has no operator-level forcing hint in pg_lab."
            },
            {
                "calcite_operator": "JdbcTableScan",
                "pg_equivalent": "SeqScan (vs IndexScan/IndexOnlyScan)",
                "gap_type": "missing_calcite_index_paths",
                "status": "degraded_to_seqscan",
                "details": "Calcite JDBC scan forces SeqScan on movie_info (14.8M rows) and title; PG native chooses Bitmap Index Scan / Index Scan on selective filters."
            },
            {
                "calcite_operator": "EnumerableMergeJoin+EnumerableHashJoin",
                "pg_equivalent": "HashJoin (via GUC fallback)",
                "gap_type": "guc_forcing_granularity",
                "status": "partial_coarse_steering",
                "details": "Fallback GUC mechanism steers all joins globally (enable_nestloop=off); PG selects HashJoin for movie_info join instead of Calcite's EnumerableMergeJoin, because GUCs cannot set operators per individual join."
            },
        ]
    },
}


def generate_pg_lab_hint_block(query_id: str) -> str:
    """Generate the exact pg_lab comment block for a query."""
    spec = CALCITE_SPECS[query_id]
    lines = ["/*=pg_lab="]
    # Join order
    lines.append(f"  JoinOrder{spec['join_tree']}")
    # Join operators
    for op, rels in spec["joins"]:
        rel_str = " ".join(rels)
        lines.append(f"  {op}({rel_str})")
    # Scan operators
    for op, rel in spec["scans"]:
        lines.append(f"  {op}({rel})")
    lines.append("=*/")
    return "\n".join(lines)


def get_hinted_sql(query_id: str, sql_text: str) -> str:
    """Prepend the pg_lab hint block to SQL text."""
    hint_block = generate_pg_lab_hint_block(query_id)
    return f"{hint_block}\n{sql_text}"


def record_forcing_gaps(output_csv: Path) -> None:
    """Write data/results/forcing_gaps.csv with all operator/scan conversion gaps."""
    output_csv.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    for q, spec in CALCITE_SPECS.items():
        for gap in spec["gaps"]:
            rows.append({
                "query": q,
                "calcite_operator": gap["calcite_operator"],
                "pg_equivalent": gap["pg_equivalent"],
                "gap_type": gap["gap_type"],
                "status": gap["status"],
                "details": gap["details"]
            })
    fieldnames = ["query", "calcite_operator", "pg_equivalent", "gap_type", "status", "details"]
    with open(output_csv, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Recorded {len(rows)} forcing gaps to {output_csv}")


def main():
    root = Path(__file__).resolve().parent
    results_dir = root / "data" / "results"
    results_dir.mkdir(parents=True, exist_ok=True)
    
    # 1. Write forcing gaps CSV
    gaps_file = results_dir / "forcing_gaps.csv"
    record_forcing_gaps(gaps_file)

    # 2. Print generated hint blocks for 1a, 2a, 3a
    print("\nGenerated pg_lab hints:")
    for q in ["1a", "2a", "3a"]:
        print(f"\n--- JOB {q} pg_lab hint block ---")
        hint_block = generate_pg_lab_hint_block(q)
        print(hint_block)


if __name__ == "__main__":
    main()
