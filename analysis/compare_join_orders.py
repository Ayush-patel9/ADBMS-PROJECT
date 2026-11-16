#!/usr/bin/env python3
"""Compare selected PG EXPLAIN and Calcite chosen plan trees for JOB queries."""
from __future__ import annotations

import json
import re
from pathlib import Path
from query_catalog import discover_query_ids

ROOT = Path(__file__).resolve().parents[1]
QUERIES = discover_query_ids(ROOT)


def pg_aliases(node: dict, mapping: dict[str, str]) -> set[str]:
    result: set[str] = set()
    relation, alias = node.get("Relation Name"), node.get("Alias")
    if relation:
        result.add(mapping.get(relation.lower(), (alias or relation).lower()))
    for child in node.get("Plans", []):
        result.update(pg_aliases(child, mapping))
    return result


def alias_map(node: dict) -> dict[str, str]:
    mapping: dict[str, str] = {}
    def visit(n: dict) -> None:
        if n.get("Relation Name") and n.get("Alias"):
            mapping[n["Relation Name"].lower()] = n["Alias"].lower()
        for child in n.get("Plans", []):
            visit(child)
    visit(node)
    return mapping


def pg_tree(node: dict, mapping: dict[str, str]) -> dict:
    children = [pg_tree(child, mapping) for child in node.get("Plans", [])]
    aliases = set()
    if node.get("Relation Name"):
        aliases.add(mapping.get(node["Relation Name"].lower(), (node.get("Alias") or node["Relation Name"]).lower()))
    for child in children:
        aliases.update(child["aliases"])
    return {"operator": node.get("Node Type", "not logged"), "aliases": aliases,
            "rows": node.get("Plan Rows"), "cost": node.get("Total Cost"), "children": children,
            "join": bool(node.get("Join Type")) or ("Join" in node.get("Node Type", "") and len(aliases) > 1)}


def calcite_tree(path: Path, mapping: dict[str, str]) -> dict | None:
    if not path.exists():
        return None
    chosen = path.read_text().split("=== VOLCANO MEMO DUMP ===", 1)[0]
    roots: list[dict] = []
    stack: list[tuple[int, dict]] = []
    for line in chosen.splitlines():
        if "rowcount" not in line:
            continue
        stripped = line.lstrip()
        indent = len(line) - len(stripped)
        label = stripped.split(": rowcount", 1)[0]
        operator = label.split("(", 1)[0].strip()
        rows_match = re.search(r"rowcount\s*=\s*([^,]+)", line)
        cpu_match = re.search(r"([\d.eE+-]+)\s+cpu", line)
        io_match = re.search(r"([\d.eE+-]+)\s+io", line)
        table_match = re.search(r"table=\[\[[^,]+,\s*([^\]]+)\]\]", label)
        aliases = set()
        if table_match:
            table = table_match.group(1).strip().lower()
            aliases.add(mapping.get(table, table))
        row = float(rows_match.group(1).strip()) if rows_match else None
        cost = (float(cpu_match.group(1)) if cpu_match else 0.0) + (float(io_match.group(1)) if io_match else 0.0)
        item = {"operator": operator, "aliases": aliases, "rows": row,
                "cost": cost if cpu_match or io_match else None, "children": [],
                "join": "Join" in operator and len(aliases) > 1}
        while stack and stack[-1][0] >= indent:
            stack.pop()
        if stack:
            stack[-1][1]["children"].append(item)
        else:
            roots.append(item)
        stack.append((indent, item))
    if not roots:
        return None
    def fill(n: dict) -> set[str]:
        names = set(n["aliases"])
        for child in n["children"]:
            names.update(fill(child))
        n["aliases"] = names
        n["join"] = "Join" in n["operator"] and len(names) > 1
        return names
    fill(roots[0])
    return roots[0]


def flatten_joins(root: dict | None) -> list[dict]:
    if root is None:
        return []
    result=[]
    def visit(n: dict) -> None:
        for child in n["children"]:
            visit(child)
        if n["join"]:
            result.append(n)
    visit(root)
    return sorted(result, key=lambda n: (len(n["aliases"]), sorted(n["aliases"])))


def first_join(joins: list[dict]) -> str:
    if not joins:
        return "not logged"
    return "{" + ", ".join(sorted(joins[0]["aliases"])) + "}"


def steps_table(joins: list[dict]) -> str:
    if not joins:
        return "Not logged in the selected plan artifact."
    lines=["| Step | Alias set | Join method | Estimated rows | Plan cost |", "|---:|---|---|---:|---:|"]
    for i,n in enumerate(joins,1):
        aliases="{" + ", ".join(sorted(n["aliases"])) + "}"
        lines.append(f"| {i} | `{aliases}` | {n['operator']} | {n['rows'] if n['rows'] is not None else 'not logged'} | {n['cost'] if n['cost'] is not None else 'not logged'} |")
    return "\n".join(lines)


def main() -> None:
    if not QUERIES:
        raise SystemExit("no complete query runs found for selected-plan comparison")
    chunks=["# Selected join-order analysis", "",
            "The tables below are parsed from the recorded PostgreSQL EXPLAIN and Calcite chosen-plan files. Steps are ordered by alias-set size; same-size independent joins therefore have no claimed temporal order. The first set is the smallest join relation set visible in each selected tree.", ""]
    for q in QUERIES:
        pg_doc=json.loads((ROOT/"data/plans"/f"pg_{q}.json").read_text())
        pg_raw=pg_doc[0]["Plan"] if isinstance(pg_doc,list) else pg_doc["Plan"]
        mapping=alias_map(pg_raw)
        pg=pg_tree(pg_raw,mapping)
        ca=calcite_tree(ROOT/"data/plans"/f"calcite_{q}.txt",mapping)
        pj,cj=flatten_joins(pg),flatten_joins(ca)
        pg_first,ca_first=first_join(pj),first_join(cj)
        same=pg_first==ca_first
        chunks.extend([f"## JOB {q}", "",
            f"PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {pg_first}; Calcite's is {ca_first}. The first observed divergence is {'none at the smallest set' if same else 'the first join set differs'}.", "",
            f"Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.", "",
            "### PostgreSQL join steps", "", steps_table(pj), "",
            "### Calcite join steps", "", steps_table(cj), ""])
    out=ROOT/"data/results/join_order_analysis.md"
    out.write_text("\n".join(chunks).rstrip()+"\n")
    print(f"wrote {out} from 6 chosen plan files")


if __name__=="__main__":
    main()
