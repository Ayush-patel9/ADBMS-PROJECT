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
API_URL="http://127.0.0.1:8000"

api_running() {
  curl --silent --fail --max-time 2 "$API_URL/health" >/dev/null 2>&1
}

api_ready() {
  local status
  # Empty SQL validates the route without starting either planner.
  status=$(curl --silent --max-time 2 --output /dev/null --write-out '%{http_code}' \
    -H 'Content-Type: application/json' --data '{"sql":""}' "$API_URL/optimize/stream") || return 1
  [[ "$status" == "400" ]]
}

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
if api_running && ! api_ready; then
  api_pid=$(cat "$API_PID_FILE" 2>/dev/null || true)
  if ! [[ "$api_pid" =~ ^[0-9]+$ ]] ||
    [[ "$(lsof -nP -a -p "$api_pid" -iTCP:8000 -sTCP:LISTEN -t 2>/dev/null)" != "$api_pid" ]] ||
    [[ "$(ps -p "$api_pid" -o command= 2>/dev/null)" != *'backend.server:app'* ]]; then
    echo "The server on port 8000 does not support live query streaming and was not started by this launcher." >&2
    exit 1
  fi

  echo "Restarting the older Optimizer Studio backend..."
  kill -TERM "$api_pid"
  for _ in $(seq 1 50); do
    if ! api_running; then
      break
    fi
    sleep 0.2
  done
fi

if ! api_running; then
  echo "Starting FastAPI on $API_URL..."
  nohup .venv/bin/uvicorn backend.server:app --host 127.0.0.1 --port 8000 \
    --reload --reload-dir "$ROOT/backend" \
    >"$API_LOG" 2>&1 </dev/null &
  echo $! > "$API_PID_FILE"
  for _ in $(seq 1 50); do
    if api_ready; then
      break
    fi
    sleep 0.2
  done
fi

if ! api_ready; then
  echo "The live query endpoint did not become ready. Check $API_LOG" >&2
  exit 1
fi

echo "Ready: $API_URL"
if [[ "${ADBMS_NO_OPEN:-0}" != "1" ]] && command -v open >/dev/null 2>&1; then
  open "$API_URL"
fi
