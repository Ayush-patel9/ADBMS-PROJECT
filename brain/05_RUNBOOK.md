# Runbook

## Live optimizer demo (Parts A and B: PostgreSQL + Calcite)

Prerequisites: the instrumented PostgreSQL build is installed in `postgres-debug-install/`, the JOB cluster is `/opt/homebrew/var/postgresql@16`, and the `adbms_sim` five-table schema is loaded in database `job`.

Build/install the event instrumentation after source edits:

```bash
cd postgres-src
make -j8
make install
```

Start the local cluster on port 5434 if it is stopped:

```bash
postgres-debug-install/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 \
  -o '-p 5434 -c logging_collector=off' \
  -l /tmp/adbms-phase1-live.log start
```

Start the API from the repository root; its root route serves the committed Vite build in `ui/live-app/dist`:

```bash
.venv/bin/python -m pip install -r requirements.txt
mvn -q -DskipTests compile dependency:build-classpath -Dmdep.outputFile=target/calcite.classpath
.venv/bin/uvicorn backend.server:app --host 127.0.0.1 --port 8000
```

Open `http://localhost:8000`. Paste any single-schema SELECT/JOIN SQL or choose one of the two examples, then Run query. `POST /optimize` sends `EXPLAIN (FORMAT JSON)` inside a read-only transaction with `geqo=off`, `join_collapse_limit=20`, `from_collapse_limit=20`, and `pg_prune_log=on` only for the target EXPLAIN. PostgreSQL JSON events are captured by psycopg's notice handler, not by tailing server logs. Immediately after EXPLAIN, the endpoint disables the logging GUC before querying any stats; this avoids reusing planner-local event state. Calcite receives a fresh `pg_class`/`pg_stats`/cost-GUC snapshot and the current request's PG event/EXPLAIN row estimates. Its Volcano run uses the existing `pg_scalar_v1` cost provider and writes memo JSONL plus a plan dump. Each run has a unique ID; generated inputs and outputs are stored under `data/{stats,logs,plans}/live/`. Both engines cap events at 20,000 and the request timeout is 30 seconds. Calcite cross-schema joins are currently rejected with a readable message.

For frontend development without rebuilding:

```bash
cd ui/live-app
npm run dev
```

Vite proxies `/optimize`, `/examples`, and `/health` to `http://127.0.0.1:8000`. Production/static frontend build:

```bash
cd ui/live-app
npm install
npm run build
```

Stop the API with Ctrl-C and PostgreSQL with `postgres-debug-install/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 stop -m fast`. The current web UI has the PostgreSQL lattice and plan; Calcite live service and the playback controls are the next work package.

## Local PostgreSQL debug setup

Repository helper: `./pg-debug-setup.sh {status|start|connect|stop}`. It targets the local debug installation under `postgres-debug-install`, the data directory under `postgres-debug-data` (unless a Homebrew cluster containing the JOB marker OID 16388 is detected), and port 5433 by default. `PGPORT` overrides the port. `ADBMS_ROOT`, `PGUSER`, and `PGDATABASE` may also override helper defaults. The sample cluster remains on 5433; the JOB cluster is `/opt/homebrew/var/postgresql@16` and runs on port 5434.

JOB cluster connection (start candidate cluster if inactive):

```sh
postgres-debug-install/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 \
  -o "-p 5434" -l /tmp/adbms-candidate-job.log start
postgres-debug-install/bin/psql -h localhost -p 5434 -U ayushpatel -d job
```

The sample cluster uses port 5433. Avoid starting the JOB cluster on that port. The helper can connect to JOB with `PGPORT=5434 PGDATABASE=job ./pg-debug-setup.sh connect`.

## JOB workload

Canonical query SQL lives in `queries/job/*.sql`. The stats exporter discovers relation names from these SQL files, and the analysis/UI discover IDs from completed artifacts; adding a query does not require editing a fixed query list. The SQL files quote lowercase identifiers for Calcite's case-sensitive JDBC schema. All six checked-in JOB queries express inner joins as explicit `JOIN ... ON` clauses; keep equality predicates in `ON` and selection filters in `WHERE`. `src/main/resources/model.json` points at `jdbc:postgresql://localhost:5434/job`, user `ayushpatel`, schema `public`, with an empty password.

