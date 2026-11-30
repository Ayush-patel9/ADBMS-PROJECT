# Experiments

## E-001 — Repository and environment reconnaissance

- Hypothesis: The repository may already contain the PostgreSQL debug environment and Calcite setup, but its JOB data availability is unknown.
- Setup: Read `README.md`, `pg-debug-setup.sh`, `pom.xml`, Java examples, `src/main/resources/model.json`, and PostgreSQL server log; inspect Git status and PostgreSQL port 5433.
- Commands: `./pg-debug-setup.sh status`; read-only `psql` catalog queries on `localhost:5433`.
- Result: PostgreSQL 16.15, data directory `/Users/ayushpatel/Desktop/Adbms/postgres-debug-data`, port 5433. The accessible `postgres` database contains only five public tables: `actors`, `courses`, `movies`, `roles`, `students`. Databases listed: `postgres`, `template1`. No JOB database or JOB relation names were found.
- Planner settings observed: `seq_page_cost=1`, `random_page_cost=4`, `cpu_tuple_cost=0.01`, `cpu_index_tuple_cost=0.005`, `cpu_operator_cost=0.0025`, `effective_cache_size=524288`, `work_mem=4096`, `join_collapse_limit=8`, `from_collapse_limit=8`, `geqo_threshold=12`.
- Interpretation: WP0 cannot reach its done condition (`psql` executes JOB query 1a and EXPLAIN works). Existing Calcite model references `postgres` and `public`, which do not currently provide JOB relations.
- Safety note: `pg_ctl status` initially said no server was running, but an attempt to start the cluster failed due to a pre-existing shared-memory block; lsof showed PID 45574 listening on 5433. The process was not terminated. A read-only SQL connection succeeded after approved access. During the session, PostgreSQL updated tracked system/cache files and `postgres-job.log` grew due to debug logging. These files are preserved and excluded from this work's commit.

## E-002 — JOB query selection

