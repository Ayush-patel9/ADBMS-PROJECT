from __future__ import annotations

import html
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import pandas as pd
import streamlit as st


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
QUERIES = sorted(path.stem for path in (DATA / "queries/job").glob("*.sql"))
PLAN_MODES = {"Bottom-up": "", "Top-down": "_topdown"}


def is_join_operator(operator: str) -> bool:
    normalized = operator.lower()
    return "join" in normalized or "nested loop" in normalized


def read_csv(name: str) -> pd.DataFrame:
    path = DATA / "results" / name
    return pd.read_csv(path) if path.exists() else pd.DataFrame()


def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    records = []
    for line in path.read_text().splitlines():
        if line.strip():
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return records


def number(value, places: int = 2) -> str:
    if value is None or pd.isna(value):
        return "—"
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return str(value)
    if numeric.is_integer():
        return f"{numeric:,.0f}"
    return f"{numeric:,.{places}f}"


def canonical_set(value: str) -> str:
    aliases = sorted(x.strip().lower() for x in str(value).strip("{}").split(",") if x.strip())
    return "{" + ",".join(aliases) + "}"


def table_aliases(sql: str) -> dict[str, str]:
    return {
        table.lower(): alias.lower()
        for table, alias in re.findall(
            r'"([a-zA-Z0-9_]+)"\s+AS\s+([a-zA-Z][a-zA-Z0-9_]*)', sql, re.IGNORECASE
        )
    }


def node_aliases(node: dict) -> set[str]:
    found = set(node.get("aliases", []))
    for child in node.get("children", []):
        found.update(node_aliases(child))
    node["aliases"] = found
    return found


def set_join_orders(node: dict) -> str:
    children = node.get("children", [])
    child_orders = [set_join_orders(child) for child in children]
    if node.get("alias"):
        order = node["alias"]
    elif is_join_operator(node.get("operator", "")) and len(child_orders) >= 2:
        order = f"({child_orders[0]},{child_orders[1]})"
    elif len(child_orders) == 1:
        order = child_orders[0]
    elif len(child_orders) >= 2:
        order = f"({child_orders[0]},{child_orders[1]})"
    else:
        order = ""
    node["join_order"] = order
    node_aliases(node)
    return order


def parse_pg_plan(plan: dict, aliases: dict[str, str]) -> dict:
    children = [parse_pg_plan(child, aliases) for child in plan.get("Plans", [])]
    relation = plan.get("Relation Name")
    alias = plan.get("Alias")
    if relation:
        alias = aliases.get(relation.lower(), (alias or relation).lower())
    node = {
        "operator": plan.get("Node Type", "Plan node"),
        "alias": alias,
        "rows": plan.get("Plan Rows"),
        "cost": plan.get("Total Cost"),
        "startup_cost": plan.get("Startup Cost"),
        "actual_rows": plan.get("Actual Rows"),
        "actual_time": plan.get("Actual Total Time"),
        "children": children,
        "raw": plan,
        "cpu": None,
        "io": None,
    }
    set_join_orders(node)
    return node


