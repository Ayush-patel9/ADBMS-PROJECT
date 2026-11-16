# AGENT_PLAN.md — Search-Space Pruning: PostgreSQL (System-R) vs Calcite (Volcano)

> Put this file at the repo root (also copy/rename to `CLAUDE.md` if using Claude Code).
> **Read this fully at the start of every session. Update `brain/` at the end of every session.**

---

## 0. Project in one paragraph

Compare how PostgreSQL (System-R style bottom-up DP, `add_path` dominance pruning) and Apache Calcite (Volcano/Cascades memo + transformation rules, cost-bound pruning) shrink their join-order search space on JOB (Join Order Benchmark) queries. Both optimizers must be given the **same statistics and a calibrated cost model** so differences come from the *search strategy*, not from different numbers.

Deliverables (from problem statement):
1. Extract PG stats + cost params -> feed to Calcite, calibrate cost model.
2. Trace Calcite plan building on JOB queries; compare with PG plan (join order, operators).
3. Force Calcite's physical plan onto PG via `pg_lab`; compare estimated cost + actual runtime.
4. Instrument both optimizers: candidate plans **generated vs retained**; explain who prunes more and by what mechanism. Discuss limits.

**Phase 1 scope (deadline: submission tomorrow):** 2–3 small JOB queries (e.g. 1a, 2a, 3a), basic stats alignment, counters on both sides, shared JSON log, basic UI, short report. Full cost calibration + plan forcing = Phase 2.

---

## 1. Rules for the agent

1. **Brain first.** Before doing anything, read `brain/00_INDEX.md`, `brain/01_STATE.md`, and the latest file in `brain/sessions/`.
2. **Log everything.** Every action, command, result, decision, and failure gets written to the brain (see §2). If it isn't in the brain, it didn't happen.
3. **Small steps, verify each.** Run the thing, paste the real output (trimmed) into the session log. Never claim success without output.
4. **Don't invent numbers.** All counts/costs in the report must come from logs in `data/`.
5. **Never destroy user work.** No force-push, no deleting files, no rewriting history. Work on a branch `phase1-<topic>`.
6. **Ask only when blocked.** Otherwise pick the simplest option, record it in `brain/03_DECISIONS.md`, and move on.
7. **Same JSON log schema on both engines** (see §4). Don't change it without recording a decision.
8. User uses **CLion**; keep build files (CMake/Makefile) IDE-friendly and note run configs in `brain/05_RUNBOOK.md`.
9. Quote/cite sources in notes as links; paraphrase, don't paste long docs.

---

## 2. Second-brain structure (agent maintains this)

```
brain/
  00_INDEX.md        # map of everything; links to all other notes; keep < 1 page
  01_STATE.md        # CURRENT status: done / in progress / blocked / next 3 actions
  02_CONCEPTS.md     # learning notes: System-R, add_path, Volcano memo, RelSet/RelSubset, etc.
  03_DECISIONS.md    # ADR-style log: decision, why, alternatives, date
  04_EXPERIMENTS.md  # each experiment: query, setup, command, raw result, interpretation
  05_RUNBOOK.md      # exact commands to build/run/reproduce everything
  06_PROBLEMS.md     # errors hit + fixes (searchable)
  07_REPORT_NOTES.md # paragraphs/tables/figures ready to paste into the report
  08_GLOSSARY.md     # terms, abbreviations
  sessions/
    YYYY-MM-DD_NN.md # one file per work session (template below)
```

### Session log template (`brain/sessions/YYYY-MM-DD_NN.md`)
```markdown
# Session YYYY-MM-DD_NN
**Goal:**
**Started from state:** (link to 01_STATE.md snapshot)

## Actions
- [time] what I did -> result (command + trimmed output)

## Findings
-

## Decisions (also copied to 03_DECISIONS.md)
-

## Problems (also copied to 06_PROBLEMS.md)
-

## Files changed
-

## Next steps
1.
2.
3.
```

### Note-writing style
- Atomic notes, use `[[links]]`-style references between files (e.g. `see [[02_CONCEPTS#add_path]]`).
- Every experiment note: *hypothesis -> setup -> result -> interpretation*.
- At end of session: update `01_STATE.md` and `00_INDEX.md`.

