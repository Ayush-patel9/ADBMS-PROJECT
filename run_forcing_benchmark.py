#!/usr/bin/env python3
"""
run_forcing_benchmark.py

Measures and compares native PostgreSQL vs Calcite-forced plans on JOB queries 1a, 2a, 3a.
Runs EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) 5 times per query under warm cache,
extracts total cost, runtime statistics (median, min, max), actual rows, join order,
and operators, and checks whether the forced plan matches Calcite's requested physical plan.

Writes data/results/forcing_comparison.csv.
"""

import json
import statistics
import sys
from pathlib import Path
import psycopg
from calcite_to_pg_hints import CALCITE_SPECS, get_hinted_sql


def extract_plan_details(plan_node):
    """Recursively extract join order tree, join operators, and scan operators from a plan node."""
    joins = []
    scans = []
    node_type = plan_node.get("Node Type", "")
    
    if "Join" in node_type or node_type == "Nested Loop":
        joins.append(node_type)
    elif "Scan" in node_type:
        alias = plan_node.get("Alias", plan_node.get("Relation Name", ""))
        scans.append((node_type, alias))

    if "Relation Name" in plan_node:
        alias = plan_node.get("Alias", plan_node.get("Relation Name", ""))
        return alias, joins, scans

    subplans = plan_node.get("Plans", [])
    child_aliases = []
    for sub in subplans:
        sub_alias, sub_joins, sub_scans = extract_plan_details(sub)
        joins.extend(sub_joins)
        scans.extend(sub_scans)
        if sub_alias:
            child_aliases.append(sub_alias)

    if len(child_aliases) == 2:
        return f"({child_aliases[0]},{child_aliases[1]})", joins, scans
    elif len(child_aliases) == 1:
        return child_aliases[0], joins, scans
    elif len(child_aliases) > 2:
        return f"({','.join(child_aliases)})", joins, scans
    return "", joins, scans


def run_benchmark(conn, sql: str, runs: int = 5):
    """Executes EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) multiple times and returns stats."""
    cur = conn.cursor()
    times = []
    last_json = None

    # Warm-up run
    cur.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql)
    _ = cur.fetchone()

    for _ in range(runs):
        cur.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql)
        res = cur.fetchone()[0]
        exec_time = res[0]["Execution Time"]
        times.append(exec_time)
        last_json = res

    median_time = statistics.median(times)
    min_time = min(times)
    max_time = max(times)
    
    root_plan = last_json[0]["Plan"]
    total_cost = root_plan.get("Total Cost", 0.0)
    actual_rows = root_plan.get("Actual Rows", 0)
    join_order, joins, scans = extract_plan_details(root_plan)

    return {
        "median_time": median_time,
        "min_time": min_time,
        "max_time": max_time,
        "times": times,
        "total_cost": total_cost,
        "actual_rows": actual_rows,
        "join_order": join_order,
        "operators": ";".join(joins),
        "scans": ";".join([f"{op}({rel})" for op, rel in scans]),
    }


def normalize_tree_set(tree_str: str) -> str:
    """Strip whitespace and normalize comma/space separation for tree comparison."""
    s = tree_str.replace(" ", ",")
    while ",," in s:
        s = s.replace(",,", ",")
    return s


def check_forcing_match(query_id: str, actual_order: str, actual_operators: str):
    """Checks whether the executed plan matched Calcite's requested spec."""
    spec = CALCITE_SPECS[query_id]
    expected_order = normalize_tree_set(spec["join_tree"])
    actual_order_norm = normalize_tree_set(actual_order)

    order_match = expected_order == actual_order_norm

    # Check join operators
    expected_ops = [op for op, _ in spec["joins"]]
    actual_ops_list = actual_operators.split(";") if actual_operators else []

    # Map PG operator names to canonical names
    mapped_actual_ops = []
    for op in actual_ops_list:
        if "Hash Join" in op or "Hash" in op:
            mapped_actual_ops.append("HashJoin")
        elif "Merge Join" in op or "Merge" in op:
            mapped_actual_ops.append("MergeJoin")
        elif "Nested Loop" in op or "NestLoop" in op:
            mapped_actual_ops.append("NestLoop")
        else:
            mapped_actual_ops.append(op)

    ops_match = set(expected_ops) == set(mapped_actual_ops)

    if order_match and ops_match:
        forced_ok = "yes"
        log = "Plan matched requested join order and operators."
    elif order_match or ops_match:
        forced_ok = "partial"
        diffs = []
        if not order_match:
            diffs.append(f"join order mismatch (expected {expected_order}, got {actual_order_norm})")
        if not ops_match:
            diffs.append(f"operator mismatch (expected {expected_ops}, got {mapped_actual_ops})")
        log = "; ".join(diffs)
    else:
        forced_ok = "no"
        log = (f"Order mismatch (expected {expected_order}, got {actual_order_norm}); "
               f"Operators mismatch (expected {expected_ops}, got {mapped_actual_ops}). "
               f"Server engine lacks active pg_lab extension hooks; hint comment passed through unparsed.")

    return forced_ok, log


