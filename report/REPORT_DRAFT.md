# Search-Space Pruning: PostgreSQL (System-R) vs Calcite (Volcano)

## Problem and objective

This study compares how PostgreSQL's dynamic-programming join search and Apache Calcite's Volcano planner explore and reduce candidate plans for JOB queries. The goal is to make optimizer search behavior observable in structured files and compare results without using breakpoints.

## Background

PostgreSQL's System-R-style join search builds relations by join level. `add_path()` keeps a path when it is not dominated by a cheaper path with compatible pathkeys; `add_path_precheck()` can reject a candidate early. Volcano stores equivalent expressions in memo sets and subsets grouped by traits, applies rules, and chooses a best expression for a subset.

## Team split and method

The planned responsibilities are **PG person** (PostgreSQL build, GUC-gated path/join-search events, JOB execution and EXPLAIN) and **Calcite person** (PG statistics ingestion, Volcano listener/provider, memo counters and chosen plan). Names were not recorded in the project inputs, so this draft identifies roles only.

Both engines were run on JOB queries `1a`, `2a`, and `3a`. PostgreSQL used `geqo=off`, `join_collapse_limit=20`, and `from_collapse_limit=20`. The Calcite run uses Volcano with `JOIN_TO_MULTI_JOIN` and `MULTI_JOIN_OPTIMIZE`. Both emit the shared JSON Lines schema in `docs/log_schema.md`. The Python analysis writes the tables under `data/results/` from those traces; row-alignment additionally uses PG EXPLAIN join rows to disambiguate chosen relation sets.

## Statistics and cost alignment

Calcite receives PostgreSQL `reltuples` for base rows. A custom `RelMdRowCount` provider is chained ahead of Calcite's default provider, the cluster metadata query is invalidated, and `RelSubset`/`HepRelVertex` wrappers are unwrapped to find scan aliases. Filtered scan values come from PG path logs; selected join-set values come from the PG EXPLAIN tree, with logged path estimates used for alternative join sets.

This is **calibration by injection**, not a port of PostgreSQL `eqsel` or `eqjoinsel`. The estimates are injected output values; Calcite is not independently reproducing PostgreSQL's MCV, histogram, or correlation selectivity calculations. A direct metadata probe and `PG_ROWCOUNT_PROVIDER_CALLED` stderr line confirmed handler dispatch. Every missing-key fallback is logged.

## Instrumentation and counting definitions

The shared event fields and engine-specific definitions are documented in `docs/log_schema.md`.

- **PG generated:** path candidates logged at `add_path()` and `add_path_precheck()`.
- **PG retained:** survivors in each DP level's final pathlist snapshot. **PG pruned:** generated candidates minus those survivors, including rejected candidates and paths later removed by dominance.
- **Calcite generated denominator:** unique memo `RelNode`s plus confirmed duplicate or cost-bound productions. **Calcite pruned:** confirmed duplicate/cost-bound productions. `relDiscarded` is `not_pruned` because the listener does not expose a reliable cause.
- **Calcite retained:** best-per-subset expression count from the memo snapshot. This differs from PG retained: PG counts pathlist survivors per DP level; Calcite counts chosen expressions per trait subset. Their ratios describe different recorded mechanisms and are not directly comparable probabilities.

## Results

### PostgreSQL per-level counts

Values are generated / retained / pruned from `data/results/pg_per_level.csv`.

| Query | Level 1 | Level 2 | Level 3 | Level 4 | Level 5 |
|---|---:|---:|---:|---:|---:|
| 1a | 40 / 25 / 15 | 206 / 17 / 189 | 423 / 14 / 409 | 326 / 6 / 320 | 117 / 1 / 116 |
| 2a | 42 / 22 / 20 | 166 / 14 / 152 | 369 / 17 / 352 | 436 / 7 / 429 | 141 / 1 / 140 |
| 3a | 32 / 19 / 13 | 145 / 11 / 134 | 260 / 6 / 254 | 111 / 1 / 110 | — |

### Calcite counters

Counts are generated / retained / pruned; bottom-up values are from `pruning_summary.csv`, and top-down values are from `calcite_topdown_summary.csv`.

| Query | Planner mode | Generated | Retained | Pruned | Prune ratio |
|---|---|---:|---:|---:|---:|
| 1a | Bottom-up | 1,790 | 17 | 1,114 | 0.6223 |
| 1a | Top-down | 1,936 | 17 | 630 | 0.3254 |
| 2a | Bottom-up | 606 | 17 | 239 | 0.3944 |
| 2a | Top-down | 1,316 | 17 | 185 | 0.1406 |
| 3a | Bottom-up | 1,363 | 17 | 769 | 0.5642 |
| 3a | Top-down | 1,377 | 17 | 399 | 0.2898 |

