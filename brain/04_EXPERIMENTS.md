# Experiments

## E-001 — Repository and environment reconnaissance

- Hypothesis: The repository may already contain the PostgreSQL debug environment and Calcite setup, but its JOB data availability is unknown.
- Setup: Read `README.md`, `pg-debug-setup.sh`, `pom.xml`, Java examples, `src/main/resources/model.json`, and PostgreSQL server log; inspect Git status and PostgreSQL port 5433.
- Commands: `./pg-debug-setup.sh status`; read-only `psql` catalog queries on `localhost:5433`.
- Result: PostgreSQL 16.15, data directory `/Users/ayushpatel/Desktop/Adbms/postgres-debug-data`, port 5433. The accessible `postgres` database contains only five public tables: `actors`, `courses`, `movies`, `roles`, `students`. Databases listed: `postgres`, `template1`. No JOB database or JOB relation names were found.
- Planner settings observed: `seq_page_cost=1`, `random_page_cost=4`, `cpu_tuple_cost=0.01`, `cpu_index_tuple_cost=0.005`, `cpu_operator_cost=0.0025`, `effective_cache_size=524288`, `work_mem=4096`, `join_collapse_limit=8`, `from_collapse_limit=8`, `geqo_threshold=12`.
- Interpretation: WP0 cannot reach its done condition (`psql` executes JOB query 1a and EXPLAIN works). Existing Calcite model references `postgres` and `public`, which do not currently provide JOB relations.
- Safety note: `pg_ctl status` initially said no server was running, but an attempt to start the cluster failed due to a pre-existing shared-memory block; lsof showed PID 45574 listening on 5433. The process was not terminated. A read-only SQL connection succeeded after approved access. During the session, PostgreSQL updated tracked system/cache files and `postgres-job.log` grew due to debug logging. These files are preserved and excluded from this work's commit.

## E-002 — JOB query selection

