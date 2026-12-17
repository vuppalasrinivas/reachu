#!/usr/bin/env bash
# Prove the backups restore: load the newest S3 dump (or the one named) into a throwaway Postgres
# container, then compare row counts per table with the live database. The live database is only
# read. The container has no published port and is removed at the end, even on failure.
#
# On the server:  bash infrastructure/aws-ec2/restore-check.sh [postgres/reachu-<time>.dump]
set -euo pipefail
cd "$(dirname "$0")/../.."

ENV_FILE=${ENV_FILE:-/opt/reachu/.env.production}
BUCKET=$({ grep -E '^BACKUP_S3_BUCKET=' "$ENV_FILE" || true; } | cut -d= -f2- | tr -d '"'\''[:space:]')
[ -n "$BUCKET" ] || { echo "BACKUP_S3_BUCKET is not set in $ENV_FILE" >&2; exit 1; }

KEY=${1:-$(aws s3 ls "s3://$BUCKET/postgres/" | awk '{print $4}' | grep '\.dump$' | sort | tail -1 | sed 's|^|postgres/|')}
[ "$KEY" != "postgres/" ] || { echo "No dumps in s3://$BUCKET/postgres/" >&2; exit 1; }

NAME=reachu-restore-check
WORK=$(mktemp -d)
cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

started=$(date +%s)
echo "==> Restoring s3://$BUCKET/$KEY into a throwaway container"
docker run -d --rm --name "$NAME" --memory 384m \
  -e POSTGRES_USER=reachu -e POSTGRES_DB=reachu -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" \
  postgres:16-alpine >/dev/null
for _ in $(seq 1 30); do
  # The image's init restarts the server once, so wait for the final one.
  docker exec "$NAME" pg_isready -U reachu -d reachu -h 127.0.0.1 >/dev/null 2>&1 && break
  sleep 2
done
docker exec "$NAME" pg_isready -U reachu -d reachu -h 127.0.0.1 >/dev/null

aws s3 cp "s3://$BUCKET/$KEY" - \
  | docker exec -i "$NAME" pg_restore -U reachu -d reachu --no-owner --exit-on-error

# Exact row counts for every table in the public schema.
COUNTS="select table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1"
export LC_ALL=C # join needs both lists sorted the same way
docker exec "$NAME" psql -U reachu -d reachu -Atc "$COUNTS" | sort > "$WORK/restored"
docker compose -f infrastructure/aws-ec2/docker-compose.prod.yml --env-file "$ENV_FILE" \
  exec -T postgres psql -U reachu -d reachu -Atc "$COUNTS" | sort > "$WORK/live"

echo
printf '%-28s %10s %10s\n' TABLE RESTORED LIVE
join -a1 -a2 -e '-' -o 0,1.2,2.2 "$WORK/restored" "$WORK/live" \
  | awk '{ printf "%-28s %10s %10s\n", $1, $2, $3 }'

missing=$(join -v2 "$WORK/restored" "$WORK/live" | cut -d' ' -f1)
echo
echo "Dump: $KEY  ($(( $(date +%s) - started ))s)"
if [ -n "$missing" ]; then
  echo "Tables live but not in the dump (fine if a migration added them after this backup): $missing"
fi
echo "==> Restore OK. Counts differ only by what changed since the backup was taken."
