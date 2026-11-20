# Problems and blockers

## P-001 — JOB data is in a separate cluster (resolved for recon)

- First observed: 2026-11-10
- Evidence: `pg_database` listed only `postgres` and `template1`; `pg_tables` in `postgres` listed `actors`, `courses`, `movies`, `roles`, `students`.
- Impact: The first inspection of the debug cluster on port 5433 missed the separate Homebrew JOB cluster.
- Resolution: Found database `job` (OID 16388) at `/opt/homebrew/var/postgresql@16`, verified 21 public tables and a successful query 1a on port 5434. Keep the sample database on 5433.

## P-006 — Requested root plan filename is absent

- First observed: 2026-11-15
- Evidence: `agent.md` is the original source plan; `AGENT_PLAN.md` was created and verified byte-identical with `cmp`.
- Status: Resolved per the user's filename instruction.

## P-002 — PostgreSQL process/shared-memory state is ambiguous

- First observed: 2026-11-10
- Evidence: helper reported `pg_ctl: no server running`; attempting `pg_ctl start` reported a pre-existing shared-memory block; lsof showed PID 45574 listening on TCP 5433, while the initial sandbox connection was denied. A read-only connection later succeeded with approved local access.
- Impact: The JOB cluster at port 5434 must be distinguished from the sample cluster at 5433.
- Current handling: Confirmed PID/server as `/opt/homebrew/var/postgresql@16`, then restarted it with the user-requested debug build on port 5434. The sample cluster on 5433 and all pre-existing generated PostgreSQL/debug changes were preserved.

## P-003 — Existing Calcite model targets non-JOB relations

- First observed: 2026-11-10
- Evidence: `src/main/resources/model.json` now uses `jdbc:postgresql://localhost:5434/job`, schema `public`, user `ayushpatel`.
- Status: Resolved for base-table row counts through `StatsJdbcSchemaFactory`; Calcite base estimates now match PG `reltuples`. Per-column statistics are parsed and held by the wrapper but are not used to reproduce PG selectivity.

## P-004 — No prior project brain notes

- First observed: 2026-11-10
- Evidence: no `brain/` directory existed at start.
- Impact: No prior experiments or team decisions could be recovered from the required notebook.
- Current handling: Created notes based only on observed repository/environment evidence; unknowns are labeled as such.

## P-005 — Two PostgreSQL clusters and port conflict

- First observed: 2026-11-11
- Evidence: the helper selects `/opt/homebrew/var/postgresql@16` because `base/16388` exists; this cluster may be stopped between sessions. PID 45574 on port 5433 belongs to `postgres-debug-data`. Starting JOB on 5433 fails because the port is in use.
- Impact: JOB connection requires starting the candidate cluster on port 5434.
- Current handling: Verified `job` and its 21 public tables on port 5434. Preserve the sample cluster and use the documented `pg_ctl` start command when JOB is stopped.

## P-008 — Preliminary Calcite trace is incompatible with frozen schema

- First observed: 2026-11-15
- Evidence: `python3 analysis/validate_log.py data/logs/calcite_1a.jsonl` reported 8,060 errors across 2,015 lines; events use `ts`, lack required fields, and several reasons are outside the allowed enum.
- Impact: Existing Calcite log cannot be summarized as shared-schema data.
- Status: Resolved. Replaced Calcite JSONL for 1a/2a/3a and all three files pass the validator.

## P-009 — Calcite selectivity rules are not PostgreSQL-equivalent

- First observed: 2026-11-15
- Evidence: `StatsJdbcSchemaFactory` passes PG `reltuples` to `Statistic` and loads `null_frac`, `n_distinct`, MCV values/frequencies, and histogram bounds into its table wrapper. Calcite's `Statistic` interface does not expose those values to its built-in filter/join selectivity calculations, and the current runner does not install a custom selectivity metadata provider.
- Impact: Injected filter and join rows align for available alias-set keys, but the method copies output estimates rather than reproducing PostgreSQL selectivity calculations. Do not claim `eqsel`/`eqjoinsel` or histogram parity.
- Current handling: Describe the method as calibration by injection in `docs/calcite_stats.md`; Phase 2 may implement native Calcite selectivity metadata if needed.

## P-010 — Calcite relation sets missing from alignment

- First observed: 2026-11-15
- Evidence: The corrected handler now dispatches; every matched scan/join-set pair in `data/results/estimates_alignment.csv` is within 10%. However, 28 PG join-set rows have no corresponding Calcite node in the trace. Missing keys generate explicit `pg_rowcount_fallback` records.
- Impact: The within-10% target is verifiable for 30 represented pairs; all PG join-set pairs cannot be compared because 28 have no Calcite counterpart. This remains an instrumentation/coverage limitation.
- Current handling: Report the 28 unknowns explicitly. `docs/calcite_stats.md` labels the method calibration by injection, not an eqsel/eqjoinsel port.