## Captured PostgreSQL experiments

```sh
python3 analysis/extract_pg_stats.py --host localhost --port 5434 \
  --user ayushpatel --database job --psql postgres-debug-install/bin/psql
python3 analysis/capture_pg_plans.py --host localhost --port 5434 \
  --user ayushpatel --database job --psql postgres-debug-install/bin/psql
python3 analysis/summarize_plans.py
```

Outputs: `data/stats/pg_stats.json`, `data/stats/pg_cost_params.json`, `data/plans/pg_<query>.json`, `data/results/pg_plan_summary.csv`, and `data/results/pg_node_estimates.csv`. Do not substitute counts or estimates manually.

## PostgreSQL pruning instrumentation

The nested source edits that existed before instrumentation are preserved in `pg/existing_changes.patch`. The optimizer patch is `pg/pruning_instrumentation.patch`. `pg_prune_log` is a `SUSET` boolean and defaults to off. The JSON events are emitted into PostgreSQL's server log and extracted by `analysis/run_pg_instrumented.py`.

Build the source tree for this macOS host and install into the project-local runtime. The ICU variables match the local Homebrew ICU installation; change only the ICU path if Homebrew places it elsewhere.

```sh
cd postgres-src
PKG_CONFIG_PATH=/opt/homebrew/opt/icu4c@79/lib/pkgconfig \
CPPFLAGS='-I/opt/homebrew/opt/icu4c@79/include' \
ac_cv_have_decl_strlcat=yes ac_cv_have_decl_strlcpy=yes \
./configure --enable-debug --enable-cassert \
  --prefix=/Users/ayushpatel/Desktop/Adbms/postgres-debug-install \
  CC=clang CXX=clang++ CFLAGS='-O0 -g3 -fno-omit-frame-pointer'
make clean
rm -f src/include/catalog/header-stamp src/include/nodes/header-stamp src/include/utils/header-stamp
make -j4
make install
cd ..
postgres-debug-install/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 stop -m fast
postgres-debug-install/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 \
  -o '-p 5434' -l /tmp/adbms-candidate-job.log start
python3 analysis/run_pg_instrumented.py
```

