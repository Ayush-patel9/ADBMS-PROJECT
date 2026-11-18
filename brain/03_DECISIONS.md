# Decisions

## D-001 — Use branch `phase1-recon`

- Date: 2026-11-10
- Decision: Keep this work on a dedicated `phase1-*` branch, beginning with `phase1-recon`.
- Why: Required by `agent.md`; separates this work from the original `main` branch.
- Alternatives: Work directly on `main` (rejected because the plan explicitly forbids it).

## D-002 — Preserve the existing PostgreSQL checkout and data directory

- Date: 2026-11-10
- Decision: Do not kill the server process on port 5433, remove shared memory, overwrite source changes, or reinitialize the cluster.
- Why: The process/data state is ambiguous and the nested checkout has user modifications. The required experiment can wait until the JOB database is identified.
- Alternatives: Restart or reinitialize immediately (rejected as destructive/ambiguous).

## D-003 — Start with canonical JOB queries 1a, 2a, and 3a

- Date: 2026-11-10
- Decision: Use the three small queries explicitly suggested by `agent.md` and sourced from the canonical JOB query repository.
- Why: They cover 4–5 relations and a mix of filters and join predicates while remaining suitable for a first pass.
- Alternatives: Reuse the existing custom `char_name/cast_info/title` query (rejected because it is not one of the named JOB queries and the current database does not have those relations).
- Source: [gregrahn/join-order-benchmark](https://github.com/gregrahn/join-order-benchmark).

## D-004 — No result claims without workload logs

- Date: 2026-11-10
- Decision: Do not report costs, runtimes, row-estimate alignment, or pruning counts until produced by the benchmark data and stored under `data/`.
- Why: Required by `agent.md` and the target database is not loaded.

## D-005 — Use a separate port for the candidate JOB cluster

- Date: 2026-11-11
- Decision: Preserve the active sample database on port 5433 and run the separate Homebrew cluster on port 5434 when inspecting it.
- Why: The active process on 5433 belongs to `postgres-debug-data`; the helper's candidate JOB cluster is `/opt/homebrew/var/postgresql@16`. Starting both on the configured default would fail with address-in-use. No existing process will be terminated.
- Implementation: Add `PGPORT` override to `pg-debug-setup.sh`; default remains 5433.

## D-006 — Use the requested work branch

- Date: 2026-11-15
- Decision: Continue on `phase1-logging`, created from the current repository tip.
- Why: The current task explicitly requires this branch. Existing generated data edits and the untracked screenshot were preserved.

## D-007 — Treat `agent.md` as the repository plan until clarified

- Date: 2026-11-15
- Decision: Use `agent.md` as the source plan and keep `AGENT_PLAN.md` as a byte-identical copy, per the user's instruction.
- Why: Both required filenames now exist without diverging instructions.

## D-008 — Freeze the user-provided JSONL schema

- Date: 2026-11-15
- Decision: Use the 14 top-level fields and enumerations in `docs/log_schema.md`; do not add engine-specific top-level columns.
- Why: The user requires one schema for both optimizers and will consume files downstream.
- Nullability: `cost`, `startup_cost`, and `rows` are null only when an event has no corresponding value; zero is not used as a substitute.

## D-009 — Run the PostgreSQL dynamic-programming search

- Date: 2026-11-15
- Decision: Set `geqo=off`, `join_collapse_limit=20`, and `from_collapse_limit=20` for each JOB query, and include those settings in a JSONL `RunHeader` event.
- Why: The selected queries have 4–5 relations and must run through PostgreSQL's DP join search for comparable per-level events.

## D-010 — Use Calcite Volcano bottom-up with MultiJoin reorder rules

- Date: 2026-11-15
- Decision: Set Volcano top-down optimization off and add `JOIN_TO_MULTI_JOIN` plus `MULTI_JOIN_OPTIMIZE`.
- Why: These logical rules reorder the join before enumerable implementation; direct `JOIN_ASSOCIATE` failed by matching a physical enumerable join.

## D-011 — Preserve Calcite statistics limits explicitly

- Date: 2026-11-15
- Decision: Supply PG `reltuples` to Calcite table statistics and load the per-column JSON into the schema wrapper, while recording that current selectivity estimation does not yet consume PG MCV/histogram values.
- Why: `Statistic` accepts row counts and key/collation metadata, but not a PostgreSQL column-statistics payload. Do not describe this as eqsel/eqjoinsel parity.
- Cost note: Calcite log `cost` stores `cpu + io`; rows/cpu/io components are preserved in `extra.calciteCost`, and `startup_cost` is null.

## D-012 — Calibrate Calcite row counts by PG estimate injection

- Date: 2026-11-15
- Decision: Chain the custom `RelMdRowCount` provider before Calcite's default provider, invalidate the metadata query, and unwrap `RelSubset`/`HepRelVertex` to derive alias sets.
- Why: The original provider dispatch attempt did not affect estimates; a direct probe plus a one-time debug line then confirmed custom handler dispatch.
- Consequence: Matched scan/join-set estimates now align from PG log/EXPLAIN rows. This is calibration by injection, not an eqsel/eqjoinsel port; unmatched relation sets remain unknown.

## D-013 — Keep pruning counts optimizer-specific

- Date: 2026-11-15
- Decision: Count Calcite duplicate/bound productions as its pruning events and report best-per-subset retained separately; count PG DP pathlist survivors separately.
- Why: Calcite `relDiscarded` does not expose a cause and cannot support a claim that no pruning happened. Memo expressions and PG paths are different units.
- Consequence: Per-engine ratios are reported with their definitions and are not described as directly comparable probabilities.

## D-014 — Precompute presentation data before rendering

- Date: 2026-11-15
- Decision: `analysis/build_viz_data.py` creates one data JSON per JOB query; the Streamlit and standalone frontends consume only these prepared files.
- Why: The visualization should render offline without parsing 30+ MB of JSONL/plans in the browser, while keeping all presented evidence tied to recorded artifacts.
- Input boundary: The builder reads optimizer logs, plan files, results CSVs, and the query SQL needed to populate the requested `meta.sql`. The UI itself reads only `ui/data/*.json`.
- Limits: PG join-search events omit left/right relation-set IDs, so the visualization will not draw inferred DP lattice edges. Calcite logs expose memo totals but not individual RelSubset identities; those will be labeled `not logged`.


## D-015 — Keep the presentation UI evidence-bound and offline

- Date: 2026-11-15
- Decision: Build the frontend from per-query prepared JSON, vendor D3 and html2canvas, and provide a single-file offline HTML export alongside Streamlit.
- Why: The live UI should read only prepared artifacts under `ui/data/`, work without a CDN, and be easy to present or share offline.
- Presentation limits: DP transitions and individual Calcite RelSubset membership are labeled not logged if absent from source traces. PG and Calcite costs and retained counts remain engine-native.

## D-016 — Include SQL in prepared UI data from canonical query files

- Date: 2026-11-16
- Decision: `analysis/build_viz_data.py` reads `queries/job/<query>.sql` to populate `meta.sql`; the browser and Streamlit UI still read only prepared `ui/data/*.json`.
- Why: The presentation audit explicitly requires displaying SQL, and SQL is not embedded in the optimizer log or plan artifacts. The canonical workload files are the source of truth for query text.
- Boundary: This is a data-builder input exception; no live database access is added to the UI.

## D-017 — Present inferred optimizer structure as inferred

- Date: 2026-11-16
- Decision: The DP lattice may show candidate relation-set splits inferred from disjoint alias sets, but every such edge must use a dashed visual and be labeled inferred. Replay positions across engines are normalized within each trace and must not be described as synchronized time.
- Why: The raw PG event schema does not record left/right relation-set IDs and the two log streams have independent sequence numbers.
- Consequence: The UI supports an explanatory search-space walkthrough while preserving the distinction between recorded events and derived display structure.

## D-018 — Describe selected join differences without causal claims

- Date: 2026-11-16
- Decision: The plan comparison groups join nodes by alias-set size and reports the smallest join set as the first visible construction point; same-size joins are not assigned a temporal order. It reports differences without attributing them to a single optimizer mechanism.
- Why: Chosen plan trees show the outcome, but do not isolate effects from cost models, search strategy, operator alternatives, or estimate coverage.
- Consequence: Phase C analysis and the paper should treat join-order divergence as an observation and reserve causal claims for controlled plan forcing.

## D-019 — Source report metrics from committed result CSVs

- Date: 2026-11-16
- Decision: All experimental count, ratio, estimate, selected-order, and cost values in `report/REPORT.md` are transcribed or formatted from `data/results/*.csv`; background claims cite primary papers or official documentation.
- Why: The report must be independently auditable and must not introduce figures absent from the analysis outputs.
- Consequence: Detailed per-join plan parsing remains in `join_order_analysis.md`; the main numerical comparison uses `join_order_comparison.csv`.

## D-020 — Use Streamlit's supported iframe API

- Date: 2026-11-16
- Decision: Embed the trusted, locally generated dashboard with `st.iframe` and require Streamlit 1.56 or newer.
- Why: The clean AppTest showed the interface runs on Streamlit 1.67, while the older `st.components.v1.html` API emitted a deprecation warning. Streamlit documents `st.iframe` as the supported option for interactive HTML; `st.html` sanitizes/ignores JavaScript by default.
- Consequence: The iframe continues running the D3 dashboard and avoids a deprecated helper. The iframe content is generated solely from project-owned HTML/JS and prepared local data.

## 2026-11-16 — Dynamic query discovery and presentation bounds

- Query IDs are discovered from SQL plus complete PG/Calcite artifacts rather than fixed to `1a`/`2a`/`3a`. The added demo sample is seeded from the canonical JOB corpus and documented separately from the baseline report.
- Preserve full raw JSONL traces for replay/audit. The interactive event timeline is deterministically sampled to 12,000 records per query, and Calcite memo detail displays up to 16 representative entries per relation-set group. Exact memo/duplicate totals and all analytical CSVs continue to be computed from full logs. The UI labels these sampled lists explicitly to keep large query runs usable in a browser.
- The Phase 1 report remains scoped to its original 3 queries; its CSV references now point to `data/results/baseline_phase1/`. New random-sample numbers live in `report/DEMO_RUN.md` and the current top-level results.


## 2026-11-17 — Use explicit inner-join syntax in all JOB SQL

- Rewrote the six workload statements from comma-separated `FROM` lists into explicit `INNER JOIN ... ON` expressions, keeping the same equality predicates and single-table filters.
- Reason: the research and UI demonstrate join-order choices; visible join operators and predicates make the workload understandable to a reviewer without relying on implicit SQL semantics.
- Validation: old vs new result values match for all six. PostgreSQL plan/cost changes and Calcite plan selections were refreshed from the new SQL instead of reusing stale traces.

## D-018 — Use one PG-derived scalar cost basis in Calcite (partial parity)

- Date: 2026-11-18
- Decision: Install a custom `RelMdNonCumulativeCost` provider before Volcano root registration. Use PostgreSQL relation stats and cost GUCs to cost common Calcite scans, filters, joins, projections, and sorts in one additive scalar.
- Why: PG-derived cardinalities with Calcite-native cost were confounded; the primary experiment should share cardinalities, cost constants, and common-node formulas.
- Limit: This does not port all `costsize.c` path logic or give Calcite PG index/parameterized/parallel alternatives. Keep the model labeled `pg_scalar_v1`; do not claim exact engine-cost equality. Missing scan stats now fail instead of silently costing as zero.
- Evidence: final simulation totals differ by 4.32%; JOB 1a remains 10.73x due to index-path availability and costs. See [`docs/cost_model.md`](../docs/cost_model.md).

## D-019 — Keep the Faker workload isolated in its own PostgreSQL schema

- Date: 2026-11-18
- Decision: Use a deterministic five-table dataset in `adbms_sim`, separate stats directory/model, SQL files, and unique trace IDs; never replace JOB data or `data/stats/`.
- Why: Keep the synthetic test reproducible and prevent small-table stats from contaminating JOB comparisons.
- Validation: primary/unique keys and foreign keys passed SQLite in-memory validation; PostgreSQL loaded the same seed, ANALYZE reported the intended row counts, and PG/Calcite logs pass the shared schema validator.

## D-020 — Keep pushed-filter behavior visible in the cost comparison

- Date: 2026-11-18
- Decision: Enable Calcite `FILTER_INTO_JOIN` and charge filter/Calc predicates against input rows using PG `cpu_operator_cost`, but do not force a scan placement that the planner did not choose.
- Why: The synthetic trace shows Calcite's chosen plan retains `term` filtering above the joins, while PG applies it during the enrollment scan. Hiding that difference would make the scalar cost comparison misleading.
- Consequence: Report aggregate output from its injected PG plan value and show filter placement separately; matched row counts do not mean the chosen operators apply predicates at identical locations.

## D-021 — Inject aggregate output rows from PostgreSQL EXPLAIN

- Date: 2026-11-18
- Decision: Extend the row-count provider to key aggregate estimates by the aggregate node's child alias set and take the chosen PG EXPLAIN `Plan Rows` value.
- Why: Calcite's default group-count heuristic produced a different root estimate on the synthetic query even when base and join-set rows were aligned.
- Validation: The simulation root now reports 50 rows in both engines. This remains calibration from an observed plan, not a general group-cardinality estimator.
# D-019 — Separate the live API event payload from persisted Phase 1 JSONL (2026-11-18)

- **Decision:** Keep the existing persisted JSONL schema unchanged. Add a documented, additive live API event payload with explicit `type`, `status`, `path_id`, child path IDs, relation aliases, and level boundaries.
- **Why:** The live interface needs reversible event replay and stable within-run path references, while old analysis outputs and their frozen schema must remain valid.
- **Limit:** PostgreSQL path IDs are process pointers and are valid only within one planning response. Calcite uses memo node/set identifiers from its listener; its event payload is documented in `docs/log_schema.md`.

## D-022 — Keep live request artifacts separate from seeded Phase 1 runs (2026-11-18)

- **Decision:** Assign every live request a short unique run ID and persist its current PG/Calcite JSONL logs, plans, and live PG stats snapshot under `data/{logs,plans,stats}/live/`.
- **Why:** Both optimizers must produce structured log files while optimizing, and a query typed into the UI must not resolve to a seeded query's precomputed output.
- **Cost/cardinality:** Build the Calcite model from the request's current schema and PostgreSQL stats; use PG path/EXPLAIN row estimates keyed by alias set and the existing `pg_scalar_v1` provider. This is an injection/calibration, not complete PostgreSQL costsize parity.
- **Limit:** The current dynamic JDBC model handles joins from one PostgreSQL schema per request. Cross-schema joins receive a clear 400 response instead of an incomplete comparison.

## D-023 — Keep live replay tied to the current run and show planner-local costs (2026-11-18)

- **Decision:** Replay only the event arrays returned for the current `/optimize` request; retain within-run node/path selection links and show PostgreSQL and Calcite plans side by side.
- **Why:** The presentation should demonstrate real optimization activity without substituting saved output for arbitrary SQL.
- **Limit:** Costs use each engine's configured model (including partial `pg_scalar_v1` in Calcite) and are not a cross-engine winner metric. The two engines' retention counters remain separately defined.

## D-024 — Derive live relation-set edges from existing node references (2026-11-18)

- **Decision:** Build PG DP edges by resolving the already logged outer/inner child path IDs to their relation sets; build Calcite graph edges by resolving input node IDs to memo set IDs.
- **Why:** The current payload contains the identity links needed for a faithful visual graph, avoiding extra C/Java instrumentation and keeping the shared persisted schema frozen.
- **Limit:** Edges are absent if a referenced child node was not included in the captured 20k-event prefix. The UI marks unresolved child IDs rather than inventing a set.

## D-025 — Add Calcite input alias-set IDs to the live payload (2026-11-18)

- **Decision:** Emit `input_set_ids` alongside `input_node_ids` in live Calcite event extras and normalized UI events.
- **Why:** RelNode inputs often resolve to `RelSubset` identities whose direct logged set was `{}`; recursively collecting underlying table aliases gives the visualizer accurate RelSet edges and best-tree children.
- **Limit:** This is additive to the live API payload only. Persisted JSONL schema remains frozen; missing fields in older events produce no graph edge.

## D-026 — Normalize PG path pointers into unique live candidates (2026-11-18)

- **Decision:** For live API responses, assign a request-local `candidate_id` to each PG candidate-generating event and resolve child/dominator pointers to candidate IDs. Preserve the original raw pointer as `path_id`.
- **Why:** PostgreSQL reuses path addresses across candidate lifetimes; using raw pointers as candidate identities collapsed distinct join methods and gave incorrect generated/retained UI counts.
- **Limit:** This normalization is for the live API/UI only. Captured server JSONL and the frozen shared schema are unchanged.