## P-011 — Dashboard screenshot capture depends on browser/display tooling

- First observed: 2026-11-15; updated 2026-11-16
- Evidence: Eight screenshots now exist in `report/figs/`. The current attempt to rerun `analysis/capture_ui_screenshots.py` failed because the active Python environment lacks `playwright`; installing it in a temporary venv failed because PyPI DNS/network access is unavailable. The offline bundle itself rendered successfully in the browser.
- Impact: Current PNG files are present, but their automated recapture after the last minor view adjustments could not be confirmed during this session.
- Current handling: `report/SCREENSHOT_GUIDE.md` documents both the top-right PNG export for each of the eight standalone views and the Playwright regeneration commands. Re-capture on a host where Playwright and Chromium are installed.

## 2026-11-16 — Requested redundant branch checkout was denied by workspace Git lock

The review prompt asked to create/check out `phase1-ui` from `origin/phase1-ui`. The checkout was already active and tracked that upstream (`e9c4470`). A redundant `git checkout phase1-ui` attempted to create `.git/index.lock` and the workspace returned `Operation not permitted`. No branch change was needed; work continued on the already-correct branch. This does not affect the existing remote branch or the project files.

## 2026-11-16 — Exact SQL absent from optimizer logs

SQL text is not emitted in the immutable optimizer traces/plans. Review instruction A1 explicitly requests SQL from canonical `queries/job/*.sql`; D-016 records the builder exception. The presentation app itself consumes prepared JSON only.

## 2026-11-16 — Phase D report audit

No new report blocker was found. The report retains P-010's 28 unmatched PG estimate rows as unknown and P-011's current-environment Playwright recapture limitation; it does not claim a cross-engine execution winner or a cause for the selected-order differences.

## 2026-11-16 — Phase E UI verification

The initial clean AppTest passed but surfaced Streamlit's deprecation warning for `components.html`. This was fixed by switching to `st.iframe` and raising the requirements floor to 1.56. AppTest then passed without that warning; the clean server returned healthy and served the app. P-011 remains only the Playwright screenshot re-capture limitation.

## 2026-11-16 — Additional-query demo follow-ups

- **Resolved:** Calcite initially could not resolve 3b's unquoted `keyword` table/column names because the JDBC schema is case-sensitive. Quoted lowercase table and column identifiers in the added SQL files, matching the existing workload style; Calcite then planned successfully.
- **Resolved:** Calcite's initial 6f run lacked `cast_info` and `name` in the nine-table stats snapshot, so those relations were omitted from its custom schema. Updated `analysis/extract_pg_stats.py` to discover relation names from all query SQL files and refreshed the stats snapshot from the live JOB DB; the snapshot now covers 11 relations and both Calcite modes complete.
- **Resolved:** 5b generated large raw Calcite traces (1,935,649 bottom-up events; 958,526 top-down). The first visualizer build copied events and memo entries into a 1.3 GB query payload. Added deterministic per-group memo samples and a 12,000-event replay cap while retaining exact counters and untouched raw traces; rebuilt six query payloads to 36 MB total and offline HTML to about 2.5 MB.
- **Current limits:** The replay timeline's progress counters are sample-local; they are labeled as such. Full-trace aggregate CSV counts and source JSONL remain available. Matched estimate pairs are within 10% because row counts are injected from PG; unmatched sets remain unknown.


## 2026-11-17 — Submodule mapping warning during main sync

- `git submodule status postgres-src` returned `fatal: no submodule mapping found in .gitmodules for path 'postgres-src'`. The root tree does track `postgres-src` as a gitlink, but this checkout has no `.gitmodules` mapping. `git -C postgres-src status --short --branch` showed the nested checkout on `dev-setup` with no reported modifications. No submodule contents were changed; main synchronization completed successfully.


## 2026-11-17 — SQL did not visibly show joins

- **Issue:** The six JOB SQL files used comma-separated table lists and placed equality predicates in `WHERE`. This is valid implicit inner-join SQL, but a reader looking for join clauses saw no `JOIN` keywords, which obscured the project focus.
- **Resolution:** Rewrote all six as explicit `INNER JOIN ... ON`, preserving predicates and filters; confirmed all six result values match the prior SQL. PostgreSQL plan/cost differences and Calcite order differences were observed, so all current traces and result tables were regenerated.
- **Artifact preservation:** Two pre-rewrite 5b Calcite traces exceeded GitHub file limits. They were moved, not deleted, to `data/logs/archive/implicit_join_syntax/` and remain local; the current explicit 5b traces are under the per-file limit.

