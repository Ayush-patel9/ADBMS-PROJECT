# Search-Space Pruning: PostgreSQL (System-R style) vs. Calcite (Volcano)

**ADBMS project report · Phase 1**  
**Workload:** Join Order Benchmark (JOB), queries 1a, 2a, and 3a  
**Branch:** `phase1-ui`

> Historical Phase 1 baseline: this report uses the original comma-style SQL and artifacts preserved under `data/results/baseline_phase1/`. The repository now displays explicit `JOIN ... ON` syntax and regenerated traces; see [`DEMO_RUN.md`](DEMO_RUN.md) for current six-query results.

## Abstract

This project compares the logged join-search behavior of PostgreSQL and Apache Calcite on three small JOB queries. PostgreSQL's dynamic-programming search maintains path alternatives for relation sets and removes locally dominated paths. Calcite's Volcano planner registers equivalent expressions in memo groups and can avoid duplicate productions while retaining a best expression for each trait subset. We instrumented both engines to write JSON Lines events to files, then analyzed those files and the selected plans. The result CSVs show a higher within-definition pruning ratio for PostgreSQL on each query. These ratios are not directly comparable: PostgreSQL retention counts surviving pathlist entries across DP levels, while Calcite retention counts best-per-subset expressions and its logged pruning includes duplicate memo productions. PostgreSQL and Calcite also choose different join orders on all three queries. The experiments do not identify a single cause for those differences or establish which engine produces the faster execution plan.

## 1. Problem and objectives

Join ordering determines how a query's relations are combined, and each legal order may have different intermediate cardinalities and physical operators. The classic System R work described cost-based access-path selection for joins; the JOB benchmark was designed to study optimizer behavior on realistic multi-join queries. [Selinger et al. (1979)](https://doi.org/10.1145/582095.582099), [Leis et al. (2015)](https://vldb.org/pvldb/vol9/p204-leis.pdf)

The project asks how two optimizer architectures explore and reduce candidate search spaces. It records candidate-generation, retention, rejection, rule, and memo events; compares the selected join orders and operators; aligns available cardinality estimates; and presents the traces in an offline UI. The evidence is three queries only. The study is descriptive and does not claim a causal explanation or a runtime winner.

## 2. Background

### 2.1 PostgreSQL join search

PostgreSQL's planner searches join relations and paths, using dynamic programming for ordinary join sizes and switching to GEQO when the configured threshold is exceeded. [PostgreSQL planner/optimizer documentation](https://www.postgresql.org/docs/current/planner-optimizer.html) In this experiment, the JOB queries were run with `geqo = off` and high join-collapse limits so the selected query joins use the full DP search. The instrumentation is gated by `pg_prune_log` and records path consideration, precheck rejection, acceptance, and later removal from pathlists in `add_path()` / `add_path_precheck()`, with relation-set and join-level information from join search.

For a particular relation set, PostgreSQL can reject a candidate when an existing path dominates it under the planner's cost and ordering/parameterization conditions. A path accepted earlier can also be removed when a later candidate dominates it. This is local pathlist pruning during the DP search; the retained count used here sums pathlist survivors across levels, not only final-query plans. The exact event fields and definitions are in [`docs/log_schema.md`](../docs/log_schema.md).

### 2.2 Calcite Volcano search

Calcite's planner applies rules that transform a relational expression into an equivalent expression. Its Volcano planner organizes equivalent expressions into memo sets and searches alternatives subject to traits and costs. [Calcite planner documentation](https://calcite.apache.org/docs/adapter.html), [Volcano planner API](https://calcite.apache.org/javadocAggregate/org/apache/calcite/plan/volcano/VolcanoPlanner.html) The event listener exposes equivalence, rule-attempt, rule-production, discard, and chosen-plan callbacks. [Calcite `RelOptListener` API](https://calcite.apache.org/javadocAggregate/org/apache/calcite/plan/RelOptListener.html)

This project enables join-reorder rules and records both bottom-up and top-down Volcano runs. Since `relDiscarded` was zero in the captured traces and does not represent all pruning mechanisms, it is not interpreted as proof that Calcite prunes nothing. Instead, the counts include duplicate productions and best-per-subset retention; cost-bound events are separately counted. See [`docs/log_schema.md`](../docs/log_schema.md) for the precise definitions and limits.

## 3. Team split and method

The project notes identify work by role, not by individual names:

