# Physical Plan Forcing Limits and Observations

## Live pg_lab benchmark

Use a separate [pg_lab server](https://github.com/Optimizer-Playground/pg_lab/blob/main/docs/installation.md) with the hint library preloaded. Load the same JOB tables and indexes as the optimizer demo. For Faker, load `data/simulation/seed_data.sql`. Analyze the loaded tables. Leave the instrumented planner server on port 5434.

Start FastAPI with a connection string for the benchmark database. If the API is already running, restart it with this setting.

```sh
ADBMS_PGLAB_DSN="host=127.0.0.1 port=5544 dbname=job user=$(id -un)" \
  .venv/bin/uvicorn backend.server:app --host 127.0.0.1 --port 8000
```

In Optimizer Studio, run a supported built-in query and open **Final optimizer summary → pg_lab plan forcing → Run pg_lab benchmark**. Both variants use the same pg_lab PostgreSQL connection, settings and snapshot. The runner checks the directed join order, join methods and leaf scans against Calcite's requested shape before it times anything. It also checks that both variants return the same rows. It reports PostgreSQL's cost for each plan and median execution time from five alternating measured runs per plan after one warm-up each. The run's hints, plans and samples are saved in `data/stats/live/<run_id>/pg_lab_benchmark.json`.

Upper operators, parallel workers, and implementation details outside the join and scan hints remain PostgreSQL decisions. If the target cannot be verified, the live benchmark reports the error. The saved GUC fallback measurements below are from earlier runs.

### Verified JOB 1a run

Run `f99e08e6f8c7` used PostgreSQL 16.15 with pg_lab (`f2edb63`, PostgreSQL fork `91d241f`) and a restored, analyzed copy of the project's JOB database.

| Measured plan | PostgreSQL estimated cost | Median execution | Execution range |
| --- | ---: | ---: | ---: |
| Native | 54,239.73 | 111.456 ms | 103.922–118.600 ms |
| Calcite shape applied by pg_lab | 218,705.53 | 680.655 ms | 658.860–740.603 ms |

The hinted plan matched Calcite's directed join order, used four hash joins and five sequential scans, and returned the same rows as the native plan. Its median execution time was 6.11 times the native median in this run.

## Historical notes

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
  - **Granularity Trade-off**: The fallback constrained join grouping and steered operator selection across the whole query. The archive labels 2a as a join-level match and 1a and 3a as partial because PostgreSQL used hash joins where Calcite had selected merge joins. These labels do not establish that directed inputs and leaf access paths were identical.
- **Relational Operator Granularity**: Calcite uses explicit relational operators such as `EnumerableCalc` (fused projection and filtering) and `EnumerableSort` (explicit sort buffers feeding merge joins). PostgreSQL absorbs projections/filters into scan/join qualifiers and targetlists and does not provide standalone hints for these nodes.
- **Join Order Shenanigans**: While `JoinOrder` hints constrain the join tree hierarchy, subtle planner transformations (such as outer/inner swapping, subquery pull-up, and parameterized nested loop index paths) may diverge if hints are not fully rigid or supported.

## 4. Empirical Cost and Runtime Observations
With the fallback forcing active, estimated costs and actual runtimes differ dramatically from native plans:
- **JOB 1a**: Native PG uses Nested Loop with Index Scans on `mc` and `t` (Cost: 19,537, Runtime: ~114 ms). Calcite's forced bushy plan with Hash Joins and Seq Scans jumps to Cost: 104,699 (5.4x) and Runtime: ~551 ms (4.8x slower).
- **JOB 2a**: Native PG uses 4 Nested Loops with Index Scans on `mc`, `cn`, and `t` (Cost: 3,929, Runtime: ~837 ms). The fallback uses 4 Hash Joins. PostgreSQL estimates cost at 141,072 (35.9x higher) and runtime rises to ~952 ms.
- **JOB 3a**: Native PG uses Nested Loops with Index Scans on `t` and `mi` (Cost: 74,383, Runtime: ~424 ms). Calcite's forced plan with Hash Joins and full Seq Scan on `movie_info` (14.8M rows) jumps to Cost: 391,297 (5.3x) and Runtime: ~2,143 ms (5.1x slower).

The fallback variants ran slower in these three samples. Join order, join methods, and access paths varied together, so the benchmark does not isolate any one cause.

## 5. Runtime Noise and Measurement Variance
- Wall-clock runtimes across repeated `EXPLAIN (ANALYZE, BUFFERS)` executions fluctuate due to operating system scheduling, memory bus contention, page cache state, and background worker initialization.
- Warm-cache benchmarks mitigate cold I/O reads by priming shared buffers, but minor variance persists (e.g. min vs. max spread across 5 runs). Median runtime over multiple warm runs provides a more reliable metric than single-run comparisons.