- Hypothesis: Canonical queries 1a, 2a, 3a provide a small initial workload appropriate for Phase 1.
- Setup: Chose three queries suggested by `agent.md`; read their SQL from the canonical JOB query repository.
- Result: Query 1a joins `company_type`, `info_type`, `movie_companies`, `movie_info_idx`, `title` (5 tables); 2a joins `company_name`, `keyword`, `movie_companies`, `movie_keyword`, `title` (5); 3a joins `keyword`, `movie_info`, `movie_keyword`, `title` (4). SQL files are under `queries/job/`.
- Interpretation: Query inputs are ready, but execution awaits the JOB schema/data.
- Sources: [1a.sql](https://github.com/gregrahn/join-order-benchmark/blob/master/1a.sql), [2a.sql](https://github.com/gregrahn/join-order-benchmark/blob/master/2a.sql), [3a.sql](https://github.com/gregrahn/join-order-benchmark/blob/master/3a.sql).

## E-003 — Recheck the helper-selected cluster

- Hypothesis: The Homebrew cluster selected by the helper's `base/16388` marker may contain the JOB database that was not present in `postgres-debug-data`.
- Setup: Read the latest session/audit notes, ran the corrected helper's `status`, inspected `pg_controldata` for `/opt/homebrew/var/postgresql@16`, checked port 5433, and read the process command line.
- Result: Candidate cluster initially reported `shut down`; the current 5433 listener is PID 45574 and belongs to `/Users/ayushpatel/Desktop/Adbms/postgres-debug-data`. Starting candidate via helper at 5433 failed with address-in-use; PID 65891 exited. Added `PGPORT` override. The helper background start on 5434 reported ready but did not persist with the command session. Starting the candidate with `pg_ctl` on 5434 succeeded. Catalog output showed PostgreSQL 16.15, databases `template1`, `postgres`, and `job` (OID 16388). The `job` database has all 21 expected public IMDb tables; it initially exposed 108 analyzed columns.
- Interpretation: The previous blocker was resolved by selecting the second, pre-existing cluster and separating ports. Keep sample cluster on 5433; JOB cluster uses 5434.

## E-004 — JOB statistics and planner settings

- Hypothesis: After ANALYZE, PostgreSQL catalog statistics and cost parameters can be exported for every relation used by the selected queries.
- Setup: Connected as `ayushpatel` to `job` on port 5434 and ran `ANALYZE;`. Catalog timestamps in `pg_stat_all_tables.last_analyze` show all 21 public relations analyzed between `2026-11-11 03:07:03.870396+05:30` and `2026-11-11 03:07:14.616275+05:30`. Ran `analysis/extract_pg_stats.py`.
- Command: `python3 analysis/extract_pg_stats.py --host localhost --port 5434 --user ayushpatel --database job --psql postgres-debug-install/bin/psql`
- Result: `wrote data/stats/pg_stats.json (9 relations)` and `wrote data/stats/pg_cost_params.json (18 settings)`. For example, `title` is 2,528,764 tuples/36,008 pages, `movie_info` 14,850,677/161,648, and `movie_keyword` 4,523,930/24,480. Cost settings include `seq_page_cost=1`, `random_page_cost=4`, `cpu_tuple_cost=0.01`, `cpu_index_tuple_cost=0.005`, `cpu_operator_cost=0.0025`, `work_mem=4096`, `effective_cache_size=524288`; join-collapse limits are 8 and GEQO threshold is 12.
- Interpretation: PostgreSQL-side statistics are ready for Calcite alignment. These settings do not by themselves establish a matching Calcite cost model.

## E-005 — PostgreSQL baseline plans

- Hypothesis: Queries 1a/2a/3a can be captured using standard DP join enumeration by disabling GEQO for each run.
- Setup: `analysis/capture_pg_plans.py` runs each SQL file with `geqo=off`, `join_collapse_limit=8`, and JSON EXPLAIN ANALYZE including buffers and verbose output.
- Command: `python3 analysis/capture_pg_plans.py --host localhost --port 5434 --user ayushpatel --database job --psql postgres-debug-install/bin/psql`
- Result: 1a Aggregate cost 19,537.11, 250.469 ms; 2a Aggregate cost 3,929.75, 2,376.607 ms; 3a Aggregate cost 74,402.07, 1,181.914 ms. Plans are saved in `data/plans/pg_{1a,2a,3a}.json`. `analysis/summarize_plans.py` wrote 3 root rows and 36 node estimates into `data/results/`.
- Interpretation: PG baseline plans and estimated/actual node rows now exist. They do not yet support cross-engine or pruning conclusions.

## E-006 — Logging task Step 1 reconnaissance

- Hypothesis: The previously identified JOB cluster and generated artifacts still exist and can reproduce the first query.
- Setup: Read `agent.md`, current brain index/state/latest session, inspected repository files, checked candidate server status, started `/opt/homebrew/var/postgresql@16` on port 5434 with `pg_ctl`, and connected as `ayushpatel` to `job`.
- Output: `SELECT version(), current_database(), current_user` returned PostgreSQL 16.15, `job`, `ayushpatel`; catalog query returned 21 public tables. `psql -f queries/job/1a.sql` returned one aggregate row: `(A Warner Bros.-First National Picture) (presents) | A Clockwork Orange | 1934`. `analysis/capture_pg_plans.py ... 1a` wrote `data/plans/pg_1a.json` with root `Aggregate`, cost `19537.11`, rows `1`, execution `113.97 ms`.
- Inventory: PG plan/stat/result artifacts cover the three selected queries. Calcite plan and JSONL exist only for 1a. Existing Calcite events have `ts` and omit `seq`, `join_order`, `startup_cost`, and `dominated_by`; base `JdbcTableScan` nodes show 100-row estimates. No `docs/log_schema.md`, PG JSONL, `analysis/summarize.py`, or `ui/app.py` exists.
- Interpretation: Step 1 is complete and the database blocker is resolved. The remaining work starts with the requested schema; existing Calcite logging and estimates need correction before comparison.

## E-007 — Shared JSONL schema and validator

- Hypothesis: A strict validator can enforce one stable record shape before engine logs feed analysis.
- Setup: Copied `agent.md` to `AGENT_PLAN.md`; wrote `docs/log_schema.md` and `analysis/validate_log.py` with exact keys, scalar types, event/reason enums, per-file sequence monotonicity, and query/engine consistency.
- Result: A one-record temporary schema-conforming fixture passed. The current Calcite 1a file failed validation with `invalid: 8060 error(s) across 2015 line(s)`; first line lacked `dominated_by`, `join_order`, `seq`, `startup_cost`, included `ts`, and used an invalid reason value.
- Interpretation: Step 2 is complete. The old Calcite trace is an input to replace in Step 4, not a valid shared log.

## E-008 — PostgreSQL path and DP-search JSONL instrumentation

- Hypothesis: A default-off GUC can emit path candidate and pruning records during planning without changing normal runs.
- Setup: Saved pre-existing nested tooling edits to `pg/existing_changes.patch`, instrumented `add_path`, `add_path_precheck`, `join_search_one_level`, and `make_join_rel`, built PostgreSQL 16.15 with debug/assertions, installed it to `postgres-debug-install/`, and restarted JOB on port 5434.
- Run: `python3 analysis/run_pg_instrumented.py`; each query uses `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` with `geqo=off`, `join_collapse_limit=20`, `from_collapse_limit=20`, and `pg_prune_log=on`.
- Result: `pg_1a.jsonl` has 3,852 records, `pg_2a.jsonl` 3,883, `pg_3a.jsonl` 1,832. Each validates. Per-level generated/retained/pruned counts are recorded in the final session note and report notes. For each level, generated >= retained. Each final join pathlist has one snapshot and the chosen join order matches the join subtree shown by EXPLAIN.
- Interpretation: PostgreSQL events distinguish early precheck rejects, add_path rejects, and later removal of a previously accepted path. Final retained counts are replayed by path ID; they are not counts of every intermediate accepted event.

## E-009 — Calcite row counts and Volcano listener logs

- Hypothesis: Wrapping JDBC tables with PG row-count statistics will remove Calcite's default 100-row table estimates and shared-schema listener output can be captured for all queries.
- Setup: Added `StatsJdbcSchemaFactory`, changed the model, and attached a `RelOptListener`. Used Volcano bottom-up (`setTopDownOpt(false)`) with `JOIN_TO_MULTI_JOIN` and `MULTI_JOIN_OPTIMIZE`; `JOIN_ASSOCIATE` was removed after it threw on enumerable physical nodes.
- Result: Maven package succeeded. Calcite logs validate: 1a 4,478 records, 2a 1,762, 3a 5,495. Generated/chosen/pruned: 1a 1,274/20/0; 2a 662/22/0; 3a 1,531/17/0. Rule attempts/productions: 1a 1,682/1,502; 2a 608/470; 3a 2,113/1,834. Plans and memo dumps were written for all three queries.
- Interpretation: Calcite's generated/retained/pruned operational units differ from PostgreSQL's path candidate units. Calcite currently emits no `relDiscarded` events in these runs, so pruned is zero.

## E-010 — Log-only row-estimate alignment

- Setup: `python3 analysis/estimates_alignment.py` reads only the PostgreSQL and Calcite JSONL logs. PG base rows are in path `extra.base_rows`; filtered rows come from level-1 `SeqScan` candidates. Calcite base rows come from chosen `JdbcTableScan`; filtered rows from chosen one-relation Calc/filter nodes.
- Result: 22 base/filtered rows. All 14 base table appearances align exactly. Seven filtered rows exceed 10%: 1a `it` 1 vs 16.95 (1,595%); 1a `mc` 13,010 vs 163,070.5625 (1,153.4248%); 2a `cn` 9,768 vs 35,249.55 (260.8676%); 2a `k` 1 vs 20,125.5 (2,012,450%); 3a `k` 1,355 vs 33,542.5 (2,375.4613%); 3a `mi` 137,538 vs 3,712,669.25 (2,599.3771%); 3a `t` 1,018,704 vs 1,264,382 (24.1167%).
- Interpretation: Base counts use shared PG reltuples. Calcite filter estimates still use default heuristics; the per-column stats are loaded but not connected to eqsel/eqjoinsel or histogram selectivity. No alignment values are inferred for missing log events.

## E-011 — Inject PG cardinalities into Calcite (2026-11-15)

- Setup: Implemented a `RelMdRowCount` subclass, chained it before the existing cluster provider, invalidated the metadata query, and unwrapped `RelSubset`/`HepRelVertex`. Loaded base and filtered scan values from PG path logs; selected join-set values from PG EXPLAIN, with PG path logs for other relation sets. Added a metadata probe and one-time debug confirmation.
- Initial failure: the first custom handler was not dispatched. A direct `cluster.getMetadataQuery().getRowCount(rel)` probe after provider installation and `PG_ROWCOUNT_PROVIDER_CALLED` debug output verified the revised dispatch.
- Run: Maven package; reran Calcite bottom-up and top-down for all selected queries. Every missing key now emits a `pg_rowcount_fallback` JSONL record.
- Result: `estimates_alignment.csv` contains 58 pairs: 30 matched and within 10%, 28 unmatched PG join sets unknown. No matched pair exceeds 10%. All nine PG/Calcite JSONL traces validate.
- Current chosen joins and pruning counts: see `data/results/join_order_comparison.csv`, `pruning_summary.csv`, and `calcite_topdown_summary.csv`. Calcite chosen orders differ from PG on all three queries; the pre-alignment Calcite orders are retained in `join_order_pre_alignment.csv`.
- UI check: clean `streamlit run ui/app.py` succeeded after activating `.venv` and installing `requirements.txt`; on the first interactive launch, leaving Streamlit's optional email prompt blank starts the server. Host display capture is unavailable, so screenshot steps are in `report/SCREENSHOT_GUIDE.md` and no image is claimed as saved.

## 2026-11-16 — Audit Phase A: analysis and artifact integrity

- **Hypothesis:** The existing optimizer traces validate and remain unchanged while generated analysis adds explanatory findings and unknown-estimate context.
- **Setup:** On `phase1-ui`, saved SHA-256 hashes for the nine JSONL traces and nine plan artifacts, ran all nine `analysis/validate_log.py` invocations, then `analysis/summarize.py`, `analysis/estimates_alignment.py`, and `analysis/build_viz_data.py` in order.
- **Result:** Validators passed with PG record counts 3,852 / 3,883 / 1,832; Calcite bottom-up 6,809 / 2,173 / 4,964; Calcite top-down 6,738 / 3,712 / 4,235. Summary wrote five CSVs and a detailed findings report. Alignment wrote 58 comparisons and `alignment_summary.md`: 30 matched, all 30 within 10%, and 28 unmatched. UI data rebuilt for all three queries with SQL populated from `queries/job/*.sql`. All saved log/plan hashes verified unchanged.
- **Interpretation:** Unknown alignment rows mean no exact alias-set/node-category row was found in the Calcite event trace; they do not prove the optimizer never represented the set. PG and Calcite pruning ratios retain different definitions.

## 2026-11-16 — Java experiment cleanup and CSS formatting

- **Hypothesis:** Five exploratory Java entry points are not needed by the maintained runner and can be removed without breaking compilation; CSS can be formatted without visual rule changes.
- **Setup:** Searched Maven and Java references; removed `Best.java`, `Main.java`, `NoHep.java`, `NoHepNoJdbc.java`, and `Test.java`; ran `mvn -q compile`. Formatted `ui/viz/style.css` and compared a whitespace/comment-insensitive token stream to the committed source.
- **Result:** Maven compilation completed successfully. CSS token-preserving comparison returned `True`.
- **Interpretation:** Main workload code is `JobCalciteRunner`; unreferenced samples were legacy experiments. CSS declarations/selectors remain unchanged.

## 2026-11-16 — Phase C chosen-plan and result summaries

- **Hypothesis:** The six selected-plan artifacts can be paired by alias sets to describe where each optimizer first combines relations without inventing chronological order for independent joins.
- **Setup:** Ran `analysis/compare_join_orders.py`, `analysis/summarize.py`, and `analysis/estimates_alignment.py`; reviewed the resulting Markdown/CSVs.
- **Result:** Chosen join-order comparison has `same_join_order=False` for 1a, 2a, and 3a. Smallest selected join sets differ for each query. Alignment retains 58 rows: 30 matching (all within 10%) and 28 unknown.
- **Interpretation:** The plans establish selected-order divergence but do not isolate causes among search strategy, operators, costs, and remaining estimate coverage. The written findings make this limitation explicit. Cross-engine cost estimates are not numerically compared.

## 2026-11-16 — Phase E end-to-end verification

- **Hypothesis:** The checked-in Phase 1 artifacts and presentation can be rebuilt and served from the active environment without changing raw optimizer evidence.
- **Setup:** Ran `mvn -q compile`; validated each of the nine PG/Calcite bottom-up/top-down traces; reran summary, alignment, selected-plan comparison, visualization-data build, and offline export. Ran Streamlit AppTest, launched `ui/app.py` on port 8504, checked health and page HTTP responses, and hash-compared all source logs/plans to the pre-review values.
- **Result:** Compile passed; all nine validators passed; analysis and UI builders succeeded; AppTest had zero exceptions for each query selection; `/_stcore/health` returned `ok`; `/` returned HTTP 200; 18 log/plan hashes were unchanged; eight screenshot files exist.
- **Interpretation:** Reproduction and service startup work. Automated screenshot recapture is still limited by unavailable Playwright/PyPI, tracked in P-011. The app now uses supported `st.iframe` and requires Streamlit >=1.56.

## 2026-11-16 — Seeded three-query JOB demonstration

- **Hypothesis:** The PG/Calcite logging and analysis pipeline can accept additional 3–5 relation JOB queries without adding query-specific IDs to its logic.
- **Setup:** Sampled three query IDs with `random.Random(20261116)` from the 20 local canonical JOB queries with 3–5 relations, excluding baseline 1a/2a/3a. Selected 3b (4 relations), 5b (5), 6f (5). Refreshed `data/stats/pg_stats.json` by discovering relations from all SQL files; ran instrumented PG with GEQO off and full join collapse; ran Calcite bottom-up and top-down; validated all nine added logs; regenerated summaries and dashboard payloads.
- **Result:** Added PG traces with 1,836 / 3,912 / 3,943 records for 3b/5b/6f. Calcite bottom-up records: 4,959 / 1,935,649 / 10,128; top-down: 4,235 / 958,526 / 13,974. Every added JSONL validated. Alignment CSV has 15 / 23 / 21 rows: 10 / 21 / 15 matched pairs respectively, no matched pair over 10%, and 5 / 2 / 6 unmatched. Selected join order differs for 3b and 5b; 6f matches alias order but selected physical join operator differs. Exact count and per-level tables are in `report/DEMO_RUN.md` and generated `data/results/*.csv`.
- **Interpretation:** Discovery is no longer fixed to the original three IDs. A 5-table Calcite query can produce millions of trace events; raw files remain complete, while UI replay/memo record lists are deterministically sampled and exact aggregates are preserved. PG retained paths and Calcite best-per-subset retained expressions have different meanings.


## 2026-11-17 — Explicit JOIN SQL equivalence and fresh optimizer traces

- **Hypothesis:** Converting the six canonical JOB SQL files to explicit inner joins preserves query results while making join predicates visible for the demo.
- **Setup:** Moved each original equality predicate to the corresponding `JOIN ... ON`, retained single-table filters in `WHERE`, and synchronized `queries/job/` with `data/queries/job/`. Executed old and new forms on PostgreSQL 16 at port 5434 with GEQO disabled and join/from collapse 20. Compared results and EXPLAIN plan structure/cost/rows. Then reran all six PG instrumented queries, all six Calcite bottom-up/top-down runs, validated the 18 traces, and regenerated analyses/UI/offline export.
- **Result:** Old and explicit forms returned identical SQL result values for all six queries. PostgreSQL root order strings stayed the same in the old/new check, while plan shape/cost changed for 2a, 3a, 3b, and 6f; therefore the new traces were regenerated. All 18 current logs validated. Streamlit AppTest passed for 3b/5b/6f with six selector choices.
- **Interpretation:** The previous files did contain joins semantically—the comma-separated FROM tables plus WHERE equalities were implicit inner joins—but explicit `JOIN ... ON` is clearer for the intended classroom comparison. Syntax changes can affect optimizer normalization/costing; current UI/logs now align with the explicit SQL.

## 2026-11-18 — PG-derived Calcite costs and small Faker workload

- **Hypothesis:** Replacing Calcite-native self-costs with one scalar built from PostgreSQL table stats, row estimates, and cost GUCs reduces cost-model confounding; a small synthetic join query makes the shared basis easy to inspect.
- **Setup:** Created `phase1-pg-cost-model`; built Calcite; installed `PgCostMetadataProvider` with `PgEstimateMetadataProvider`; used JOB query 1a as a check. Generated a deterministic Faker dataset (seed 20261118), loaded it in the separate `adbms_sim` schema, ran ANALYZE, exported isolated PG stats, then instrumented a five-relation `enrollment_path` query in both engines. Metadata is installed before Volcano root registration; listener captures search after this installation.
- **Observed output:** `mvn -q -DskipTests package` succeeded. JOB Calcite 1a log validates with 17,001 records. Synthetic PG log: 1,575 events, root Aggregate, cost 25.57, rows 50, execution 1.181 ms. Synthetic Calcite log validates with 2,155 records; final dispatch prints `PG_ROWCOUNT_PROVIDER_CALLED kind=aggregate set={c,d,e,i,s} rows=50`, `PG_ROWCOUNT_PROVIDER_PROBE rows=50`, and `PG_COST_PROVIDER_PROBE scan=[adbms_sim, enrollment] self_cost={0.0 rows, 3.8 cpu, 0.0 io}`.
- **Result:** PostgreSQL ANALYZE row estimates were department 120, student 150, instructor 120, course 140, enrollment 180. The generated alignment CSV has 19 pairs: 11 represented base/filter/join/aggregate pairs match PG exactly; eight PG join sets have no Calcite generated node and remain unknown. Both selected plans use `((((e,s),c),i),d)` with HashJoin. PG cost 25.57; Calcite PG scalar 26.675 (4.32% higher). The chosen Calcite plan leaves `term` filtering above the join tree, whereas PG applies it during the enrollment scan.
- **JOB limit:** PG 1a plan cost 19,537.11 vs Calcite `pg_scalar_v1` 209,722.485 because PG uses index scans that Calcite's JDBC physical plan does not offer.
- **Interpretation:** The common-node PG-derived model gives a close scalar on this synthetic workload, but full JOB plans are not directly comparable due to access-path/physical-operator mismatch and missing PostgreSQL path-specific formulas. Matching row estimates do not eliminate the filter-placement difference. Do not replace the historical six-query Phase 1 results with these test artifacts.

## 2026-11-18 — Live PostgreSQL event API and DP UI (Part A)

- **Hypothesis:** PostgreSQL path events captured directly from planner notices can drive a generic UI for user-supplied joins without reading precomputed per-query result files.
- **Setup:** Rebuilt/installed the instrumented PG source; restarted the JOB cluster at port 5434; launched FastAPI; issued HTTP `POST /optimize` requests for the five-table `adbms_sim` join and JOB 1a. Built the Vite frontend and tested `/`, `/health`, `/examples`, and `/optimize` routes.
- **Observed output:** `adbms_sim`: HTTP 200, 1,583 events, 4 level starts + 4 ends, 323 join events with child IDs, not truncated, Aggregate plan root. JOB 1a: HTTP 200, 3,994 events, 4 level starts + 4 ends, 673 child-link events, not truncated, Aggregate plan root. Static root, health, and examples returned HTTP 200.
- **Interpretation:** psycopg's notice handler provides the live event stream as an in-memory response; no log tailing or precomputed results are involved. This verifies PG only; Calcite service remains Part B.

## 2026-11-18 — Live Calcite integration and typed join (Part B)

- **Hypothesis:** The current SQL's live PG event/EXPLAIN estimates and PostgreSQL statistics can be injected into the Calcite Volcano runner per request, allowing the two planners to compare on the same live relation/cardinality inputs.
- **Setup:** FastAPI captures PG notices, disables `pg_prune_log` immediately after the EXPLAIN, snapshots `pg_class`, `pg_stats`, and cost GUCs, writes unique run-ID artifacts, then launches `JobCalciteRunner` with the current SQL, live PG trace, live EXPLAIN, and `pg_scalar_v1` providers. Calcite is case-insensitive for unquoted PostgreSQL identifiers. Tested `/`, `/health`, `/examples`, `/optimize` over HTTP, plus an unquoted three-table SQL string typed directly into the request.
- **Observed output:** Final HTTP simulation run `dcc35e609e97`: PG 1,579 events; Calcite 2,155; neither truncated; row-count provider called; all four DP boundaries present; both JSONL logs validate. JOB 1a run `3449530e5c14`: PG 3,990; Calcite 17,001; neither truncated; row-count provider called; four DP boundaries; both logs validate. Typed join run `ed665d4c3415`: PG 345; Calcite 1,655; row-count provider called; both logs validate. Root `Aggregate` returned in each PG plan.
- **Plan check:** PG chosen path order matches the reconstructed EXPLAIN tree for all three runs. Simulation: PG and Calcite root events both show `((((e,s),c),i),d)`. JOB 1a: PG `((((mi_idx,it),mc),ct),t)` vs Calcite `((((ct,mc),mi_idx),t),it)`. Typed join: PG `((e,c),s)` vs Calcite `((s,e),c)`. The Calcite plan dump begins with the same chosen root expression/order logged by `relChosen`.
- **Issues and corrections:** Unquoted `adbms_sim` was normalized by Calcite to uppercase and failed validation; connection setting `caseSensitive=false` fixed it. Setup `SELECT set_config(...)` was accidentally logged before EXPLAIN; moving `pg_prune_log=on` to the last setting fixed empty query fields and duplicate seq. Keeping the GUC on during metadata queries caused one PostgreSQL backend SIGSEGV via stale planner-local state; disabling it after EXPLAIN prevented recurrence. The server recovered automatically and no cluster files were reinitialized.
- **Interpretation:** User SQL is not looked up in the query directory; only sample SQL in `/examples` is loaded from the repo. Each live request snapshots current PG stats and writes run-specific logs/plans. `pg_scalar_v1` and row estimate injection reduce cardinality/cost-model differences but do not claim full path-level PostgreSQL cost parity; see [[docs/cost_model]].

## 2026-11-30 — Recorded matching rows for live query presets

The live summary shows rows estimated before aggregation separately from the root estimate. All six JOB presets use scalar `MIN()` aggregates and therefore produce one output row, even when no rows match.

[`data/results/matching_rows.csv`](../data/results/matching_rows.csv) records exact PostgreSQL counts from the local JOB and Faker datasets. For each preset, a read-only `SELECT COUNT(*)` used the preset’s `FROM`, `JOIN`, and `WHERE` clauses, with its projection and any `GROUP BY` removed. Counts are associated with the schema and SHA-256 of the trimmed preset SQL without its trailing semicolon. These are recorded measurements, so a later run against changed data can differ. The live planner continues to use estimates. For a parallel PostgreSQL aggregate, the plan can report its input estimate per participant, while the recorded count covers the full result.
