# Report notes

## Draft: PostgreSQL baseline results

Step 1 recon on 2026-11-15 verified the JOB database connection and reran query 1a successfully. The JOB cluster is separate from the sample cluster. Existing `data/stats/` and PostgreSQL plan summaries cover 1a/2a/3a; Calcite artifacts currently cover only 1a, and the Calcite event log does not use the requested shared schema. No optimizer-pruning conclusions are supported yet.

The repository contains a PostgreSQL 16.15 debug build and an Apache Calcite 1.38.0 Maven project. The original debug cluster on port 5433 contains five unrelated sample relations. A separate pre-existing cluster at `/opt/homebrew/var/postgresql@16` contains the IMDb JOB database and runs on port 5434 to avoid disturbing the sample cluster. After analyzing its 21 public relations, PostgreSQL plans were captured for queries 1a, 2a, and 3a with GEQO disabled.

## Results table (fill only from captured data)

| Query | PG estimated cost | PG runtime | Calcite cost | PG generated / retained | Calcite generated / retained | Status |
|---|---:|---:|---:|---:|---:|---|
| 1a | 19,537.11 | 113.97 ms | pending | pending | pending | PG baseline refreshed during Step 1 |
| 2a | 3,929.75 | 2,376.607 ms | pending | pending | pending | PG baseline captured |
| 3a | 74,402.07 | 1,181.914 ms | pending | pending | pending | PG baseline captured |

Plan outputs and node-level estimated/actual rows are in `data/plans/` and `data/results/`. For query 1a, an internal join estimated 5,089 rows vs 83 actual rows (q-error about 61.31). For query 2a, a nested-loop node estimated 7 rows vs 7,834 actual rows (q-error about 1,119.14). For query 3a, the `keyword` scan estimated 1,355 rows vs 30 actual rows (q-error about 45.17). The q-error convention is per-loop node rows, with zero-actual cases left blank; see `analysis/summarize_plans.py`.

## Current limitations

- Calcite's JDBC model points at JOB, but the base table scan estimates remain Calcite defaults rather than imported PG stats.
- The existing Calcite 1a JSONL is a preliminary listener trace with `ts`; it is not compliant with the requested shared `seq` schema.
- No PostgreSQL JSONL pruning instrumentation or shared-schema log outputs exist.
- No shared schema document, file-driven summarizer, or Streamlit UI exists.
- PostgreSQL and Calcite event definitions differ; future comparisons must preserve the operational definitions in [[08_GLOSSARY]].
- The JOB cluster may be inactive between work sessions; start it only on port 5434 so it does not conflict with the sample cluster on 5433.

## References

- [Canonical JOB query repository](https://github.com/gregrahn/join-order-benchmark)
- [Apache Calcite documentation](https://calcite.apache.org/docs/)
- [pg_lab](https://github.com/Optimizer-Playground/pg_lab)
