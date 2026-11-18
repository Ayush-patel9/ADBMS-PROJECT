# Current state

Updated: 2026-11-18

## Latest status — Phase 2 Plan Forcing with GUC Fallback (2026-11-19)

- Current branch: `phase2-forcing`, tracked and pushed to `origin/phase2-forcing` (HEAD at `3443da2`).
- Proved `forced_ok: no` in previous run was caused by absence of `postgres-pglab` fork hooks on the port 5434 instrumented server (`SHOW shared_preload_libraries;` was empty, sanity test showed identical plans).
- Implemented GUC + query rewrite fallback:
  - Queries rewritten with explicit syntactic join hierarchy (`1a_forced.sql`, `2a_forced.sql`, `3a_forced.sql`).
  - Executed under `SET join_collapse_limit = 1; SET from_collapse_limit = 1; SET enable_nestloop = off;`.
- Re-ran 5-run warm-cache benchmark in `run_forcing_benchmark.py`:
  - **1a**: Native `113.85 ms` (cost `19537.11`) vs Forced `550.56 ms` (cost `104698.77`). Bushy join order matched; `forced_ok: partial` (HashJoin at branch merge instead of MergeJoin due to query-wide GUC).
  - **2a**: Native `837.07 ms` (cost `3928.86`) vs Forced `951.91 ms` (cost `141071.78`). Exact left-deep join order and all 4 HashJoins matched; `forced_ok: yes`.
  - **3a**: Native `424.05 ms` (cost `74382.90`) vs Forced `2143.07 ms` (cost `391296.60`). Join order matched; `forced_ok: partial` (HashJoin for movie_info instead of MergeJoin due to query-wide GUC).
- Documented in:
  - `docs/forcing_limits.md` (methodology, limitations, empirical cost/runtime analysis).
  - `report/REPORT.md` Section 9 (Phase 2 physical plan forcing benchmark findings).
  - `report/optimizer_studio_offline.html` & `ui/live-app/src/components/PlanComparison.tsx` (Compare tab updated with latest numbers).
  - `data/results/forcing_comparison.csv` and `data/results/forcing_gaps.csv`.
- Committed (`96ebc0b`, `4c68bc5`, `e652c4a`, `3443da2`) and pushed to `origin/phase2-forcing`.

## Next three actions

1. Maintain `forcing_comparison.csv` and `forcing_gaps.csv` alongside Phase 1 results.
2. Present forced plan performance degradation (1.1x to 5.1x runtime, 5x to 36x cost) demonstrating Calcite's lack of index-awareness.
3. Review UI Compare tab integration with updated measurements.

## Latest status — live two-optimizer demo (2026-11-18)

- Current branch: `phase1-live`, based on `942e2f5`. Part A is committed as `f117c62`; the nested PG source delta is `72d5ff89f21` and parent gitlink/patch are included in the Part A commit. FastAPI captures PG planner events through psycopg notices and returns the PG EXPLAIN plan.
- Part B implementation is complete and ready to commit. Each request writes a unique PG and Calcite JSONL pair plus plans and a live PG stats snapshot under `data/{logs,plans,stats}/live/`. The existing Calcite Volcano runner uses live `pg_class`, `pg_stats`, cost GUCs, and the current request's PG path/EXPLAIN estimates. `pg_scalar_v1` is the cost provider; it remains partial parity, not a full PostgreSQL costsize port.
- HTTP checks passed for simulation 5-way, JOB 1a, and a newly typed unquoted 3-way join. Latest example runs: simulation PG/Calcite = 1,579 / 2,155 events; JOB 1a = 3,990 / 17,001; both have complete level boundaries, injected row-count provider debug confirmation, and Aggregate PG plan roots. All four JSONL files pass the shared validator. The typed join returned 345 / 1,655 events and both passed validation.
- UI now has a DP lattice with clickable relation-set candidates/child references and a Calcite memo-set view with rules, duplicates, best changes, node links, and memo stats. Scroll layouts support the full sets. Still to do: synchronized playback controls, event detail drawer, plan-difference highlights, `run_live.sh`, screenshots, and Part C commit.

## Next three actions

1. Commit Part B source, UI, schema docs, and brain updates on `phase1-live`.
2. Complete synchronized replay controls, event drawer, and chosen-plan comparison view.
3. Add `run_live.sh`, capture the requested screenshots, validate a clean start, and commit Part C.

## Latest status — PostgreSQL-derived costs and Faker simulation (2026-11-18)

