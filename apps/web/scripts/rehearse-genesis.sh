#!/usr/bin/env bash
set -euo pipefail

for command in initdb pg_ctl createdb node; do
  if ! command -v "$command" >/dev/null; then
    echo "Missing $command. Add PostgreSQL and the project tools to PATH." >&2
    exit 1
  fi
done

# Every run gets synthetic fixtures in a newly initialized local cluster.
scratch=$(mktemp -d "${TMPDIR:-/tmp}/jebi-genesis.XXXXXXXX")
umask 077
started=false
cleanup() {
  local status=$?
  if [[ "$started" == true ]] && ! pg_ctl -D "$scratch/data" -m fast -w stop >/dev/null; then
    echo "Could not stop the rehearsal PostgreSQL server. Logs are in $scratch." >&2
    return
  fi
  if (( status != 0 )); then
    echo "Rehearsal logs are in $scratch." >&2
  else
    rm -rf -- "$scratch"
  fi
}
trap cleanup EXIT

port=$(node -e 'const s = require("node:net").createServer(); s.on("error", () => process.exit(1)); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });')
password=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
printf '%s\n' "$password" >"$scratch/password"
initdb -D "$scratch/data" -U jebi_rehearsal -A scram-sha-256 --pwfile="$scratch/password" --no-locale --encoding=UTF8 >"$scratch/init.log" 2>&1
rm -- "$scratch/password"
pg_ctl -D "$scratch/data" -l "$scratch/server.log" -o "-h 127.0.0.1 -p $port -k ''" -w start
started=true
PGPASSWORD="$password" createdb -h 127.0.0.1 -p "$port" -U jebi_rehearsal jebi_audit_genesis
export DATABASE_URL="postgresql://jebi_rehearsal:$password@127.0.0.1:$port/jebi_audit_genesis?schema=public"
unset password

./node_modules/.bin/prisma generate >"$scratch/prisma.log" 2>&1
./node_modules/.bin/prisma migrate deploy >>"$scratch/prisma.log" 2>&1
./node_modules/.bin/vitest run -c test/regression/e2e/vitest.e2e.config.mts test/regression/e2e/moi-genesis.e2e.ts