| Role | Work |
|---|---|
| PostgreSQL person | Build/run the instrumented PostgreSQL instance; add the `pg_prune_log`-gated path and join-search events; capture JSONL, `EXPLAIN` plans, statistics, and cost settings. |
| Calcite person | Configure Volcano and join-reorder rules; load PostgreSQL cardinalities into the schema; install the row-count metadata provider; record listener events, plans, and memo dumps. |
| Shared | Freeze the JSONL schema; define engine-specific counters; validate and analyze artifacts; build the UI and report. |

Both engines write structured logs before downstream analysis. The JSON Lines schema is shared, while the meaning of `generated`, `retained`, and `pruned` is explicitly engine-specific. The Python analysis reads the recorded log/plan artifacts and writes CSV results. The Streamlit and offline frontends read prepared data under `ui/data/`.

The selected queries are JOB 1a, 2a, and 3a. The PostgreSQL runs use the captured DP configuration (`geqo = off`; `join_collapse_limit` and `from_collapse_limit` high enough for the selected joins). Calcite runs use Volcano with join-reorder rules enabled in bottom-up and top-down modes. The reproduction steps and exact commands are in [`brain/05_RUNBOOK.md`](../brain/05_RUNBOOK.md).

## 4. Cardinality and cost alignment

The Calcite schema loads base table row counts from PostgreSQL's `pg_class.reltuples`. For filtered scans and relation sets with an exact key, a custom `RelMdRowCount` provider returns PostgreSQL's logged/EXPLAIN row estimate. This is **calibration by injection**, not an independent implementation of PostgreSQL's `eqsel`, `eqjoinsel`, histogram, or MCV estimation logic. Missing keys fall back to Calcite's default metadata and emit a fallback event. Details and approximations are documented in [`docs/calcite_stats.md`](../docs/calcite_stats.md).