def parse_calcite_plan(path: Path, aliases: dict[str, str]) -> dict | None:
    if not path.exists():
        return None
    chosen = path.read_text().split("=== VOLCANO MEMO DUMP ===", 1)[0]
    rows_re = re.compile(r"rowcount\s*=\s*([^,]+)")
    cost_re = re.compile(r"cumulative cost\s*=\s*\{([^}]+)\}")
    table_re = re.compile(r"table=\[\[[^,]+,\s*([^\]]+)\]\]")
    nodes: list[dict] = []
    stack: list[tuple[int, dict]] = []

    for line in chosen.splitlines():
        if "rowcount" not in line:
            continue
        match_rows = rows_re.search(line)
        if not match_rows:
            continue
        stripped = line.lstrip()
        indent = len(line) - len(stripped)
        label = stripped.split(": rowcount", 1)[0].strip()
        operator = label.split("(", 1)[0].split(":", 1)[0].strip()
        row_value = match_rows.group(1).strip()
        try:
            row_value = float(row_value)
        except ValueError:
            row_value = None
        cumulative = cost_re.search(line)
        cpu = io = cost = None
        if cumulative:
            cpu_match = re.search(r"([\d.eE+-]+)\s+cpu", cumulative.group(1))
            io_match = re.search(r"([\d.eE+-]+)\s+io", cumulative.group(1))
            cpu = float(cpu_match.group(1)) if cpu_match else None
            io = float(io_match.group(1)) if io_match else None
            if cpu is not None or io is not None:
                cost = (cpu or 0.0) + (io or 0.0)
        scan_match = table_re.search(label)
        alias = None
        if scan_match:
            table = scan_match.group(1).strip().lower()
            alias = aliases.get(table, table)
        node = {
            "operator": operator or "Calcite node",
            "alias": alias,
            "rows": row_value,
            "cost": cost,
            "startup_cost": None,
            "actual_rows": None,
            "actual_time": None,
            "cpu": cpu,
            "io": io,
            "children": [],
            "raw": label,
        }
        while stack and stack[-1][0] >= indent:
            stack.pop()
        if stack:
            stack[-1][1]["children"].append(node)
        else:
            nodes.append(node)
        stack.append((indent, node))

    if not nodes:
        return None
    root = nodes[0]
    set_join_orders(root)
    return root


def collect_join_steps(node: dict) -> list[dict]:
    output = []

    def visit(current: dict):
        for child in current.get("children", []):
            visit(child)
        if is_join_operator(current.get("operator", "")):
            aliases = sorted(current.get("aliases", set()))
            output.append({
                "join_set": "{" + ",".join(aliases) + "}",
                "operator": current["operator"],
                "join_order": current.get("join_order", ""),
                "rows": current.get("rows"),
                "cost": current.get("cost"),
                "cpu": current.get("cpu"),
                "io": current.get("io"),
            })

    visit(node)
    return output


def tree_markup(node: dict, engine: str) -> str:
    operator = node.get("operator", "Plan node")
    is_join = is_join_operator(operator)
    is_scan = "Scan" in operator
    kind = "JOIN" if is_join else "SCAN" if is_scan else "PLAN"
    aliases = sorted(node.get("aliases", set()))
    relset = "{" + ", ".join(aliases) + "}" if is_join and aliases else ""
    title = f"{kind} · {operator}"
    if node.get("alias"):
        title += f" · {node['alias']}"
    details = [f"Est. rows <b>{html.escape(number(node.get('rows')))}</b>"]
    if engine == "pg":
        details.append(f"Total cost <b>{html.escape(number(node.get('cost'), 3))}</b>")
        if node.get("startup_cost") is not None:
            details.append(f"Startup <b>{html.escape(number(node['startup_cost'], 3))}</b>")
        if node.get("actual_rows") is not None:
            details.append(f"Actual rows <b>{html.escape(number(node['actual_rows']))}</b>")
        if node.get("actual_time") is not None:
            details.append(f"Actual time <b>{html.escape(number(node['actual_time'], 3))} ms</b>")
    else:
        details.append(f"CPU + I/O <b>{html.escape(number(node.get('cost'), 3))}</b>")
        if node.get("cpu") is not None:
            details.append(f"CPU {html.escape(number(node['cpu'], 3))}")
        if node.get("io") is not None:
            details.append(f"I/O {html.escape(number(node['io'], 3))}")
    details_html = "<span> &nbsp;·&nbsp; </span>".join(details)
    set_html = f'<div class="tree-set">{html.escape(relset)}</div>' if relset else ""
    card = (
        f'<div class="tree-card {"join" if is_join else "scan" if is_scan else "plan"} {engine}">'
        f'<div class="tree-title">{html.escape(title)}</div>{set_html}'
        f'<div class="tree-metrics">{details_html}</div></div>'
    )
    children = node.get("children", [])
    if not children:
        return f'<div class="tree-node">{card}</div>'
    return f'<div class="tree-node">{card}<div class="tree-children">{"".join(tree_markup(c, engine) for c in children)}</div></div>'


