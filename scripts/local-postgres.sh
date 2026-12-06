#!/usr/bin/env bash
# Starts a private PostgreSQL cluster for local development (no Docker needed).
# Usage: scripts/local-postgres.sh [start|stop|status]
set -euo pipefail
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PGBIN="${PGBIN:-$(dirname "$(command -v pg_ctl)")}"
DATA="${PGDATA_DIR:-$(pwd)/.pgdata}"
PORT="${PGPORT:-5432}"
RUNAS=""
if [ "$(id -u)" = "0" ]; then RUNAS="postgres"; fi
run() { if [ -n "$RUNAS" ]; then su "$RUNAS" -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
cmd="${1:-start}"
if [ "$cmd" = "stop" ]; then run "$PGBIN/pg_ctl -D '$DATA' stop -m fast"; exit 0; fi
if [ "$cmd" = "status" ]; then run "$PGBIN/pg_ctl -D '$DATA' status"; exit 0; fi
if [ ! -f "$DATA/PG_VERSION" ]; then
  mkdir -p "$DATA"; [ -n "$RUNAS" ] && chown "$RUNAS" "$DATA"
  PWF=$(mktemp); echo "postgres" > "$PWF"; chmod 644 "$PWF"
  run "$PGBIN/initdb -D '$DATA' -U postgres --auth=scram-sha-256 --pwfile='$PWF' >/dev/null"
  rm -f "$PWF"
  FRESH=1
fi
if ! run "$PGBIN/pg_ctl -D '$DATA' status" >/dev/null 2>&1; then
  run "$PGBIN/pg_ctl -D '$DATA' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -l '$DATA/server.log' -w start" >/dev/null
fi
if [ "${FRESH:-0}" = "1" ]; then
  PGPASSWORD=postgres "$PGBIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -q -c "CREATE ROLE refereehq LOGIN PASSWORD 'refereehq';" -c "CREATE DATABASE refereehq OWNER refereehq;"
fi
echo "PostgreSQL running on 127.0.0.1:$PORT (data: $DATA)"
