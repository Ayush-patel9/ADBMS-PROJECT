# Decisions

## D-001 — Use branch `phase1-recon`

- Date: 2026-11-10
- Decision: Keep this work on a dedicated `phase1-*` branch, beginning with `phase1-recon`.
- Why: Required by `agent.md`; separates this work from the original `main` branch.
- Alternatives: Work directly on `main` (rejected because the plan explicitly forbids it).

## D-002 — Preserve the existing PostgreSQL checkout and data directory

- Date: 2026-11-10
- Decision: Do not kill the server process on port 5433, remove shared memory, overwrite source changes, or reinitialize the cluster.
- Why: The process/data state is ambiguous and the nested checkout has user modifications. The required experiment can wait until the JOB database is identified.
- Alternatives: Restart or reinitialize immediately (rejected as destructive/ambiguous).

## D-003 — Start with canonical JOB queries 1a, 2a, and 3a

- Date: 2026-11-10
- Decision: Use the three small queries explicitly suggested by `agent.md` and sourced from the canonical JOB query repository.
- Why: They cover 4–5 relations and a mix of filters and join predicates while remaining suitable for a first pass.
- Alternatives: Reuse the existing custom `char_name/cast_info/title` query (rejected because it is not one of the named JOB queries and the current database does not have those relations).
- Source: [gregrahn/join-order-benchmark](https://github.com/gregrahn/join-order-benchmark).

## D-004 — No result claims without workload logs

- Date: 2026-11-10
- Decision: Do not report costs, runtimes, row-estimate alignment, or pruning counts until produced by the benchmark data and stored under `data/`.
- Why: Required by `agent.md` and the target database is not loaded.

## D-005 — Use a separate port for the candidate JOB cluster

- Date: 2026-11-11
- Decision: Preserve the active sample database on port 5433 and run the separate Homebrew cluster on port 5434 when inspecting it.
- Why: The active process on 5433 belongs to `postgres-debug-data`; the helper's candidate JOB cluster is `/opt/homebrew/var/postgresql@16`. Starting both on the configured default would fail with address-in-use. No existing process will be terminated.
- Implementation: Add `PGPORT` override to `pg-debug-setup.sh`; default remains 5433.

## D-006 — Use the requested work branch

- Date: 2026-11-15
- Decision: Continue on `phase1-logging`, created from the current repository tip.
- Why: The current task explicitly requires this branch. Existing generated data edits and the untracked screenshot were preserved.

## D-007 — Treat `agent.md` as the repository plan until clarified

- Date: 2026-11-15
- Decision: Since `AGENT_PLAN.md` is absent and `agent.md` contains the full plan, use `agent.md` for existing repo rules without renaming or replacing files.
- Why: This allows Step 1 to proceed while preserving the repository contents.

## D-006 — Use the requested work branch

- Date: 2026-11-15
- Decision: Continue this task on `phase1-logging`, created from the current repository tip.
- Why: The current task explicitly requires this branch. Existing generated data edits and the untracked screenshot were preserved during branch creation.

## D-007 — Treat `agent.md` as the repository plan until clarified

- Date: 2026-11-15
- Decision: Since `AGENT_PLAN.md` is absent and `agent.md` contains the full plan, use `agent.md` for existing repository rules while recording the filename mismatch.
- Why: This allows Step 1 reconnaissance to proceed without renaming or inventing a plan file.
