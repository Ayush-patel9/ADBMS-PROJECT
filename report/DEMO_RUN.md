# Three-query JOB demo run

## What was run

This is an exploratory run on three additional canonical JOB queries, separate from the original Phase 1 baseline (`1a`, `2a`, `3a`). The SQL is in `queries/job/` and `data/queries/job/`; every statement now uses explicit `INNER JOIN ... ON` syntax. PostgreSQL and Calcite traces, plans, and CSV summaries are in `data/`.

The sample was selected with Python `random.Random(20261116)` from the eligible JOB query files with 3–5 relations, excluding the three baseline queries. The selected IDs were `3b` (4 relations), `5b` (5 relations), and `6f` (5 relations). The query filters and join predicates come from the [canonical JOB query repository](https://github.com/gregrahn/join-order-benchmark/tree/master). Comma-style FROM lists were rewritten as explicit inner joins, preserving every equality predicate; lower-case identifiers are quoted for Calcite's case-sensitive JDBC schema. Each rewritten statement was run against JOB and returned the same result as its prior implicit-join form. No query-specific code branches were added to analysis or visualization discovery.

PostgreSQL ran with `geqo=off`, `join_collapse_limit=20`, `from_collapse_limit=20`, and `pg_prune_log=on`. Calcite was run bottom-up and top-down. The metadata provider printed `PG_ROWCOUNT_PROVIDER_CALLED` for the new query relation sets after statistics were expanded to cover all relations in the SQL directory.

## Results from `data/results/*.csv`

| Query | Engine/mode | Generated | Retained | Pruned | Ratio (engine-specific) |
|---|---|---:|---:|---:|---:|
| 3b | PostgreSQL | 549 | 36 | 513 | 93.4% |
| 3b | Calcite bottom-up | 2,904 | 17 | 1,976 | 68.0% |
| 3b | Calcite top-down | 3,341 | 17 | 1,226 | 36.7% |
| 5b | PostgreSQL | 1,074 | 64 | 1,010 | 94.0% |
| 5b | Calcite bottom-up | 40,792 | 18 | 35,807 | 87.8% |
| 5b | Calcite top-down | 30,892 | 18 | 22,049 | 71.4% |
| 6f | PostgreSQL | 1,133 | 62 | 1,071 | 94.5% |
| 6f | Calcite bottom-up | 1,145 | 16 | 552 | 48.2% |
| 6f | Calcite top-down | 1,431 | 16 | 303 | 21.2% |

PostgreSQL counts path candidates rejected by precheck or removed through path dominance; retained means survivors aggregated from relation-set pathlists across DP levels. Calcite counts memo RelNode productions and duplicate/cost-bound productions; retained means best expressions per trait subset. These are distinct units. The percentages describe each engine's defined counter and are not a controlled head-to-head pruning rate. `5b` produced particularly large Calcite traces. The current explicit-JOIN traces are smaller; all six current query traces are under GitHub's per-file limit. The archived pre-rewrite 5b traces remain in `data/logs/archive/implicit_join_syntax/` locally and are excluded from the current analysis. The browser replay and memo detail cards show deterministic representative records while exact aggregates come from the current full logs.

### PostgreSQL DP levels

| Query | Level | Generated | Retained | Pruned |
|---|---:|---:|---:|---:|
| 3b | 1 | 32 | 19 | 13 |
| 3b | 2 | 147 | 10 | 137 |
| 3b | 3 | 263 | 6 | 257 |
| 3b | 4 | 107 | 1 | 106 |
| 5b | 1 | 40 | 28 | 12 |
| 5b | 2 | 255 | 16 | 239 |
| 5b | 3 | 371 | 13 | 358 |
| 5b | 4 | 303 | 6 | 297 |
| 5b | 5 | 105 | 1 | 104 |
| 6f | 1 | 42 | 22 | 20 |
| 6f | 2 | 166 | 14 | 152 |
| 6f | 3 | 374 | 17 | 357 |
| 6f | 4 | 355 | 8 | 347 |
| 6f | 5 | 196 | 1 | 195 |

Counts are directly from `data/results/pg_per_level.csv`.

### Selected plans

| Query | PostgreSQL order / operator / rows / native cost | Calcite order / operator / rows / native cost | Same order? |
|---|---|---|---|
| 3b | `(((mk,k),t),mi)` / NestLoop / 7 / 72,027.83 | `(((mi,t),mk),k)` / EnumerableMergeJoin / 3 / 287,461,477.68 | No |
| 5b | `((((mc,ct),t),mi),it)` / NestLoop / 3 / 38,913.10 | `((((ct,mc),mi),t),it)` / EnumerableHashJoin / 1 / 330,287,339.7 | No |
| 6f | `((((k,mk),t),ci),n)` / NestLoop / 2120 / 13,824.73 | `((((k,mk),t),ci),n)` / EnumerableHashJoin / 2120 / 121,822,444.6 | Yes |

The explicit SQL also changed measured optimizer exploration and some estimated costs/orders; the current rows below are from the rerun logs. The selected paths are each engine's winner under its own optimizer cost model. The displayed cost values come from `join_order_comparison.csv`, but use different units and must not be ranked across PostgreSQL and Calcite. Query `6f` chose the same alias order and estimated root rows but a different physical join operator; `3b` and `5b` chose different orders as well as operators. These plans show what each optimizer selected, not which is faster. To evaluate runtime, Phase 2 will force plans into PostgreSQL with pg_lab and measure execution.

### Row estimates

From `data/results/estimates_alignment.csv`:

| Query | PG scan/filter/join-set rows compared | Matched Calcite pairs | Matched pairs over 10% | Unmatched PG sets |
|---|---:|---:|---:|---:|
| 3b | 15 | 13 | 0 | 2 |
| 5b | 23 | 16 | 0 | 7 |
| 6f | 21 | 12 | 0 | 9 |

All matched pairs are within 10%; unmatched relation sets have no exact Calcite query + alias-set + node-category estimate in the log and remain unknown. This is not evidence that Calcite never represented those sets. Row-count injection is calibration using PostgreSQL estimates, not a PostgreSQL selectivity implementation.

## How to run it

From the repository root, with PostgreSQL 16 and the JOB database available on port 5434:

```sh
source .venv/bin/activate
python3 analysis/extract_pg_stats.py --host localhost --port 5434 --user ayushpatel --database job
python3 analysis/run_pg_instrumented.py --overwrite 3b 5b 6f
python3 analysis/capture_pg_plans.py --host localhost --port 5434 --user ayushpatel --database job --overwrite 3b 5b 6f
mvn -q -DskipTests package
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='3b'
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='3b topdown'
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='5b'
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='5b topdown'
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='6f'
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='6f topdown'
python3 analysis/validate_log.py data/logs/pg_3b.jsonl
python3 analysis/validate_log.py data/logs/calcite_3b.jsonl
python3 analysis/summarize.py
python3 analysis/estimates_alignment.py
python3 analysis/compare_join_orders.py
python3 analysis/build_viz_data.py
python3 analysis/export_static.py
streamlit run ui/app.py
```

The PostgreSQL runner refuses to overwrite existing artifacts. To deliberately rerun existing IDs, pass `--overwrite` to `analysis/run_pg_instrumented.py`; Calcite overwrites its named trace/plan outputs. Keep a copy of raw artifacts first if you need to preserve an earlier experiment. Add a new `.sql` under `queries/job/`; the stats exporter and analysis/dashboard discover query IDs from available files and completed artifacts. For a brand-new query, run PostgreSQL first, then both Calcite modes, then regenerate summaries and UI files.

## Professor demo script

**Presentation-only clean start** (uses the already recorded logs and prepared files; it does not start PostgreSQL or recalculate plans):

```sh
cd /Users/ayushpatel/Desktop/Adbms
source .venv/bin/activate
streamlit run ui/app.py
```

Open the Local URL Streamlit prints (normally `http://localhost:8501`). Choose `3b`, `5b`, or `6f` in the left sidebar. For a first-time Python environment, use the setup commands in [SCREENSHOT_GUIDE.md](SCREENSHOT_GUIDE.md).

**Answer to “which plan is best?”** Each engine selected the plan with the lowest cost according to its own optimizer model. PostgreSQL's and Calcite's cost units are different, so the larger or smaller number in the table does not establish a cross-engine winner. `6f` has the same join order and estimated root rows in both plans but uses NestLoop in PostgreSQL and EnumerableHashJoin in Calcite; `3b` and `5b` also differ in join order. Runtime winner requires Phase 2 plan forcing with pg_lab and actual execution measurements.


1. Open `streamlit run ui/app.py`; select `3b`, `5b`, or `6f` in the sidebar and point out the explicit JOIN ... ON SQL in How It Works.
2. Start in **How It Works** to explain the difference: PostgreSQL compares paths within each DP relation set; Volcano registers equivalent relational expressions in memo sets and picks best expressions by subset.
3. Open **PostgreSQL DP Lattice**. Click a relation-set node and point to generated, retained, pruned and candidate reasons. Explain that these are per-level pathlist decisions.
4. Open **Calcite Memo** and switch Bottom-up/Top-down. Show rule attempts/productions, exact memo totals, duplicate productions, and selected best expressions. Candidate cards are representative for large traces; counts come from the full JSONL.
5. Open **Plan Trees**. Expand the chosen plans, compare join order, operator, estimated rows, and native cost. Say explicitly that PostgreSQL and Calcite cost values use different units.
6. Open **Estimates**. The matched sets align within 10%; unmatched sets are visibly labeled unknown.
7. Use **Path Explorer** to step through the deterministic event sample. Sequence numbers point back to the full logs in `data/logs/`; counters in this playback view are sample-local.
8. Open **Compare** for the three engine-specific count definitions and per-query ratios. Emphasize the different retained/pruned units before interpreting percentages.

For screenshots of every tab, follow [SCREENSHOT_GUIDE.md](SCREENSHOT_GUIDE.md). The offline presentation can be opened at `report/optimizer_studio_offline.html` after export.
