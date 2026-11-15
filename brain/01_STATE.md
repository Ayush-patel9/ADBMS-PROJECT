# Current state

Updated: 2026-11-15

## Step 1 — Recon (complete)

- The requested root file `AGENT_PLAN.md` is absent. Read the existing root `agent.md`, whose contents carry the project plan and rules.
- Repo includes PostgreSQL 16.15 source (`postgres-src/`), an installed debug build (`postgres-debug-install/`), helper (`pg-debug-setup.sh`), Maven/Calcite 1.38.0 at repo root (`pom.xml`, `src/main/java/`), `.devcontainer/`, `.vscode/`, and `.idea/` project metadata. No CLion-specific configuration was identified.
- JOB database connection: host `localhost`, port `5434`, user `ayushpatel`, database `job`; candidate data directory `/opt/homebrew/var/postgresql@16`. Verified PostgreSQL 16.15 and 21 public IMDb tables. The candidate server was stopped at the end of recon; start it with `pg_ctl` on port 5434 before use. The unrelated sample cluster is on port 5433.
- JOB queries selected: `queries/job/1a.sql` (5 tables), `2a.sql` (5 tables), `3a.sql` (4 tables). Query 1a executed successfully and returned one aggregate row; `analysis/capture_pg_plans.py ... 1a` produced a JSON EXPLAIN ANALYZE plan (root Aggregate; estimated total cost 19,537.11; execution 113.97 ms).
- Existing scripts: `analysis/extract_pg_stats.py`, `analysis/capture_pg_plans.py`, `analysis/summarize_plans.py`. Existing data: PG stats/cost JSON; PG plans 1a/2a/3a; PG plan summary and node estimates; Calcite plan/log only for 1a.
- Step 1 establishes that PG stats/plans exist. It does not establish logging-task completion: no `docs/log_schema.md`, no PG JSONL, no Calcite 2a/3a JSONL/plans, no `analysis/summarize.py`, and no `ui/app.py`.
- Calcite's existing 1a JSONL uses `ts` and lacks required shared fields `seq`, `join_order`, `startup_cost`, and `dominated_by`; its plan currently estimates base JDBC scans at the default 100 rows rather than loaded PG row counts.
- Current branch: `phase1-logging`.

## Completion audit

| Phase 1 requirement | Status | Evidence / blocker |
|---|---|---|
| JOB queries run on PostgreSQL and Calcite | In progress | PostgreSQL query plans exist for 1a/2a/3a; Calcite planning artifacts exist only for 1a. |
| Aligned statistics and row estimates | Not started | PG stats are exported; Calcite currently uses 100-row base scan estimates, not the PG counts. |
| PostgreSQL and Calcite plans | In progress | PG plans exist for all three queries; Calcite plan exists only for 1a. |
| Generated/retained/pruned counts | Not started | Only Calcite 1a events exist, and they do not match the requested shared schema; no PG event logs. |
| Side-by-side comparison | Not started | Needs aligned Calcite stats/plans and structured logs. |
| Basic UI and report | Not started | No `ui/app.py`; report notes exist but not a completed results report. |

## Done

- Read the full project instructions in [`agent.md`](../agent.md) and inspected the repository layout, PostgreSQL helper script, Calcite Maven project, and model configuration.
- Created working branch `phase1-recon` as required by `agent.md`.
- Confirmed PostgreSQL 16.15 and planner settings on the JOB cluster at port 5434: `seq_page_cost=1`, `random_page_cost=4`, `cpu_tuple_cost=0.01`, `cpu_index_tuple_cost=0.005`, `cpu_operator_cost=0.0025`, `effective_cache_size=524288`, `work_mem=4096`, `join_collapse_limit=8`, `from_collapse_limit=8`, `geqo_threshold=12` (GEQO disabled per baseline query).
- Added canonical JOB queries 1a, 2a, and 3a under `queries/job/`.
- Created the required `brain/` note structure.

## In progress / blocked

- The JOB cluster is under `/opt/homebrew/var/postgresql@16`; it was started on port 5434 for verification and is currently inactive. The original sample cluster remains on 5433. Calcite's `model.json` points to `job` on port 5434.
- The PostgreSQL data directory reports an existing shared-memory block while a process owns port 5433. Do not kill that process or remove shared memory. Catalog queries were read-only at SQL level, but the debug server wrote log output and PostgreSQL system/cache files changed during the session; preserve those changes.
- No `brain/` existed at session start, so there was no prior state/session to resume.
- Existing user changes are present in the nested `postgres-src` checkout (`.clangd` and `compile_commands.json`); preserve them.
- No optimizer event logs or pruning counts have been produced. Do not claim pruning results until they are generated from JOB data.
- The helper now defaults to the observed `postgres` database, accepts `ADBMS_ROOT`, `PGUSER`, and `PGDATABASE`, and reports an inactive cluster without aborting status output.
- The project helper selects `/opt/homebrew/var/postgresql@16` because its `base/16388` directory exists. It is the JOB cluster (database `job`, OID 16388), separate from `postgres-debug-data`; it runs on port 5434 to avoid the active sample cluster on 5433.
- PG stats were analyzed/exported for the 9 query relations plus 18 planner settings to `data/stats/`.
- PG JSON EXPLAIN ANALYZE plans exist for all 3 queries in `data/plans/`; `data/results/` has a PG root summary and 36 node estimates.

## Next three actions

1. Define and freeze the user-provided shared JSONL schema in `docs/log_schema.md`.
2. Instrument PostgreSQL `add_path`/`add_path_precheck` and Calcite listeners to emit that schema per query.
3. Load PG row/column stats into Calcite, capture all three plans/logs, then build analysis and UI strictly from those files.

See [[06_PROBLEMS]] and [[05_RUNBOOK]] before attempting database operations. See [[04_EXPERIMENTS]] for command outputs.