- Current branch: `phase1-pg-cost-model`, created from `main` after the latest explicit-join commit. Existing untracked archived 5b logs under `data/logs/archive/` remain preserved.
- Added `PgCostMetadataProvider` and installed it with the row-count provider before Volcano root registration. It uses PostgreSQL seq-page, tuple, and operator costs plus relation page/tuple stats and returns one additive scalar for Volcano. Each Calcite log run header records `cost_model=pg_scalar_v1`; missing table stats fail loudly.
- Built Calcite and generated `data/logs/calcite_1a_pgcost.jsonl` / plan to preserve Phase 1 files. Provider event costs match PG scan formulas on JOB 1a; chosen cost is 209722.485 vs PG 19537.11 because PG uses index scans that Calcite's JDBC physical plan does not offer.
- Added deterministic Faker generator and five-table schema/FD manifest. Loaded 120 department, 150 student, 120 instructor, 140 course, and 180 enrollment rows in the new `adbms_sim` schema; PostgreSQL ANALYZE stats and cost settings are in `data/simulation/stats/`.
- Generated the five-table PostgreSQL and Calcite logs/plans for `enrollment_path`; both JSONL files validate. `data/simulation/estimates_alignment.csv` has 19 pairs: 11 represented base/filter/join/aggregate pairs match PG exactly; eight PG join sets have no Calcite generated node and are unknown. Both chosen orders are `((((e,s),c),i),d)` and use hash joins. Costs: PG 25.57; Calcite 26.675 (4.32% higher). Filter placement still differs: chosen Calcite keeps the filter above joins while PG applies it at the scan.
- Remaining limit: this is not full PostgreSQL costsize parity. Index, parameterized, startup, cache/correlation, parallel, and spill details are not yet modeled; PG JOB and Calcite operator availability differ. The large JOB 1a mismatch confirms cost comparability still needs work for index-heavy queries. Full details are in [[docs/cost_model]], [[docs/simulation]], and [[sessions/2026-11-18_01]].

## Next three actions

1. Extend/review PG formula coverage and add a matched plan-cost calibration table before claiming cost parity.
2. Decide whether to add Calcite physical/index operators or constrain PostgreSQL to the common operator set for a controlled pruning comparison.
3. Use the generated simulation query in the presentation and scale table/query sizes only after preserving this baseline.

Updated: 2026-11-16

## Prior review checkpoint (historic)

The earlier Phase A–E review was pushed to `phase1-ui` before this demo expansion. The present status is recorded immediately below; historical details remain in the prior session notes.


## Latest status — explicit JOIN SQL correction (2026-11-17)

- Current branch: `main`. Explicit-join changes are committed as `ac6e2f8`; local `main` was fast-forwarded from `efc6d79` and awaits the normal push in this session (the content commit has not rewritten history). All six JOB SQL files (`1a`, `2a`, `3a`, `3b`, `5b`, `6f`) now use visible `INNER JOIN ... ON` syntax; all equality predicates were preserved and single-table filters remain in `WHERE`. Copies under `data/queries/job/` match.
- Old implicit and new explicit query executions returned identical result values for all six queries. PostgreSQL plan tree/cost/root-row comparison shows some optimizer changes after the syntax rewrite, so all six PG runs and all Calcite bottom-up/top-down runs were regenerated. All 18 current logs validate.
- Summary tables, PG plan summaries, alignment results, UI JSON, and offline presentation were rebuilt from current traces. UI AppTest passes on demo IDs 3b/5b/6f and each payload contains explicit JOIN SQL.
- Historical oversized 5b logs are preserved locally in `data/logs/archive/implicit_join_syntax/`; current explicit 5b bottom-up/top-down logs are smaller and within GitHub's file limit.
- Reproduction and comparison notes are in [[sessions/2026-11-17_02]], [report/DEMO_RUN.md](../report/DEMO_RUN.md), and [[05_RUNBOOK]].

## Latest status — main integration (2026-11-17)

