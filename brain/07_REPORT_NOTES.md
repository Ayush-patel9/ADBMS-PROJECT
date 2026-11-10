# Report notes

## Draft: project status and experimental readiness

The repository contains a PostgreSQL 16.15 debug build/configuration and an Apache Calcite 1.38.0 Maven project. However, the PostgreSQL database reachable through the configured port 5433 is not currently the IMDb database used by JOB: it exposes only five unrelated public relations (`actors`, `courses`, `movies`, `roles`, `students`) and no database named `job`. Therefore no JOB plan, runtime, cardinality estimate, optimizer event count, or pruning ratio has been measured yet. The canonical SQL inputs for JOB queries 1a, 2a, and 3a have been staged in `queries/job/`; execution and the comparison remain pending availability of the correct data.

## Results table (fill only from captured data)

| Query | PG estimated cost | PG runtime | Calcite cost | PG generated / retained | Calcite generated / retained | Status |
|---|---:|---:|---:|---:|---:|---|
| 1a | pending | pending | pending | pending | pending | blocked: JOB data unavailable |
| 2a | pending | pending | pending | pending | pending | blocked: JOB data unavailable |
| 3a | pending | pending | pending | pending | pending | blocked: JOB data unavailable |

## Current limitations

- The JOB database is not loaded in the observed local cluster.
- No aligned Calcite statistics or cost model exists yet; current Calcite examples use the JDBC adapter.
- No pruning instrumentation or shared JSONL output has been implemented.
- PostgreSQL and Calcite event definitions differ; future comparisons must preserve the operational definitions in [[08_GLOSSARY]].
- Existing PostgreSQL process/shared-memory state needs to be resolved safely before any server lifecycle action.

## References

- [Canonical JOB query repository](https://github.com/gregrahn/join-order-benchmark)
- [Apache Calcite documentation](https://calcite.apache.org/docs/)
- [pg_lab](https://github.com/Optimizer-Playground/pg_lab)