def event_counts(records: list[dict], engine: str, relation_set: str) -> dict:
    matching = [r for r in records if canonical_set(r.get("set", "{}")) == relation_set]
    if engine == "pg":
        candidates = [r for r in matching if r["event"] == "generated"
                      and r.get("extra", {}).get("source") in ("add_path", "add_path_precheck")]
        pruned = [r for r in matching if r["event"] == "pruned"]
        retained = [r for r in matching if r["event"] == "retained"
                    and r.get("extra", {}).get("source") == "add_path"]
    else:
        candidates = [r for r in matching if r["event"] == "generated"
                      and r.get("extra", {}).get("source") != "pg_rowcount_fallback"]
        pruned = [r for r in matching if r["event"] == "pruned"
                  and r.get("reason") in ("duplicate", "cost_bound")]
        retained = [r for r in matching if r["event"] == "chosen"]
    return {"generated": len(candidates), "pruned": len(pruned), "retained/chosen": len(retained)}


def selected_steps_table(steps: list[dict], records: list[dict], engine: str) -> pd.DataFrame:
    result = []
    for i, step in enumerate(steps, 1):
        counts = event_counts(records, engine, canonical_set(step["join_set"]))
        result.append({
            "Step": i,
            "Relation set": step["join_set"],
            "Selected join": step["operator"],
            "Join order": step["join_order"],
            "Est. rows": step["rows"],
            "Cost": step["cost"],
            "Generated": counts["generated"],
            "Pruned / duplicate": counts["pruned"],
        })
    return pd.DataFrame(result)


def display_dataframe(frame: pd.DataFrame, *, height: int | None = None):
    options = {"width": "stretch", "hide_index": True}
    if height is not None:
        options["height"] = height
    st.dataframe(frame, **options)


def load_plan_summary(records: list[dict]) -> dict | None:
    chosen = [r for r in records if r["event"] == "chosen"]
    return max(chosen, key=lambda r: (r.get("level", 0), r.get("seq", 0))) if chosen else None


st.set_page_config(page_title="Optimizer Search Studio", page_icon="🧭", layout="wide")
st.markdown("""
<style>
.block-container {padding-top: 1.5rem; padding-bottom: 3rem; max-width: 1500px;}
.hero {padding: 1.4rem 1.6rem; margin-bottom: 1.1rem; border-radius: 18px;
  background: linear-gradient(120deg, rgba(20, 149, 133, .13), rgba(102, 86, 206, .12));
  border: 1px solid rgba(125, 135, 155, .22);}
.hero-kicker {font-size: .78rem; letter-spacing: .11em; text-transform: uppercase; opacity: .72;}
.hero h1 {font-size: 2rem; margin: .3rem 0 .25rem 0;}
.hero p {margin: 0; opacity: .82;}
.tree {padding: .25rem 0 .8rem 0; overflow-wrap: anywhere;}
.tree-node {margin: .4rem 0 .4rem 0;}
.tree-card {border-radius: 11px; padding: .62rem .8rem; background: rgba(127,127,127,.075);
  border: 1px solid rgba(127,127,127,.18); border-left: 4px solid rgba(127,127,127,.38);}
.tree-card.pg.join {border-left-color: #13877b;}
.tree-card.calcite.join {border-left-color: #765bd4;}
.tree-card.scan {border-left-color: rgba(127,127,127,.5);}
.tree-title {font-weight: 650; font-size: .92rem;}
.tree-set {font-family: monospace; font-size: .78rem; opacity: .78; margin-top: .15rem;}
.tree-metrics {font-size: .77rem; opacity: .83; margin-top: .33rem; line-height: 1.55;}
.tree-children {margin: .45rem 0 .15rem 1rem; padding-left: .8rem; border-left: 1px solid rgba(127,127,127,.34);}
.decision-note {border-radius: 13px; padding: .9rem 1.1rem; background: rgba(127,127,127,.08);
  border: 1px solid rgba(127,127,127,.18); margin: .6rem 0 1rem 0;}
.step-pill {display:inline-block; border-radius:999px; padding:.15rem .55rem; font-size:.72rem;
  background:rgba(127,127,127,.12); margin-right:.35rem;}
</style>
""", unsafe_allow_html=True)

