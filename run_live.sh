#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

case "${1:-}" in
  --archive) export ADBMS_ARCHIVE_ONLY=1 ;;
  "") ;;
  *) echo "Usage: $0 [--archive]" >&2; exit 2 ;;
esac

export PGHOST="${PGHOST:-localhost}"
export PGPORT="${PGPORT:-5434}"
export PGUSER="${PGUSER:-$(id -un)}"
export PGDATABASE="${PGDATABASE:-job}"
export ADBMS_UI_DIST="${ADBMS_UI_DIST:-$ROOT/target/studio-ui}"
API_PORT="${ADBMS_API_PORT:-8000}"
API_URL="http://127.0.0.1:$API_PORT"
PYTHON="${ADBMS_PYTHON:-$ROOT/.venv/bin/python}"
PG_BIN="${ADBMS_PG_BIN:-$ROOT/postgres-debug-install/bin}"

if [[ ! -x "$PYTHON" ]]; then
  echo "Create .venv and install requirements.txt, or set ADBMS_PYTHON to an executable." >&2
  exit 1
fi
if [[ ! -d ui/live-app/node_modules ]]; then
  npm --prefix ui/live-app ci
fi
npm --prefix ui/live-app run build -- --outDir "$ADBMS_UI_DIST"

if [[ "${ADBMS_ARCHIVE_ONLY:-0}" != "1" ]]; then
  PG_ISREADY="$PG_BIN/pg_isready"
  if [[ ! -x "$PG_ISREADY" ]]; then
    PG_ISREADY="$(command -v pg_isready || true)"
  fi
  if [[ -n "$PG_ISREADY" ]] && ! "$PG_ISREADY" -q; then
    case "$PGHOST" in
      localhost|127.0.0.1|::1) ;;
      *) echo "Could not reach PostgreSQL at $PGHOST:$PGPORT." >&2; exit 1 ;;
    esac
    CLUSTER_DIR="${PGDATA:-}"
    if [[ -z "$CLUSTER_DIR" && -x "$PG_BIN/postgres" ]] && command -v brew >/dev/null 2>&1; then
      VERSION_LINE="$("$PG_BIN/postgres" --version)"
      VERSION="${VERSION_LINE##* }"
      BREW_CLUSTER="$(brew --prefix)/var/postgresql@${VERSION%%.*}"
      if [[ -f "$BREW_CLUSTER/PG_VERSION" ]]; then
        CLUSTER_DIR="$BREW_CLUSTER"
      fi
    fi
    if [[ -z "$CLUSTER_DIR" || ! -x "$PG_BIN/pg_ctl" ]]; then
      echo "Start the instrumented PostgreSQL server at $PGHOST:$PGPORT, or set PGDATA for a local cluster." >&2
      echo "Use $0 --archive to replay checked-in captures." >&2
      exit 1
    fi
    "$PG_BIN/pg_ctl" -D "$CLUSTER_DIR" -o "-h $PGHOST -p $PGPORT -c logging_collector=off" \
      -l "${TMPDIR:-/tmp}/adbms-live-postgres-$PGPORT.log" start
  fi
  mvn -q -DskipTests compile dependency:build-classpath -Dmdep.outputFile=target/calcite.classpath
fi

echo "Optimizer Studio is starting at $API_URL"
if [[ "${ADBMS_NO_OPEN:-0}" != "1" ]] && command -v open >/dev/null 2>&1; then
  (
    for _ in {1..50}; do
      if curl --silent --fail "$API_URL/health" >/dev/null 2>&1; then
        open "$API_URL"
        break
      fi
      sleep 0.2
    done
  ) &
fi
exec "$PYTHON" -m uvicorn backend.server:app --host 127.0.0.1 --port "$API_PORT"
