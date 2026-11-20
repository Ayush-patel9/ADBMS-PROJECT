# Calcite statistics loading and limits

`StatsJdbcSchemaFactory` reads `data/stats/pg_stats.json`, wraps JDBC tables, and supplies PostgreSQL `reltuples` through Calcite's `Statistic` row count. It also loads `null_frac`, `n_distinct`, MCVs/frequencies, and histogram bounds. Calcite's public `Statistic` contract does not carry PostgreSQL per-column MCV/histogram statistics, so it does not by itself reproduce PostgreSQL selectivity.

## Step 4b: PostgreSQL row estimate injection

`PgEstimateMetadataProvider` injects PG JSONL cardinalities by alias set for base and filtered scans, and uses the chosen PostgreSQL `EXPLAIN` tree to disambiguate join and aggregate estimates for represented sets. For alternative PG relation sets it uses the modal path estimate from the PG JSONL. This is calibration by injection, **not** a port of `eqsel`/`eqjoinsel`.

The provider is chained before Calcite's default provider on the cluster and the cluster metadata query is invalidated. It unwraps `RelSubset` and `HepRelVertex`. A one-time `PG_ROWCOUNT_PROVIDER_CALLED` debug line and a pre-optimization metadata probe confirm handler dispatch. Missing keys emit a `generated` record with `extra.source="pg_rowcount_fallback"` for every fallback use.

`analysis/estimates_alignment.py` compares base scans, filtered scans, and matching join alias sets; percent difference is `abs(PG - Calcite) / PG * 100`. Missing values remain unknown rather than zero. The latest CSV has 58 rows: 14 base scans, 8 filtered scans, and 36 PG join sets. All 30 matched pairs are within 10% (the observed values match exactly); 28 additional PG join sets have no matching Calcite node in the log and remain unknown. The CSV records every pair and reason. The all-pairs target is therefore met for represented Calcite nodes, while the 28 absent memo sets remain unverifiable.

Those figures describe historical Phase 1 traces. They predate the PG-derived cost provider and do not validate a run using it. See [`cost_model.md`](cost_model.md) for the implemented formulas and their limits.
