# Problems and blockers

## P-001 — JOB data is in a separate cluster (resolved for recon)

- First observed: 2026-11-10
- Evidence: `pg_database` listed only `postgres` and `template1`; `pg_tables` in `postgres` listed `actors`, `courses`, `movies`, `roles`, `students`.
- Impact: The first inspection of the debug cluster on port 5433 missed the separate Homebrew JOB cluster.
- Resolution: Found database `job` (OID 16388) at `/opt/homebrew/var/postgresql@16`, verified 21 public tables and a successful query 1a on port 5434. Keep the sample database on 5433.

## P-006 — Requested root plan filename is absent

- First observed: 2026-11-15
- Evidence: `AGENT_PLAN.md` is absent; `agent.md` exists and contains the full project plan.
- Current handling: Read `agent.md` as the repository's plan. Confirm the naming with the user if `AGENT_PLAN.md` is expected as a distinct file.

## P-002 — PostgreSQL process/shared-memory state is ambiguous

- First observed: 2026-11-10
- Evidence: helper reported `pg_ctl: no server running`; attempting `pg_ctl start` reported a pre-existing shared-memory block; lsof showed PID 45574 listening on TCP 5433, while the initial sandbox connection was denied. A read-only connection later succeeded with approved local access.
- Impact: Do not restart/stop/kill the server or remove shared memory until its owner and data-directory relationship are confirmed.
- Current handling: No process termination or manual data-file edits performed. SQL was read-only, but the debug server automatically wrote log output and tracked system/cache files changed during the session; preserve these changes. They are not staged as project deliverables.

## P-003 — Existing Calcite model targets non-JOB relations

- First observed: 2026-11-10
- Evidence: `src/main/resources/model.json` now uses `jdbc:postgresql://localhost:5434/job`, schema `public`, user `ayushpatel`.
- Status: Connection routing is resolved. Calcite base scan estimates still show the default 100 rows; PG stats have not been loaded into Calcite.

## P-004 — No prior project brain notes

- First observed: 2026-11-10
- Evidence: no `brain/` directory existed at start.
- Impact: No prior experiments or team decisions could be recovered from the required notebook.
- Current handling: Created notes based only on observed repository/environment evidence; unknowns are labeled as such.

## P-005 — Two PostgreSQL clusters and port conflict

- First observed: 2026-11-11
- Evidence: the helper selects `/opt/homebrew/var/postgresql@16` because `base/16388` exists; this cluster may be stopped between sessions. PID 45574 on port 5433 belongs to `postgres-debug-data`. Starting JOB on 5433 fails because the port is in use.
- Impact: JOB connection requires starting the candidate cluster on port 5434.
- Current handling: Verified `job` and its 21 public tables on port 5434. Preserve the sample cluster and use the documented `pg_ctl` start command when JOB is stopped.

## P-007 — Requested root plan filename is absent

- First observed: 2026-11-15
- Evidence: root `AGENT_PLAN.md` is absent; `agent.md` exists and contains the project plan.
- Impact: The requested exact filename cannot be read as given.
- Current handling: Read `agent.md` without renaming or replacing it.