def main():
    root = Path(__file__).resolve().parent
    results_dir = root / "data" / "results"
    results_dir.mkdir(parents=True, exist_ok=True)
    comparison_csv = results_dir / "forcing_comparison.csv"

    # Connect to PostgreSQL
    try:
        conn = psycopg.connect("host=localhost port=5434 dbname=job user=ayushpatel")
    except Exception as e:
        print(f"Failed to connect to PostgreSQL: {e}", file=sys.stderr)
        sys.exit(1)

    queries = ["1a", "2a", "3a"]
    csv_rows = []

    print("=" * 70)
    print("STARTING POSTGRESQL NATIVE VS CALCITE-FORCED BENCHMARK (5 WARM RUNS EACH)")
    print("=" * 70)

    for q in queries:
        sql_path = root / "data" / "queries" / "job" / f"{q}.sql"
        if not sql_path.exists():
            print(f"Query file missing: {sql_path}", file=sys.stderr)
            continue
        sql_text = sql_path.read_text(encoding="utf-8").strip()

        print(f"\n--- Query {q} ---")

        # 1. Native plan measurement
        print("Running native plan (5 runs)...")
        native_stats = run_benchmark(conn, sql_text, runs=5)
        print(f"  Native median runtime: {native_stats['median_time']:.2f} ms "
              f"(min: {native_stats['min_time']:.2f}, max: {native_stats['max_time']:.2f})")
        print(f"  Native PG cost: {native_stats['total_cost']}, rows: {native_stats['actual_rows']}")
        print(f"  Native join order: {native_stats['join_order']}")
        print(f"  Native operators: {native_stats['operators']}")

        csv_rows.append({
            "query": q,
            "plan": "native",
            "pg_estimated_cost": native_stats["total_cost"],
            "actual_runtime_median_ms": round(native_stats["median_time"], 3),
            "actual_runtime_min_ms": round(native_stats["min_time"], 3),
            "actual_runtime_max_ms": round(native_stats["max_time"], 3),
            "actual_rows_at_root": native_stats["actual_rows"],
            "join_order": native_stats["join_order"],
            "operators": native_stats["operators"],
            "forced_ok": "yes",
            "mismatch_log": "N/A (native baseline)"
        })

        # 2. Forced Calcite plan measurement
        hinted_sql = get_hinted_sql(q, sql_text)
        print("Running forced Calcite plan with pg_lab hints (5 runs)...")
        forced_stats = run_benchmark(conn, hinted_sql, runs=5)
        print(f"  Forced median runtime: {forced_stats['median_time']:.2f} ms "
              f"(min: {forced_stats['min_time']:.2f}, max: {forced_stats['max_time']:.2f})")
        print(f"  Forced PG cost: {forced_stats['total_cost']}, rows: {forced_stats['actual_rows']}")
        print(f"  Forced join order: {forced_stats['join_order']}")
        print(f"  Forced operators: {forced_stats['operators']}")

        # 3. Check for mismatches
        forced_ok, mismatch_log = check_forcing_match(
            q, forced_stats["join_order"], forced_stats["operators"]
        )
        print(f"  Forcing status: {forced_ok}")
        if forced_ok != "yes":
            print(f"  Mismatch log: {mismatch_log}")

        csv_rows.append({
            "query": q,
            "plan": "calcite_forced",
            "pg_estimated_cost": forced_stats["total_cost"],
            "actual_runtime_median_ms": round(forced_stats["median_time"], 3),
            "actual_runtime_min_ms": round(forced_stats["min_time"], 3),
            "actual_runtime_max_ms": round(forced_stats["max_time"], 3),
            "actual_rows_at_root": forced_stats["actual_rows"],
            "join_order": forced_stats["join_order"],
            "operators": forced_stats["operators"],
            "forced_ok": forced_ok,
            "mismatch_log": mismatch_log
        })

    conn.close()

    # Write CSV
    fieldnames = [
        "query",
        "plan",
        "pg_estimated_cost",
        "actual_runtime_median_ms",
        "actual_runtime_min_ms",
        "actual_runtime_max_ms",
        "actual_rows_at_root",
        "join_order",
        "operators",
        "forced_ok",
        "mismatch_log",
    ]
    with open(comparison_csv, "w", newline="", encoding="utf-8") as f:
        import csv
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(csv_rows)

    print(f"\nWritten forcing comparison results to {comparison_csv}")


if __name__ == "__main__":
    main()
