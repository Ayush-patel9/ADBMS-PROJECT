#!/usr/bin/env python3
"""Build presentation JSON from the recorded optimizer traces and plans."""
from __future__ import annotations

import csv
import json
import re
from collections import defaultdict
from pathlib import Path
from query_catalog import discover_query_ids

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = ROOT / "ui" / "data"
QUERIES = discover_query_ids(ROOT, require_topdown=True)


def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def read_csv(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(newline="") as stream:
        return list(csv.DictReader(stream))


def safe_number(value):
    try:
        return float(value) if value not in (None, "") else None
    except (ValueError, TypeError):
        return None


def plan_aliases(raw: dict) -> dict[str, str]:
    """Map base relation names to aliases found in the captured PG EXPLAIN."""
    aliases: dict[str, str] = {}
    def visit(node: dict) -> None:
        relation, alias = node.get("Relation Name"), node.get("Alias")
        if relation and alias:
            aliases[relation.lower()] = alias.lower()
        for child in node.get("Plans", []):
            visit(child)
    visit(raw)
    return aliases


def canonical_set(value: str) -> str:
    values = sorted(part.strip().lower() for part in str(value or "{}").strip("{}").split(",") if part.strip())
    return "{" + ",".join(values) + "}"


def parse_pg_plan(raw: dict, aliases: dict[str, str]) -> dict:
    children = [parse_pg_plan(child, aliases) for child in raw.get("Plans", [])]
    relation = raw.get("Relation Name")
    alias = aliases.get(relation.lower(), (raw.get("Alias") or relation or "").lower()) if relation else None
    rel_aliases = set([alias]) if alias else set()
    for child in children:
        rel_aliases.update(child["aliases"])
    return {
        "operator": raw.get("Node Type", "Plan node"), "alias": alias,
        "aliases": sorted(rel_aliases), "set": canonical_set("{" + ",".join(rel_aliases) + "}"),
        "join_condition": raw.get("Hash Cond") or raw.get("Merge Cond") or raw.get("Join Filter") or raw.get("Index Cond"),
        "rows": raw.get("Plan Rows"), "startup_cost": raw.get("Startup Cost"),
        "cost": raw.get("Total Cost"), "actual_rows": raw.get("Actual Rows"),
        "actual_time": raw.get("Actual Total Time"), "loops": raw.get("Actual Loops"),
        "children": children,
    }


def parse_calcite_plan(path: Path, aliases: dict[str, str]) -> dict | None:
    if not path.exists():
        return None
    text = path.read_text().split("=== VOLCANO MEMO DUMP ===", 1)[0]
    nodes, stack = [], []
    for line in text.splitlines():
        if "rowcount" not in line:
            continue
        stripped = line.lstrip()
        indent = len(line) - len(stripped)
        label = stripped.split(": rowcount", 1)[0].strip()
        op = label.split("(", 1)[0].strip()
        row_match = re.search(r"rowcount\s*=\s*([^,]+)", line)
        cost_match = re.search(r"cumulative cost\s*=\s*\{([^}]+)\}", line)
        cpu_match = re.search(r"([\d.eE+-]+)\s+cpu", cost_match.group(1)) if cost_match else None
        io_match = re.search(r"([\d.eE+-]+)\s+io", cost_match.group(1)) if cost_match else None
        table_match = re.search(r"table=\[\[[^,]+,\s*([^\]]+)\]\]", label)
        alias = aliases.get(table_match.group(1).strip().lower(), table_match.group(1).strip().lower()) if table_match else None
        try:
            rows = float(row_match.group(1).strip()) if row_match else None
        except ValueError:
            rows = None
        cpu = safe_number(cpu_match.group(1)) if cpu_match else None
        io = safe_number(io_match.group(1)) if io_match else None
        node = {"operator": op, "alias": alias, "aliases": [alias] if alias else [],
                "set": canonical_set("{" + alias + "}" if alias else "{}"),
                "join_condition": re.search(r"condition=\[(.*?)\]", label).group(1) if "condition=[" in label else None,
                "rows": rows, "cost": cpu + io if cpu is not None and io is not None else cpu,
                "cpu": cpu, "io": io, "children": []}
        while stack and stack[-1][0] >= indent:
            stack.pop()
        if stack:
            stack[-1][1]["children"].append(node)
        else:
            nodes.append(node)
        stack.append((indent, node))
    if not nodes:
        return None
    def fill_aliases(node: dict) -> set[str]:
        result = set(node["aliases"])
        for child in node["children"]:
            result.update(fill_aliases(child))
        node["aliases"] = sorted(result)
        node["set"] = canonical_set("{" + ",".join(result) + "}")
        return result
    fill_aliases(nodes[0])
    return nodes[0]


def build_pg_dp(records: list[dict]) -> dict:
    groups = defaultdict(lambda: {"candidates": [], "events": [], "relation_set": None, "level": 0})
    for event in records:
        relset = canonical_set(event.get("set"))
        if relset == "{}":
            continue
        group = groups[(event.get("level", 0), relset)]
        group["level"], group["relation_set"] = event.get("level", 0), relset
        if event.get("event") in ("generated", "retained", "pruned"):
            group["events"].append(event)
    for (level, relset), group in groups.items():
        candidates = {}
        for event in group["events"]:
            extra = event.get("extra") or {}
            path_id = extra.get("path_id")
            is_precheck = extra.get("source") == "add_path_precheck"
            key = path_id or (("precheck", event.get("cost"), event.get("startup_cost"),
                               extra.get("pathkeys"), extra.get("required_outer"))
                              if is_precheck else ("event", event.get("seq")))
            item = candidates.setdefault(key, {
                "id": path_id or f"precheck-{event.get('seq')}", "op": event.get("op"),
                "join_order": event.get("join_order"), "startup_cost": event.get("startup_cost"),
                "cost": event.get("cost"), "rows": event.get("rows"),
                "pathkeys": extra.get("pathkeys"), "required_outer": extra.get("required_outer"),
                "dominated_by": event.get("dominated_by"), "reason": event.get("reason"),
                "status": "not logged", "seq": event.get("seq"), "precheck": is_precheck,
            })
            action = extra.get("action")
            if event.get("event") == "retained" or action == "accepted":
                item["status"] = "accepted"
            elif event.get("event") == "pruned":
                item["status"] = ("rejected at precheck" if event.get("reason") == "precheck_reject"
                                   else "removed later" if action == "removed" else "rejected")
            elif is_precheck and action == "rejected":
                item["status"] = "rejected at precheck"
            elif is_precheck and action == "passed":
                item["status"] = "passed precheck"
            elif event.get("event") == "generated":
                item["status"] = "considered"
            item["last_seq"] = max(item.get("last_seq", 0), event.get("seq", 0))
            if event.get("event") == "pruned":
                item["reason"] = event.get("reason")
                item["dominated_by"] = event.get("dominated_by")
        group["candidates"] = sorted(candidates.values(), key=lambda x: x.get("seq", 0))
        group["counts"] = {
            "generated": sum(1 for x in group["events"] if x.get("event") == "generated" and (x.get("extra") or {}).get("source") in ("add_path", "add_path_precheck")),
            "retained": sum(1 for x in group["events"] if x.get("event") == "retained" and (x.get("extra") or {}).get("source") == "level_snapshot"),
            "pruned": max(0, sum(1 for x in group["events"] if x.get("event") == "generated" and (x.get("extra") or {}).get("source") in ("add_path", "add_path_precheck")) - sum(1 for x in group["events"] if x.get("event") == "retained" and (x.get("extra") or {}).get("source") == "level_snapshot")),
        }
        chosen = next((x for x in records if x.get("event") == "chosen"
                       and canonical_set(x.get("set")) == relset), None)
        if chosen:
            for candidate in group["candidates"]:
                candidate["best"] = (candidate.get("join_order") == chosen.get("join_order")
                                      and candidate.get("cost") == chosen.get("cost"))
        group.pop("events", None)
    levels = defaultdict(list)
    for (level, _), group in groups.items():
        levels[str(level)].append(group)
    for sets in levels.values():
        sets.sort(key=lambda x: x["relation_set"])
    return {"levels": dict(sorted(levels.items(), key=lambda x: int(x[0]))), "edges": [],
            "edge_note": "not logged: PostgreSQL join-search records relation sets but not left/right input set IDs"}


def build_calcite_memo(records: list[dict]) -> dict:
    sets = defaultdict(lambda: {"relation_set": None, "nodes": [], "duplicates": [], "subsets": {}})
    chosen_ids = set()
    for r in records:
        if r.get("event") == "chosen":
            node_id = (r.get("extra") or {}).get("node_id")
            if node_id:
                chosen_ids.add(node_id)
    for r in records:
        relset = canonical_set(r.get("set"))
        if relset == "{}":
            continue
        group = sets[relset]
        group["relation_set"] = relset
        extra = r.get("extra") or {}
        if r.get("event") in ("generated", "chosen"):
            node_id = extra.get("node_id")
            node = {"node_id": node_id, "operator": r.get("op"), "join_order": r.get("join_order"),
                    "cost": r.get("cost"), "rows": r.get("rows"), "event": r.get("event"),
                    "best": node_id in chosen_ids, "physical": extra.get("physical"),
                    "seq": r.get("seq"), "reason": r.get("reason")}
            group["nodes"].append(node)
            subset_key = str(extra.get("subset") or "not logged")
            group["subsets"].setdefault(subset_key, []).append(node)
        if r.get("event") == "pruned" and r.get("reason") == "duplicate":
            group["duplicates"].append({"node_id": extra.get("node_id"), "operator": r.get("op"),
                "rule": extra.get("rule"), "cost": r.get("cost"), "rows": r.get("rows"),
                "seq": r.get("seq"), "reason": r.get("reason"), "dashed": True})
        if r.get("event") == "rule_fired" and extra.get("phase") == "produced":
            group.setdefault("produced_by_rule", []).append({"rule": extra.get("rule"), "node_id": extra.get("node_id"), "seq": r.get("seq"), "op": r.get("op")})
    snapshot = next((r for r in reversed(records) if (r.get("extra") or {}).get("source") == "memo_snapshot"), None)
    duplicate_count = sum(len(x["duplicates"]) for x in sets.values())
    for group in sets.values():
        group["logged_node_count"] = len(group["nodes"])
        group["logged_duplicate_count"] = len(group["duplicates"])
        group["logged_subset_counts"] = {name: len(nodes) for name, nodes in group["subsets"].items()}
        # Preserve exact totals and the selected expression, while keeping presentation
        # payloads usable for traces with millions of memo events.
        group["nodes"] = compact_items(group["nodes"], 16, keep_best=True)
        group["duplicates"] = compact_items(group["duplicates"], 16)
        group["subsets"] = {
            name: compact_items(nodes, 16, keep_best=True)
            for name, nodes in group["subsets"].items()
        }
        group["produced_by_rule"] = compact_items(group.get("produced_by_rule", []), 16)
    return {"sets": sorted(sets.values(), key=lambda x: x["relation_set"]),
            "snapshot": (snapshot or {}).get("extra", {}),
            "best_count": ((snapshot or {}).get("extra", {})).get("best_per_subset_retained"),
            "duplicate_count": duplicate_count}


def compact_items(items: list[dict], limit: int, *, keep_best: bool = False) -> list[dict]:
    """Evenly sample display records without changing full-log aggregate counts."""
    if len(items) <= limit:
        return items
    chosen = [item for item in items if keep_best and item.get("best")]
    remaining = [item for item in items if item not in chosen]
    slots = max(0, limit - len(chosen))
    if slots == 0:
        return chosen[:limit]
    indexes = sorted({round(i * (len(remaining) - 1) / max(1, slots - 1)) for i in range(slots)})
    sampled = chosen + [remaining[i] for i in indexes]
    return sorted(sampled, key=lambda item: item.get("seq", 0))


def build_rule_counts(records: list[dict]) -> list[dict]:
    counts = defaultdict(lambda: {"attempted": 0, "fired": 0})
    for row in records:
        extra = row.get("extra") or {}
        rule = extra.get("rule")
        if row.get("event") == "rule_fired" and rule:
            if extra.get("phase") == "attempted":
                counts[rule]["attempted"] += 1
            elif extra.get("phase") == "produced":
                counts[rule]["fired"] += 1
    return [{"rule": rule, **values} for rule, values in sorted(counts.items())]


def build_query(query: str, evidence: dict) -> dict:
    sql_path = ROOT / "queries" / "job" / f"{query}.sql"
    sql = sql_path.read_text().strip() if sql_path.exists() else None
    pg_events = read_jsonl(DATA / "logs" / f"pg_{query}.jsonl")
    pg_header = next((x for x in pg_events if x.get("op") == "RunHeader"), {})
    pg_plan_file = DATA / "plans" / f"pg_{query}.json"
    pg_plan_raw = json.loads(pg_plan_file.read_text()) if pg_plan_file.exists() else None
    aliases = plan_aliases(pg_plan_raw[0]["Plan"]) if pg_plan_raw else {}
    pg_plan = parse_pg_plan(pg_plan_raw[0]["Plan"], aliases) if pg_plan_raw else None
    alignment = [x for x in read_csv(DATA / "results" / "estimates_alignment.csv") if x.get("query") == query]
    summary = [x for x in read_csv(DATA / "results" / "pruning_summary.csv") if x.get("query") == query]
    rules = [x for x in read_csv(DATA / "results" / "calcite_per_rule.csv") if x.get("query") == query]
    modes = {}
    for mode, suffix in (("bottomup", ""), ("topdown", "_topdown")):
        events = read_jsonl(DATA / "logs" / f"calcite_{query}{suffix}.jsonl")
        plan_file = DATA / "plans" / f"calcite_{query}{suffix}.txt"
        mode_summary = next((x for x in read_csv(DATA / "results" / "calcite_topdown_summary.csv") if x.get("query") == query), {}) if mode == "topdown" else {}
        modes[mode] = {
            "events": events,
            "memo": build_calcite_memo(events),
            "plan": parse_calcite_plan(plan_file, aliases),
            "plan_text": plan_file.read_text().split("=== VOLCANO MEMO DUMP ===", 1)[0] if plan_file.exists() else None,
            "summary": mode_summary,
            "chosen": (lambda row: {key: row.get(key) for key in ("set", "op", "join_order", "cost", "rows", "level")}
                       if row else None)(max((row for row in events if row.get("event") == "chosen"),
                                             key=lambda row: (row.get("level", 0), row.get("seq", 0)), default=None)),
            "rules": build_rule_counts(events) if mode == "topdown" else rules,
        }
    timeline = []
    for mode, value in modes.items():
        for event in value["events"]:
            item = {key: event.get(key) for key in (
                "engine", "query", "seq", "event", "level", "set", "op", "join_order",
                "cost", "startup_cost", "rows", "reason", "dominated_by")}
            item["planner_mode"] = mode
            extra = event.get("extra") or {}
            item["extra"] = {key: extra[key] for key in (
                "source", "action", "path_id", "required_outer", "rule", "phase",
                "node_id", "physical", "planner_mode", "unique_rel_nodes", "rel_sets",
                "rel_subsets", "best_per_subset_retained", "cost_bound") if key in extra}
            timeline.append(item)
    for event in pg_events:
        extra = event.get("extra") or {}
        item = {key: event.get(key) for key in (
            "engine", "query", "seq", "event", "level", "set", "op", "join_order", "cost",
            "startup_cost", "rows", "reason", "dominated_by")}
        item["planner_mode"] = "pg"
        item["extra"] = {key: extra[key] for key in (
                "source", "action", "path_id", "required_outer", "rule", "phase") if key in extra}
        timeline.append(item)
    timeline.sort(key=lambda x: (x.get("seq", 0), x.get("planner_mode", "")))
    timeline_total = len(timeline)
    if timeline_total > 12000:
        stride = (timeline_total - 1) / 11999
        timeline = [timeline[round(i * stride)] for i in range(12000)]
    return {
        "meta": {"query": query, "sql": sql, "settings": (pg_header.get("extra") or {}), "calcite_modes": ["bottomup", "topdown"], "evidence": evidence,
                 "timeline_events_total": timeline_total, "timeline_events_displayed": len(timeline)},
        "pg_dp": build_pg_dp(pg_events), "pg_plan": pg_plan,
        "calcite_memo": {mode: value["memo"] for mode, value in modes.items()},
        "calcite_plan": {mode: value["plan"] for mode, value in modes.items()},
        "calcite_plan_text": {mode: value["plan_text"] for mode, value in modes.items()},
        "rules": rules, "timeline": timeline, "alignment": alignment,
        "rules_by_mode": {mode: value["rules"] for mode, value in modes.items()},
        "summary": summary, "calcite_modes": {mode: {"summary": value["summary"]} for mode, value in modes.items()},
        "compare_summary": read_csv(DATA / "results" / "pruning_summary.csv"),
        "compare_topdown": read_csv(DATA / "results" / "calcite_topdown_summary.csv"),
        "plan_comparison": read_csv(DATA / "results" / "join_order_comparison.csv"),
        "calcite_chosen": {mode: value["chosen"] for mode, value in modes.items()},
        "pg_chosen": next(({key: row.get(key) for key in ("set", "op", "join_order", "cost", "rows", "level")}
                            for row in reversed(pg_events) if row.get("event") == "chosen"), None),
    }


def evidence_summary() -> dict:
    logs = sorted((DATA / "logs").glob("*.jsonl"))
    plans = [p for p in (DATA / "plans").iterdir() if p.is_file()]
    result_csvs = list((DATA / "results").glob("*.csv"))
    events = sum(sum(1 for line in path.open() if line.strip()) for path in logs)
    return {"jsonl_files": len(logs), "events": events, "plan_files": len(plans),
            "result_csv_files": len(result_csvs)}


def main() -> None:
    if not QUERIES:
        raise SystemExit("no complete query runs found for visualization-data generation")
    OUT.mkdir(parents=True, exist_ok=True)
    evidence = evidence_summary()
    for query in QUERIES:
        output = OUT / f"{query}.json"
        output.write_text(json.dumps(build_query(query, evidence), ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"wrote {output.relative_to(ROOT)} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