- Local `main` now fast-forwards to `origin/main` at `e5bedf3`, which merges the complete `phase1-ui` history through `c04dd43` (PR #2). `phase1-ui` is an ancestor of `origin/main`; there was no content divergence. The demo code, reports, six-query UI data, plans, and eligible logs are already on GitHub `main`.
- The two oversized `5b` Calcite JSONL traces remain in the local workspace and are intentionally not tracked/pushed. Other than those preserved untracked files, local `main` matches `origin/main`.
- Details: [[sessions/2026-11-17_01]]; prior demo results remain in [report/DEMO_RUN.md](../report/DEMO_RUN.md).

## Latest status — seeded demo expansion (2026-11-16)

- Current branch is `phase1-ui`. Added canonical JOB demo SQL and complete PG + Calcite bottom-up/top-down traces for `3b`, `5b`, and `6f`; retained original `1a`/`2a`/`3a` raw logs and plans unchanged.
- Analysis and dashboard now discover all six complete query IDs. Top-level `data/results/*.csv` cover six queries; the original report remains scoped to 1a/2a/3a and points to preserved CSVs in `data/results/baseline_phase1/`.
- All nine new JSONL logs validate. Estimate alignment: 3b has 10 matched pairs and 5 unknown sets; 5b has 21 matched and 2 unknown; 6f has 15 matched and 6 unknown. All matched pairs are within 10% due to PG row-estimate injection.
- Three-query demo sample and presenter walkthrough are in `report/DEMO_RUN.md`. UI payloads cover six IDs (36 MB total after deterministic display sampling); offline page is 2,627,976 bytes. AppTest passes on all three new IDs; clean Streamlit server health is `ok`, root is HTTP 200.
- Exact query counts, per-level table, plan choices and limitations are from `data/results/*.csv`; the demo report explains that PostgreSQL pathlist survivors and Calcite best-per-subset retention are different measures.
- Commit `51b7917` was pushed normally to `origin/phase1-ui` and contains the demo pipeline, documentation, results, plans, and all size-eligible artifacts; only the two Calcite 5b JSONL files (710,179,001 and 355,804,754 bytes) are excluded from the GitHub commit due to the 100 MB per-file limit. They remain preserved locally. GitHub accepted the 94.75 MB Calcite 5b top-down plan with a large-file warning.
- Detailed actions, issues, and decisions are in `brain/sessions/2026-11-16_01.md`, `brain/06_PROBLEMS.md`, and `brain/03_DECISIONS.md`.

## Step 1 — Recon (complete)

- The root `agent.md` contains the project plan. It was copied byte-for-byte to `AGENT_PLAN.md` as requested; both now match.
- Repo includes PostgreSQL 16.15 source (`postgres-src/`), an installed debug build (`postgres-debug-install/`), helper (`pg-debug-setup.sh`), Maven/Calcite 1.38.0 at repo root (`pom.xml`, `src/main/java/`), `.devcontainer/`, `.vscode/`, and `.idea/` project metadata. No CLion-specific configuration was identified.
- JOB database connection: host `localhost`, port `5434`, user `ayushpatel`, database `job`; data directory `/opt/homebrew/var/postgresql@16`. Verified PostgreSQL 16.15 and 21 public IMDb tables. The cluster was rebuilt/restarted for Step 3 on port 5434; the unrelated sample cluster remains on port 5433.
- JOB queries selected: `queries/job/1a.sql` (5 tables), `2a.sql` (5 tables), `3a.sql` (4 tables). Query 1a executed successfully and returned one aggregate row; `analysis/capture_pg_plans.py ... 1a` produced a JSON EXPLAIN ANALYZE plan (root Aggregate; estimated total cost 19,537.11; execution 113.97 ms).
- Existing scripts at reconnaissance: `analysis/extract_pg_stats.py`, `analysis/capture_pg_plans.py`, `analysis/summarize_plans.py`. At that time data included PG stats/cost JSON and plans for 1a/2a/3a; only Calcite 1a plan/log. Steps 3–4 replaced/refreshed logs and plans for all three queries.
- Step 1 establishes that PG stats/plans exist. It does not establish logging-task completion: no `docs/log_schema.md`, no PG JSONL, no Calcite 2a/3a JSONL/plans, no `analysis/summarize.py`, and no `ui/app.py`.
- Calcite's preliminary 1a JSONL used `ts` and lacked required shared fields; Step 4 replaced it with validated shared-schema logs. The preliminary plan used default 100-row base scans; Step 4 now matches PG base row counts, while filter selectivity remains approximate.
- Current branch: `phase1-logging`.

## Step 2 — Shared schema (complete)

- Copied `agent.md` byte-for-byte to root `AGENT_PLAN.md` as requested.
- Added `docs/log_schema.md` with the user-specified 14 top-level fields, event/reason enums, null handling, and distinct PG/Calcite generated/retained/pruned definitions.
- Added `analysis/validate_log.py`; it checks exact top-level fields/types/enums, JSON validity, monotonic per-file sequence, and engine/query consistency.
- Validator smoke record passed. The preliminary Calcite `1a` trace correctly failed (2,015 records, 8,060 validation errors); Step 4 replaced it and validated all three Calcite logs.

## Step 3 — PostgreSQL logging (complete)

- Before any source changes, inspected the nested edits and saved them unchanged as `pg/existing_changes.patch` (77 lines). The only pre-existing edits are tooling changes to `.clangd` and `compile_commands.json`; details are in [[sessions/2026-11-15_02]].
- Added a default-off `pg_prune_log` SUSET GUC and GUC-gated JSONL logging in `add_path()`, `add_path_precheck()`, `join_search_one_level()`, and `make_join_rel()`. Events include relation aliases, path/operator, join order, pathkeys, costs, rows, rejection/removal reason, dominator ID, and base row count in `extra`.
- Built and installed PostgreSQL 16.15 to `postgres-debug-install/`, restarted the JOB cluster on port 5434, and ran 1a/2a/3a with `geqo=off`, `join_collapse_limit=20`, `from_collapse_limit=20`. These settings appear in each JSONL RunHeader.
- Current outputs: `data/logs/pg_1a.jsonl` (3,852 records), `pg_2a.jsonl` (3,883), `pg_3a.jsonl` (1,832), and fresh `data/plans/pg_<query>.json` from `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`.
- All three PG JSONL files pass `analysis/validate_log.py`. For levels 1..N, generated >= retained; retained is replayed from accepted path IDs minus paths removed later. At top level each query has one final pathlist snapshot and one chosen path; its join order matches the join subtree in EXPLAIN.
- Exact nested source changes that predated this work remain preserved in `pg/existing_changes.patch`; the instrument-only change is `pg/pruning_instrumentation.patch`.

## Step 4 — Calcite stats and logging (logging complete; selectivity partial)

- Added `StatsJdbcSchemaFactory` and changed the model to load PG `reltuples` from `data/stats/pg_stats.json`. Calcite base scan estimates in chosen log nodes match the PG base row estimates for all 14 query-table appearances.
- Calcite listener logs use the shared JSONL fields and record `relEquivalenceFound`, rule attempts/productions, discards, and chosen nodes. Join reorder uses `JOIN_TO_MULTI_JOIN` + `MULTI_JOIN_OPTIMIZE`; mode is Volcano bottom-up. Each query has a text chosen plan plus memo dump in `data/plans/calcite_<query>.txt`.
- `data/logs/calcite_{1a,2a,3a}.jsonl` all pass the validator. Generated / chosen / pruned counts differ in meaning from PG; chosen is the Calcite retained count, and currently there are no `relDiscarded` events.
- Step 4b now installs a custom `RelMdRowCount` provider before the default provider, unwraps `RelSubset` and `HepRelVertex`, and invalidates the cluster metadata query. A direct metadata probe and `PG_ROWCOUNT_PROVIDER_CALLED` debug print confirm dispatch. Every missing estimate use is logged as `pg_rowcount_fallback`.
- Step 4c adds duplicate-production and memo snapshot counters. The `relDiscarded` listener event remains classified `not_pruned`; it is not treated as evidence that Calcite pruned no candidates. Top-down runs were feasible; none emitted a `cost_bound` event.
- `analysis/estimates_alignment.py` uses PG JSONL plus chosen PG EXPLAIN join-node rows to disambiguate alias-set estimates. The refreshed alignment has 58 rows: 30 matched (14 base, 8 filtered, 8 join sets), all within 10%; 28 other PG join sets have no Calcite node match and remain unknown. Injection is calibration, not an `eqsel`/`eqjoinsel` port.

## Step 5 — Analysis (complete)

- `analysis/summarize.py` reads optimizer JSONL and writes `pruning_summary.csv`, `calcite_topdown_summary.csv`, `pg_per_level.csv`, `calcite_per_rule.csv`, `join_order_comparison.csv`, plus `pruning_findings.md`.
- Per-query PG/Calcite candidate counts and defined prune ratios are in `data/results/pruning_summary.csv`. Definitions differ by engine; Calcite retained means best-per-subset while PG retained means DP pathlist survivors.

## Step 6 — UI (presentation overhaul complete on phase1-ui)

- The previous dashboard and prepared-data pipeline are retained on `phase1-ui`, created from `phase1-logging`. Preparation is committed as `be2436d`; the completed UI is `2680be2`. During this review, the builder now reads SQL from the canonical `queries/job/*.sql` files as explicitly requested (D-016).
- `analysis/build_viz_data.py` writes `ui/data/{1a,2a,3a}.json` with settings, PG DP candidate groups, PG plan tree, Calcite memo/plan for both modes, rules, event timeline, alignment, and summary data. The Streamlit and D3 frontends read only these prepared JSON files.
- Generated PG totals reconcile with `data/results/pruning_summary.csv`: 1a = 1,112 / 63 / 1,049; 2a = 1,154 / 61 / 1,093; 3a = 548 / 37 / 511 (generated / retained / pruned).
- The presentation UI has eight views: How It Works, Overview, PostgreSQL DP lattice, Plan trees, Calcite memo, Replay, Compare, and Estimates. D3 v7.9.2 and html2canvas are vendored. `report/optimizer_studio_offline.html` is a standalone bundle with all three queries.
- Eight PNGs are present in `report/figs/` for the current views. The prior headless Playwright capture command cannot be rerun in this Python environment because the dependency is missing and PyPI is unreachable; the offline bundle was rendered in the browser for visual review. See `brain/06_PROBLEMS.md` and `report/SCREENSHOT_GUIDE.md` for the exact regeneration steps.
- PG left/right DP edge IDs and individual Calcite RelSubset identities are absent from logs; the UI labels these as not logged and does not infer them.

## Completion audit

| Phase 1 requirement | Status | Evidence / blocker |
|---|---|---|
| JOB queries run on PostgreSQL and Calcite | Complete | Fresh plans, logs, and Calcite memo dumps exist for 1a/2a/3a. |
| Aligned statistics and row estimates | Partial | Injection dispatch works; all 30 matched pairs are within 10%, but 28 PG join sets have no Calcite node match. |
| PostgreSQL and Calcite plans | Complete | EXPLAIN JSON and Calcite plan/memo outputs exist for 1a/2a/3a. |
| Generated/retained/pruned counts | Complete with definition limits | Calcite duplicates and memo snapshots are recorded; PG and Calcite retention units differ. |
| Step 5 analysis | Complete | Four requested CSVs and per-query findings generated from logs. |
| UI | Complete on `phase1-ui` | Eight interactive views, prepared data, standalone offline bundle, Streamlit clean-start and query-switch AppTest, HTTP health and page checks, and eight screenshots present. Headless screenshot recapture remains blocked by missing Playwright in this environment. |

## Historical baseline

- The original inspection used branch `phase1-recon`; this task is now on the requested `phase1-logging` branch.
- The sample cluster on port 5433 and its pre-existing debug/data modifications are preserved. The JOB cluster is distinct and uses port 5434.
- The inspected nested PostgreSQL instrumentation and its `.clangd`/`compile_commands.json` adjustments were committed inside `postgres-src` as `6685f7c0906`; the root submodule pointer update is tracked with the current phase commit.

## Next three actions

1. Review the WP11 report and the screenshots in `report/figs/`.
2. Optionally rerun the Playwright screenshot capture on a host with the dependency available.
3. Begin Phase 2 plan forcing and larger JOB query experiments when ready.

See [[06_PROBLEMS]] and [[05_RUNBOOK]] before attempting database operations. See [[04_EXPERIMENTS]] for command outputs.

## 2026-11-18 — Live optimizer UI and replay (phase1-live)

- Parts A and B were committed as `f117c62` (live PostgreSQL optimizer UI) and `a657ad0` (live Calcite events and memo panel). The live backend accepts arbitrary supported SELECT SQL, optimizes it in PostgreSQL and Calcite from that request, persists separate run artifacts, and returns the event streams to the frontend; it does not load seeded result logs as a response substitute.
- Part C adds a replay timeline (step, skip, play/pause, speed, scrub), live counters and event inspection, selectable path/memo-node details, a side-by-side PostgreSQL EXPLAIN and Calcite memo plan tree, highlighted order/operator differences, and rationale text explaining why each engine chose its local plan. PG survivor-path and Calcite memo counters are explicitly not presented as the same measure.
- Added `run_live.sh` for environment setup and startup plus a Playwright capture script. `npm run build` passed. Headless browser verification exposed missing D3 transition registration and an invalid default Faker query; both were corrected. Fresh capture then completed successfully at `report/figs/live-mid-run.png` and `report/figs/live-finished.png`.
- The screenshot query ran against the Faker demo schema. Its API response contained 1,579 PostgreSQL events and 2,155 Calcite events; at replay midpoint the UI showed event 821/1,579. The finished page showed PG candidate counters of 179 generated, 37 retained and 692 pruned; Calcite showed 751 memo nodes, 234 duplicate drops, 15 best changes, 29 RelSets and 930 RelSubsets. These are UI-display counters from the actual response, with the engine-specific definitions retained in the UI notes and schema documentation.
- Known caveats: PG and Calcite cost models/physical operator coverage remain partial (`pg_scalar_v1`), so costs are local planner scores, not an absolute engine winner. One-schema joins only. The Calcite memo graphic is horizontally scrollable and can exceed the viewport for larger queries. `run_live.sh` may return after starting services; when a host supervisor reaps its child process, keep Uvicorn in a terminal while capturing screenshots.
- Exact browser verification and capture instructions are in [[05_RUNBOOK]]; full change notes are in [[sessions/2026-11-18_04]].

## 2026-11-18 — Live tree visualizer, checkpoint A (phase1-live)

- Replaced the PostgreSQL DP grid with a level-layered relation-set derivation graph. Edges are reconstructed from existing `children.outer` / `children.inner` path IDs by resolving those IDs to their logged relation sets; no PG patch or event-schema change was needed.
- Relation-set nodes show current kept/generated path counts and use neutral/green/grey states rather than blanket red. Click or hover a set to view candidate mini-trees; rejected/removed candidates animate red with the logged cost and dominator path where available, accepted paths pulse green.
- Added a reusable D3 tree renderer with node boxes, child edges sized by estimated rows, cost/row labels, animated top-down extraction, and a PG plan-node click into candidate alternatives. The final-plan comparison exposes “Build final plans” and automatically expands at the end of the shared replay.
- `npm run build` passed: 66 modules transformed; output JS 222.05 kB and CSS 18.35 kB. `git diff --check` passed. Live query replays for `adbms_sim` and JOB 1a remain in the required final verification.
- Checkpoint A committed as `845cc9b`; Calcite memo graph and synchronized phase labels are next.


## 2026-11-18 — Calcite RelSet graph, checkpoint B (phase1-live)

- Replaced Calcite's memo cards with a filtered RelSet graph, dependency edges, selectable expressions, current best stars, duplicate ghost styling, and a `Show internals` toggle for RelSubset/converter/MultiJoin nodes. Added a live best-plan tree that rebuilds from each best-change event and a final extraction control.
- The listener now emits additive `input_set_ids` resolved through input RelSubsets; event normalization passes the field to the UI. `input_node_ids` remain present. Frozen persisted shared JSONL remains unchanged. Updated the live payload documentation.
- Verification: `mvn -q -DskipTests compile` passed; `npm run build` passed (66 modules transformed; JS 226.57 kB, CSS 20.95 kB); `git diff --check` passed. End-to-end Faker and JOB 1a browser runs remain in checkpoint C.
- Next: shared per-engine phase labels, final comparison summary, then actual live runs for adbms_sim and JOB 1a and fresh screenshots.

## Live presentation UI — complete on `phase1-live` (2026-11-18)

- Checkpoint A `845cc9b`: PG layered derivation graph, candidate alternatives and animated prune/winner states, reusable plan-tree renderer.
- Checkpoint B `1f08c7c`: Calcite RelSet graph, memo-expression view, best-plan tree, and live-only `input_set_ids` edges.
- Checkpoint C committed as `bd49e7c`: shared phases/timeline, final plan comparison/extraction, yellow plan differences, unique per-request PG candidate identity, built production bundle, and fresh captures.
- `npm run build` passed. `npm run screenshots` passed against the running API: Faker simulation returned 1,579 PG / 2,155 Calcite events; JOB 1a returned 3,990 PG / 17,001 Calcite events. Captures: `report/figs/live-tree-replay-midpoint.png` and `report/figs/live-job1a-final-comparison.png`.
- PG raw path pointers can be reused for multiple candidates; the live API assigns request-local candidate IDs for replay/aggregation while keeping raw `path_id` intact. Persisted logs/schema are unchanged. See D-026 and session 05.
- Screenshot regeneration steps are in `report/SCREENSHOT_GUIDE.md` and the live section of `brain/05_RUNBOOK.md`.
