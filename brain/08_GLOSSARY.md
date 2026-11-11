# Glossary

## Shared JSONL event fields

Planned record shape from `agent.md`:

```json
{"engine":"pg|calcite","query":"1a","ts":123456,"event":"generated|retained|pruned|rule_fired|chosen","level":3,"set":"{t,mi,it}","op":"HashJoin","cost":123.4,"rows":5000,"reason":"dominated_by_cheaper|dominated_by_sorted|cost_bound|duplicate|not_pruned","extra":{}}
```

Every JSONL line must be one complete JSON object. Keep field meanings explicit in engine-specific `extra` metadata.

## Generated, retained, pruned

- **PostgreSQL generated:** each full path candidate passed to `add_path()`. Candidates eliminated by `add_path_precheck()` happen before that point; count them separately if included.
- **PostgreSQL retained:** paths remaining in a relation's `pathlist` after its DP level is complete; report `partial_pathlist` separately.
- **PostgreSQL pruned:** candidates rejected on entry or old paths removed through dominance (cost, rows, pathkeys, parameterization, or related path properties).
- **Calcite generated:** relational expressions registered in the memo, as observed through the selected listener/event hooks.
- **Calcite retained:** expressions/subsets that survive in the final memo or the best chosen expression per relevant subset, with the precise counting rule stated.
- **Calcite pruned:** duplicates discarded, rule matches skipped by bounds, or expressions discarded by planner logic, each distinguished by reason where observable.

These are related but not identical event units. Do not compare ratios as if both represented the same internal object or same stage of enumeration.

## Optimizer terms

- **JOB:** Join Order Benchmark based on the IMDb schema and query workload.
- **DP:** dynamic programming; here, join plans are built in increasing relation-set size.
- **Path:** PostgreSQL's candidate access/join implementation for a relation.
- **RelSet:** Calcite Volcano memo equivalence class of logically equivalent expressions.
- **RelSubset:** subset of expressions in a RelSet with particular physical traits.
- **GEQO:** PostgreSQL genetic query optimizer, used for sufficiently large join counts depending on settings.
- **q-error:** multiplicative error between estimated and observed cardinality, commonly `max(est/actual, actual/est)` when both are nonzero; zero cases require an explicit convention.
