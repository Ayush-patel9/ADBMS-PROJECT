# Current state

Updated: 2026-11-10

## Done

- Read the full project instructions in [`agent.md`](../agent.md) and inspected the repository layout, PostgreSQL helper script, Calcite Maven project, and model configuration.
- Created working branch `phase1-recon` as required by `agent.md`.
- Confirmed PostgreSQL 16.15 and the following settings on the local port 5433 instance: `seq_page_cost=1`, `random_page_cost=4`, `cpu_tuple_cost=0.01`, `cpu_index_tuple_cost=0.005`, `cpu_operator_cost=0.0025`, `effective_cache_size=524288`, `work_mem=4096`, `join_collapse_limit=8`, `from_collapse_limit=8`, `geqo_threshold=12`.
- Added canonical JOB queries 1a, 2a, and 3a under `queries/job/`.
- Created the required `brain/` note structure.

## In progress / blocked

- WP0 database confirmation and execution is blocked: the cluster reachable on 5433 has only `actors`, `courses`, `movies`, `roles`, and `students` in `public`; there is no `job` database and no JOB table set. The root database configured in `src/main/resources/model.json` is also `postgres`, so Calcite currently points to that unrelated schema.
- The PostgreSQL data directory reports an existing shared-memory block while a process owns port 5433. Do not kill that process or remove shared memory. Catalog queries were read-only at SQL level, but the debug server wrote log output and PostgreSQL system/cache files changed during the session; preserve those changes.
- No `brain/` existed at session start, so there was no prior state/session to resume.
- Existing user changes are present in the nested `postgres-src` checkout (`.clangd` and `compile_commands.json`); preserve them.
- No plan, statistics, optimizer logs, or pruning counts have been produced. Do not claim optimizer results until they are generated from JOB data.

## Next three actions

1. Load or point to the JOB IMDb dataset on the existing local PostgreSQL service, and confirm its table schema and query privileges.
2. Update `src/main/resources/model.json` to the confirmed JOB database/schema/credentials, then run the three SQL queries and capture PostgreSQL JSON EXPLAIN outputs.
3. Implement and run statistics extraction and pruning instrumentation, recording generated artifacts and actual counts before drafting conclusions.

See [[06_PROBLEMS]] and [[05_RUNBOOK]] before attempting database operations. See [[04_EXPERIMENTS]] for command outputs.