with st.sidebar:
    st.markdown("### Presentation controls")
    query = st.selectbox("JOB query", QUERIES, index=0)
    mode_label = st.radio("Calcite planner mode", list(PLAN_MODES), horizontal=True)
    mode_suffix = PLAN_MODES[mode_label]
    sql_text = (DATA / "queries/job" / f"{query}.sql").read_text()
    with st.expander("Show query SQL"):
        st.code(sql_text, language="sql")
    st.caption("Every displayed estimate and counter comes from the project logs, plans, or result CSVs.")

aliases = table_aliases(sql_text)
pg_log = read_jsonl(DATA / "logs" / f"pg_{query}.jsonl")
calcite_log = read_jsonl(DATA / "logs" / f"calcite_{query}{mode_suffix}.jsonl")
pg_plan_path = DATA / "plans" / f"pg_{query}.json"
calcite_plan_path = DATA / "plans" / f"calcite_{query}{mode_suffix}.txt"
pg_tree = None
if pg_plan_path.exists():
    raw_pg_plan = json.loads(pg_plan_path.read_text())
    pg_tree = parse_pg_plan(raw_pg_plan[0]["Plan"], aliases)
calcite_tree = parse_calcite_plan(calcite_plan_path, aliases)
pg_root = load_plan_summary(pg_log)
calcite_root = load_plan_summary(calcite_log)
pg_steps = collect_join_steps(pg_tree) if pg_tree else []
calcite_steps = collect_join_steps(calcite_tree) if calcite_tree else []
summary = read_csv("pruning_summary.csv")
topdown_summary = read_csv("calcite_topdown_summary.csv")
levels = read_csv("pg_per_level.csv")
rules = read_csv("calcite_per_rule.csv")
alignment = read_csv("estimates_alignment.csv")
join_compare = read_csv("join_order_comparison.csv")
comparison = join_compare[join_compare["query"] == query] if not join_compare.empty else pd.DataFrame()

st.markdown(f"""
<div class="hero">
  <div class="hero-kicker">JOB · query {html.escape(query)} · search-space walkthrough</div>
  <h1>How the optimizer reached its plan</h1>
  <p>Follow join construction, path pruning, memo choices, and the cost tree for PostgreSQL and Calcite.</p>
</div>
""", unsafe_allow_html=True)

tabs = st.tabs(["Overview", "Plan trees", "Search steps", "Pruning", "Estimates", "Raw logs"])


