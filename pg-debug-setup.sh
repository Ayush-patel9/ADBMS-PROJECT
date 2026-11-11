#!/usr/bin/env zsh
# ============================================================
# pg-debug-setup.sh
# One-stop script for your PostgreSQL debug environment.
# Run from: ~/Desktop/Adbms/
# Usage:  ./pg-debug-setup.sh [install | start | stop | connect | status]
# ============================================================

set -e

# ── Paths ─────────────────────────────────────────────────
ADBMS="${ADBMS_ROOT:-$HOME/Desktop/Adbms}"
PG_SRC="$ADBMS/postgres-src"
PG_INSTALL="$ADBMS/postgres-debug-install"
# Use Homebrew cluster if it contains the JOB benchmark (OID 16388), otherwise fallback
if [ -d "/opt/homebrew/var/postgresql@16/base/16388" ]; then
  PG_DATA="/opt/homebrew/var/postgresql@16"
else
  PG_DATA="$ADBMS/postgres-debug-data"
fi
PG_PORT="${PGPORT:-5433}"
PG_USER="${PGUSER:-$USER}"
PG_DB="${PGDATABASE:-postgres}"
PG_BIN="$PG_INSTALL/bin"

# ── Dep flags (Apple Silicon Homebrew paths) ──────────────
export PKG_CONFIG_PATH="/opt/homebrew/opt/readline/lib/pkgconfig:\
/opt/homebrew/opt/openssl@3/lib/pkgconfig:\
/opt/homebrew/opt/icu4c/lib/pkgconfig:\
/opt/homebrew/opt/libxml2/lib/pkgconfig:\
/opt/homebrew/opt/zlib/lib/pkgconfig"

export LDFLAGS="-L/opt/homebrew/opt/readline/lib \
  -L/opt/homebrew/opt/openssl@3/lib \
  -L/opt/homebrew/opt/icu4c/lib \
  -L/opt/homebrew/opt/zlib/lib"

export CPPFLAGS="-I/opt/homebrew/opt/readline/include \
  -I/opt/homebrew/opt/openssl@3/include \
  -I/opt/homebrew/opt/icu4c/include \
  -I/opt/homebrew/opt/zlib/include"

# ─────────────────────────────────────────────────────────
cmd="${1:-help}"

case "$cmd" in

# ── INSTALL: configure → build → install ─────────────────
install)
  echo "==> Configuring PostgreSQL 16.15 with debug flags..."
  cd "$PG_SRC"
  ./configure \
    --prefix="$PG_INSTALL" \
    --enable-debug \
    --enable-cassert \
    --with-readline \
    --with-openssl \
    --with-icu \
    --with-libxml \
    CFLAGS="-O0 -g3 -ggdb -fno-omit-frame-pointer"

  echo "==> Building (this takes ~10–15 min)..."
  make -j$(sysctl -n hw.logicalcpu)

  echo "==> Installing to $PG_INSTALL ..."
  make install

  echo "==> Initialising debug data cluster at $PG_DATA ..."
  "$PG_BIN/initdb" -D "$PG_DATA" --locale=en_US.UTF-8 -E UTF-8

  # Patch port in postgresql.conf so it doesn't conflict with Homebrew PG
  sed -i '' "s/#port = 5432/port = $PG_PORT/" "$PG_DATA/postgresql.conf"

  echo ""
  echo "✅  Done! Run:  ./pg-debug-setup.sh start"
  ;;

# ── START: launch debug postgres ─────────────────────────
start)
  echo "==> Starting debug postgres on port $PG_PORT ..."
  "$PG_BIN/pg_ctl" -D "$PG_DATA" \
    -o "-p $PG_PORT -c log_min_messages=debug1 -c log_planner_stats=on -c log_executor_stats=on -c log_parser_stats=on -c debug_print_plan=on -c debug_print_parse=on -c debug_print_rewritten=on -c client_min_messages=notice -c logging_collector=off" \
    -l "$PG_DATA/server.log" start
  "$PG_BIN/pg_ctl" -D "$PG_DATA" status
  echo "Attach VS Code debugger to the postmaster PID shown above."
  echo "Or connect via:  $PG_BIN/psql -h localhost -p $PG_PORT -U $PG_USER -d $PG_DB"
  ;;

# ── STOP ─────────────────────────────────────────────────
stop)
  "$PG_BIN/pg_ctl" -D "$PG_DATA" stop -m fast
  ;;

# ── CONNECT ──────────────────────────────────────────────
connect)
  DB_NAME="${2:-$PG_DB}"
  echo "==> Connecting to database '$DB_NAME' on port $PG_PORT..."
  "$PG_BIN/psql" -h localhost -p "$PG_PORT" -U "$PG_USER" -d "$DB_NAME"
  ;;

# ── STATUS ───────────────────────────────────────────────
status)
  if ! "$PG_BIN/pg_ctl" -D "$PG_DATA" status; then
    echo "PostgreSQL is not running for data directory $PG_DATA"
  fi
  echo ""
  echo "Debug binary:   $PG_BIN/postgres"
  echo "Data dir:       $PG_DATA"
  echo "Port:           $PG_PORT"
  echo "Version:        $("$PG_BIN/postgres" --version 2>/dev/null || echo 'not built yet')"
  ;;

# ── HELP ─────────────────────────────────────────────────
*)
  echo "Usage: $0 [install | start | stop | connect | status]"
  echo ""
  echo "  install  — configure, build, install, initdb  (run once after git clone)"
  echo "  start    — launch postgres in background with full debug logging"
  echo "  stop     — gracefully stop the debug postgres"
  echo "  connect  — open psql on port $PG_PORT"
  echo "  status   — show process + version info"
  ;;
esac
