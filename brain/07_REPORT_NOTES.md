# Report notes

## Draft: PostgreSQL baseline results

The repository contains a PostgreSQL 16.15 debug build and an Apache Calcite 1.38.0 Maven project. The original debug cluster on port 5433 contains five unrelated sample relations. A separate pre-existing cluster at `/opt/homebrew/var/postgresql@16` contains the IMDb JOB database and runs on port 5434 to avoid disturbing the sample cluster. After analyzing its 21 public relations, PostgreSQL plans were captured for queries 1a, 2a, and 3a with GEQO disabled.

## Results table (fill only from captured data)

| Query | PG estimated cost | PG runtime | Calcite cost | PG generated / retained | Calcite generated / retained | Status |
|---|---:|---:|---:|---:|---:|---|
| 1a | 19,537.11 | 250.469 ms | pending | pending | pending | PG baseline captured |
| 2a | 3,929.75 | 2,376.607 ms | pending | pending | pending | PG baseline captured |
| 3a | 74,402.07 | 1,181.914 ms | pending | pending | pending | PG baseline captured |

Plan outputs and node-level estimated/actual rows are in `data/plans/` and `data/results/`. For query 1a, an internal join estimated 5,089 rows vs 83 actual rows (q-error about 61.31). For query 2a, a nested-loop node estimated 7 rows vs 7,834 actual rows (q-error about 1,119.14). For query 3a, the `keyword` scan estimated 1,355 rows vs 30 actual rows (q-error about 45.17). The q-error convention is per-loop node rows, with zero-actual cases left blank; see `analysis/summarize_plans.py`.

## Current limitations

- Calcite is not yet pointed at the JOB cluster or instrumented.
- No aligned Calcite statistics or cost model exists yet; current Calcite examples use the JDBC adapter.
- No pruning instrumentation or shared JSONL output has been implemented.
- PostgreSQL and Calcite event definitions differ; future comparisons must preserve the operational definitions in [[08_GLOSSARY]].
- Existing PostgreSQL process/shared-memory state needs to be resolved safely before any server lifecycle action.

## References

- [Canonical JOB query repository](https://github.com/gregrahn/join-order-benchmark)
- [Apache Calcite documentation](https://calcite.apache.org/docs/)
- [pg_lab](https://github.com/Optimizer-Playground/pg_lab)
