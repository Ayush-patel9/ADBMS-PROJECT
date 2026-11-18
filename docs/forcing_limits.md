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
- **Engine Extension Requirements vs. GUC Fallback**:
  - `pg_lab` requires custom optimizer hooks (`add_path_hook`, `join_search_hook`, etc.) compiled into a specialized PostgreSQL fork (`postgres-pglab`). In our test environment, port 5434 runs our custom-instrumented PostgreSQL 16 engine (`pg_prune_log` patch), where standard `/*=pg_lab= ... */` hint comments pass through unparsed without extension hooks.
  - **Fallback Method Used**: To legitimately force plans without modifying the instrumented engine binary, queries were rewritten with explicit syntactic `JOIN ... ON` parentheses, executed under `SET join_collapse_limit = 1; SET from_collapse_limit = 1;`, and steered using optimizer GUCs (`SET enable_nestloop = off;`).
  - **Granularity Trade-off**: This fallback successfully forces exact join trees (including bushy trees like 1a: `(((it, mi_idx), (ct, mc)), t)`) and forces hash joins / sequential scans. However, GUCs operate query-wide rather than per join node: 2a achieves 100% exact match (`forced_ok=yes`), while 1a and 3a achieve `forced_ok=partial` because PG applies HashJoin to all joins rather than mixing HashJoin and MergeJoin as Calcite's Volcano plan did.
- **Relational Operator Granularity**: Calcite uses explicit relational operators such as `EnumerableCalc` (fused projection and filtering) and `EnumerableSort` (explicit sort buffers feeding merge joins). PostgreSQL absorbs projections/filters into scan/join qualifiers and targetlists and does not provide standalone hints for these nodes.
- **Join Order Shenanigans**: While `JoinOrder` hints constrain the join tree hierarchy, subtle planner transformations (such as outer/inner swapping, subquery pull-up, and parameterized nested loop index paths) may diverge if hints are not fully rigid or supported.

## 4. Empirical Cost and Runtime Observations
With the fallback forcing active, estimated costs and actual runtimes differ dramatically from native plans:
- **JOB 1a**: Native PG uses Nested Loop with Index Scans on `mc` and `t` (Cost: 19,537, Runtime: ~114 ms). Calcite's forced bushy plan with Hash Joins and Seq Scans jumps to Cost: 104,699 (5.4x) and Runtime: ~551 ms (4.8x slower).
- **JOB 2a**: Native PG uses 4 Nested Loops with Index Scans on `mc`, `cn`, and `t` (Cost: 3,929, Runtime: ~837 ms). Calcite's forced plan with 4 Hash Joins and full Seq Scans matches 100% (`forced_ok=yes`), but PG estimates cost at 141,072 (35.9x higher) and runtime rises to ~952 ms.
- **JOB 3a**: Native PG uses Nested Loops with Index Scans on `t` and `mi` (Cost: 74,383, Runtime: ~424 ms). Calcite's forced plan with Hash Joins and full Seq Scan on `movie_info` (14.8M rows) jumps to Cost: 391,297 (5.3x) and Runtime: ~2,143 ms (5.1x slower).

This empirically confirms that Calcite's preference for Hash Joins without index awareness produces substantially worse execution plans on PostgreSQL's storage engine.

## 5. Runtime Noise and Measurement Variance
- Wall-clock runtimes across repeated `EXPLAIN (ANALYZE, BUFFERS)` executions fluctuate due to operating system scheduling, memory bus contention, page cache state, and background worker initialization.
- Warm-cache benchmarks mitigate cold I/O reads by priming shared buffers, but minor variance persists (e.g. min vs. max spread across 5 runs). Median runtime over multiple warm runs provides a more reliable metric than single-run comparisons.
