# Shared optimizer JSONL schema

Both optimizers write one JSON object per line. The top-level field names and meanings are shared; engine-specific details belong in `extra`. Do not add or rename top-level fields without recording a decision in `brain/03_DECISIONS.md`.

```json
{"engine":"pg|calcite","query":"1a","seq":1,"event":"generated|retained|pruned|rule_fired|chosen","level":3,"set":"{a,b,c}","op":"HashJoin","join_order":"((a,b),c)","cost":123.4,"startup_cost":1.2,"rows":5000.0,"reason":"dominated_by_cheaper|dominated_by_pathkeys|precheck_reject|duplicate|cost_bound|not_pruned","dominated_by":null,"extra":{}}
```

## Field rules

| Field | Type | Meaning |
|---|---|---|
| `engine` | string | `pg` or `calcite` |
| `query` | string | JOB identifier, such as `1a` |
| `seq` | integer | One-based, monotonically increasing event sequence within an engine/query log |
| `event` | string | `generated`, `retained`, `pruned`, `rule_fired`, or `chosen` |
| `level` | integer | PG join-relation size (number of base relations); Calcite relation-set size where available, otherwise 0 for planner-wide rule events |
| `set` | string | Relation aliases in deterministic brace form, e.g. `{a,b,c}` |
| `op` | string | Physical/logical operator or planner event kind |
| `join_order` | string | Parenthesized join tree using aliases; a scan is its alias; `""` when no join tree exists yet |
| `cost` | number or null | Total optimizer cost in that engine's native units; null only when that event has no cost-bearing plan |
| `startup_cost` | number or null | Startup cost in native units; null when unavailable |
| `rows` | number or null | Estimated output rows; null when the event has no row estimate |
| `reason` | string | One of `dominated_by_cheaper`, `dominated_by_pathkeys`, `precheck_reject`, `duplicate`, `cost_bound`, `not_pruned` |
| `dominated_by` | string, integer, or null | Candidate/memo node identifier responsible for dominance or deduplication, if known |
| `extra` | object | Engine-specific details such as `pathkeys`, parameterization, rule name, listener phase, path ID, or candidate status |

All keys are required on every line. `cost`, `startup_cost`, `rows`, and `dominated_by` may be null where the underlying event has no such value; do not replace missing values with zero. `extra` must remain an object. JSON non-finite numbers are invalid.

## Per-engine event definitions

### PostgreSQL

- **Generated:** one record for each path candidate considered by `add_path()`. `add_path_precheck()` rejections are also generated candidates for this study, but `extra.source` identifies them and the `precheck_reject` reason marks the early rejection.
- **Retained:** an accepted path currently inserted into its relation's `pathlist`. A later `pruned` event referencing that path ID removes it from the final retained set. Final per-level retained counts are computed by replaying these path IDs, not by counting all `retained` lines directly.
- **Pruned:** a candidate rejected by `add_path_precheck()` or `add_path()`, or an older retained path removed by a new candidate. `extra.action` distinguishes `rejected` from `removed`; `dominated_by` identifies a dominating path when known.
- **Join-search instrumentation:** `join_search_one_level()` and `make_join_rel()` emit join-set/search events with `extra.source`; these are context events and are not included in candidate path totals.
- `pathkeys`, parameterization, relids, aliases, path ID, and per-level snapshot details are carried in `extra`.

### Apache Calcite Volcano

- **Generated:** each unique `RelNode` identity observed through `relEquivalenceFound`. `ruleProductionSucceeded` remains a separate `rule_fired` record with `extra.phase="produced"`. A rule output with no corresponding new equivalence registration before production completion is logged as `event="pruned", reason="duplicate"`.
- **Retained:** `chosen` listener nodes and the final `MemoStats` snapshot event. `extra.best_per_subset_retained` records the number of distinct chosen node identities. `MemoStats` also contains `unique_rel_nodes`, `rel_sets`, and `rel_subsets`; these counters are not candidate counts.
- **Pruned:** confirmed duplicate productions and any planner event with a known `cost_bound` reason. `relDiscarded` is recorded with `reason="not_pruned"` and `extra.cause="not exposed by listener"` until Calcite exposes a reliable cause. Do not count that event as confirmed pruning.
- For Calcite's pruning summary, the candidate denominator is unique memo RelNodes plus confirmed duplicate/cost-bound productions; pruned counts only the latter. Best-per-subset retained is a separate snapshot count and does not partition that denominator. The resulting ratio is the confirmed rejected-production share under this definition.
- **Calcite duplicate and PG dominance counts are different measures.** PG retained means survivors in each DP level's pathlist. Calcite retained means best expressions selected per trait subset. Their ratios describe each engine's own recorded mechanism and are not a direct apples-to-apples probability.
- `MemoStats` is an additional `retained` event marked `extra.source="memo_snapshot"`; exclude it from candidate-event totals.
- **Rule events:** `ruleAttempted` and `ruleProductionSucceeded` records use `event=rule_fired`; `extra.phase` differentiates `attempted` from `produced` so counts can report attempts and successful productions separately.
- Calcite row estimates use PostgreSQL row-count injection for matching relation sets, with logged fallbacks for missing keys. Calcite costs use the PostgreSQL-derived scalar provider only for logs generated after that provider is installed; older traces retain Calcite-native costs. See `docs/cost_model.md` before comparing files from different runs.
- In the current Volcano listener, top-level `cost` is Calcite's `cpu + io`; separate `rows`, `cpu`, and `io` components are stored under `extra.calciteCost`. `startup_cost` is null because this listener path does not expose an equivalent value.

