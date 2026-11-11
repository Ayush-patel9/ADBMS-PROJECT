# Current state

Updated: 2026-11-11

## Completion audit

| Phase 1 requirement | Status | Evidence / blocker |
|---|---|---|
| JOB queries run on PostgreSQL and Calcite | In progress | PostgreSQL queries 1a/2a/3a ran on the discovered `job` database at port 5434; Calcite runs remain. |
| Aligned statistics and row estimates | In progress | PG stats exported for 9 query relations; Calcite side remains. |
| PostgreSQL and Calcite plans | In progress | PG JSON EXPLAIN ANALYZE plans captured for all 3 queries; Calcite plans remain. |
| Generated/retained/pruned counts | Not started | No optimizer instrumentation or `data/logs/` artifacts exist. |
| Side-by-side comparison | Not started | Depends on plans and logs. |
| Basic UI and report | Not started | No `ui/`, `data/`, or `report/` implementation exists. |

## Done

- Read the full project instructions in [`agent.md`](../agent.md) and inspected the repository layout, PostgreSQL helper script, Calcite Maven project, and model configuration.
- Created working branch `phase1-recon` as required by `agent.md`.
- Confirmed PostgreSQL 16.15 and planner settings on the JOB cluster at port 5434: `seq_page_cost=1`, `random_page_cost=4`, `cpu_tuple_cost=0.01`, `cpu_index_tuple_cost=0.005`, `cpu_operator_cost=0.0025`, `effective_cache_size=524288`, `work_mem=4096`, `join_collapse_limit=8`, `from_collapse_limit=8`, `geqo_threshold=12` (GEQO disabled per baseline query).
- Added canonical JOB queries 1a, 2a, and 3a under `queries/job/`.
- Created the required `brain/` note structure.

## In progress / blocked

- WP0 is complete after finding and starting the separate Homebrew cluster on port 5434. The `job` database contains the canonical 21-table IMDb schema. The original sample cluster remains on 5433; `model.json` still needs to point to JOB for Calcite.
- The PostgreSQL data directory reports an existing shared-memory block while a process owns port 5433. Do not kill that process or remove shared memory. Catalog queries were read-only at SQL level, but the debug server wrote log output and PostgreSQL system/cache files changed during the session; preserve those changes.
- No `brain/` existed at session start, so there was no prior state/session to resume.
- Existing user changes are present in the nested `postgres-src` checkout (`.clangd` and `compile_commands.json`); preserve them.
- No optimizer event logs or pruning counts have been produced. Do not claim pruning results until they are generated from JOB data.
- The helper now defaults to the observed `postgres` database, accepts `ADBMS_ROOT`, `PGUSER`, and `PGDATABASE`, and reports an inactive cluster without aborting status output.
- The project helper selects `/opt/homebrew/var/postgresql@16` because its `base/16388` directory exists. It is the JOB cluster (database `job`, OID 16388), separate from `postgres-debug-data`; it runs on port 5434 to avoid the active sample cluster on 5433.
- WP1 complete: analyzed all 21 public tables and exported catalog stats for the 9 relations used by the three queries plus 18 planner settings to `data/stats/`.
- WP2 complete: captured PostgreSQL JSON EXPLAIN ANALYZE output for all 3 queries to `data/plans/`; `data/results/` contains the root summary and 36 node estimates.

## Next three actions

1. Point Calcite at the JOB database on port 5434 and capture Calcite plans for all three queries.
2. Implement PostgreSQL and Calcite generated/retained instrumentation with shared JSONL outputs.
3. Complete cross-engine row-estimate comparison, pruning summary, UI, and report notes from captured artifacts.

See [[06_PROBLEMS]] and [[05_RUNBOOK]] before attempting database operations. See [[04_EXPERIMENTS]] for command outputs.