with tabs[0]:
    pg_summary = summary[(summary["query"] == query) & (summary["engine"] == "pg")] if not summary.empty else pd.DataFrame()
    ca_engine = "calcite" if mode_label == "Bottom-up" else "calcite_topdown"
    ca_summary_source = summary if mode_label == "Bottom-up" else topdown_summary
    if not ca_summary_source.empty:
        mode_column = "engine" if "engine" in ca_summary_source.columns else "planner_mode"
        mode_value = ca_engine if mode_column == "engine" else "topdown"
        ca_summary = ca_summary_source[(ca_summary_source["query"] == query)
                                       & (ca_summary_source[mode_column] == mode_value)]
    else:
        ca_summary = pd.DataFrame()
    p1, p2 = st.columns(2)
    with p1:
        st.subheader("PostgreSQL · selected plan")
        if pg_root:
            st.metric("Root join", pg_root["op"], help="Selected by PostgreSQL's native cost model")
            st.caption(f"Order: `{pg_root.get('join_order', '')}`")
            st.caption(f"Total cost {number(pg_root.get('cost'), 3)} · estimated rows {number(pg_root.get('rows'))}")
        else:
            st.info("No chosen PostgreSQL path is recorded for this query.")
        if not pg_summary.empty:
            st.caption(f"Search trace: {int(pg_summary.iloc[0].generated):,} generated · "
                       f"{int(pg_summary.iloc[0].pruned):,} pruned by the logged DP path process")
    with p2:
        st.subheader(f"Calcite {mode_label.lower()} · selected plan")
        if calcite_root:
            st.metric("Root join", calcite_root["op"], help="Chosen expression in Volcano's root trait subset")
            st.caption(f"Order: `{calcite_root.get('join_order', '')}`")
            st.caption(f"Cost {number(calcite_root.get('cost'), 3)} · estimated rows {number(calcite_root.get('rows'))}")
        else:
            st.info("No chosen Calcite expression is recorded for this planner mode.")
        if not ca_summary.empty:
            row = ca_summary.iloc[0]
            st.caption(f"Memo trace: {int(row.generated):,} generated · {int(row.pruned):,} duplicate/bound productions")

    st.markdown("""
    <div class="decision-note"><b>How to read the comparison</b><br>
    Each selected plan is best according to its own optimizer's cost model. PostgreSQL and Calcite costs
    use different units, so these values do not identify a cross-engine winner. PostgreSQL's EXPLAIN plan
    includes measured execution data; Calcite's plan here is estimated.</div>
    """, unsafe_allow_html=True)

    st.subheader("Selected join sequence")
    c1, c2 = st.columns(2)
    with c1:
        st.markdown("**PostgreSQL plan joins, bottom-up**")
        if pg_steps:
            display_dataframe(pd.DataFrame([{
                "Step": i, "Relation set": s["join_set"], "Join": s["operator"],
                "Est. rows": s["rows"], "Total cost": s["cost"],
            } for i, s in enumerate(pg_steps, 1)]))
        else:
            st.info("No join nodes in the PostgreSQL plan.")
    with c2:
        st.markdown(f"**Calcite {mode_label.lower()} plan joins, bottom-up**")
        if calcite_steps:
            display_dataframe(pd.DataFrame([{
                "Step": i, "Relation set": s["join_set"], "Join": s["operator"],
                "Est. rows": s["rows"], "CPU + I/O": s["cost"],
            } for i, s in enumerate(calcite_steps, 1)]))
        else:
            st.info("No join nodes in the Calcite chosen plan.")

    if not comparison.empty:
        row = comparison.iloc[0]
        state = "same join order" if bool(row.same_join_order) else "different join orders"
        st.info(f"For {query}, the logs record **{state}**. Compare each plan's join method and estimated rows in Plan trees.")


with tabs[1]:
    st.subheader("Plan cost trees")
    st.caption("Every node shows its estimated rows. PostgreSQL shows startup/total cost and measured rows/time where available; Calcite shows cumulative CPU + I/O cost.")
    t1, t2 = st.columns(2)
    with t1:
        st.markdown("**PostgreSQL EXPLAIN ANALYZE**")
        if pg_tree:
            st.markdown(f'<div class="tree">{tree_markup(pg_tree, "pg")}</div>', unsafe_allow_html=True)
        else:
            st.info("Plan file not found.")
    with t2:
        st.markdown(f"**Calcite Volcano · {mode_label.lower()}**")
        if calcite_tree:
            st.markdown(f'<div class="tree">{tree_markup(calcite_tree, "calcite")}</div>', unsafe_allow_html=True)
        else:
            st.info("Plan file not found.")
    st.caption("The highlighted join cards show the join operators retained in each chosen tree. Cost scales are engine-native and should not be compared directly.")