## Comparison limits

The engines' event units differ. PostgreSQL compares access/join paths per relation set and may remove an earlier path; Calcite registers and deduplicates memo expressions and selects expressions per trait subset. Counts must state the event definition, distinguish final retained snapshots from intermediate acceptance, and avoid claiming the ratios are directly equivalent.

Top-down runs use separate `calcite_<query>_topdown.jsonl` files. Cost-bound pruning is reported only when a `pruned` record has `reason="cost_bound"`; `relDiscarded` alone is not sufficient evidence of that cause.

## Live optimizer API events

`POST /optimize` returns an event array for a single live run. It is deliberately a UI payload, separate from the persisted Phase 1 JSONL envelope above. Each PostgreSQL item uses these fields:

```json
{"engine":"pg","seq":1,"type":"path_event","status":"generated","path_id":"0x123","op":"HashJoin","relation_set":"{a,b}","level":2,"children":{"outer":"0x111","inner":"0x222"},"startup_cost":1.0,"total_cost":12.3,"rows":10.0,"join_order":"(a,b)","dominated_by":null,"reason":"not_pruned","extra":{}}
```

`type` is `run_header`, `level_start`, `level_end`, `relation_candidate`, `precheck`, `path_event`, or `context`. `status` for path events is `generated`, `accepted`, `rejected`, `removed`, or `final`; it is null for context records. A pointer-form `path_id` is unique only within that PostgreSQL planning process/run. `children` contains the outer and inner child path IDs for join paths; scans and unavailable children use null/empty values. Set identity uses visible relation aliases. Candidate expansion in the UI follows these IDs and displays “not logged” where no event has exposed a child.

The live UI counters are event/replay counts: generated counts generated events, retained shows current path IDs whose latest status is accepted/final, and pruned counts rejected/removed events. The persisted JSONL counters retain the definitions in the earlier sections. Level-boundary events are context and excluded from candidate totals.

Each normalized PG live path event also receives a request-local `candidate_id`. PostgreSQL's logged path pointer can be reused for distinct candidates, so the normalizer assigns a fresh candidate ID on each `add_path` considered event and resolves later status/dominator events to that ID. `child_candidate_ids` resolves the existing child pointer pair to the most recent candidate identities at the time the parent was logged. The UI uses candidate IDs for candidate counts and trees while retaining raw `path_id` pointers for reference. These additions apply to the live API only and do not alter the persisted shared JSONL format.

This API shape is additive and does not rewrite existing Phase 1 JSONL data.

Calcite live items have this engine-specific shape:

```json
{"engine":"calcite","seq":7,"type":"best_changed","node_id":"a3f1","set_id":"{a,b}","op":"LogicalJoin","input_node_ids":["d1","d2"],"cost":42.0,"rows":100.0,"producing_rule":null,"old_best_node_id":"b47a","new_best_node_id":"a3f1","old_best_cost":45.0,"new_best_cost":42.0,"reason":"best_expression","extra":{}}
```

Calcite `type` is `node_registered`, `duplicate_dropped`, `rule_fired`, `best_changed`, `memo_snapshot`, or `context`. `set_id` is the sorted alias set used to group expressions in the memo display; `input_node_ids` point to the input relational nodes/subsets known to that event. `input_set_ids` resolves each input to its underlying sorted relation-alias set (including inputs represented by `RelSubset`) for graph edges. `producing_rule` is populated for rule attempt/production records and null when the listener did not associate a rule with that node-registration callback. A first `best_changed` event has null old node/cost. Memo counts remain in `extra` and are only available after the planner finishes.

The live listener adds actual Volcano identities in `extra.memo_set_id`, `extra.subset_id`, and `extra.input_memo_set_ids`. `subset_winner` records a changed best expression observed at a rule-production boundary, and `best_changed` marks expressions visited while extracting the chosen plan. A live production is marked as a duplicate when it adds no new memo expression. With `compact: true`, the API omits rule noise, large PostgreSQL path attributes, and the text memo dump. The compact memo snapshot includes the final RelSet membership so the UI can account for merged sets. Recorded events still go to disk for each run.

`POST /optimize/stream` accepts the same SQL and sends compact results as newline-delimited JSON. A `start` message gives the run ID, `pg_events` and `calcite_events` carry batches, and `pg_plan` arrives after PostgreSQL finishes. A terminal `complete` contains the extracted Calcite plan, trace-limit status, schema and estimate-reuse metadata, and saved execution measurements when the SQL matches an archived benchmark. A terminal `error` provides the planner's error message. Calcite starts after PostgreSQL supplies its statistics and plan. The final memo snapshot lists distinct best expressions across its trait subsets.
