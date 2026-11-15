# Report notes

## Current report status

Steps 2 and 3 are complete. Step 4 produced shared-schema Calcite logs, plans/memo dumps, and a JSONL-only estimate alignment artifact. Calcite base row counts align with PG `reltuples`; per-column selectivity remains heuristic and must be disclosed. Step 5 analysis and the Streamlit UI remain pending.

The original PostgreSQL cluster on port 5433 contains unrelated sample relations. The JOB cluster at `/opt/homebrew/var/postgresql@16` is run separately on port 5434. Pre-existing nested PostgreSQL tooling changes are preserved in `pg/existing_changes.patch`.

## Steps 2–4 results (2026-11-15)

The 14-field schema is frozen in `docs/log_schema.md`. PG logs, Calcite logs, and the log-only row alignment CSV are validated. PG server settings for all 3 runs: `pg_prune_log=on`, `geqo=off`, `join_collapse_limit=20`, `from_collapse_limit=20`.

### PostgreSQL DP levels

Retained means accepted paths replayed by ID with later removals subtracted. Pruned includes precheck rejects, add_path rejects, and previously retained paths later removed.

| Query | Level | Generated | Retained | Pruned |
|---|---:|---:|---:|---:|
| 1a | 1 | 40 | 25 | 15 |
| 1a | 2 | 206 | 21 | 185 |
| 1a | 3 | 423 | 14 | 409 |
| 1a | 4 | 326 | 6 | 320 |
| 1a | 5 | 117 | 4 | 113 |
| 2a | 1 | 42 | 22 | 20 |
| 2a | 2 | 166 | 18 | 148 |
| 2a | 3 | 369 | 20 | 349 |
| 2a | 4 | 436 | 7 | 429 |
| 2a | 5 | 141 | 4 | 137 |
| 3a | 1 | 32 | 19 | 13 |
| 3a | 2 | 145 | 15 | 130 |
| 3a | 3 | 260 | 6 | 254 |
| 3a | 4 | 111 | 4 | 107 |

Each final join pathlist snapshot contains one path; its join order matches the join subtree in the EXPLAIN plan. The level-5 retained figure also includes upper-relation candidates logged by `add_path()` (such as aggregate/gather paths), so the snapshot is the direct final-join-path check.

### Calcite counts

Calcite's generated count is `relEquivalenceFound`; retained is `relChosen`; pruned is `relDiscarded` (zero in these runs). Attempts/productions are separate `rule_fired` phases.

| Query | Generated | Retained/chosen | Pruned/discarded | Rule attempted | Rule produced |
|---|---:|---:|---:|---:|---:|
| 1a | 1,274 | 20 | 0 | 1,682 | 1,502 |
| 2a | 662 | 22 | 0 | 608 | 470 |
| 3a | 1,531 | 17 | 0 | 2,113 | 1,834 |

### Estimates

`data/results/estimates_alignment.csv` contains 22 rows and is generated from JSONL files only. All 14 base scan estimates align exactly. The seven filtered pairs over 10% are:

| Query | Alias | PG rows | Calcite rows | Difference |
|---|---|---:|---:|---:|
| 1a | it | 1 | 16.95 | 1,595% |
| 1a | mc | 13,010 | 163,070.5625 | 1,153.4248% |
| 2a | cn | 9,768 | 35,249.55 | 260.8676% |
| 2a | k | 1 | 20,125.5 | 2,012,450% |
| 3a | k | 1,355 | 33,542.5 | 2,375.4613% |
| 3a | mi | 137,538 | 3,712,669.25 | 2,599.3771% |
| 3a | t | 1,018,704 | 1,264,382 | 24.1167% |

The reason is visible in the implementation: Calcite row counts use PG reltuples, while current filter estimates use Calcite defaults. The wrapper loads column statistics, but it does not implement PostgreSQL `eqsel`, `eqjoinsel`, MCV, or histogram selectivity. This is the outstanding Step 4 limitation; read `docs/calcite_stats.md` before interpreting filtered rows.

### Step 5 handoff

`analysis/summarize.py` should read only `data/logs/*.jsonl`, use path-ID replay for PostgreSQL retained counts, count Calcite `chosen` as retained, and group Calcite `rule_fired` by rule/phase. It should compare chosen join orders/operators/cost/rows from the logs and use `data/results/estimates_alignment.csv` only as a checked artifact regenerated from those logs. The event units differ by engine; display each definition. Step 5 and the Streamlit UI were not started in this task.

## References

- [Canonical JOB query repository](https://github.com/gregrahn/join-order-benchmark)
- [Apache Calcite documentation](https://calcite.apache.org/docs/)
- [pg_lab](https://github.com/Optimizer-Playground/pg_lab)