---

## 3. Repo layout (target)

```
/brain/                 # second brain (above)
/data/
  stats/                # pg stats dumps (json/csv)
  logs/                 # pg_*.jsonl, calcite_*.jsonl
  plans/                # EXPLAIN outputs, Calcite plan dumps
  results/              # aggregated tables/csv
/queries/job/           # chosen JOB queries (1a.sql, 2a.sql, 3a.sql)
/pg/                    # postgres patch(es), build notes
/calcite/               # Java project (Maven/Gradle)
/analysis/              # python scripts: parse logs -> tables/plots
/ui/                    # Streamlit (or static HTML) app
/report/                # report draft (md -> pdf/docx)
```

---

## 4. Shared log schema (JSON Lines)

One JSON object per line, both engines:

```json
{"engine":"pg|calcite","query":"1a","ts":123456,"event":"generated|retained|pruned|rule_fired|chosen",
 "level":3,"set":"{t,mi,it}","op":"HashJoin","cost":123.4,"rows":5000,
 "reason":"dominated_by_cheaper|dominated_by_sorted|cost_bound|duplicate|not_pruned","extra":{}}
```

Definitions (record in brain `08_GLOSSARY.md`; they differ per engine — state this in the report):
- **PG generated** = every path passed to `add_path()`.
- **PG retained** = paths still in `rel->pathlist` after DP finishes that level (+ `partial_pathlist` noted separately).
- **PG pruned** = paths rejected on entry or removed later by dominance (cost, rows, pathkeys, parameterization).
- **Calcite generated** = RelNodes registered in the memo (`relEquivalenceFound` / `ruleProductionSucceeded`).
- **Calcite retained** = best RelNode per RelSubset (`relChosen`) / nodes surviving in final memo.
- **Calcite pruned** = rule matches skipped by cost bounds / duplicates discarded / `relDiscarded`.

---

## 5. Task plan (work packages)

Mark status in `brain/01_STATE.md`. Each WP ends with a brain update.

### WP0 — Setup & recon (≈1 h)
- [ ] Inspect repo; write what exists into `brain/01_STATE.md`.
- [ ] Confirm PG version, how JOB DB is loaded (db name, port, user), CLion build config.
- [ ] Choose 3 small JOB queries (3–5 tables each) -> `queries/job/`.
- [ ] Create `brain/` skeleton from §2. Fill `05_RUNBOOK.md` with connection string.
- **Done when:** `psql` runs query 1a and EXPLAIN works.

### WP1 — PG stats & cost params extraction
- [ ] Script `analysis/extract_pg_stats.py`: from `pg_class` (reltuples, relpages), `pg_stats` (n_distinct, null_frac, most_common_vals/freqs, histogram_bounds, correlation) for tables/columns used by chosen queries.
- [ ] Dump cost GUCs: `seq_page_cost, random_page_cost, cpu_tuple_cost, cpu_index_tuple_cost, cpu_operator_cost, effective_cache_size, work_mem, enable_*, join_collapse_limit, from_collapse_limit, geqo_threshold`.
- [ ] Output `data/stats/pg_stats.json`, `data/stats/pg_cost_params.json`.
- [ ] Run `ANALYZE` first; note the exact time/state in brain.
- **Done when:** JSON files exist and are described in `04_EXPERIMENTS.md`.

### WP2 — PG baseline plans
- [ ] For each query: `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON)` -> `data/plans/pg_<q>.json`.
- [ ] Also record estimated vs actual rows per node (q-error table).
- [ ] Settings for pure DP: set `geqo = off` (or high threshold), `join_collapse_limit` large enough; record.
- **Done when:** plan tree + est cost + runtime table in `07_REPORT_NOTES.md`.

