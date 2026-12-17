#!/usr/bin/env bash
# (Re)start Reachu on this machine from images that are already loaded (deploy.sh builds them on
# your computer and uploads them first). deploy.sh runs this on the server from the app folder.
# ENV_FILE overrides where the settings are read from (default /opt/reachu/.env.production).
set -euo pipefail
cd "$(dirname "$0")/../.."

ENV_FILE=${ENV_FILE:-/opt/reachu/.env.production}
export ENV_FILE
dc() { docker compose -f infrastructure/aws-ec2/docker-compose.prod.yml --env-file "$ENV_FILE" "$@"; }

echo "==> Starting Postgres and Redis"
dc up -d --wait postgres redis

echo "==> Backing up the database before migrating"
bash infrastructure/aws-ec2/backup.sh

echo "==> Running database migrations"
dc run --rm migrate

# Server & AWS page: the status file the API reads, refreshed hourly by the server's IAM role.
mkdir -p /opt/reachu/status
CRON='7 * * * * ubuntu python3 /opt/reachu/app/infrastructure/aws-ec2/collect-status.py >> /opt/reachu/status.log 2>&1'
if [ "$(cat /etc/cron.d/reachu-status 2>/dev/null)" != "$CRON" ]; then
  echo "$CRON" | sudo tee /etc/cron.d/reachu-status >/dev/null
fi
python3 infrastructure/aws-ec2/collect-status.py || echo "   (status collection failed; the page shows why)"

echo "==> Starting the app"
dc up -d --wait --remove-orphans --no-build

# Caddy keeps the Caddyfile it started with (the app folder is replaced on every deploy), so
# restart it when the routes changed. That drops connections for a second; otherwise skip it.
if ! dc exec -T caddy cat /etc/caddy/Caddyfile | cmp -s - infrastructure/aws-ec2/Caddyfile; then
  echo "==> Caddyfile changed: restarting Caddy"
  dc up -d --wait --force-recreate --no-deps caddy
fi

docker image prune -f >/dev/null
dc ps
echo "==> Deployed"
