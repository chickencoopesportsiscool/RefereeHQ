#!/bin/sh
set -e
# Apply migrations and initialize the requested data mode before starting.
# Live mode creates only the catalog and first owner; it never loads demo data.
case "${SEED_MODE:-demo}" in
  production) node dist/seed.js --bootstrap-production ;;
  none) node dist/seed.js --migrate-only ;;
  demo) node dist/seed.js ;;
  *) echo "Unsupported SEED_MODE: ${SEED_MODE}" >&2; exit 1 ;;
esac
exec node dist/server.js
