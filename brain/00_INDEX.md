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
- [[sessions/2026-11-10_01]] — initial reconnaissance
- [[sessions/2026-11-10_02]] — completion audit and reproducibility fixes
- [[sessions/2026-11-11_01]] — candidate JOB cluster and port conflict investigation
- [[sessions/2026-11-15_01]] — logging-task Step 1 reconnaissance

## Data locations

Present artifacts: `data/stats/` has PG stats and cost JSON; `data/plans/` has PG plans for 1a/2a/3a plus a Calcite 1a plan; `data/results/` has PG summaries; `data/logs/` has only a Calcite 1a log. There is no PG JSONL, shared schema doc, or `ui/app.py` yet. The Maven/Calcite project is at the repo root, Java sources are under `src/main/java/org/example/`, and PostgreSQL source is under `postgres-src/`.