No top-down `cost_bound` event was recorded. Calcite pruning events are duplicate productions in these runs.

### Estimate alignment

`estimates_alignment.csv` has **58** rows: **14** base scans, **8** filtered scans, and **36** PG join relation sets. All **30** matched scan/join-set pairs are within the 10% target; **28** PG join sets have no matching Calcite memo node in the event log and are unknown. No mismatches remain among represented pairs. These unknowns are a coverage gap and are not counted as passing pairs.

| Query | Base scans | Filtered scans | PG join sets | Matched within 10% | Unknown Calcite set |
|---|---:|---:|---:|---:|---:|
| 1a | 5 | 3 | 14 | 11 | 11 |
| 2a | 5 | 2 | 14 | 9 | 12 |
| 3a | 4 | 3 | 8 | 10 | 5 |

See `data/results/estimates_alignment.csv` for each alias set, source estimate, percent difference, and missing-set reason.

### Chosen join-order comparison

Orders, operators, costs, and chosen-path row counts below are copied from `data/results/join_order_comparison.csv`. PostgreSQL cost units and Calcite cost units are native to their engines and should not be compared numerically.

| Query | PostgreSQL order / operator | PG cost / rows | Calcite order / operator | Calcite cost / rows | Same order |
|---|---|---:|---|---:|---|
| 1a | `((((mi_idx,it),mc),ct),t)` / NestLoop | 19,571.685 / 79 | `((((ct,it),mc),mi_idx),t)` / EnumerableHashJoin | 59,353,253.5 / 33 | No |
| 2a | `((((k,mk),mc),cn),t)` / NestLoop | 3,929.720 / 7 | `((mk,((cn,k),mc)),t)` / EnumerableHashJoin | 16,236,825 / 7 | No |
| 3a | `(((mk,k),t),mi)` / NestLoop | 94,560.784 / 6,865 | `(mk,((t,mi),k))` / EnumerableHashJoin | 4,187,484,952.094 / 2,860 | No |

The selected Calcite join order changed for each query after cardinality injection; the prior results are preserved in `data/results/join_order_pre_alignment.csv` for this comparison. The chosen join operator also changed from EnumerableMergeJoin to EnumerableHashJoin in each Calcite query. PostgreSQL's join order and operator are from its optimizer log; the calibration alignment uses PG EXPLAIN rows at chosen relation sets, which can differ from the path row count in the PG chosen event.

### Pruning comparison

PG has the higher defined prune ratio for all three queries: **0.9433** vs **0.6223** for `1a`, **0.9471** vs **0.3944** for `2a`, and **0.9325** vs **0.5642** for `3a`. PG's mechanism is early precheck rejection and local path dominance/removal. Calcite's counted mechanism is duplicate memo production; no cost-bound pruning was observed. Since retained means different things in the two engines, the ratios describe each engine's own recorded mechanism and do not establish a directly comparable probability that an arbitrary plan is discarded.

## UI demo

`ui/app.py` reads only files under `data/` and has Plans, Pruning, Estimates, and Raw logs tabs. The app was opened and the Plans view verified. A saved screenshot could not be produced in this environment: the host screenshot utility returned “could not create image from display,” so `report/figs/` has no dashboard capture yet. Capture each tab after launching the app; OS-specific steps are provided in the handoff.

## Limits

- PG path dominance and Calcite memo duplicate production are different pruning mechanisms and event units.
- PG and Calcite use different cost models and physical operator sets; their cost values are not comparable.
- The cardinality layer injects estimates rather than implementing PG selectivity formulas. Twenty-eight PG join sets have no logged Calcite node for comparison.
- The workload contains a small query sample; join graph shape can affect what each optimizer explores.
- Calcite rule-set selection and bottom-up/top-down planner mode change memo exploration. No top-down cost-bound pruning appeared in these logs.
- PostgreSQL uses `geqo=off` for these small queries; results do not measure GEQO behavior.
- UI screenshot capture remains outstanding because no host display capture surface was available.

## Phase 2 plan

- Add larger JOB queries to test wider join graphs and more levels of search.
- Use `pg_lab` plan forcing to compare controlled join orders and physical alternatives.
- Improve Calcite relation-set event coverage and evaluate native selectivity metadata separately from estimate injection.
- Capture and archive dashboard screenshots for each tab on a host with a display capture surface.

## References

- Selinger et al., “Access Path Selection in a Relational Database Management System,” SIGMOD.
- Graefe, “The Cascades Framework for Query Optimization,” IEEE Data Engineering Bulletin.
- Join Order Benchmark, `gregrahn/join-order-benchmark`.
- Apache Calcite Volcano planner and metadata APIs.
