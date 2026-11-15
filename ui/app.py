from __future__ import annotations

import json
from pathlib import Path

import pandas as pd
import streamlit as st

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
QUERIES = sorted(p.stem for p in (DATA / "queries/job").glob("*.sql"))

st.set_page_config(page_title="JOB Pruning Comparison", layout="wide")
st.title("Search-space pruning: PostgreSQL vs Calcite")
query = st.sidebar.selectbox("JOB query", QUERIES)
sql = (DATA / "queries/job" / f"{query}.sql").read_text()
st.sidebar.code(sql, language="sql")

tabs = st.tabs(["Plans", "Pruning", "Estimates", "Raw logs"])

with tabs[0]:
    left, right = st.columns(2)
    with left:
        st.subheader("PostgreSQL")
        pg_path = DATA / "plans" / f"pg_{query}.json"
        if pg_path.exists():
            plan = json.loads(pg_path.read_text())[0]["Plan"]
            st.json(plan, expanded=False)
        else: st.info("No PostgreSQL plan file for this query.")
    with right:
        st.subheader("Calcite (bottom-up)")
        calc_path = DATA / "plans" / f"calcite_{query}.txt"
        if calc_path.exists(): st.text(calc_path.read_text())
        else: st.info("No Calcite plan file for this query.")
    compare = DATA / "results" / "join_order_comparison.csv"
    if compare.exists():
        row = pd.read_csv(compare).query("query == @query")
        if not row.empty:
            r = row.iloc[0]
            st.markdown("**Join-order comparison**")
            st.dataframe(row[["pg_join_order", "calcite_join_order", "same_join_order",
                              "pg_operators", "calcite_operators", "pg_cost", "calcite_cost",
                              "pg_rows", "calcite_rows"]].style.map(
                                  lambda value: "background-color: #ffd6d6" if value == False else "",
                                  subset=["same_join_order"]), use_container_width=True)

with tabs[1]:
    st.subheader("Generated, retained, and pruned (engine-specific definitions)")
    summary_file = DATA / "results" / "pruning_summary.csv"
    if summary_file.exists():
        summary = pd.read_csv(summary_file).query("query == @query")
        st.bar_chart(summary.set_index("engine")[["generated", "retained", "pruned"]])
        st.dataframe(summary, use_container_width=True)
    c1, c2 = st.columns(2)
    level_file = DATA / "results" / "pg_per_level.csv"
    if level_file.exists():
        with c1:
            st.markdown("**PostgreSQL by DP level**")
            st.dataframe(pd.read_csv(level_file).query("query == @query"), use_container_width=True)
    rule_file = DATA / "results" / "calcite_per_rule.csv"
    if rule_file.exists():
        with c2:
            st.markdown("**Calcite by rule**")
            st.dataframe(pd.read_csv(rule_file).query("query == @query"), use_container_width=True)
    st.markdown("**Pruned log candidates**")
    logfile = DATA / "logs" / f"pg_{query}.jsonl"
    if logfile.exists():
        pruned = [json.loads(line) for line in logfile.read_text().splitlines()
                  if json.loads(line).get("event") == "pruned"]
        st.dataframe(pd.DataFrame(pruned), use_container_width=True)

with tabs[2]:
    st.subheader("PostgreSQL vs Calcite row estimates")
    path = DATA / "results" / "estimates_alignment.csv"
    if path.exists():
        estimates = pd.read_csv(path).query("query == @query")
        st.dataframe(estimates, use_container_width=True)
        if "over_10_percent" in estimates:
            st.warning(f"{(estimates.over_10_percent == 'yes').sum()} displayed pairs exceed 10%.")
    else: st.info("Run analysis/estimates_alignment.py to build the table.")

with tabs[3]:
    st.subheader("JSONL event viewer")
    files = [DATA / "logs" / f"{engine}_{query}.jsonl" for engine in ("pg", "calcite")]
    records = []
    for path in files:
        if path.exists(): records.extend(json.loads(line) for line in path.read_text().splitlines())
    if records:
        frame = pd.DataFrame(records)
        for col, options in (("engine", sorted(frame.engine.dropna().unique())),
                             ("event", sorted(frame.event.dropna().unique())),
                             ("reason", sorted(frame.reason.dropna().unique()))):
            selected = st.multiselect(f"Filter {col}", options, default=options)
            frame = frame[frame[col].isin(selected)]
        levels = sorted(frame.level.dropna().unique().tolist())
        selected_levels = st.multiselect("Filter level", levels, default=levels)
        st.dataframe(frame[frame.level.isin(selected_levels)], use_container_width=True, height=600)
    else: st.info("No JSONL logs for this query.")