with tabs[2]:
    st.subheader("Search steps that produced the chosen join trees")
    st.caption("Join nodes are listed in construction order. Counts beside each step are exact log events for that relation set; an empty count means no matching event was emitted.")
    w1, w2 = st.columns(2)
    with w1:
        st.markdown("**PostgreSQL DP path search**")
        if pg_tree:
            display_dataframe(selected_steps_table(pg_steps, pg_log, "pg"))
        st.caption("At the root, PostgreSQL records `cheapest_total_path`. Earlier paths may be rejected by precheck or removed when a dominating path arrives.")
    with w2:
        st.markdown(f"**Calcite Volcano memo · {mode_label.lower()}**")
        if calcite_tree:
            display_dataframe(selected_steps_table(calcite_steps, calcite_log, "calcite"))
        st.caption("Volcano chooses best expressions per trait subset. Duplicate productions are counted separately from registered memo nodes.")

    candidate_sets = sorted({canonical_set(r.get("set", "{}")) for r in pg_log + calcite_log
                             if canonical_set(r.get("set", "{}")) != "{}"})
    if candidate_sets:
        root_set = canonical_set((pg_root or calcite_root or {}).get("set", candidate_sets[-1]))
        default_ix = candidate_sets.index(root_set) if root_set in candidate_sets else 0
        selected_set = st.selectbox("Inspect candidates for relation set", candidate_sets, index=default_ix)
        candidates = []
        for engine, records in (("PostgreSQL", pg_log), (f"Calcite {mode_label.lower()}", calcite_log)):
            for r in records:
                if canonical_set(r.get("set", "{}")) != selected_set:
                    continue
                if r["event"] not in ("generated", "retained", "pruned", "chosen"):
                    continue
                if r["event"] == "retained" and r.get("extra", {}).get("source") == "memo_snapshot":
                    continue
                candidates.append({
                    "Engine": engine,
                    "Event": r["event"],
                    "Candidate / operator": r.get("op"),
                    "Join order": r.get("join_order"),
                    "Cost": r.get("cost"),
                    "Est. rows": r.get("rows"),
                    "Reason": r.get("reason"),
                    "Dominated by": r.get("dominated_by"),
                    "Rule / source": r.get("extra", {}).get("rule", r.get("extra", {}).get("source", "")),
                    "Action": r.get("extra", {}).get("action", ""),
                })
        st.markdown(f"**Candidate evidence for `{selected_set}`**")
        if candidates:
            display_dataframe(pd.DataFrame(candidates).sort_values(["Engine", "Event", "Cost"], na_position="last"), height=400)
        else:
            st.info("No candidate events exist for this relation set.")


with tabs[3]:
    st.subheader("Where the search space was reduced")
    st.caption("The two engines count different objects: PG paths in DP relation sets; Calcite memo expressions and duplicate productions.")
    selected_summary = summary[summary["query"] == query] if not summary.empty else pd.DataFrame()
    if not selected_summary.empty:
        plot = selected_summary.set_index("engine")[["generated", "retained", "pruned"]]
        st.bar_chart(plot, height=260)
        display_dataframe(selected_summary[["engine", "generated", "retained", "pruned", "prune_ratio", "definition"]])

    pg_level = levels[levels["query"] == query].sort_values("level") if not levels.empty else pd.DataFrame()
    topdown_row = topdown_summary[topdown_summary["query"] == query] if not topdown_summary.empty else pd.DataFrame()
    rule_rows = rules[rules["query"] == query].copy() if not rules.empty else pd.DataFrame()
    s1, s2 = st.columns(2)
    with s1:
        st.markdown("**PostgreSQL candidates by DP level**")
        if not pg_level.empty:
            st.bar_chart(pg_level.set_index("level")[["generated", "retained", "pruned"]], height=280)
            display_dataframe(pg_level)
    with s2:
        st.markdown("**Calcite rule activity**")
        if not rule_rows.empty:
            top_rules = rule_rows.sort_values("attempted", ascending=False).head(12).sort_values("attempted")
            st.bar_chart(top_rules.set_index("rule")[["attempted", "fired"]], height=280)
            display_dataframe(rule_rows.sort_values("attempted", ascending=False))

    if not topdown_row.empty:
        st.markdown("**Calcite top-down run**")
        topdown_display = topdown_row[["planner_mode", "generated", "retained", "pruned", "duplicate", "cost_bound", "prune_ratio"]]
        display_dataframe(topdown_display)

    reasons = Counter()
    for record in pg_log + calcite_log:
        if record["event"] == "pruned" and record["reason"] != "not_pruned":
            reasons[(record["engine"], record["reason"])] += 1
    if reasons:
        reason_df = pd.DataFrame([
            {"Engine": "PostgreSQL" if engine == "pg" else f"Calcite {mode_label.lower()}",
             "Pruning mechanism": reason, "Events": count}
            for (engine, reason), count in sorted(reasons.items())
        ])
        st.markdown("**Recorded pruning reasons**")
        display_dataframe(reason_df)

    st.markdown("""
    <div class="decision-note"><b>Interpretation</b><br>
    PostgreSQL removes paths locally when cost/pathkey dominance or a precheck rejects them. Calcite's confirmed
    pruning events here are duplicate memo productions; `relDiscarded` is not counted as pruning because its cause
    is not exposed. The retained columns are engine-specific, not a shared plan count.</div>
    """, unsafe_allow_html=True)


