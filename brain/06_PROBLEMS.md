# Problems and blockers

## P-001 — JOB data is in a separate cluster (resolved for recon)

- First observed: 2026-11-10
- Evidence: `pg_database` listed only `postgres` and `template1`; `pg_tables` in `postgres` listed `actors`, `courses`, `movies`, `roles`, `students`.
- Impact: The first inspection of the debug cluster on port 5433 missed the separate Homebrew JOB cluster.
- Resolution: Found database `job` (OID 16388) at `/opt/homebrew/var/postgresql@16`, verified 21 public tables and a successful query 1a on port 5434. Keep the sample database on 5433.

## P-006 — Requested root plan filename is absent

- First observed: 2026-11-15
- Evidence: `agent.md` is the original source plan; `AGENT_PLAN.md` was created and verified byte-identical with `cmp`.
- Status: Resolved per the user's filename instruction.

## P-002 — PostgreSQL process/shared-memory state is ambiguous

- First observed: 2026-11-10
- Evidence: helper reported `pg_ctl: no server running`; attempting `pg_ctl start` reported a pre-existing shared-memory block; lsof showed PID 45574 listening on TCP 5433, while the initial sandbox connection was denied. A read-only connection later succeeded with approved local access.
- Impact: The JOB cluster at port 5434 must be distinguished from the sample cluster at 5433.
- Current handling: Confirmed PID/server as `/opt/homebrew/var/postgresql@16`, then restarted it with the user-requested debug build on port 5434. The sample cluster on 5433 and all pre-existing generated PostgreSQL/debug changes were preserved.

## P-003 — Existing Calcite model targets non-JOB relations

- First observed: 2026-11-10
- Evidence: `src/main/resources/model.json` now uses `jdbc:postgresql://localhost:5434/job`, schema `public`, user `ayushpatel`.
- Status: Resolved for base-table row counts through `StatsJdbcSchemaFactory`; Calcite base estimates now match PG `reltuples`. Per-column statistics are parsed and held by the wrapper but are not used to reproduce PG selectivity.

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

## P-008 — Preliminary Calcite trace is incompatible with frozen schema

- First observed: 2026-11-15
- Evidence: `python3 analysis/validate_log.py data/logs/calcite_1a.jsonl` reported 8,060 errors across 2,015 lines; events use `ts`, lack required fields, and several reasons are outside the allowed enum.
- Impact: Existing Calcite log cannot be summarized as shared-schema data.
- Status: Resolved. Replaced Calcite JSONL for 1a/2a/3a and all three files pass the validator.

## P-009 — Calcite per-column selectivity is not PostgreSQL-equivalent

- First observed: 2026-11-15
- Evidence: `StatsJdbcSchemaFactory` passes PG `reltuples` to `Statistic` and loads `null_frac`, `n_distinct`, MCV values/frequencies, and histogram bounds into its table wrapper. Calcite's `Statistic` interface does not expose those values to its built-in filter/join selectivity calculations, and the current runner does not install a custom selectivity metadata provider.
- Impact: Calcite base estimates align exactly, but seven filtered scan pairs in `data/results/estimates_alignment.csv` exceed 10%. Do not claim PostgreSQL eqsel/eqjoinsel or histogram parity.
- Current handling: Keep the observed estimates and flags. Explain the approximation in `docs/calcite_stats.md`; Step 5 must display the CSV values from logs and keep engine differences explicit.

## P-010 — PG cardinality metadata injection is not active

- First observed: 2026-11-15
- Evidence: `PgEstimateMetadataProvider` was installed on the Calcite cluster before optimization, but Calcite logs still contain native heuristic filter/join row counts and no `pg_rowcount_fallback` records. The expected PG cardinalities did not appear in chosen plans.
- Impact: Step 4b target (all matching scan and join-set pairs within 10%) is not met; the generated alignment includes 15 over-10% known pairs and 28 alias sets with no Calcite counterpart.
- Current handling: Explicitly label the attempt ineffective in `docs/calcite_stats.md`; do not describe the output as calibrated.

## P-011 — Dashboard screenshot cannot be written in this session

- First observed: 2026-11-15
- Evidence: Browser screenshot visibly captured the running Streamlit page, but `screencapture -x report/figs/phase1-dashboard.png` returned `could not create image from display`; `report/figs/` is empty.
- Impact: UI verification is complete, requested saved PNG is absent.
- Current handling: Dashboard itself was verified in the browser; repeat screenshot capture on a host exposing a display capture device.
