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

## Step 4 — Calcite stats and logging (logging complete; selectivity partial)

- Added `StatsJdbcSchemaFactory` and changed the model to load PG `reltuples` from `data/stats/pg_stats.json`. Calcite base scan estimates in chosen log nodes match the PG base row estimates for all 14 query-table appearances.
- Calcite listener logs use the shared JSONL fields and record `relEquivalenceFound`, rule attempts/productions, discards, and chosen nodes. Join reorder uses `JOIN_TO_MULTI_JOIN` + `MULTI_JOIN_OPTIMIZE`; mode is Volcano bottom-up. Each query has a text chosen plan plus memo dump in `data/plans/calcite_<query>.txt`.
- `data/logs/calcite_{1a,2a,3a}.jsonl` all pass the validator. Generated / chosen / pruned counts differ in meaning from PG; chosen is the Calcite retained count, and currently there are no `relDiscarded` events.
- Step 4b now installs a custom `RelMdRowCount` provider before the default provider, unwraps `RelSubset` and `HepRelVertex`, and invalidates the cluster metadata query. A direct metadata probe and `PG_ROWCOUNT_PROVIDER_CALLED` debug print confirm dispatch. Every missing estimate use is logged as `pg_rowcount_fallback`.
- Step 4c adds duplicate-production and memo snapshot counters. The `relDiscarded` listener event remains classified `not_pruned`; it is not treated as evidence that Calcite pruned no candidates. Top-down runs were feasible; none emitted a `cost_bound` event.
- `analysis/estimates_alignment.py` uses PG JSONL plus chosen PG EXPLAIN join-node rows to disambiguate alias-set estimates. The refreshed alignment has 58 rows: 30 matched (14 base, 8 filtered, 8 join sets), all within 10%; 28 other PG join sets have no Calcite node match and remain unknown. Injection is calibration, not an `eqsel`/`eqjoinsel` port.

## Step 5 — Analysis (complete)

- `analysis/summarize.py` reads optimizer JSONL and writes `pruning_summary.csv`, `calcite_topdown_summary.csv`, `pg_per_level.csv`, `calcite_per_rule.csv`, `join_order_comparison.csv`, plus `pruning_findings.md`.
- Per-query PG/Calcite candidate counts and defined prune ratios are in `data/results/pruning_summary.csv`. Definitions differ by engine; Calcite retained means best-per-subset while PG retained means DP pathlist survivors.

## Step 6 — UI (implemented; screenshot file blocked)

- `ui/app.py` reads only files under `data/` and now presents six views: Overview, Plan trees, Search steps, Pruning, Estimates, and Raw logs. The presentation emphasizes chosen join sequences, per-set candidate evidence, engine-native cost trees, PG execution observations, and differences in pruning definitions.
- A clean Streamlit run returned HTTP 200. Streamlit AppTest rendered all six tabs without exceptions for 1a/2a/3a in both Calcite bottom-up and top-down modes. The server is available locally on port 8502 for this session.
- Screenshot capture from the browser was visible, but saving `report/figs/phase1-dashboard.png` was not possible: host `screencapture` returned “could not create image from display” and no screenshot file exists. This is recorded in [[06_PROBLEMS]].

## Completion audit

| Phase 1 requirement | Status | Evidence / blocker |
|---|---|---|
| JOB queries run on PostgreSQL and Calcite | Complete | Fresh plans, logs, and Calcite memo dumps exist for 1a/2a/3a. |
| Aligned statistics and row estimates | Partial | Injection dispatch works; all 30 matched pairs are within 10%, but 28 PG join sets have no Calcite node match. |
| PostgreSQL and Calcite plans | Complete | EXPLAIN JSON and Calcite plan/memo outputs exist for 1a/2a/3a. |
| Generated/retained/pruned counts | Complete with definition limits | Calcite duplicates and memo snapshots are recorded; PG and Calcite retention units differ. |
| Step 5 analysis | Complete | Four requested CSVs and per-query findings generated from logs. |
| UI | Implemented | Four tabs render from `data/`; screenshot PNG remains unavailable because no display capture device is exposed. |

## Historical baseline

- The original inspection used branch `phase1-recon`; this task is now on the requested `phase1-logging` branch.
- The sample cluster on port 5433 and its pre-existing debug/data modifications are preserved. The JOB cluster is distinct and uses port 5434.
- The inspected nested PostgreSQL instrumentation and its `.clangd`/`compile_commands.json` adjustments were committed inside `postgres-src` as `6685f7c0906`; the root submodule pointer update is tracked with the current phase commit.

## Next three actions

1. Capture each dashboard tab on a host with an available display screenshot surface.
2. Phase 2: extend to larger JOB queries and add pg_lab plan forcing.
3. Review report wording if the presentation audience needs a shorter version.

See [[06_PROBLEMS]] and [[05_RUNBOOK]] before attempting database operations. See [[04_EXPERIMENTS]] for command outputs.
