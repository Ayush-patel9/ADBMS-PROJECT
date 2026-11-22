# Optimizer Studio: launch and screenshot guide

## Live arbitrary-SQL demo

The live optimizer is a separate interactive UI from the prepared-data Streamlit dashboard. From a terminal at the repository root, run:

```sh
./run_live.sh
```

Wait for “Ready: http://localhost:8000”. Paste a SELECT supported by both engines with tables from one schema, or keep the five-table example, then click **Run query**. PostgreSQL and Calcite stream planner events into their operator trees as they run. After planning, each tree shows the extracted plan. Use **Play replay**, the step buttons, and speeds from **1×** to **20×** to watch the operator trees build again. Select a PostgreSQL relation set to inspect kept paths and pruning reasons, or select a Calcite RelSet to browse its plan alternatives. **Replay this set** focuses playback on that set. The final comparison shows join order and methods, and each tree shows its own planner's cost estimates.

Use **Jump to final summary** to compare the chosen plans and recorded pruning. **Compare operators by relation set** pairs scans and joins with estimated rows. For matching JOB SQL, **Saved execution benchmark** shows the earlier native and GUC-fallback PostgreSQL measurements. **pg_lab plan forcing** exports current-plan hints for supported inner joins. Run the exported SQL on a pg_lab server and verify its EXPLAIN before collecting execution timings.

To recreate the included live screenshots, leave the app running and in a second terminal run:

```sh
cd ui/live-app
npm run screenshots
```

This writes `report/figs/live-tree-replay-midpoint.png` and `report/figs/live-job1a-final-comparison.png`. The script checks both planners, operator-tree construction, pruning, and mobile layout. It also runs a custom CTE join. Set `ADBMS_SCREENSHOT_DIR` to write the screenshots elsewhere. If the launcher returns but the API is no longer reachable, keep it running in another terminal with `.venv/bin/uvicorn backend.server:app --host 127.0.0.1 --port 8000`, then rerun the screenshot command. Every live request stores artifacts under `data/logs/live/`, `data/plans/live/`, and `data/stats/live/` using its run ID.

## Launch the Streamlit dashboard

From the repository root:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
streamlit run ui/app.py
```

Open the Local URL printed by Streamlit (usually `http://localhost:8501`). Choose any completed query ID shown in the sidebar (currently 1a, 2a, 3a, 3b, 5b, or 6f). The same eight-view interactive dashboard is embedded in a Streamlit iframe. The app renders prepared files in `ui/data/`; rebuild those first only when the source logs, plans, or result CSVs change:

```sh
python analysis/build_viz_data.py
```

## Tabs to present

1. **How It Works** — side-by-side DP levels and Volcano memo lifecycle, with counts for the selected query.
2. **Overview** — headline prune ratios, per-engine KPIs, SQL, join-order trees, and summary charts.
3. **PostgreSQL DP lattice** — relation sets, log-derived candidates, and dashed possible split edges inferred from disjoint alias sets. These edges are not recorded join events.
4. **Plan trees** — selected PG and Calcite trees, highlighted join-method differences, dashed shared-set connectors, and a paired node inspector.
5. **Calcite memo** — relation-set grid, rule attempts/productions, duplicate badges, and memo snapshot counters. Individual RelSubset IDs are not logged. Switch bottom-up/top-down from the top bar.
6. **Replay / Path Explorer** — choose an engine, move through events, and use play, step, slider, and 1×/2×/4× speed controls. The replay uses a deterministic event sample for large traces; original JSONL sequence IDs and complete logs remain available in `data/logs/`. Sample-local playback counters are labeled.
7. **Compare** — all completed queries’ pruning ratios using the engines’ separately defined measures. Native cost units are not directly comparable.
8. **Estimates** — matched PG/Calcite row estimates, ±10% reference band, and unmatched rows shown in a separate strip, not assigned invented Calcite values.

For a manual capture in the standalone bundle: (1) open `report/optimizer_studio_offline.html`; (2) choose the JOB query in the top bar (for the random-sample demo, capture 3b, 5b, and 6f separately); (3) choose Calcite bottom-up or top-down if that view uses it; (4) enable **Presentation mode**; (5) click each tab in the numbered order above; (6) use the top-right **PNG** button to download the active view. In Streamlit, first choose the query in the sidebar, then follow the same six steps inside the embedded dashboard. Use the same browser viewport for each capture. Table views also have CSV export buttons.


## Regenerate the included screenshots

The checked-in screenshots are captured from the self-contained offline bundle (no Streamlit server or network needed). With Playwright and Chromium installed in the active Python environment:

```sh
python analysis/build_viz_data.py
python analysis/export_static.py
python -m pip install playwright
python -m playwright install chromium
python analysis/capture_ui_screenshots.py
```

The script checks all eight tabs and their page titles, switches query and Calcite mode, and fails on browser errors. It writes `report/figs/how-it-works.png`, `overview.png`, `postgresql-dp-lattice.png`, `plan-trees.png`, `calcite-memo.png`, `replay.png`, `compare.png`, and `estimates.png`.

## Open the standalone offline version

Open `report/optimizer_studio_offline.html` directly in a browser. The standalone file embeds the prepared query data, D3, and styling. To run the source version instead, serve the repo root (the source page fetches `ui/data/`):

```sh
python -m http.server 8000
```

Then open `http://localhost:8000/ui/viz/?q=1a`.
