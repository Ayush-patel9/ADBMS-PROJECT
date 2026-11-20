# Project notebook index

This notebook tracks the Phase 1 comparison of PostgreSQL and Apache Calcite on the Join Order Benchmark (JOB). Start with [[01_STATE]], then use the runbook before running experiments.

## Notes

- [[sessions/2026-11-18_02]] — live PostgreSQL notice API, DP lattice UI, and Part A verification on branch `phase1-live`
- [[01_STATE]] — current status and next three actions
- [[02_CONCEPTS]] — optimizer and pruning concepts
- [[03_DECISIONS]] — project decisions and rationale
- [[04_EXPERIMENTS]] — command-backed experiments and observations
- [[05_RUNBOOK]] — environment and reproduction steps
- [[06_PROBLEMS]] — blockers and known environment issues
- [[07_REPORT_NOTES]] — report-ready narrative and result placeholders
- [[08_GLOSSARY]] — terms and shared event definitions
- [docs/log_schema.md](../docs/log_schema.md) — frozen JSONL event schema and engine-specific definitions
- [analysis/validate_log.py](../analysis/validate_log.py) — JSONL validator
- [analysis/build_viz_data.py](../analysis/build_viz_data.py) — build per-query interactive visualization data JSON
- [analysis/compare_join_orders.py](../analysis/compare_join_orders.py) — structured selected-plan comparison by relation set
- [data/results/join_order_analysis.md](../data/results/join_order_analysis.md) — per-query selected-plan join-step comparison
- [report/DEMO_RUN.md](../report/DEMO_RUN.md) — seeded 3b/5b/6f run, results, commands, and presenter notes
- [analysis/export_static.py](../analysis/export_static.py) — make a single-file offline presentation bundle
- [analysis/capture_ui_screenshots.py](../analysis/capture_ui_screenshots.py) — headless capture of all eight UI views
- [report/SCREENSHOT_GUIDE.md](../report/SCREENSHOT_GUIDE.md) — launch and presentation guide
- [report/REPORT.md](../report/REPORT.md) — Phase 1 academic report
- [report/optimizer_studio_offline.html](../report/optimizer_studio_offline.html) — self-contained offline dashboard
- [analysis/run_pg_instrumented.py](../analysis/run_pg_instrumented.py) — run JOB queries and extract PostgreSQL JSONL events and EXPLAIN plans
- [analysis/estimates_alignment.py](../analysis/estimates_alignment.py) — build row-estimate alignment from JSONL logs only
- [pg/existing_changes.patch](../pg/existing_changes.patch) — preserved nested-source tooling edits
- [pg/pruning_instrumentation.patch](../pg/pruning_instrumentation.patch) — PostgreSQL path and join-search instrumentation
- [docs/calcite_stats.md](../docs/calcite_stats.md) — Calcite statistics loading and selectivity limits
- [docs/cost_model.md](../docs/cost_model.md) — PostgreSQL-derived Calcite cost formulas and measured limits
- [docs/simulation.md](../docs/simulation.md) — deterministic Faker schema, FDs, and paired five-way join demo
- [simulation/generate_demo.py](../simulation/generate_demo.py) — generate/validate the 100–200-row dataset
- [analysis/compare_simulation_estimates.py](../analysis/compare_simulation_estimates.py) — PG vs Calcite estimates on Faker query
- [[sessions/2026-11-10_01]] — initial reconnaissance
- [[sessions/2026-11-10_02]] — completion audit and reproducibility fixes
- [[sessions/2026-11-11_01]] — candidate JOB cluster and port conflict investigation
- [[sessions/2026-11-15_01]] — logging-task Step 1 reconnaissance
- [[sessions/2026-11-15_02]] — logging-task Steps 2–4
- [[sessions/2026-11-15_03]] — initial Step 4b–6 attempt and dashboard
- [[sessions/2026-11-15_04]] — provider dispatch fix, refreshed results, and report draft
- [[sessions/2026-11-15_05]] — presentation dashboard walkthrough and app verification
- [[sessions/2026-11-15_06]] — offline seven-view UI, data builder, browser verification, and screenshots
- [[sessions/2026-11-16_01]] — project review, dynamic three-query JOB sample, and verification
- [[sessions/2026-11-17_01]] — fast-forward `main` to the merged phase1-ui work
- [[sessions/2026-11-17_02]] — convert implicit JOB SQL to explicit joins and regenerate traces
- [[sessions/2026-11-18_01]] — add PG-derived Calcite costs and Faker simulation with paired optimizer logs
- [[sessions/2026-11-18_02]] — live PostgreSQL notice API, DP lattice UI, Part A verification
- [[sessions/2026-11-18_03]] — live Calcite stats/estimate injection, Volcano memo events, typed-query validation, Part B

## Data locations

Present artifacts: `data/stats/` has the seeded PG JOB stats/cost JSON and `data/simulation/stats/` has the isolated Faker snapshot. Phase 1 results remain intact. The `phase1-live` branch writes fresh per-request PG/Calcite logs, plans, and PG stats under `data/{logs,plans,stats}/live/`; the live UI does not read seeded per-query outputs. The cost model remains a partial PostgreSQL-derived scalar; see [[docs/cost_model]], [[docs/log_schema]], and [[sessions/2026-11-18_03]].
- [[sessions/2026-11-18_04]] — live two-engine replay UI, browser fixes, and screenshot capture on `phase1-live`
- [`report/figs/live-tree-replay-midpoint.png`](../report/figs/live-tree-replay-midpoint.png) and [`report/figs/live-job1a-final-comparison.png`](../report/figs/live-job1a-final-comparison.png) — live optimizer replay and JOB 1a final comparison screenshots
- [[sessions/2026-11-18_05]] — live PG derivation tree, Calcite RelSet graph, final extraction/compare, and Faker/JOB 1a verification
