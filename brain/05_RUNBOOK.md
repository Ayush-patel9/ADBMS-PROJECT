# Runbook

## Local PostgreSQL debug setup

Repository helper: `./pg-debug-setup.sh {status|start|connect|stop}`. It targets the local debug installation under `postgres-debug-install`, the data directory under `postgres-debug-data` (unless a Homebrew cluster containing the JOB marker OID 16388 is detected), and port 5433 by default. `PGPORT` overrides the port. `ADBMS_ROOT`, `PGUSER`, and `PGDATABASE` may also override helper defaults. The sample cluster remains on 5433; the JOB cluster is `/opt/homebrew/var/postgresql@16` and runs on port 5434.

Observed connection used for read-only reconnaissance:

```sh
postgres-debug-install/bin/psql -h localhost -p 5433 -U ayushpatel -d postgres
```

The helper defaults to the local `postgres` database. The JOB database is `job` on port 5434. Connect with `PGPORT=5434 PGDATABASE=job ./pg-debug-setup.sh connect`.

## JOB workload

Canonical SQL files: `queries/job/1a.sql`, `queries/job/2a.sql`, `queries/job/3a.sql`. Once the benchmark schema is available, verify table ownership/schema and access first. The current Calcite model `src/main/resources/model.json` points at `jdbc:postgresql://localhost:5433/postgres`, user `ayushpatel`, schema `public`, with an empty password; update only after the actual JOB database connection details are confirmed.

## Captured PostgreSQL experiments

```sh
python3 analysis/extract_pg_stats.py --host localhost --port 5434 \
  --user ayushpatel --database job --psql postgres-debug-install/bin/psql
python3 analysis/capture_pg_plans.py --host localhost --port 5434 \
  --user ayushpatel --database job --psql postgres-debug-install/bin/psql
python3 analysis/summarize_plans.py
```

Outputs: `data/stats/pg_stats.json`, `data/stats/pg_cost_params.json`, `data/plans/pg_<query>.json`, `data/results/pg_plan_summary.csv`, and `data/results/pg_node_estimates.csv`. Do not substitute counts or estimates manually.

## Calcite

Maven project uses Calcite 1.38.0, PostgreSQL JDBC 42.7.5, and Java release 21 in `pom.xml`. IDE configuration present is VS Code and `.clangd`; no CLion project/configuration was found at reconnaissance time. Open the project root in CLion and import `pom.xml` as a Maven project. Existing entry points are `org.example.Main`, `NoHep`, and `NoHepNoJdbc`; these are exploratory examples, not yet instrumented benchmark runners.
