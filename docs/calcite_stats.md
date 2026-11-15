# Calcite statistics loading and limits

`StatsJdbcSchemaFactory` reads `data/stats/pg_stats.json`, wraps JDBC tables, and supplies PostgreSQL `reltuples` through Calcite's `Statistic` row count. It also loads `null_frac`, `n_distinct`, MCVs/frequencies, and histogram bounds. Calcite's public `Statistic` contract does not carry PostgreSQL per-column MCV/histogram statistics, so it does not by itself reproduce PostgreSQL selectivity.

## Step 4b: PostgreSQL row estimate injection

`PgEstimateMetadataProvider` attempts to inject PG JSONL cardinalities by alias set and node kind (base scan, filtered scan, join set). This is calibration by injection, **not** a port of `eqsel`/`eqjoinsel`.

The provider was installed on the query cluster before Volcano optimization, but validation showed Calcite's original filter/join estimates persisted and no fallback records were emitted. The custom handler is not being consulted by the active Volcano metadata query; therefore injection is ineffective and the <=10% target is not met. Its missing-key callback is designed to write `generated` events with `extra.source="pg_rowcount_fallback"`. No such records is not evidence of complete key coverage while the handler is inactive. Fixing handler dispatch is required before the calibrated plan comparison can be treated as comparable.

`analysis/estimates_alignment.py` reads only the shared PG and Calcite JSONL logs. It compares base scans, filtered scans, and matching join alias sets; percent difference is `abs(PG - Calcite) / PG * 100`. Missing values remain unknown rather than zero. Calcite filters, join costs, and join cardinalities currently retain its built-in heuristics.

The latest three-query alignment has 58 rows: 14 base scans, 8 filtered scans, and 36 PG join sets. The base scans match. Seven filtered scans and eight matched join sets exceed 10%; 28 PG join sets have no matching Calcite relation set in the logs and remain unknown. The full per-node rows and reasons are in `data/results/estimates_alignment.csv`. The <=10% acceptance target is not achieved.
