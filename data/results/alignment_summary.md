# Estimate alignment summary

The output contains 117 PostgreSQL scan/filter/join-set estimates: 84 have a Calcite row estimate for the same query, alias set, and node category; 33 are unmatched. Of matched rows, 84 are within 10%.

Unmatched means the Calcite trace has no matching logged estimate. It does not establish that the optimizer never represented the set. See the per-row explanation column.

| Query | Matched | Within 10% | Unknown |
|---|---:|---:|---:|
| 1a | 16 | 16 | 6 |
| 2a | 14 | 14 | 7 |
| 3a | 13 | 13 | 2 |
| 3b | 13 | 13 | 2 |
| 5b | 16 | 16 | 7 |
| 6f | 12 | 12 | 9 |
