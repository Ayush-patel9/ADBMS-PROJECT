#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PGPORT="${PGPORT:-5434}"
PGUSER="${PGUSER:-ayushpatel}"
PGDATABASE="${PGDATABASE:-job}"
PGDATA="${PGDATA:-/opt/homebrew/var/postgresql@16}"
PG_CTL="$ROOT/postgres-debug-install/bin/pg_ctl"
PG_ISREADY="$ROOT/postgres-debug-install/bin/pg_isready"
API_PID_FILE="${TMPDIR:-/tmp}/adbms-live-api.pid"
API_LOG="${TMPDIR:-/tmp}/adbms-live-api.log"

cd "$ROOT"
for tool in "$PG_CTL" "$PG_ISREADY" .venv/bin/uvicorn; do
  if [[ ! -x "$tool" ]]; then
    echo "Required executable not found: $tool" >&2
    exit 1
  fi
done

if ! "$PG_ISREADY" -h localhost -p "$PGPORT" >/dev/null 2>&1; then
  echo "Starting PostgreSQL on port $PGPORT..."
  "$PG_CTL" -D "$PGDATA" -o "-p $PGPORT -c logging_collector=off" -l "${TMPDIR:-/tmp}/adbms-live-postgres.log" start
fi

echo "Preparing Calcite classes and runtime classpath..."
mvn -q -DskipTests compile dependency:build-classpath \
  -Dmdep.outputFile=target/calcite.classpath

export PGHOST="${PGHOST:-localhost}"
export PGPORT PGUSER PGDATABASE
if ! curl --silent --fail http://127.0.0.1:8000/health >/dev/null 2>&1; then
  echo "Starting FastAPI on http://localhost:8000..."
  nohup .venv/bin/uvicorn backend.server:app --host 127.0.0.1 --port 8000 \
    >"$API_LOG" 2>&1 </dev/null &
  echo $! > "$API_PID_FILE"
  for _ in $(seq 1 50); do
    if curl --silent --fail http://127.0.0.1:8000/health >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

if ! curl --silent --fail http://127.0.0.1:8000/health >/dev/null 2>&1; then
  echo "FastAPI did not become ready. Check $API_LOG" >&2
  exit 1
fi

echo "Ready: http://localhost:8000"
if [[ "${ADBMS_NO_OPEN:-0}" != "1" ]] && command -v open >/dev/null 2>&1; then
  open http://localhost:8000
fi
