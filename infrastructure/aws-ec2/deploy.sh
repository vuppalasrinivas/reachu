#!/usr/bin/env bash
# Build the committed code (HEAD) on this computer, upload the images, code and .env.production to
# the server, then migrate and restart there. Building here keeps the server small and cheap.
# Usage: infrastructure/aws-ec2/deploy.sh <server-ip-or-hostname> [ssh-key-file]
#        SKIP_IMAGES=1 infrastructure/aws-ec2/deploy.sh ...   (settings or Caddy changes only)
set -euo pipefail

HOST=${1:?usage: deploy.sh <server-ip-or-hostname> [ssh-key-file]}
KEY=${2:-$HOME/.ssh/reachu.pem}
cd "$(git rev-parse --show-toplevel)"
ROOT=$PWD

if [ ! -f .env.production ]; then
  echo "Missing .env.production: cp infrastructure/aws-ec2/production.env.example .env.production and fill it in" >&2
  exit 1
fi
COMMIT=$(git rev-parse --short HEAD)
if [ -n "$(git status --porcelain)" ]; then
  echo "Note: uncommitted changes are NOT deployed. Deploying commit $COMMIT."
fi

SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "ubuntu@$HOST")
SRC=$(mktemp -d)
trap 'rm -rf "$SRC"' EXIT

git archive --format=tar HEAD | tar -x -C "$SRC"

echo "==> Waiting for the server's first-boot setup (only slow on a new server)"
"${SSH[@]}" 'cloud-init status --wait >/dev/null; command -v docker >/dev/null'

# SKIP_IMAGES=1: settings/infrastructure-only change; keep the images already on the server.
if [ "${SKIP_IMAGES:-}" = 1 ]; then
  echo "==> SKIP_IMAGES=1: keeping the images already on the server"
else
  echo "==> Building images for commit $COMMIT (linux/amd64)"
  DOCKER_DEFAULT_PLATFORM=linux/amd64 docker compose \
    -f "$SRC/infrastructure/aws-ec2/docker-compose.prod.yml" --env-file "$ROOT/.env.production" build

  echo "==> Uploading images (a few hundred MB)"
  docker save reachu-api:latest reachu-worker:latest reachu-web:latest | gzip -1 \
    | "${SSH[@]}" 'gunzip | docker load'
fi

echo "==> Uploading settings and code"
"${SSH[@]}" 'umask 077 && cat > /opt/reachu/.env.production' < .env.production
tar -c -C "$SRC" . | "${SSH[@]}" \
  'set -e; cd /opt/reachu; rm -rf app.new; mkdir app.new; tar -x -C app.new; rm -rf app; mv app.new app'

echo "==> Migrating and restarting on the server"
"${SSH[@]}" 'bash /opt/reachu/app/infrastructure/aws-ec2/server-deploy.sh'
