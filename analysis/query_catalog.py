"""Discover query IDs from the SQL and optimizer artifacts present in a workspace."""
from __future__ import annotations

import re
from pathlib import Path


def discover_query_ids(root: Path, *, require_topdown: bool = False) -> list[str]:
    """Return sorted IDs with SQL, PG logs/plans, and Calcite bottom-up logs/plans.

    The IDs are data-driven; adding a SQL file alone does not make an unfinished run
    appear in analysis. This keeps partial artifacts from producing silent zero rows.
    """
    sql_ids = {p.stem for p in (root / "queries" / "job").glob("*.sql")}
    pg_logs = {p.stem[3:] for p in (root / "data" / "logs").glob("pg_*.jsonl")}
    calcite_logs = {p.stem[len("calcite_"):]
                    for p in (root / "data" / "logs").glob("calcite_*.jsonl")
                    if not p.stem.endswith("_topdown")}
    pg_plans = {p.stem[3:] for p in (root / "data" / "plans").glob("pg_*.json")}
    calcite_plans = {p.stem[len("calcite_"):].removesuffix("_topdown")
                     for p in (root / "data" / "plans").glob("calcite_*.txt")
                     if not p.stem.endswith("_topdown")}
    complete = sql_ids & pg_logs & calcite_logs & pg_plans & calcite_plans
    if require_topdown:
        topdown_logs = {p.stem[len("calcite_"):-len("_topdown")]
                        for p in (root / "data" / "logs").glob("calcite_*_topdown.jsonl")}
        topdown_plans = {p.stem[len("calcite_"):-len("_topdown")]
                         for p in (root / "data" / "plans").glob("calcite_*_topdown.txt")}
        complete &= topdown_logs & topdown_plans
    return sorted(q for q in complete if re.fullmatch(r"[A-Za-z0-9_-]+", q))
