#!/usr/bin/env bash
# A Postgres just for local development, kept in server/.pgdata (git-ignored) on port 5433 so it
# never clashes with another Postgres on this machine. Passwordless, localhost only.
#   npm run db:start -w server   create (first time) and start it
#   npm run db:stop -w server    stop it
# Then set DATABASE_URL=postgres://dontfret@localhost:5433/dontfret in server/.env.
set -euo pipefail
cd "$(dirname "$0")/.."
DATA=.pgdata
PORT=5433

for tool in initdb pg_ctl createdb psql; do
  command -v "$tool" >/dev/null || { echo "Postgres tools not found ($tool). Install with: brew install postgresql@16"; exit 1; }
done

case "${1:-start}" in
  start)
    if [ ! -f "$DATA/PG_VERSION" ]; then
      initdb -D "$DATA" -U dontfret -A trust --encoding=UTF8 >/dev/null
      echo "Created a local database cluster in server/$DATA"
    fi
    if pg_ctl -D "$DATA" status >/dev/null 2>&1; then
      echo "Local Postgres already running on port $PORT"
    else
      pg_ctl -D "$DATA" -l "$DATA/server.log" -w \
        -o "-p $PORT -c listen_addresses=localhost -k $PWD/$DATA" start >/dev/null
      echo "Local Postgres started on port $PORT"
    fi
    if ! psql -h localhost -p "$PORT" -U dontfret -d postgres -tAc "select 1 from pg_database where datname = 'dontfret'" | grep -q 1; then
      createdb -h localhost -p "$PORT" -U dontfret dontfret
      echo "Created database 'dontfret'"
    fi
    ;;
  stop)
    pg_ctl -D "$DATA" status >/dev/null 2>&1 && pg_ctl -D "$DATA" -w stop >/dev/null && echo "Local Postgres stopped" || echo "Local Postgres is not running"
    ;;
  *)
    echo "usage: local-db.sh [start|stop]"; exit 1
    ;;
esac
