# Project notebook index

This notebook tracks the Phase 1 comparison of PostgreSQL and Apache Calcite on the Join Order Benchmark (JOB). Start with [[01_STATE]], then use the runbook before running experiments.

## Notes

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

## Data locations

Present artifacts: `data/stats/` has PG stats and cost JSON; `data/plans/` and `data/logs/` have PG and Calcite artifacts for 1a/2a/3a/3b/5b/6f; added traces pass the shared JSONL validator. Step 4b provider now dispatches; across six complete queries, 76 row comparisons are matched and within 10%, while 41 PG sets remain unmatched/unknown. Step 4c counters, Step 5 CSVs, `ui/app.py`, and `report/REPORT_DRAFT.md` are present. The presentation UI now has eight views, discovers six completed queries (1a/2a/3a/3b/5b/6f), and has an offline bundle plus screenshots in `report/`; `analysis/build_viz_data.py` emits per-query JSON and D3 v7.9.2 is vendored locally. The original baseline is preserved under `data/results/baseline_phase1/`; the additional randomized demo is documented separately in `report/DEMO_RUN.md`.
