# Optimizer Studio: launch and screenshot guide

## Launch the Streamlit dashboard

From the repository root:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
streamlit run ui/app.py
```

Open the Local URL printed by Streamlit (usually `http://localhost:8501`). Choose 1a, 2a, or 3a in the sidebar. The dashboard renders the prepared files in `ui/data/`; rebuild those first only when the source logs, plans, or result CSVs change:

```sh
python analysis/build_viz_data.py
```

## Tabs to present

1. **Overview** — each optimizer’s candidate/retention definitions, query summary, and selected join order.
2. **PostgreSQL DP lattice** — DP level, relation set, path candidates, and logged dominance/precheck reasons. Relation-set transitions are labeled not logged when absent from source logs.
3. **Plan trees** — PG and Calcite plan trees, operator/cost/row estimates, selected plan annotations, and join-order comparison.
4. **Calcite memo** — relation-set cards, rule attempts/productions, duplicate records, and memo snapshot counters. Individual RelSubset membership is not logged. Switch bottom-up/top-down from the top bar.
5. **Replay** — choose engine, move through optimizer events, and use play, step, and speed controls.
6. **Compare** — candidate counters and prune ratios using the engines’ separately defined retention measures. Native cost units are not directly comparable.
7. **Estimates** — matched PG/Calcite row estimates, the ±10% reference band, and unmatched estimates.

For a clean screenshot, select the query and Calcite mode first, then use the **Presentation** toggle to hide internal JSON detail and capture each tab at the same browser size. The top bar’s **PNG view** button saves the active view; **Export CSV** buttons save the currently displayed candidate or estimate table.

## Regenerate the included screenshots

The checked-in screenshots are captured from the self-contained offline bundle (no Streamlit server or network needed). With Playwright and Chromium installed in the active Python environment:

```sh
python analysis/build_viz_data.py
python analysis/export_static.py
python -m pip install playwright
python -m playwright install chromium
python analysis/capture_ui_screenshots.py
```

The script checks all seven tabs, switches query and Calcite mode, and fails on browser errors. It writes `report/figs/overview.png`, `postgresql-dp-lattice.png`, `plan-trees.png`, `calcite-memo.png`, `replay.png`, `compare.png`, and `estimates.png`.

## Open the standalone offline version

Open `report/optimizer_studio_offline.html` directly in a browser. The standalone file embeds the prepared query data, D3, and styling. To run the source version instead, serve the repo root (the source page fetches `ui/data/`):

```sh
python -m http.server 8000
```

Then open `http://localhost:8000/ui/viz/?q=1a`.
