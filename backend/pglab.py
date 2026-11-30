"""Execute a Calcite join-and-scan shape on a dedicated pg_lab instance."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from statistics import median
from typing import Any

import psycopg
from psycopg import sql

JOIN_HINTS = {"Hash Join": "HashJoin", "Merge Join": "MergeJoin", "Nested Loop": "NestLoop"}
WARM_RUNS = 5


@dataclass(frozen=True)
class Shape:
    operator: str
    alias: str | None = None
    children: tuple[Shape, ...] = ()

    def aliases(self) -> list[str]:
        return [self.alias] if self.alias else [alias for child in self.children for alias in child.aliases()]

    def order(self) -> str:
        return self.alias or "(" + " ".join(child.order() for child in self.children) + ")"

    def describe(self) -> str:
        return f"{self.operator} {self.alias}" if self.alias else (
            self.operator + "(" + ", ".join(child.describe() for child in self.children) + ")"
        )

    def hints(self) -> list[str]:
        if self.alias:
            return [f"SeqScan({self.alias})"]
        return [hint for child in self.children for hint in child.hints()] + [
            f"{JOIN_HINTS[self.operator]}({' '.join(self.aliases())})"
        ]


def pg_shape(node: dict[str, Any]) -> Shape:
    operator = node["Node Type"]
    if node.get("Relation Name"):
        return Shape(operator, node.get("Alias") or node["Relation Name"])
    children = tuple(pg_shape(child) for child in node.get("Plans", [])
                     if child.get("Parent Relationship") not in ("InitPlan", "SubPlan"))
    if len(children) == 1 and operator not in JOIN_HINTS:
        return children[0]
    if operator in JOIN_HINTS and node.get("Join Type") != "Inner":
        operator += " (" + node.get("Join Type", "unknown") + ")"
    return Shape(operator, children=children)


def calcite_target(plan: str, pg_plan: dict[str, Any]) -> Shape | None:
    names: dict[str, set[str]] = {}

    def collect_aliases(node: dict[str, Any]) -> None:
        if table := node.get("Relation Name"):
            names.setdefault(table.lower(), set()).add(node.get("Alias") or table)
        for child in node.get("Plans", []):
            collect_aliases(child)

    collect_aliases(pg_plan)
    roots = []
    stack = []
    for line in plan.split("=== VOLCANO MEMO DUMP ===", 1)[0].splitlines():
        entry = re.match(r"^(\s*)(\w+)(?=\(|:|$)", line)
        if not entry or "rowcount" not in line:
            continue
        indent = len(entry[1])
        while stack and stack[-1][0] >= indent:
            stack.pop()
        children = []
        (stack[-1][1] if stack else roots).append((entry[2], line, children))
        stack.append((indent, children))

    calcite_joins = {hint: name for name, hint in JOIN_HINTS.items()} | {"NestedLoopJoin": "Nested Loop"}

    def convert(entry: tuple) -> Shape | None:
        name, line, children = entry
        name = re.sub(r"^(?:Enumerable|Jdbc|Logical)+", "", name)
        if name == "TableScan" and not children:
            match = re.search(r"table=\[\[([^\]]+)\]\]", line)
            if match:
                alias_set = names.get(match[1].split(",")[-1].strip().lower(), set())
                if len(alias_set) == 1:
                    alias = next(iter(alias_set))
                    if re.fullmatch(r"[a-z_][a-z0-9_]*", alias):
                        return Shape("Seq Scan", alias)
        if len(children) == 1 and (name in {"Calc", "Filter", "Project", "Sort", "Aggregate"} or name.endswith("Converter")):
            return convert(children[0])
        if len(children) == 2 and name in calcite_joins and "joinType=[inner]" in line:
            left, right = map(convert, children)
            if left and right:
                return Shape(calcite_joins[name], children=(left, right))
        return None

    target = convert(roots[0]) if len(roots) == 1 else None
    if target and len(target.children) == 2:
        aliases = target.aliases()
        if len(aliases) == len(set(aliases)) and sorted(aliases) == sorted(pg_shape(pg_plan).aliases()):
            return target
    return None


def hint_block(target: Shape) -> str:
    lines = [f"JoinOrder({target.order()})", *target.hints()]
    return "/*=pg_lab=\n  " + "\n  ".join(lines) + "\n*/"


def summarize(plan: dict[str, Any], timings: list[float]) -> dict[str, Any]:
    shape = pg_shape(plan)
    return {
        "cost": plan["Total Cost"],
        "median_ms": median(timings),
        "min_ms": min(timings),
        "max_ms": max(timings),
        "timings_ms": timings,
        "join_order": shape.order(),
        "shape": shape.describe(),
        "plan": plan,
    }


def benchmark(dsn: str, query: str, target: Shape, schema: str) -> dict[str, Any]:
    variants = (query, hint_block(target) + "\n" + query)
    with psycopg.connect(dsn, connect_timeout=4) as conn, conn.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        cur.execute("SET LOCAL statement_timeout = '30s'")
        cur.execute("SET LOCAL lock_timeout = '3s'")
        cur.execute("SET LOCAL geqo = off")
        cur.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(sql.Identifier(schema)))
        cur.execute("SELECT version(), current_database(), current_setting('pglab.check_final_path', true)")
        version, database, check_final_path = cur.fetchone()
        if check_final_path not in ("on", "off"):
            raise ValueError("The configured server has not loaded the pg_lab hint extension.")
        cur.execute("SET LOCAL enable_pglab = on")
        cur.execute("SET LOCAL pglab.check_final_path = on")

        def explain(statement: str, analyze: bool = False) -> dict[str, Any]:
            prefix = "EXPLAIN (ANALYZE, TIMING OFF, BUFFERS, FORMAT JSON) " if analyze else "EXPLAIN (FORMAT JSON) "
            cur.execute(sql.SQL(prefix) + sql.SQL(statement), prepare=True)
            return cur.fetchone()[0][0]

        plans = [explain(statement)["Plan"] for statement in variants]
        shapes = [pg_shape(plan) for plan in plans]
        if shapes[1] != target:
            raise ValueError(f"Hinted plan differs from the Calcite target. Expected {target.describe()}. "
                             f"PostgreSQL returned {shapes[1].describe()}.")
        times: list[list[float]] = [[], []]
        for iteration in range(WARM_RUNS + 1):
            for index in (iteration % 2, 1 - iteration % 2):
                measurement = explain(variants[index], analyze=True)
                if pg_shape(measurement["Plan"]) != shapes[index]:
                    raise ValueError("The execution plan changed during measurement.")
                if iteration:
                    times[index].append(measurement["Execution Time"])
        rows = []
        for statement in variants:
            cur.execute(statement, prepare=True)
            rows.append(Counter(cur.fetchall()))
        if rows[0] != rows[1]:
            raise ValueError("Native and hinted executions returned different result rows.")

    return {"method": "pg_lab", "runs": WARM_RUNS, "warmups": 1,
            "version": version, "database": database, "schema": schema,
            "scope": "Directed join order, join methods and scans", "results_match": True,
            "target_shape": target.describe(), "hints": hint_block(target),
            "native": summarize(plans[0], times[0]), "hinted": summarize(plans[1], times[1])}