### WP3 — PG instrumentation (pruning counters)
Preferred approach (recommended): patch PG source.
- [ ] Build PG from source with debug (`./configure --enable-debug --enable-cassert CFLAGS="-O0 -g"`), separate data dir; load JOB there. (Record in runbook.)
- [ ] Read & note in `02_CONCEPTS.md`: `standard_join_search`, `join_search_one_level`, `make_join_rel`, `populate_joinrel_with_paths`, `add_path`, `add_path_precheck`, `compare_path_costs_fuzzily`, `compare_pathkeys`, `bms_equal`/parameterization checks.
- [ ] In `src/backend/optimizer/util/pathnode.c::add_path()`: emit counters/log lines for: path considered (generated), accepted, rejected (and which dominating path / reason), removed old path (dominated). Include `rel->relids`, level, path type, startup/total cost, rows, pathkeys.
- [ ] Log via `elog(LOG, ...)` in JSON (or a GUC `pg_prune_log` toggling it) -> parse into `data/logs/pg_<q>.jsonl`.
- [ ] Also count `add_path_precheck` rejections (paths never built).
- [ ] Save patch as `pg/pruning_instrumentation.patch`.
- Fallback if build is too slow: gdb/CLion logpoints on `add_path` (no recompile); note limits.
- **Done when:** for query 1a you get per-level table: generated / retained / pruned.

### WP4 — Calcite setup & stats alignment
- [ ] Maven/Gradle project in `/calcite` (Calcite core, JDBC/Postgres driver, Jackson).
- [ ] Schema: custom `AbstractTable` per JOB table with `getRowType` (from PG `information_schema`) and `getStatistic()` -> `Statistics.of(rowCount, keys, ...)` using `pg_stats.json` (`reltuples`).
- [ ] Custom `RelMetadataProvider`/handlers so selectivity & distinct-row-count use PG's `n_distinct`, MCVs, histograms for filters/joins (start simple: equality selectivity = 1/n_distinct, range = histogram; join sel = 1/max(ndv_l, ndv_r), as PG does in `eqjoinsel`).
- [ ] Verify: for each base table and each filtered scan, compare Calcite `mq.getRowCount()` with PG's estimated rows from EXPLAIN. Put in a table (the "same page" check). Target within ~5% for scans/filters; document joins deviations.
- **Done when:** table "PG est rows vs Calcite est rows" for 3 queries is in brain.

### WP5 — Calcite cost model calibration
- [ ] Custom `RelOptCost`/`RelOptCostFactory` or override `computeSelfCost` in physical operators so cost ≈ PG formulas: seq scan = `relpages*seq_page_cost + rows*cpu_tuple_cost (+ quals*cpu_operator_cost)`; hash join / nested loop / merge join per `costsize.c` (`initial_cost_*`, `final_cost_*`).
- [ ] Single scalar cost (PG-like total cost) to avoid multi-dimensional cost ambiguity.
- [ ] Record unavoidable differences in `03_DECISIONS.md` (this feeds the "limits" section).
- **Done when:** Calcite estimated cost of PG's own chosen plan is within an agreed tolerance of PG's cost (cost-ratio table).

### WP6 — Calcite planning trace + instrumentation
- [ ] Use `VolcanoPlanner`; enable join reorder rules (`JoinCommuteRule`, `JoinAssociateRule`, `JoinPushThroughJoinRule`) *or* `MultiJoin` + `LoptOptimizeJoinRule`/`JoinToMultiJoinRule` — record choice + why.
- [ ] Implement `RelOptListener` capturing: `relEquivalenceFound`, `ruleAttempted`, `ruleProductionSucceeded`, `relDiscarded`, `relChosen`. Write JSONL per §4.
- [ ] Dump memo: `RelOptUtil.dumpPlan` / `planner.dump(pw)`; count RelSets, RelSubsets, RelNodes.
- [ ] Note planner mode (`setTopDownOpt(true/false)`) — top-down mode has branch-and-bound pruning; record which was used and compare both if time.
- [ ] Output `data/logs/calcite_<q>.jsonl`, `data/plans/calcite_<q>.txt`.
- **Done when:** per-query: #RelNodes generated, #rules fired, #subsets, #retained, final plan.

### WP7 — Plan comparison (Phase 1 level)
- [ ] For each query: PG plan vs Calcite plan side by side: join order, join algorithms, scan types, est. cost, est. rows.
- [ ] Explain differences (join order, operator choice) in `07_REPORT_NOTES.md` with root causes (search strategy vs cost/stat mismatch vs operator availability — e.g. Calcite lacks index scans/bitmap unless modeled).

