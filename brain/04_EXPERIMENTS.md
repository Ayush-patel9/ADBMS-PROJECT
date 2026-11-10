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
