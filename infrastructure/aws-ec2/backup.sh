#!/usr/bin/env bash
# Dump the database to S3. Runs nightly from cron (setup-server.sh) and before every migration.
# Skips when BACKUP_S3_BUCKET is empty. Old dumps expire after 30 days (bucket lifecycle rule).
set -euo pipefail
cd "$(dirname "$0")/../.."

ENV_FILE=${ENV_FILE:-/opt/reachu/.env.production}
BUCKET=$({ grep -E '^BACKUP_S3_BUCKET=' "$ENV_FILE" || true; } | cut -d= -f2- | tr -d '"'\''[:space:]')
if [ -z "$BUCKET" ]; then
  echo "BACKUP_S3_BUCKET is not set: skipping backup"
  exit 0
fi

key="postgres/reachu-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose -f infrastructure/aws-ec2/docker-compose.prod.yml --env-file "$ENV_FILE" \
  exec -T postgres pg_dump -U reachu -d reachu --format=custom \
  | aws s3 cp - "s3://$BUCKET/$key"
echo "Backup written to s3://$BUCKET/$key"
