# Estimate alignment summary

The output contains 58 PostgreSQL scan/filter/join-set estimates: 30 have a Calcite row estimate for the same query, alias set, and node category; 28 are unmatched. Of matched rows, 30 are within 10%.

Unmatched means the Calcite trace has no matching logged estimate. It does not establish that the optimizer never represented the set. See the per-row explanation column.

| Query | Matched | Within 10% | Unknown |
|---|---:|---:|---:|
| 1a | 11 | 11 | 11 |
| 2a | 9 | 9 | 12 |
| 3a | 10 | 10 | 5 |
