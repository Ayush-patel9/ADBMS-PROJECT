# Physical Plan Forcing Limits and Observations

When forcing Calcite's chosen physical plans onto PostgreSQL using `pg_lab` hints and comparing against PostgreSQL's native execution, several fundamental limitations apply:

## 1. Calcite Cost vs. PostgreSQL Cost Scales
Calcite and PostgreSQL cost models operate on completely different mathematical scales and cost units:
- **PostgreSQL**: Costs are measured in arbitrary units tied to disk I/O page fetches (`seq_page_cost = 1.0`, `random_page_cost = 4.0`) and CPU evaluation costs (`cpu_tuple_cost = 0.01`, `cpu_operator_cost = 0.0025`).
- **Calcite Default**: Uses a multi-dimensional tuple `{rows, cpu, io}` where CPU reflects abstract expression evaluations and IO is often 0.0 in memory/enumerable conventions.
- Even when Calcite employs a PostgreSQL-derived cost scalar (`PgCostMetadataProvider`), it does not model startup costs, work_mem spill thresholds, parallel query overhead, or cache hit/miss probabilities. Therefore, cost numbers from Calcite and PostgreSQL cannot be compared directly as cross-engine metrics.

## 2. Absence of Index Paths in Calcite
Calcite's JDBC adapter maps database relations to `JdbcTableScan`, which translates physically only to sequential scans (`SeqScan`).
- In contrast, PostgreSQL's optimizer relies heavily on B-Tree index scans (`Index Scan`), index-only scans (`Index Only Scan`), and bitmap index scans (`Bitmap Index Scan`) with selective index conditions.
- Forcing Calcite's plan onto PostgreSQL forces sequential scans across massive tables (e.g., `movie_companies` with 2.6M rows, `movie_info` with 14.8M rows), stripping PostgreSQL of its primary access path optimization.

## 3. Plan Reproduction and Hint Enforcement Limits
- **Engine Extension Requirements**: `pg_lab` requires custom optimizer hooks (`add_path_hook`, `join_search_hook`, etc.) compiled into a specialized PostgreSQL fork (`postgres-pglab`). In a standard PostgreSQL engine or an environment without the `pg_lab` shared library active, `/*=pg_lab= ... */` hint comments pass through as inert comments, causing PostgreSQL to execute its native plan.
- **Relational Operator Granularity**: Calcite uses explicit relational operators such as `EnumerableCalc` (fused projection and filtering) and `EnumerableSort` (explicit sort buffers feeding merge joins). PostgreSQL absorbs projections/filters into scan/join qualifiers and targetlists and does not provide standalone hints for these nodes.
- **Join Order Shenanigans**: While `JoinOrder` hints constrain the join tree hierarchy, subtle planner transformations (such as outer/inner swapping, subquery pull-up, and parameterized nested loop index paths) may diverge if hints are not fully rigid or supported.

## 4. Runtime Noise and Measurement Variance
- Wall-clock runtimes across repeated `EXPLAIN (ANALYZE, BUFFERS)` executions fluctuate due to operating system scheduling, memory bus contention, page cache state, and background worker initialization.
- Warm-cache benchmarks mitigate cold I/O reads by priming shared buffers, but minor variance persists (e.g. min vs. max spread across 5 runs). Median runtime over multiple warm runs provides a more reliable metric than single-run comparisons.
