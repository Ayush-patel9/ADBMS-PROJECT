from __future__ import annotations

import base64
import gzip
import json
from pathlib import Path

import streamlit as st

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "ui"
VIZ = UI / "viz"
DATA = UI / "data"

st.set_page_config(page_title="Optimizer Studio", page_icon="◉", layout="wide")
queries = sorted(path.stem for path in DATA.glob("*.json"))
if not queries:
    st.error("Prepared visualization data is missing. Run `python3 analysis/build_viz_data.py` first.")
    st.stop()

param_query = st.query_params.get("q")
if param_query not in queries:
    param_query = queries[0]
if st.session_state.get("_last_query_param") != param_query:
    st.session_state["optimizer_query"] = param_query
    st.session_state["_last_query_param"] = param_query

with st.sidebar:
    st.markdown("### Presentation")
    query = st.selectbox("JOB query", queries, key="optimizer_query")
    if st.query_params.get("q") != query:
        st.query_params["q"] = query
    st.caption("Use the dashboard top bar or this selector to switch query. Prepared data only; no optimizer is run from this UI.")
    st.markdown("---")
    st.markdown("**Presenter tip**")
    st.caption("Enable Presentation mode in the dashboard for larger type and a cleaner projector layout.")

payload = (DATA / f"{query}.json").read_bytes()
compressed = base64.b64encode(gzip.compress(payload, compresslevel=6, mtime=0)).decode("ascii")
template = (VIZ / "index.html").read_text()
css = (VIZ / "style.css").read_text()
d3 = (VIZ / "vendor" / "d3.min.js").read_text()
html2canvas = (VIZ / "vendor" / "html2canvas.min.js").read_text()
js = (VIZ / "viz.js").read_text()
html = template.replace('<link rel="stylesheet" href="style.css">', f"<style>{css}</style>")
html = html.replace('<script src="vendor/d3.min.js"></script>', f"<script>{d3}</script>")
html = html.replace('<script src="vendor/html2canvas.min.js"></script>', f"<script>{html2canvas}</script>")
html = html.replace('<script src="viz.js"></script>', f"<script>{js}</script>")
html = html.replace("__VIZ_DATA__", compressed)
html = html.replace('__QUERY__', query).replace('__MODE__', 'bottomup').replace('__ENCODING__', 'gzip-base64')

st.iframe(html, height=980, width="stretch", alt="Interactive optimizer search and plan comparison")