with tabs[4]:
    st.subheader("Estimate alignment")
    selected_alignment = alignment[alignment["query"] == query].copy() if not alignment.empty else pd.DataFrame()
    if not selected_alignment.empty:
        known = selected_alignment[selected_alignment.over_10_percent != "unknown"]
        unknown = selected_alignment[selected_alignment.over_10_percent == "unknown"]
        over = known[known.over_10_percent == "yes"]
        m1, m2, m3 = st.columns(3)
        m1.metric("Matched pairs", f"{len(known)}")
        m2.metric("Within 10%", f"{len(known) - len(over)}")
        m3.metric("No Calcite set", f"{len(unknown)}")
        st.caption("The provider injects PG rows by alias set. Unknown rows mean the Calcite trace has no node for that PG relation set; unknown is not treated as a match.")
        st.markdown("**Matched scan and join estimates**")
        display_dataframe(known[["alias_set", "node", "pg_estimated_rows", "calcite_estimated_rows",
                                 "percent_difference", "over_10_percent"]])
        if not unknown.empty:
            with st.expander(f"Unmatched PG relation sets · {len(unknown)}"):
                display_dataframe(unknown[["alias_set", "node", "pg_estimated_rows", "reason"]])
        if not over.empty:
            st.warning("Some matched pairs exceed the alignment target; inspect the per-node values above.")
        else:
            st.success("Every represented scan/join-set pair is within the 10% target.")
    else:
        st.info("No estimate alignment CSV is available.")


with tabs[5]:
    st.subheader("Raw optimizer events")
    mode_events = read_jsonl(DATA / "logs" / f"calcite_{query}{mode_suffix}.jsonl")
    raw_records = pg_log + mode_events
    if raw_records:
        frame = pd.DataFrame(raw_records)
        filt1, filt2 = st.columns(2)
        with filt1:
            engines = sorted(frame.engine.dropna().unique().tolist())
            events = sorted(frame.event.dropna().unique().tolist())
            chosen_engines = st.multiselect("Engine", engines, default=engines)
            chosen_events = st.multiselect("Event", events, default=events)
        with filt2:
            levels_available = sorted(int(v) for v in frame.level.dropna().unique())
            reasons_available = sorted(frame.reason.dropna().unique().tolist())
            chosen_levels = st.multiselect("Join level", levels_available, default=levels_available)
            chosen_reasons = st.multiselect("Reason", reasons_available, default=reasons_available)
        search = st.text_input("Search aliases, operator, or rule", placeholder="e.g. {ct,it} or HashJoin")
        frame = frame[frame.engine.isin(chosen_engines) & frame.event.isin(chosen_events)
                      & frame.level.isin(chosen_levels) & frame.reason.isin(chosen_reasons)]
        if search.strip():
            mask = frame.astype(str).apply(lambda column: column.str.contains(search, case=False, regex=False)).any(axis=1)
            frame = frame[mask]
        st.caption(f"Showing {min(len(frame), 800):,} of {len(frame):,} matching events.")
        display_dataframe(frame.head(800), height=600)
    else:
        st.info("No JSONL logs are available for this query and planner mode.")
