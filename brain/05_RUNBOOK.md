# Runbook

## Local PostgreSQL debug setup

Repository helper: `./pg-debug-setup.sh {status|start|connect|stop}`. It targets the local debug installation under `postgres-debug-install`, the data directory under `postgres-debug-data` (unless a Homebrew cluster containing a specific OID is detected), and port 5433. The helper's `start` mode enables extensive debug logging. Check `status` and `pg_isready` before starting; the current environment has an ambiguous pre-existing process and shared-memory state (see [[06_PROBLEMS]]).

Observed connection used for read-only reconnaissance:

```sh
postgres-debug-install/bin/psql -h localhost -p 5433 -U ayushpatel -d postgres
```

The `postgres` database is not currently the JOB database; it contains `actors`, `courses`, `movies`, `roles`, and `students`. Do not run `ANALYZE` or benchmark queries against it as if it were JOB.

## JOB workload

Canonical SQL files: `queries/job/1a.sql`, `queries/job/2a.sql`, `queries/job/3a.sql`. Once the benchmark schema is available, verify table ownership/schema and access first. The current Calcite model `src/main/resources/model.json` points at `jdbc:postgresql://localhost:5433/postgres`, user `ayushpatel`, schema `public`, with an empty password; update only after the actual JOB database connection details are confirmed.

## Planned commands (not yet runnable)

```sh
# after confirming JOB data and database name:
psql -h localhost -p 5433 -U ayushpatel -d <job_database> -v ON_ERROR_STOP=1 -c 'ANALYZE;'
psql -h localhost -p 5433 -U ayushpatel -d <job_database> -X -v ON_ERROR_STOP=1 \
  -c 'EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON) <query SQL>'
```

Capture outputs under `data/plans/pg_<query>.json`; do not substitute counts or estimates manually. Planned extraction and summarization scripts belong in `analysis/`.

## Calcite

Maven project uses Calcite 1.38.0, PostgreSQL JDBC 42.7.5, and Java release 21 in `pom.xml`. IDE configuration present is VS Code and `.clangd`; no CLion project/configuration was found at reconnaissance time. Open the project root in CLion and import `pom.xml` as a Maven project. Existing entry points are `org.example.Main`, `NoHep`, and `NoHepNoJdbc`; these are exploratory examples, not yet instrumented benchmark runners.