- Hypothesis: Canonical queries 1a, 2a, 3a provide a small initial workload appropriate for Phase 1.
- Setup: Chose three queries suggested by `agent.md`; read their SQL from the canonical JOB query repository.
- Result: Query 1a joins `company_type`, `info_type`, `movie_companies`, `movie_info_idx`, `title` (5 tables); 2a joins `company_name`, `keyword`, `movie_companies`, `movie_keyword`, `title` (5); 3a joins `keyword`, `movie_info`, `movie_keyword`, `title` (4). SQL files are under `queries/job/`.
- Interpretation: Query inputs are ready, but execution awaits the JOB schema/data.
- Sources: [1a.sql](https://github.com/gregrahn/join-order-benchmark/blob/master/1a.sql), [2a.sql](https://github.com/gregrahn/join-order-benchmark/blob/master/2a.sql), [3a.sql](https://github.com/gregrahn/join-order-benchmark/blob/master/3a.sql).

## E-003 — Recheck the helper-selected cluster

- Hypothesis: The Homebrew cluster selected by the helper's `base/16388` marker may contain the JOB database that was not present in `postgres-debug-data`.
- Setup: Read the latest session/audit notes, ran the corrected helper's `status`, inspected `pg_controldata` for `/opt/homebrew/var/postgresql@16`, checked port 5433, and read the process command line.
- Result: Candidate cluster initially reported `shut down`; the current 5433 listener is PID 45574 and belongs to `/Users/ayushpatel/Desktop/Adbms/postgres-debug-data`. Starting candidate via helper at 5433 failed with address-in-use; PID 65891 exited. Added `PGPORT` override. The helper background start on 5434 reported ready but did not persist with the command session. Starting the candidate with `pg_ctl` on 5434 succeeded. Catalog output showed PostgreSQL 16.15, databases `template1`, `postgres`, and `job` (OID 16388). The `job` database has all 21 expected public IMDb tables; it initially exposed 108 analyzed columns.
- Interpretation: The previous blocker was resolved by selecting the second, pre-existing cluster and separating ports. Keep sample cluster on 5433; JOB cluster uses 5434.

## E-004 — JOB statistics and planner settings

- Hypothesis: After ANALYZE, PostgreSQL catalog statistics and cost parameters can be exported for every relation used by the selected queries.
- Setup: Connected as `ayushpatel` to `job` on port 5434 and ran `ANALYZE;`. Catalog timestamps in `pg_stat_all_tables.last_analyze` show all 21 public relations analyzed between `2026-11-11 03:07:03.870396+05:30` and `2026-11-11 03:07:14.616275+05:30`. Ran `analysis/extract_pg_stats.py`.
- Command: `python3 analysis/extract_pg_stats.py --host localhost --port 5434 --user ayushpatel --database job --psql postgres-debug-install/bin/psql`
- Result: `wrote data/stats/pg_stats.json (9 relations)` and `wrote data/stats/pg_cost_params.json (18 settings)`. For example, `title` is 2,528,764 tuples/36,008 pages, `movie_info` 14,850,677/161,648, and `movie_keyword` 4,523,930/24,480. Cost settings include `seq_page_cost=1`, `random_page_cost=4`, `cpu_tuple_cost=0.01`, `cpu_index_tuple_cost=0.005`, `cpu_operator_cost=0.0025`, `work_mem=4096`, `effective_cache_size=524288`; join-collapse limits are 8 and GEQO threshold is 12.
- Interpretation: PostgreSQL-side statistics are ready for Calcite alignment. These settings do not by themselves establish a matching Calcite cost model.

## E-005 — PostgreSQL baseline plans

- Hypothesis: Queries 1a/2a/3a can be captured using standard DP join enumeration by disabling GEQO for each run.
- Setup: `analysis/capture_pg_plans.py` runs each SQL file with `geqo=off`, `join_collapse_limit=8`, and JSON EXPLAIN ANALYZE including buffers and verbose output.
- Command: `python3 analysis/capture_pg_plans.py --host localhost --port 5434 --user ayushpatel --database job --psql postgres-debug-install/bin/psql`
- Result: 1a Aggregate cost 19,537.11, 250.469 ms; 2a Aggregate cost 3,929.75, 2,376.607 ms; 3a Aggregate cost 74,402.07, 1,181.914 ms. Plans are saved in `data/plans/pg_{1a,2a,3a}.json`. `analysis/summarize_plans.py` wrote 3 root rows and 36 node estimates into `data/results/`.
- Interpretation: PG baseline plans and estimated/actual node rows now exist. They do not yet support cross-engine or pruning conclusions.

## E-006 — Logging task Step 1 reconnaissance

- Hypothesis: The previously identified JOB cluster and generated artifacts still exist and can reproduce the first query.
- Setup: Read `agent.md`, current brain index/state/latest session, inspected repository files, checked candidate server status, started `/opt/homebrew/var/postgresql@16` on port 5434 with `pg_ctl`, and connected as `ayushpatel` to `job`.
- Output: `SELECT version(), current_database(), current_user` returned PostgreSQL 16.15, `job`, `ayushpatel`; catalog query returned 21 public tables. `psql -f queries/job/1a.sql` returned one aggregate row: `(A Warner Bros.-First National Picture) (presents) | A Clockwork Orange | 1934`. `analysis/capture_pg_plans.py ... 1a` wrote `data/plans/pg_1a.json` with root `Aggregate`, cost `19537.11`, rows `1`, execution `113.97 ms`.
- Inventory: PG plan/stat/result artifacts cover the three selected queries. Calcite plan and JSONL exist only for 1a. Existing Calcite events have `ts` and omit `seq`, `join_order`, `startup_cost`, and `dominated_by`; base `JdbcTableScan` nodes show 100-row estimates. No `docs/log_schema.md`, PG JSONL, `analysis/summarize.py`, or `ui/app.py` exists.
- Interpretation: Step 1 is complete and the database blocker is resolved. The remaining work starts with the requested schema; existing Calcite logging and estimates need correction before comparison.
