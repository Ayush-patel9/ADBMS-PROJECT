# Report notes

The full Phase 1 draft is [REPORT_DRAFT.md](../../report/REPORT_DRAFT.md). It uses result CSV values for the alignment, per-level counts, bottom-up/top-down pruning counters, and chosen join comparison. `join_order_pre_alignment.csv` preserves the prior Calcite chosen orders for the before/after check.

## Current finding

The revised `RelMdRowCount` provider dispatches in the Volcano planner. In the current `estimates_alignment.csv`, all 30 matching base/filter/join-set pairs are within 10%; 28 PG join sets have no Calcite node match and remain unknown. This is calibration by estimate injection, not an independent implementation of PG selectivity formulas.

For each query, PG has a higher defined pruning ratio than Calcite bottom-up in `pruning_summary.csv`. PG counts local `add_path` dominance/precheck outcomes and final DP level pathlist survivors; Calcite counts duplicate/bound memo productions and best-per-subset expressions. These retained values are different measures and the ratios are not direct probabilities.

The chosen Calcite join order changed after injection for all selected queries and differs from the PG order for each. Top-down runs contain duplicate-production counts and zero `cost_bound` events in `calcite_topdown_summary.csv`.

## UI handoff

`ui/app.py` embeds the same eight-view dashboard as `report/optimizer_studio_offline.html` using `st.iframe`. AppTest returned no exceptions on all three query selections; a fresh `streamlit run ui/app.py` on port 8504 reported healthy and served HTTP 200. Eight offline view screenshots are present in `report/figs/`. The current environment could not rerun the Playwright capture helper because the package is unavailable and PyPI DNS resolution failed; `report/SCREENSHOT_GUIDE.md` gives the PNG-button workflow and automated regeneration steps.

The presentation review added SQL from canonical query files, a data-driven optimizer walkthrough, plan/memo/replay details, and explicit limits around inferred DP edges and unknown alignment. `analysis/compare_join_orders.py` provides the pairwise chosen-plan evidence for the Phase C written comparison.

## Phase C selected-plan findings

`data/results/join_order_comparison.csv` reports `same_join_order=False` for 1a, 2a, and 3a. The first smallest alias-set joins also differ: PG `{it, mi_idx}` vs Calcite `{ct, it}` (1a); `{k, mk}` vs `{cn, k}` (2a); `{k, mk}` vs `{mi, t}` (3a), as detailed in `data/results/join_order_analysis.md`. These are observations from chosen plans. They do not show which optimizer mechanism caused the differences. Exact per-step plan costs in the detailed comparison are native to each engine and are not compared across systems.

## Phase D report

The complete WP11 report is [`report/REPORT.md`](../../report/REPORT.md). Its numeric results are drawn from the result CSVs; it includes role-based team split (individual names are not present in the project notes), the shared schema and engine-specific counter definitions, all PostgreSQL levels, bottom-up/top-down counts, the matched/unknown estimate table, chosen join-order table, UI figures, limitations, and Phase 2 plan. References link to System R, Cascades, JOB, PostgreSQL documentation, and Calcite documentation.

## 2026-11-16 — Randomized demo run

See [report/DEMO_RUN.md](../report/DEMO_RUN.md) for the seeded sample method, exact generated/retained/pruned counts, PG level table, alignment coverage, chosen order/operator comparison, interpretation caveats, run commands, and professor demo sequence. This is separate from the baseline report. The baseline report now cites preserved CSVs under `data/results/baseline_phase1/`; the regenerated top-level CSVs cover all six completed query IDs.


## 2026-11-17 — Explicit-join SQL for presentation

All six current query files use explicit inner joins with predicates in `ON`; filters remain in `WHERE`. Old/new execution results matched for all six, but planner costs and some Calcite orders changed, so current report/demo numbers must come from regenerated logs and the current top-level CSVs. See `report/DEMO_RUN.md`; `report/REPORT.md` retains the historical baseline table and explicitly labels it.

## 2026-11-18 — Shared PG scalar model and Faker demo

`PgCostMetadataProvider` gives Calcite a PG-derived additive scalar built from PostgreSQL page/tuple/operator costs and relation pages/rows. The provider is installed with PG row-count injection before Volcano registration; new run headers identify `pg_scalar_v1`. Formula coverage and limits are in `docs/cost_model.md`.

The deterministic small demo has five tables with 120–180 rows and explicit PK/unique/FK constraints and FDs in `data/simulation/manifest.json`. PostgreSQL stats are isolated under `data/simulation/stats/`. The instrumented five-table query has 1,575 PG and 2,155 Calcite events; both logs validate. Its alignment CSV has 19 rows: 11 represented base/filter/join/aggregate pairs match exactly and eight PG join sets are absent from the Calcite log. Chosen order is `((((e,s),c),i),d)` in both, with hash joins. PG cost is 25.57 vs Calcite 26.675 (4.32% higher). Calcite keeps the filter above joins while PG applies it at the enrollment scan. JOB 1a costs differ substantially (19,537.11 vs 209,722.485) because PostgreSQL picks index paths unavailable in Calcite's current JDBC plan.
