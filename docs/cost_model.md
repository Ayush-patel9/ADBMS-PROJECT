# PostgreSQL-derived cost model in Calcite

## Goal

Calcite now receives the same JOB rows from the same PostgreSQL database and the PostgreSQL row estimates already captured in the PG JSONL/EXPLAIN files. A custom `RelMdNonCumulativeCost` provider also reads `seq_page_cost`, `cpu_tuple_cost`, and `cpu_operator_cost` from `data/stats/pg_cost_params.json`, plus `relpages`/`reltuples` from `data/stats/pg_stats.json`. It returns one additive scalar in the CPU component with zero row and IO dimensions, so Volcano compares a single scalar rather than Calcite's default multi-dimensional heuristic.

Implemented self-cost formulas:

| Node | Self-cost |
|---|---|
| Table scan | `relpages * seq_page_cost + reltuples * cpu_tuple_cost` |
| Filter / Calc | `input_rows * cpu_operator_cost` |
| Hash join | `inner_rows * (cpu_tuple_cost + cpu_operator_cost) + outer_rows * cpu_operator_cost + output_rows * cpu_tuple_cost` |
| Merge join | `(outer_rows + inner_rows) * cpu_operator_cost + output_rows * cpu_tuple_cost`, assuming ordered inputs; explicit `Sort` nodes add sort cost |
| Nested-loop / logical join fallback | `outer_rows * inner_rows * cpu_operator_cost + output_rows * cpu_tuple_cost` |
| Project | `output_rows * cpu_tuple_cost` |
| Sort | `input_rows * log2(max(2,input_rows)) * cpu_operator_cost` |

Volcano adds the self-costs of children to compute cumulative cost. The runner installs this provider with the PG row-count provider, invalidates cluster metadata, and prints `PG_COST_PROVIDER_PROBE`. JSONL `cost` is cumulative cost; `extra.calciteCost.cpu` carries the PG scalar for provider-generated logs.

## Limits

This is a PG-derived shared cost/cardinality basis for common operators, not a byte-for-byte port of every PostgreSQL formula. PostgreSQL path costing also models startup and qual costs, parameterized/index paths, random page cost, cache effects, index correlation, parallel workers, hash batch/spill sizing, merge ordering, and enable flags. Calcite does not enumerate the same physical path alternatives. Do not call the two optimizers' full costs identical or interpret plan changes as pure pruning effects until the unsupported details are implemented and validated. Further parity needs matched physical operators and a plan-cost calibration table.

## Live request mode

The live FastAPI endpoint snapshots the selected PostgreSQL schema's `pg_class` row/page counts, all available `pg_stats` column fields, and cost GUCs for every request. The Calcite model reads that snapshot from a run-ID directory; the cost provider uses the fresh row/page counts and `seq_page_cost`, `cpu_tuple_cost`, and `cpu_operator_cost`. The row-count provider consumes only the current request's PG path log and EXPLAIN, keyed by the Calcite relation's alias set, and records a debug line confirming dispatch. That direct estimate injection is calibration, not a port of PostgreSQL's `eqsel`/`eqjoinsel`. Captured MCV/histogram/null/correlation fields document the shared source stats, but Calcite does not currently use them to independently recompute selectivity; the injected PG row estimates drive the represented scans and join sets. Missing keys fall through to Calcite metadata and produce logged `pg_rowcount_fallback` events.

The live model supports one PostgreSQL schema per request. Existing JOB and `adbms_sim` tests both use one schema. The API returns a clear unsupported-schema error for a query joining across schemas instead of silently applying an incomplete single-schema model.

The JOB stats and cost JSON were captured on 2026-11-16; the separate Faker schema stats were captured on 2026-11-18. Verify them against fresh PostgreSQL stats before a new experiment. The provider was exercised on both JOB query 1a and the five-table simulation. For JOB 1a, the PG plan cost was `19537.11` and Calcite's chosen PG-scalar cost was `209722.485`; Calcite's JDBC plan uses full scans where PG selected index scans, which this Calcite model does not implement. On the synthetic five-table query, PG cost was `25.57` and Calcite was `26.675` (4.32% higher), with the same left-deep join order and hash joins. The aggregate output estimate is now injected from EXPLAIN and matches at 50 rows. The two plans still place the `term` filter differently: PG applies it during the enrollment scan, while Calcite's chosen plan retains a Calc above the joins. So the synthetic cost is a useful common-operator check, not exact path parity. Existing six-query Phase 1 traces remain historical Calcite-native costs; new `_pgcost` and `enrollment_path` artifacts identify the provider run.
