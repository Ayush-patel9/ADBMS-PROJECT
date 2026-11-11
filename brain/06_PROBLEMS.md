# Problems and blockers

## P-001 — JOB data is not present in the reachable database

- First observed: 2026-11-10
- Evidence: `pg_database` listed only `postgres` and `template1`; `pg_tables` in `postgres` listed `actors`, `courses`, `movies`, `roles`, `students`.
- Impact: Cannot execute query 1a or produce JOB stats/plans/logs until dataset/database is identified or loaded.
- Current handling: Added canonical query SQL and documented the mismatch. Do not treat the five-table database as JOB.
- Resolution needed: User/environment must provide or load the IMDb JOB schema and data.

## P-002 — PostgreSQL process/shared-memory state is ambiguous

- First observed: 2026-11-10
- Evidence: helper reported `pg_ctl: no server running`; attempting `pg_ctl start` reported a pre-existing shared-memory block; lsof showed PID 45574 listening on TCP 5433, while the initial sandbox connection was denied. A read-only connection later succeeded with approved local access.
- Impact: Do not restart/stop/kill the server or remove shared memory until its owner and data-directory relationship are confirmed.
- Current handling: No process termination or manual data-file edits performed. SQL was read-only, but the debug server automatically wrote log output and tracked system/cache files changed during the session; preserve these changes. They are not staged as project deliverables.

## P-003 — Existing Calcite model targets non-JOB relations

- First observed: 2026-11-10
- Evidence: `src/main/resources/model.json` uses database `postgres` and schema `public`; current public relations are unrelated sample tables.
- Impact: Current Java examples cannot run the canonical JOB queries without corrected model configuration and data availability.
- Resolution needed: Update connection configuration after the intended JOB database and credentials are known.

## P-004 — No prior project brain notes

- First observed: 2026-11-10
- Evidence: no `brain/` directory existed at start.
- Impact: No prior experiments or team decisions could be recovered from the required notebook.
- Current handling: Created notes based only on observed repository/environment evidence; unknowns are labeled as such.

## P-005 — Two PostgreSQL clusters and port conflict

- First observed: 2026-11-11
- Evidence: the helper selects `/opt/homebrew/var/postgresql@16` because `base/16388` exists; `pg_controldata` reports that cluster shut down. PID 45574 on port 5433 belongs to `/Users/ayushpatel/Desktop/Adbms/postgres-debug-data` and accepts a connection. Starting the candidate cluster on 5433 failed because the port is already in use.
- Impact: the candidate cluster must be inspected on a different port. It may contain JOB data, but this is not yet confirmed.
- Current handling: Preserve the active process and add `PGPORT` override; use port 5434 for candidate inspection.