### WP8 — Pruning analysis
- [ ] `analysis/summarize.py`: reads both JSONL sets -> `data/results/pruning_summary.csv` (query, engine, generated, retained, pruned, prune ratio).
- [ ] Charts (matplotlib/plotly): generated vs retained per engine per query; PG per-level; Calcite per-rule.
- [ ] Write explanation: PG prunes *locally* by path dominance per relation-set (cost/rows/pathkeys/parameterization) after generating all join orders via DP; Calcite prunes *globally* via memo dedupe (equivalent exprs share a RelSet) + best-per-subset + (top-down) cost upper bounds. State honestly which prunes more **per the chosen definition**, and caveat.

### WP9 — Basic UI (Phase 1)
- [ ] Streamlit app `ui/app.py`:
    - sidebar: choose query (1a/2a/3a), show SQL.
    - tab "Plans": PG plan vs Calcite plan (tree, cost, rows).
    - tab "Pruning": bar chart generated/retained/pruned for both engines; table of per-level (PG) and per-rule (Calcite) stats.
    - tab "Stats alignment": est. rows table (PG vs Calcite).
    - Phase 1 reads precomputed JSON/JSONL; (optional) "Run" button shells out to PG/Calcite runners.
- [ ] Screenshot for report -> `report/figs/`.

### WP10 — Phase 2 (only note in report as future work; do if time)
- [ ] pg_lab (`https://github.com/Optimizer-Playground/pg_lab`): force Calcite physical plan into PG via hints (join order, join operators, scan types); run `EXPLAIN ANALYZE`; compare est. cost + runtime vs native.
- [ ] Larger JOB queries; sweep join counts; scale of search space vs relations.

### WP11 — Report (due tomorrow)
Outline (fill from `brain/07_REPORT_NOTES.md`):
1. Problem & objectives
2. Background: System-R DP + `add_path`; Volcano/Cascades memo
3. Team split & method (person A = PG, person B = Calcite, shared log schema)
4. Stats & cost alignment (and why: otherwise differences are not attributable to search strategy)
5. Instrumentation design (functions hooked, definitions of generated/retained/pruned)
6. Results: 2–3 queries, plans, counts, charts
7. UI demo screenshots
8. Limits: different definitions of "plan"/"pruned"; cost model not identical; Calcite operator set vs PG; GEQO; join graph shape; statistics gap (MCV/histogram/correlation); small query sample; rule-set choice affects Calcite space; top-down vs bottom-up planner mode
9. Phase 2 plan (pg_lab forcing, more queries)
10. References

---

## 6. Order of execution for "tomorrow" (priority)

1. WP0 -> WP1 -> WP2 (fast, safe wins; ~2 h)
2. WP3 (PG counters) and WP4+WP6 (Calcite) **in parallel** (two people/agents)
3. WP5 only partially (scan + hash join cost formulas); mark rest as Phase 2
4. WP7, WP8 (tables/charts)
5. WP9 (basic UI)
6. WP11 report

If time runs short, cut in this order: WP5 depth -> UI "Run" button -> third query. **Never cut** the shared log schema and the generated/retained counts.

---

## 7. Definition of done (Phase 1)

- [ ] 2–3 JOB queries run on both engines with aligned row estimates (table).
- [ ] Per-query counts of generated/retained/pruned for PG and Calcite, from real logs.
- [ ] Side-by-side plan comparison with written explanation.
- [ ] Basic UI showing plans + pruning charts.
- [ ] Report draft complete incl. limits section.
- [ ] `brain/` up to date: `01_STATE.md` current, every experiment in `04_EXPERIMENTS.md`, runbook reproduces everything from scratch.

---

## 8. End-of-session checklist (agent must do every time)

1. Write `brain/sessions/<date>_<n>.md`.
2. Update `brain/01_STATE.md` (done / in progress / blocked / next 3).
3. Append to `03_DECISIONS.md`, `04_EXPERIMENTS.md`, `06_PROBLEMS.md` as needed.
4. Add reusable paragraphs/figures to `07_REPORT_NOTES.md`.
5. Refresh `00_INDEX.md` links.
6. Commit on the working branch with a clear message (no force-push).