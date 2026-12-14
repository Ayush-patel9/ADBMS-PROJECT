# Run Optimizer Studio locally

The live app requires an instrumented PostgreSQL server, the Python API, and the Java Calcite runner. Archive mode uses the checked-in captures with the Python API and React UI. The [standalone offline explorer](../report/optimizer_studio_offline.html) opens directly in a browser.

## Replay without a database

Install Python 3.10 or newer and Node.js 22 or newer, then run the commands below from the repository root.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
./run_live.sh --archive
```

Open `http://127.0.0.1:8000` and choose **Replay capture** in the experiment library. Choose **Use capture as baseline** to compare the same query across Calcite search modes. The run URL records the current capture and baseline. Archive mode uses the files in `data/logs` and `data/plans`.

## 1. Build the application for live planning

Install Python 3.10 or newer, Node.js 22 or newer, JDK 21 or newer, and Maven. From the repository root:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
(cd ui/live-app && npm ci && npm run build)
mvn -q -DskipTests compile dependency:build-classpath -Dmdep.outputFile=target/calcite.classpath
```

## 2. Prepare the database

If you already have a PostgreSQL 16 server with the [instrumentation patch](../pg/pruning_instrumentation.patch), export your connection settings and continue to the workload setup. You can verify the instrumentation with `SHOW pg_prune_log;`.

For a fresh build, install a C compiler, GNU Make, Bison, Flex, and the Readline and zlib development libraries. Run from the repository root:

```sh
export ADBMS_PG_ROOT="$PWD/.local"
mkdir -p "$ADBMS_PG_ROOT"
git clone --depth 1 --branch REL_16_15 https://github.com/postgres/postgres.git "$ADBMS_PG_ROOT/postgres-src"
git -C "$ADBMS_PG_ROOT/postgres-src" apply "$PWD/pg/pruning_instrumentation.patch"

(
  cd "$ADBMS_PG_ROOT/postgres-src"
  ./configure --prefix="$ADBMS_PG_ROOT/postgres" --without-icu
  make -j4
  make install
)

export PGHOST=127.0.0.1 PGPORT=5434 PGUSER="$(id -un)" PGDATABASE=job
export PGDATA="$ADBMS_PG_ROOT/pgdata"
export PATH="$ADBMS_PG_ROOT/postgres/bin:$PATH"
initdb -D "$PGDATA" --encoding=UTF8 --locale=C
pg_ctl -D "$PGDATA" -o "-h 127.0.0.1 -p $PGPORT" -l "$ADBMS_PG_ROOT/postgres.log" start
createdb "$PGDATABASE"
psql -X -c 'SHOW pg_prune_log;'
```

### Load a workload

**Faker** works with the bundled seed. The seed includes the schema and tables.

```sh
psql -X -v ON_ERROR_STOP=1 -f data/simulation/seed_data.sql
psql -X -v ON_ERROR_STOP=1 -c 'ANALYZE;'
```

**JOB** requires the IMDb JOB dataset. Use the [upstream benchmark's schema, data, and index setup](https://github.com/gregrahn/join-order-benchmark) to load the benchmark tables in the same database's `public` schema, then run `ANALYZE`. The [six example SQL files](../queries/job/) are included here. The [archived explorer](../report/optimizer_studio_offline.html) already includes their saved runs.

## 3. Start the live app

Use the same terminal and connection settings from Step 2. Set `PGPASSWORD` if your PostgreSQL connection needs it. The launcher builds the UI and Calcite, then serves the app on port 8000.

```sh
./run_live.sh
```

Open `http://127.0.0.1:8000`, choose a query, and click **Run query**. The live backend serves the app and the planning API on the same port. When editing the frontend, you can also run `npm run dev` inside `ui/live-app/`. Vite proxies planning requests to port 8000. SQLite stores completed live runs in `data/studio/runs.sqlite3`. Set `ADBMS_DATA_DIR` to relocate run history and raw live artifacts. `ADBMS_API_PORT` changes the launcher’s port.

`curl --fail http://127.0.0.1:8000/health` checks the API process. Running a Faker query checks the PostgreSQL connection, the instrumentation, the Calcite build, and the event stream together.

## Optional · Execute a hinted plan with pg_lab

Prepare a separate [pg_lab server](https://github.com/Optimizer-Playground/pg_lab) with the appropriate workload and hint extension. Set `ADBMS_PGLAB_DSN` in the API environment before starting it. For an eligible completed run, use **Run pg_lab benchmark** in the final summary. The benchmark checks the directed join order, join methods, scans, and query results before reporting timings. See [forcing methods and limits](forcing_limits.md).

## Related guides

- [Seed schema and statistics](simulation.md)
- [Trace event schema and pruning counters](log_schema.md)
- [Archived experiment and capture commands](../brain/05_RUNBOOK.md)
- [Historical PostgreSQL debugging setup](archive/initial-readme.md)
