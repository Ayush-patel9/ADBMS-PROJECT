#!/usr/bin/env python3
"""Create analysis tables from optimizer JSONL files only."""
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOGS = ROOT / "data/logs"
OUT = ROOT / "data/results"
QUERIES = ("1a", "2a", "3a")


def read(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def write(name, rows, fields):
    with (OUT / name).open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        w.writeheader(); w.writerows(rows)


def pg_counts(records):
    generated = [r for r in records if r["event"] == "generated" and r["extra"].get("source") in ("add_path", "add_path_precheck")]
    snapshots = [r for r in records if r["event"] == "retained" and r["extra"].get("source") == "level_snapshot"]
    retained = len(snapshots)
    return len(generated), retained, max(0, len(generated) - retained)


def calcite_counts(records):
    snap = next((r for r in reversed(records) if r["extra"].get("source") == "memo_snapshot"), None)
    retained = snap["extra"]["best_per_subset_retained"] if snap else len({r["extra"].get("node_id") for r in records if r["event"] == "chosen"})
    pruned = sum(r["event"] == "pruned" and r["reason"] in ("duplicate", "cost_bound") for r in records)
    unique_memo_nodes = snap["extra"]["unique_rel_nodes"] if snap else len({r["extra"].get("node_id") for r in records if r["event"] == "generated"})
    # Candidate productions include both expressions registered once and later duplicate/bounded outputs.
    generated = unique_memo_nodes + pruned
    return generated, retained, pruned


def calcite_topdown_counts(records):
    snap = next((r for r in reversed(records) if r["extra"].get("source") == "memo_snapshot"), None)
    retained = snap["extra"]["best_per_subset_retained"] if snap else len({r["extra"].get("node_id") for r in records if r["event"] == "chosen"})
    pruned = sum(r["event"] == "pruned" and r["reason"] in ("duplicate", "cost_bound") for r in records)
    unique = snap["extra"]["unique_rel_nodes"] if snap else len({r["extra"].get("node_id") for r in records if r["event"] == "generated"})
    generated = unique + pruned
    return generated, retained, pruned


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    summary, topdown_summary, levels, rules, orders, findings = [], [], [], [], [], []
    for q in QUERIES:
        pg, calc = read(LOGS / f"pg_{q}.jsonl"), read(LOGS / f"calcite_{q}.jsonl")
        for engine, recs, counts in (("pg", pg, pg_counts(pg)), ("calcite", calc, calcite_counts(calc))):
            g, r, p = counts
            summary.append(dict(query=q, engine=engine, generated=g, retained=r, pruned=p,
                                prune_ratio=(p / g if g else 0), definition=("DP level pathlist survivors; local dominance/precheck" if engine == "pg" else "unique memo RelNodes + duplicate/cost-bound productions; best per subset")))
        topdown = read(LOGS / f"calcite_{q}_topdown.jsonl")
        g, r, p = calcite_topdown_counts(topdown)
        duplicate = sum(x["event"] == "pruned" and x["reason"] == "duplicate" for x in topdown)
        cost_bound = sum(x["event"] == "pruned" and x["reason"] == "cost_bound" for x in topdown)
        topdown_summary.append(dict(query=q, planner_mode="topdown", generated=g, retained=r, pruned=p,
                                    prune_ratio=(p / g if g else 0), duplicate=duplicate,
                                    cost_bound=cost_bound,
                                    definition="unique memo RelNodes + duplicate/cost-bound productions; best per subset"))
        pg_levels = defaultdict(Counter)
        for r in pg:
            src = r["extra"].get("source")
            if r["event"] == "generated" and src in ("add_path", "add_path_precheck"): pg_levels[r["level"]]["generated"] += 1
        for r in pg:
            if r["event"] == "retained" and r["extra"].get("source") == "level_snapshot": pg_levels[r["level"]]["retained"] += 1
        for level in sorted(pg_levels):
            c = pg_levels[level]; levels.append(dict(query=q, level=level, generated=c["generated"], retained=c["retained"], pruned=c["generated"]-c["retained"]))
        rule_counts = defaultdict(Counter)
        for r in calc:
            if r["event"] == "rule_fired":
                rule = r["extra"].get("rule", r["extra"].get("source", "planner"))
                phase = r["extra"].get("phase", "unknown")
                rule_counts[rule][phase] += 1
        for rule, c in sorted(rule_counts.items()): rules.append(dict(query=q, rule=rule, attempted=c["attempted"], fired=c["produced"]))
        pgchoice = [r for r in pg if r["event"] == "chosen"]
        calcjoins = [r for r in calc if r["event"] == "chosen" and "Join" in r["op"] and r["level"] > 1]
        pgchoice.sort(key=lambda r: r["level"])
        calcjoins.sort(key=lambda r: (r["level"], r["seq"]))
        p = pgchoice[-1] if pgchoice else None
        c = calcjoins[-1] if calcjoins else None
        orders.append(dict(query=q, pg_join_order=p["join_order"] if p else "", pg_operators=p["op"] if p else "",
                           pg_cost=p["cost"] if p else "", pg_rows=p["rows"] if p else "",
                           calcite_join_order=c["join_order"] if c else "", calcite_operators=c["op"] if c else "",
                           calcite_cost=c["cost"] if c else "", calcite_rows=c["rows"] if c else "",
                           same_join_order=(p["join_order"] == c["join_order"] if p and c else "unknown")))
    write("pruning_summary.csv", summary, list(summary[0]))
    write("calcite_topdown_summary.csv", topdown_summary, list(topdown_summary[0]))
    write("pg_per_level.csv", levels, list(levels[0]))
    write("calcite_per_rule.csv", rules, list(rules[0]))
    write("join_order_comparison.csv", orders, list(orders[0]))
    for q in QUERIES:
        pg_row = next(x for x in summary if x["query"] == q and x["engine"] == "pg")
        calc_row = next(x for x in summary if x["query"] == q and x["engine"] == "calcite")
        larger = pg_row if pg_row["prune_ratio"] > calc_row["prune_ratio"] else calc_row if calc_row["prune_ratio"] > pg_row["prune_ratio"] else None
        findings.append(f"{q}: {larger['engine']} has the larger defined prune ratio ({larger['prune_ratio']:.4f}) via " + ("PG local add_path dominance/precheck." if larger["engine"] == "pg" else "Calcite duplicate/cost-bound events.") if larger else f"{q}: equal defined prune ratios ({pg_row['prune_ratio']:.4f}); mechanisms remain distinct.")
    (OUT / "pruning_findings.md").write_text("# Pruning findings\n\n" + "\n".join(f"- {s}" for s in findings) + "\n")
    print(f"wrote 5 CSVs and pruning_findings.md under {OUT}")


if __name__ == "__main__": main()