The runner executes each selected `queries/job/<query>.sql` using `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, with `application_name` set to the query identifier, `geqo=off`, `join_collapse_limit=20`, `from_collapse_limit=20`, and `pg_prune_log=on`. It extracts only JSON records emitted after that query begins into `data/logs/pg_<query>.jsonl`. Each file begins with a `RunHeader` event containing the settings. `PG_SERVER_LOG` can override the default `/tmp/adbms-candidate-job.log` path.

Validate the extracted files:

```sh
python3 analysis/validate_log.py data/logs/pg_3b.jsonl
python3 analysis/validate_log.py data/logs/pg_5b.jsonl
python3 analysis/validate_log.py data/logs/pg_6f.jsonl
```

## Calcite

Maven project uses Calcite 1.38.0, PostgreSQL JDBC 42.7.5, and Java release 21 in `pom.xml`. Build and run the Volcano listener for any query ID with a matching SQL file:

```sh
mvn -q -DskipTests package
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args=3b
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='3b topdown'
```

`StatsJdbcSchemaFactory` loads the PostgreSQL table row counts and column-statistics JSON. Calcite's `Statistic` interface receives `reltuples`; the JSON column metadata is retained by the table wrapper, but the current listener/planner does not yet apply PostgreSQL `eqsel`, `eqjoinsel`, MCV-frequency, or histogram calculations to filters and joins. Calcite currently uses its built-in selectivity heuristics for these nodes. This is visible in `data/results/estimates_alignment.csv`; base table estimates match, while filtered estimates may not.

The chosen planner mode is **Volcano bottom-up** (`setTopDownOpt(false)`). It emits the requested memo registration, rule, discard, and chosen events while expanding the logical memo, and the `JOIN_TO_MULTI_JOIN` + `MULTI_JOIN_OPTIMIZE` rules enable join reorder before enumerable physical implementation. The generated memo dump and chosen tree, including estimated rows per node, are in `data/plans/calcite_<query>.txt`.

An optional top-down run uses the runner's `topdown` argument and writes separate `_topdown` artifacts:

```sh
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='3b topdown'
```

`PgEstimateMetadataProvider` chains before Calcite's default row-count provider and invalidates the cluster metadata query. It loads base/filtered path estimates from PG JSONL and chosen join-set rows from PostgreSQL EXPLAIN; alternative join sets use logged path estimates. The provider unwraps `RelSubset` and `HepRelVertex`; `PG_ROWCOUNT_PROVIDER_CALLED` on stderr confirms dispatch. Every missing estimate key is logged as `pg_rowcount_fallback`. This is calibration by injection, not an `eqsel`/`eqjoinsel` port. See `docs/calcite_stats.md`. The listener records duplicate production and memo snapshot counters; `relDiscarded` is `not_pruned` because Calcite does not expose the cause. The current top-down logs contain no known `cost_bound` events.

## Analysis and dashboard

```sh
python3 analysis/summarize.py
python3 analysis/estimates_alignment.py
python3 analysis/build_viz_data.py
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
streamlit run ui/app.py
```

`analysis/build_viz_data.py` prepares one `ui/data/<query>.json` file per fully recorded query from the optimizer logs, plan artifacts, results CSVs, and the SQL files needed for the `meta.sql` field. The presentation frontend reads only these prepared JSON files and locally vendored D3; it does not access a CDN. Use the same generated files to open `ui/viz/index.html?q=1a` from a local static HTTP server. `python3 analysis/export_static.py` writes a self-contained offline HTML presentation. See `report/SCREENSHOT_GUIDE.md` for browser launch and capture steps.

The dashboard reports PostgreSQL path counts separately from Calcite memo production/deduplication counts. No cross-engine winner is inferred from cost values because their cost units are not calibrated to one another.

Alignment is generated only from the PG and Calcite JSONL files:

```sh
python3 analysis/estimates_alignment.py
```

## Offline presentation and screenshots

After rebuilding visualization data, export and open the single-file dashboard:

```sh
python3 analysis/build_viz_data.py
python3 analysis/export_static.py
open report/optimizer_studio_offline.html
```

For the Streamlit version, activate the project's Python environment and start it from the repository root:

```sh
source .venv/bin/activate
streamlit run ui/app.py
```

Choose a query in the Streamlit sidebar; use the top controls to choose Calcite bottom-up/top-down and toggle Presentation mode. The eight numbered tabs are How It Works, Overview, PostgreSQL DP lattice, Plan trees, Calcite memo, Replay / Path Explorer, Compare, and Estimates. Presentation mode hides the internal event JSON. Plan nodes, DP candidates, relation sets, chart marks, and replay events are interactive. The top-right PNG control exports the active view; table views have CSV export controls.

Regenerate all seven headless screenshots (requires Playwright and Chromium in the active environment):

```sh
python -m pip install playwright
python -m playwright install chromium
python3 analysis/build_viz_data.py
python3 analysis/export_static.py
python3 analysis/capture_ui_screenshots.py
```

Screenshot filenames and manual presentation steps are in `report/SCREENSHOT_GUIDE.md`. UI inputs remain the prepared `ui/data/*.json`; re-run the builder when source evidence changes.


## Additional randomized demo sample (2026-11-16)

A seeded sample (`random.Random(20261116)`) selected `3b`, `5b`, and `6f` from the local pool of 20 JOB queries with 3–5 relations, excluding the original Phase 1 three. Recreate their PostgreSQL and Calcite data with the exact commands in [report/DEMO_RUN.md](../report/DEMO_RUN.md). The instrumented PG runner defaults to missing artifacts only; use explicit IDs and `--overwrite` only when intentionally replacing existing PG output. The current `data/stats/pg_stats.json` covers all relations found in `queries/job/*.sql`.

For a clean presentation launch, activate `.venv` and run `streamlit run ui/app.py`. The sidebar currently discovers six completed query IDs. The playback timeline and high-cardinality Calcite memo detail are deterministic samples for browser performance; displayed aggregate counts and raw files remain based on complete JSONL traces.

## 2026-11-18 — Shared PG scalar model and Faker simulation

The default Calcite runner installs PostgreSQL row-count and `pg_scalar_v1` cost metadata before Volcano root registration. Run a dedicated JOB cost-model trace without replacing Phase 1 files:

```sh
mvn -q -DskipTests package
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args='1a pgcost'
python3 analysis/validate_log.py data/logs/calcite_1a_pgcost.jsonl
```

The `pgcost` argument adds a suffix to output filenames; it preserves `calcite_1a.jsonl` and its plan.

The Faker simulation uses a new schema in the existing JOB database and separate PostgreSQL stats:

```sh
python3 -m pip install -r requirements.txt
python3 simulation/generate_demo.py
PGPORT=5434 PGUSER=ayushpatel PGDATABASE=job ./pg-debug-setup.sh start
PGPORT=5434 PGUSER=ayushpatel PGDATABASE=job postgres-debug-install/bin/psql -h localhost -p 5434 -U ayushpatel -d job -v ON_ERROR_STOP=1 -f data/simulation/seed_data.sql
PGPORT=5434 PGUSER=ayushpatel PGDATABASE=job postgres-debug-install/bin/psql -h localhost -p 5434 -U ayushpatel -d job -v ON_ERROR_STOP=1 -q -c 'ANALYZE adbms_sim.department; ANALYZE adbms_sim.student; ANALYZE adbms_sim.instructor; ANALYZE adbms_sim.course; ANALYZE adbms_sim.enrollment;'
PGPORT=5434 PGUSER=ayushpatel PGDATABASE=job python3 analysis/extract_pg_stats.py --schema adbms_sim --output-dir data/simulation/stats --query-dir queries/simulation
PGPORT=5434 PGUSER=ayushpatel PGDATABASE=job python3 analysis/run_pg_instrumented.py enrollment_path --query-dir queries/simulation --server-log /opt/homebrew/var/postgresql@16/server.log --overwrite
mvn -q -DskipTests package
ADBMS_QUERY_DIR=queries/simulation ADBMS_CALCITE_MODEL=src/main/resources/model_simulation.json ADBMS_STATS_DIR=data/simulation/stats mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args=enrollment_path
python3 analysis/validate_log.py data/logs/pg_enrollment_path.jsonl
python3 analysis/validate_log.py data/logs/calcite_enrollment_path.jsonl
python3 analysis/compare_simulation_estimates.py
```

Seed inserts use `ON CONFLICT DO NOTHING`; they do not delete or update records. See [`docs/simulation.md`](../docs/simulation.md) for schema, SQL types, FDs, current results, and limits, and [`docs/cost_model.md`](../docs/cost_model.md) for formulas and unmodeled PostgreSQL path details.

## 2026-11-18 — Live two-engine demo

From the repository root, launch the live service and UI with `./run_live.sh`. It checks/starts the JOB PostgreSQL cluster on port 5434, compiles Calcite and its runtime classpath, starts the FastAPI service on port 8000, then opens the browser. Paste any supported SELECT query from one PostgreSQL schema, or use the built-in Faker and JOB examples, then press **Run query**. Events are collected while PostgreSQL and Calcite plan that request and stored under `data/{logs,plans,stats}/live/<run_id>/`; the UI replays those live events and displays both plans. The API restricts requests to joins within a single schema.

For a capture from the repository's running services, use `npm run screenshots` from `ui/live-app/`. It records the halfway replay as `report/figs/live-mid-run.png` and the completed state as `report/figs/live-finished.png`. If the UI process needs a separate terminal, run `.venv/bin/uvicorn backend.server:app --host 127.0.0.1 --port 8000` from the root, then run the capture command. These screenshots were captured after a fresh Faker demo query; the two engines reported 1,579 PG events and 2,155 Calcite events in that live response.

## Live UI visualizer and screenshots (phase1-live)

Start from the repository root with `./run_live.sh`. The live page plans the entered SQL in both engines and replays those request-specific event streams. For a fresh Faker midpoint and JOB 1a final comparison capture, keep the API available at port 8000, then run:

```sh
cd ui/live-app
npm run build
npm run screenshots
```

This checks the Faker replay graph and selected `{e,s}` candidate-method panel, checks JOB 1a HTTP success and event counts, skips to the end to verify both final plan trees, and writes `report/figs/live-tree-replay-midpoint.png` and `report/figs/live-job1a-final-comparison.png`. If Chromium cannot launch under the workspace sandbox on macOS, run the capture in a permitted host context; the failure is the browser process permission, not the UI build. `report/SCREENSHOT_GUIDE.md` has manual launch/presentation instructions.
