# Current state

Updated: 2026-11-15

## Step 1 — Recon (complete)

- The root `agent.md` contains the project plan. It was copied byte-for-byte to `AGENT_PLAN.md` as requested; both now match.
- Repo includes PostgreSQL 16.15 source (`postgres-src/`), an installed debug build (`postgres-debug-install/`), helper (`pg-debug-setup.sh`), Maven/Calcite 1.38.0 at repo root (`pom.xml`, `src/main/java/`), `.devcontainer/`, `.vscode/`, and `.idea/` project metadata. No CLion-specific configuration was identified.
- JOB database connection: host `localhost`, port `5434`, user `ayushpatel`, database `job`; data directory `/opt/homebrew/var/postgresql@16`. Verified PostgreSQL 16.15 and 21 public IMDb tables. The cluster was rebuilt/restarted for Step 3 on port 5434; the unrelated sample cluster remains on port 5433.
- JOB queries selected: `queries/job/1a.sql` (5 tables), `2a.sql` (5 tables), `3a.sql` (4 tables). Query 1a executed successfully and returned one aggregate row; `analysis/capture_pg_plans.py ... 1a` produced a JSON EXPLAIN ANALYZE plan (root Aggregate; estimated total cost 19,537.11; execution 113.97 ms).
- Existing scripts at reconnaissance: `analysis/extract_pg_stats.py`, `analysis/capture_pg_plans.py`, `analysis/summarize_plans.py`. At that time data included PG stats/cost JSON and plans for 1a/2a/3a; only Calcite 1a plan/log. Steps 3–4 replaced/refreshed logs and plans for all three queries.
- Step 1 establishes that PG stats/plans exist. It does not establish logging-task completion: no `docs/log_schema.md`, no PG JSONL, no Calcite 2a/3a JSONL/plans, no `analysis/summarize.py`, and no `ui/app.py`.
- Calcite's preliminary 1a JSONL used `ts` and lacked required shared fields; Step 4 replaced it with validated shared-schema logs. The preliminary plan used default 100-row base scans; Step 4 now matches PG base row counts, while filter selectivity remains approximate.
- Current branch: `phase1-logging`.

## Step 2 — Shared schema (complete)

- Copied `agent.md` byte-for-byte to root `AGENT_PLAN.md` as requested.
- Added `docs/log_schema.md` with the user-specified 14 top-level fields, event/reason enums, null handling, and distinct PG/Calcite generated/retained/pruned definitions.
- Added `analysis/validate_log.py`; it checks exact top-level fields/types/enums, JSON validity, monotonic per-file sequence, and engine/query consistency.
- Validator smoke record passed. The preliminary Calcite `1a` trace correctly failed (2,015 records, 8,060 validation errors); Step 4 replaced it and validated all three Calcite logs.

## Step 3 — PostgreSQL logging (complete)

- Before any source changes, inspected the nested edits and saved them unchanged as `pg/existing_changes.patch` (77 lines). The only pre-existing edits are tooling changes to `.clangd` and `compile_commands.json`; details are in [[sessions/2026-11-15_02]].
- Added a default-off `pg_prune_log` SUSET GUC and GUC-gated JSONL logging in `add_path()`, `add_path_precheck()`, `join_search_one_level()`, and `make_join_rel()`. Events include relation aliases, path/operator, join order, pathkeys, costs, rows, rejection/removal reason, dominator ID, and base row count in `extra`.
- Built and installed PostgreSQL 16.15 to `postgres-debug-install/`, restarted the JOB cluster on port 5434, and ran 1a/2a/3a with `geqo=off`, `join_collapse_limit=20`, `from_collapse_limit=20`. These settings appear in each JSONL RunHeader.
- Current outputs: `data/logs/pg_1a.jsonl` (3,852 records), `pg_2a.jsonl` (3,883), `pg_3a.jsonl` (1,832), and fresh `data/plans/pg_<query>.json` from `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`.
- All three PG JSONL files pass `analysis/validate_log.py`. For levels 1..N, generated >= retained; retained is replayed from accepted path IDs minus paths removed later. At top level each query has one final pathlist snapshot and one chosen path; its join order matches the join subtree in EXPLAIN.
- Exact nested source changes that predated this work remain preserved in `pg/existing_changes.patch`; the instrument-only change is `pg/pruning_instrumentation.patch`.

## Step 4 — Calcite stats and logging (partial; logs complete)

- Added `StatsJdbcSchemaFactory` and changed the model to load PG `reltuples` from `data/stats/pg_stats.json`. Calcite base scan estimates in chosen log nodes match the PG base row estimates for all 14 query-table appearances.
- Calcite listener logs use the shared JSONL fields and record `relEquivalenceFound`, rule attempts/productions, discards, and chosen nodes. Join reorder uses `JOIN_TO_MULTI_JOIN` + `MULTI_JOIN_OPTIMIZE`; mode is Volcano bottom-up. Each query has a text chosen plan plus memo dump in `data/plans/calcite_<query>.txt`.
- `data/logs/calcite_{1a,2a,3a}.jsonl` all pass the validator. Generated / chosen / pruned counts differ in meaning from PG; chosen is the Calcite retained count, and currently there are no `relDiscarded` events.
- `data/results/estimates_alignment.csv` is produced only from PG and Calcite JSONL logs (22 rows). All base estimates align; 7 filtered rows exceed 10% difference. Current Calcite implementation retains column statistics in its wrapper but does not apply PostgreSQL eqsel/eqjoinsel/MCV/histogram selectivity to planner estimates; see [[06_PROBLEMS]] and [docs/calcite_stats.md](../docs/calcite_stats.md).

## Completion audit

| Phase 1 requirement | Status | Evidence / blocker |
|---|---|---|
| JOB queries run on PostgreSQL and Calcite | Complete | Fresh plans, logs, and Calcite memo dumps exist for 1a/2a/3a. |
| Aligned statistics and row estimates | Partial | Base row counts align; filtered selectivity is still Calcite heuristic rather than PostgreSQL eqsel/eqjoinsel/histogram behavior. |
| PostgreSQL and Calcite plans | Complete | EXPLAIN JSON and Calcite plan/memo outputs exist for 1a/2a/3a. |
| Generated/retained/pruned counts | Complete with definition limits | Shared-schema logs exist; Calcite retained=chosen, and pruned counts are currently zero. |
| Step 5 analysis | Ready to start | Shared-schema logs and the log-only estimate alignment artifact are available; requested summary CSVs remain to be generated. |
| UI | Not started | No `ui/app.py`; implementation is explicitly out of scope for this turn. |

## Historical baseline

- The original inspection used branch `phase1-recon`; this task is now on the requested `phase1-logging` branch.
- The sample cluster on port 5433 and its pre-existing debug/data modifications are preserved. The JOB cluster is distinct and uses port 5434.
- Existing generated data changes, nested tooling edits, and screenshot remain unstaged and preserved.

## Next three actions

1. Implement Step 5 summary CSVs by reading only `data/logs/*.jsonl`.
2. Implement the Streamlit UI from artifacts in `data/` only.
3. If continuing statistics work, add a Calcite metadata provider for PG column selectivity and regenerate the logs/alignment.

See [[06_PROBLEMS]] and [[05_RUNBOOK]] before attempting database operations. See [[04_EXPERIMENTS]] for command outputs.