PostgreSQL statistics are estimates and may omit cross-column correlation; PostgreSQL documents that planner statistics are approximate and that ordinary column statistics do not capture arbitrary correlations. [PostgreSQL planner statistics](https://www.postgresql.org/docs/current/planner-stats.html) The injection therefore narrows the cardinality difference for represented nodes but does not make the two cost models identical. PostgreSQL costs use its own planner parameters; Calcite uses its own cost model and physical operator set. PostgreSQL documents its plan costs as arbitrary planner units, so the values in the join-order CSV are reported side by side but are not ranked across engines. [PostgreSQL `EXPLAIN`](https://www.postgresql.org/docs/current/using-explain.html)

### Estimate alignment results

The table below groups the rows in `data/results/baseline_phase1/estimates_alignment.csv` by query and match status. “Unknown” means no Calcite event with the exact query, alias set, and node category was logged. It does **not** prove that Calcite never represented that relation set. The matched values are injected, so exact agreement is expected and is not an independent estimator-accuracy result.

| Query | Matched scan/filter/join rows | Matched within 10% | Unknown PG rows | Maximum matched difference |
|---|---:|---:|---:|---:|
| 1a | 11 | 11 | 11 | 0.0% |
| 2a | 9 | 9 | 12 | 0.0% |
| 3a | 10 | 10 | 5 | 0.0% |
| **Total** | **30** | **30** | **28** | **0.0%** |

## 5. Instrumentation and counter definitions

The PostgreSQL patch logs considered paths, precheck rejections, accepted paths, and paths removed later by dominance. It also records relation-set aliases, level, path/operator, costs, row estimates, pathkeys, reason, and dominating-path information. The Calcite `RelOptListener` records equivalence registration, rule attempts and successful productions, discarded expressions, and chosen expressions; memo snapshot events provide expression/set/subset counts and best-per-subset retention.

The comparison's denominator is deliberately not presented as a common count of equivalent plans:

| Engine | Generated | Retained | Pruned |
|---|---|---|---|
| PostgreSQL | Path candidates observed at `add_path()` / `add_path_precheck()` | Sum of survivors in relation-set pathlists across DP levels | Rejected prechecks plus candidates later removed by local path dominance, under the logger's event accounting |
| Calcite | Unique memo `RelNode`s plus duplicate or cost-bound productions under the result CSV definition | Best-per-subset expressions | Duplicate productions plus cost-bound events; `relDiscarded` alone is not the pruning count |

These definitions are frozen in [`docs/log_schema.md`](../docs/log_schema.md). PostgreSQL's retained pathlist entries and Calcite's best-per-subset expressions are different measures. Consequently, the prune ratios below describe behavior under each engine's own accounting; they are not directly comparable probabilities or a proof that one optimizer explores fewer semantically equivalent plans.

## 6. Results

### 6.1 PostgreSQL per-level search

The table is transcribed from `data/results/baseline_phase1/pg_per_level.csv`. Each query has one DP level per relation in the query's join list, including base path level 1.

| Query | DP level | Generated | Retained | Pruned |
|---|---:|---:|---:|---:|
| 1a | 1 | 40 | 25 | 15 |
| 1a | 2 | 206 | 17 | 189 |
| 1a | 3 | 423 | 14 | 409 |
| 1a | 4 | 326 | 6 | 320 |
| 1a | 5 | 117 | 1 | 116 |
| 2a | 1 | 42 | 22 | 20 |
| 2a | 2 | 166 | 14 | 152 |
| 2a | 3 | 369 | 17 | 352 |
| 2a | 4 | 436 | 7 | 429 |
| 2a | 5 | 141 | 1 | 140 |
| 3a | 1 | 32 | 19 | 13 |
| 3a | 2 | 145 | 11 | 134 |
| 3a | 3 | 260 | 6 | 254 |
| 3a | 4 | 111 | 1 | 110 |

### 6.2 Candidate counts by engine and Calcite mode

The counts and ratios come from `data/results/baseline_phase1/pruning_summary.csv` and `data/results/baseline_phase1/calcite_topdown_summary.csv`. The ratio is the CSV's `prune_ratio` formatted as a percentage.

| Query | Engine/mode | Generated | Retained | Pruned | Prune ratio |
|---|---|---:|---:|---:|---:|
| 1a | PostgreSQL DP | 1,112 | 63 | 1,049 | 94.33% |
| 1a | Calcite bottom-up | 1,790 | 17 | 1,114 | 62.23% |
| 1a | Calcite top-down | 1,936 | 17 | 630 | 32.54% |
| 2a | PostgreSQL DP | 1,154 | 61 | 1,093 | 94.71% |
| 2a | Calcite bottom-up | 606 | 17 | 239 | 39.44% |
| 2a | Calcite top-down | 1,316 | 17 | 185 | 14.06% |
| 3a | PostgreSQL DP | 548 | 37 | 511 | 93.25% |
| 3a | Calcite bottom-up | 1,363 | 17 | 769 | 56.42% |
| 3a | Calcite top-down | 1,377 | 17 | 399 | 28.98% |

Calcite's top-down `cost_bound` count is zero for each query in `calcite_topdown_summary.csv`; the recorded top-down pruned counts are duplicate productions. PostgreSQL's ratio is higher in each row comparison under these definitions. The Calcite number includes memo duplicates and its retained denominator counts best-per-subset expressions, while PostgreSQL's retained value counts DP pathlist survivors across levels. This result supports a within-definition observation only. It does not establish a like-for-like share of all join plans discarded.

Calcite rule-attempt and production details are in `data/results/baseline_phase1/calcite_per_rule.csv`; PostgreSQL per-level details are in `data/results/baseline_phase1/pg_per_level.csv`. The UI provides interactive views for these records. The rule table is omitted here because it has one row per query and rule and is more useful as a browsable artifact than a report-sized summary.

### 6.3 Selected join orders and operators

The following values come from `data/results/baseline_phase1/join_order_comparison.csv`. `same_join_order` is false for every selected query. The cost columns are the optimizers' native estimates and are intentionally not interpreted as cross-engine performance comparisons.

| Query | PostgreSQL selected order | PG selected join op | PG estimated cost / rows | Calcite selected order | Calcite selected join op | Calcite estimated cost / rows | Same order |
|---|---|---|---:|---|---|---:|---|
| 1a | `((((mi_idx,it),mc),ct),t)` | NestLoop | 19,571.69 / 79 | `((((ct,it),mc),mi_idx),t)` | EnumerableHashJoin | 59,353,253.5 / 33 | No |
| 2a | `((((k,mk),mc),cn),t)` | NestLoop | 3,929.72 / 7 | `((mk,((cn,k),mc)),t)` | EnumerableHashJoin | 16,236,825 / 7 | No |
| 3a | `(((mk,k),t),mi)` | NestLoop | 94,560.78 / 6,865 | `(mk,((t,mi),k))` | EnumerableHashJoin | 4,187,484,952.09 / 2,860 | No |

The plan trees show the selected output, not why it was selected. Plausible contributors include different cost models and physical operator inventories, search/rule strategy, and remaining unmatched cardinality keys. The present traces do not isolate these factors. A controlled plan-forcing experiment is needed before assigning a root cause. Nor do the estimated costs establish which plan runs faster; this experiment does not compare cross-engine execution times.

### 6.4 What the comparison says about pruning

For all three queries, PostgreSQL reports the higher prune ratio under its local path-dominance accounting. Its mechanism is path precheck and dominance within each relation set as DP constructs joins, with earlier accepted paths sometimes removed by later candidates. Calcite's reported reductions in these runs are primarily duplicate memo productions; its best-per-subset counter is a separate retention measure, and no top-down cost-bound events were recorded. Because retained objects and denominator rules differ, the result cannot be summarized as “PostgreSQL discards a larger share of equivalent plans” without qualification.

## 7. UI demonstration

The offline dashboard at [`optimizer_studio_offline.html`](optimizer_studio_offline.html) has eight views. It presents the search process from the prepared JSON files, labels inferred lattice edges, shows the chosen plan trees and memo counters, replays each engine's independent event sequence, and separates unknown alignment rows from matched pairs. The eight captured views are included below; launch and capture instructions are in [`SCREENSHOT_GUIDE.md`](SCREENSHOT_GUIDE.md).

| How It Works | Overview |
|---|---|
| ![How It Works walkthrough](figs/how-it-works.png) | ![Query overview](figs/overview.png) |

| PostgreSQL DP lattice | Plan trees |
|---|---|
| ![PostgreSQL DP lattice with inferred splits marked](figs/postgresql-dp-lattice.png) | ![Selected PostgreSQL and Calcite plan trees](figs/plan-trees.png) |

| Calcite memo | Replay |
|---|---|
| ![Calcite memo groups and counters](figs/calcite-memo.png) | ![Independent event traces in replay](figs/replay.png) |

| Pruning comparison | Estimate alignment |
|---|---|
| ![Pruning ratios by query and engine](figs/compare.png) | ![Matched and unknown row estimates](figs/estimates.png) |

## 8. Limitations

1. **Different counter units.** PostgreSQL retention is a sum of per-level pathlist survivors. Calcite retention is best-per-subset; duplicate production is its main counted pruning mechanism here. Ratios are not a shared measure.
2. **Injected estimates.** The 30 exact matches are calibration by copying PG estimates, not independent evidence that Calcite reproduces PostgreSQL selectivity formulas. The remaining 28 estimate rows are unmatched and unknown.
3. **Different cost models.** Native cost units and cost parameters differ; the displayed estimates cannot determine a cross-engine winner. No paired runtime experiment is reported.
4. **Different physical alternatives.** The selected plan operators are not a matched physical implementation set. Index and bitmap path alternatives in PostgreSQL are not represented identically by the Calcite harness.
5. **Small workload sample.** Only three JOB queries were analyzed. Their join graphs and query shapes do not establish optimizer behavior for larger workloads.
6. **Search configuration.** Calcite's rule set and top-down/bottom-up mode affect which alternatives are generated. The tested configuration is one selected rule set, not an exhaustive survey of Calcite configurations.
7. **Missing event identity.** PostgreSQL logs do not contain explicit left/right relation-set IDs for every transition, so the UI's dashed DP split edges are inferred from logged alias sets. Individual Calcite RelSubset IDs are also absent. Replay positions are normalized within independent logs, not synchronized time.
8. **Statistics limits.** Injecting selected row counts does not align all statistics or model correlations. The fallback paths and unmatched keys remain relevant to other plan estimates.
9. **Search algorithm scope.** GEQO was disabled for these small selected queries to study DP. No conclusion is made about PostgreSQL's genetic search behavior on larger join counts.

## 9. Phase 2 Plan & Empirical Forcing Results

### 9.1 Physical Plan Forcing Execution
To evaluate Calcite's chosen physical plans under a common physical execution engine without cross-engine cost scale confusion, Calcite's Volcano-selected plans for JOB queries 1a, 2a, and 3a were forced onto PostgreSQL 16.
- **Forcing Mechanism**: Queries were rewritten with explicit syntactic `JOIN ... ON` grouping ([`1a_forced.sql`](../data/queries/job/1a_forced.sql), [`2a_forced.sql`](../data/queries/job/2a_forced.sql), [`3a_forced.sql`](../data/queries/job/3a_forced.sql)), executed under `SET join_collapse_limit = 1; SET from_collapse_limit = 1;`, and steered into Calcite's hash joins / sequential scans via `SET enable_nestloop = off;`.
- **Forcing Status**: Query 2a achieved exact physical reproduction (`forced_ok: yes`), while 1a and 3a achieved `partial` match because query-wide GUCs enforce HashJoin across all nodes rather than mixing HashJoin and MergeJoin within a single query.
- **5-Run Warm Cache Benchmark Summary** (from [`data/results/forcing_comparison.csv`](../data/results/forcing_comparison.csv)):
  - **JOB 1a**: Native PG cost 19,537.11, median runtime 113.85 ms $\rightarrow$ Forced bushy plan cost 104,698.77 (5.4x), median runtime 550.56 ms (4.8x slower).
  - **JOB 2a**: Native PG cost 3,928.86, median runtime 837.07 ms $\rightarrow$ Forced left-deep hash plan cost 141,071.78 (35.9x), median runtime 951.91 ms (1.14x slower).
  - **JOB 3a**: Native PG cost 74,382.90, median runtime 424.05 ms $\rightarrow$ Forced hash plan cost 391,296.60 (5.3x), median runtime 2,143.07 ms (5.1x slower).

**Key Takeaway**: When Calcite's plans are evaluated under PostgreSQL's real execution engine, costs increase by 5.3x to 35.9x and runtimes degrade by up to 5.1x. This confirms empirically that Calcite's absence of index path modeling and preference for large hash joins and full table scans creates suboptimal plans on storage engines that support selective index access paths. Full documentation of gaps and methodology is detailed in [`docs/forcing_limits.md`](../docs/forcing_limits.md).

### 9.2 Future Phase 2 Roadmap
1. Expand the workload to larger JOB queries and multiple join counts. Record when PostgreSQL switches from DP to GEQO, and compare search growth across the expanded query set.
2. Improve cardinality alignment beyond injection: load relevant MCVs, histograms, distinct counts, and correlation information into Calcite metadata, then validate against held-out PG estimates and actual rows.
3. Add instrumentation identifiers for exact memo subset membership and PG join operands, so event transitions can be drawn from logged identities rather than inferred partitions.
4. Pre-register common counter definitions or introduce a normalized semantic-candidate measure before making any cross-engine “share pruned” claim.

## 10. References

1. P. G. Selinger, M. M. Astrahan, D. D. Chamberlin, R. A. Lorie, and T. G. Price. “Access Path Selection in a Relational Database Management System.” *SIGMOD*, 1979. [DOI](https://doi.org/10.1145/582095.582099).
2. G. Graefe. “The Cascades Framework for Query Optimization.” *IEEE Data Engineering Bulletin*, 18(3), 1995. [Paper](https://15721.courses.cs.cmu.edu/spring2023/papers/16-optimizer1/graefe-ieee1995.pdf).
3. V. Leis, A. Gubichev, A. Mirchev, P. Boncz, A. Kemper, and T. Neumann. “How Good Are Query Optimizers, Really?” *PVLDB*, 9(3), 2015. [Paper](https://vldb.org/pvldb/vol9/p204-leis.pdf).
4. PostgreSQL Global Development Group. [Planner/Optimizer](https://www.postgresql.org/docs/current/planner-optimizer.html), [Planner Statistics](https://www.postgresql.org/docs/current/planner-stats.html), and [Using `EXPLAIN`](https://www.postgresql.org/docs/current/using-explain.html).
5. Apache Calcite. [Adapter and planner documentation](https://calcite.apache.org/docs/adapter.html), [VolcanoPlanner API](https://calcite.apache.org/javadocAggregate/org/apache/calcite/plan/volcano/VolcanoPlanner.html), and [`RelOptListener` API](https://calcite.apache.org/javadocAggregate/org/apache/calcite/plan/RelOptListener.html).

---

**Reproducibility note:** all reported Phase 1 experimental counts, ratios, estimates, plan-order strings, and costs above are drawn from the preserved original CSV artifacts in `data/results/baseline_phase1/`. Additional randomized demonstration runs are documented separately in [`DEMO_RUN.md`](DEMO_RUN.md). The CSV generation scripts and source JSONL/plans are retained in the repository. No raw optimizer log or plan was changed for this report.