## 2026-11-18 — PG-derived cost parity is partial

- **Evidence:** The custom scalar provider compiles and runs. Its synthetic five-way plan cost is 26.675 vs PG 25.57 (4.32% difference), but JOB 1a costs are 209722.485 vs 19537.11.
- **Cause:** Calcite's JOB JDBC physical plan uses full table scans; PostgreSQL selected index scans for two relations. Calcite does not currently model PG index, parameterized, startup, cache/correlation, parallel, or spill details. The synthetic aggregate initially differed (PG 50 vs Calcite 5); aggregate EXPLAIN injection now aligns its output estimate at 50.
- **Handling:** New traces identify `pg_scalar_v1`; exact parity is not claimed. Historical Phase 1 Calcite logs remain native-cost traces. See [`docs/cost_model.md`](../docs/cost_model.md).

## 2026-11-18 — Live optimizer integration issues (resolved)

- **Unquoted schema casing:** Calcite converted unquoted `adbms_sim` to `ADBMS_SIM` and rejected the schema. Set Calcite JDBC `caseSensitive=false`; verified a fresh unquoted three-table join through HTTP.
- **Stale PG instrumentation after EXPLAIN:** The per-session logging GUC remained on while the endpoint queried `current_schema()`/stats. One PostgreSQL backend segfaulted on stale `pg_prune_current_root`; the postmaster recovered automatically. The endpoint now sets `pg_prune_log=off` immediately after the target EXPLAIN and before any subsequent metadata SQL. Subsequent JOB 1a and simulation runs completed.
- **Setup SQL in trace:** Enabling the GUC before `SELECT set_config(application_name,...)` caused setup-path records with empty query and a sequence reset at EXPLAIN. Move the GUC enable to immediately before EXPLAIN; fresh PG logs validate with monotonic seq and one query identity.
- **Preserved early run artifacts:** Initial per-run logs created before the two fixes are still under `data/logs/live/`; some are invalid due setup events or record Calcite failure. They were preserved. Use the final validated run IDs recorded in [[04_EXPERIMENTS#2026-11-18--live-calcite-integration-and-typed-join-part-b]].
- **TestClient dependency:** Starlette TestClient required `httpx2`, unavailable in the environment. Actual Uvicorn HTTP routes were exercised directly, so this did not block verification.

## 2026-11-18 — Calcite retains the synthetic filter above joins

- **Evidence:** `FILTER_INTO_JOIN` is enabled and a filtered `{e}` candidate receives 50 PG-estimated rows, but the chosen Calcite plan still places `EnumerableCalc` above the join tree. PostgreSQL's EXPLAIN applies the same predicate at the enrollment scan.
- **Impact:** Base, filtered-candidate, join-set, and aggregate output estimates align, but the chosen input work and filter placement differ; the 4.32% root-cost gap cannot be attributed only to search pruning.
- **Handling:** Report the plan difference; keep injected cardinalities for matching alias sets. Do not claim all internal selectivity or filtered-scan behavior is identical.

## 2026-11-18 — Synthetic Calcite schema identifier casing

- **Evidence:** First simulator plan failed because Calcite uppercased unquoted `adbms_sim`; the second attempt found unquoted output columns as `DEPARTMENT_NAME` while JDBC exposes lowercase `department_name`.
- **Resolution:** Quote lowercase schema, table, and column identifiers in `queries/simulation/enrollment_path.sql`; both engines now plan the same SQL.

## 2026-11-18 — Install shared metadata before memo search

- **Evidence:** Early Calcite log events contained native join row counts (e.g. 4,050) despite the provider debug probe returning PG estimates. Provider setup and listener timing preceded/overlapped optimizer registration.
- **Resolution:** Install and invalidate both providers before root registration and attach the listener after providers are installed. Rebuild and regenerate simulation artifacts; four represented join sets show the PG estimate 50 and no row-count fallback records appear.

## 2026-11-18 — Live PG path pointer reuse (resolved)

- **Evidence:** Distinct `add_path()` candidate generations reused raw path pointer values within a request, causing the UI to merge candidates and undercount join-method alternatives.
- **Resolution:** The live API assigns unique request-local `candidate_id` values and maps child/dominator references to those IDs while preserving `path_id`. The candidate view now displays distinct methods and pruning reasons. The persistent event schema remains unchanged.
