#!/usr/bin/env bash
# Deploy the committed code (HEAD) to the server: upload .env.production and the code, put the
# images for HEAD on the server, then migrate and restart there.
#
# Images, by default: built by GitHub Actions (.github/workflows/docker-images.yml) when HEAD is
# pushed to main. This waits for that run, then the server pulls them from GitHub Container
# Registry, so only a few MB leave this computer. Push first: git push origin main
#
# Usage: infrastructure/aws-ec2/deploy.sh <server-ip-or-hostname> [ssh-key-file]
#        SKIP_IMAGES=1 deploy.sh ...   settings or Caddy changes only; keep the server's images
#        BUILD_LOCAL=1 deploy.sh ...   build here and upload the images (~450 MB; no GitHub needed)
set -euo pipefail

HOST=${1:?usage: deploy.sh <server-ip-or-hostname> [ssh-key-file]}
KEY=${2:-$HOME/.ssh/reachu.pem}
cd "$(git rev-parse --show-toplevel)"
ROOT=$PWD

if [ ! -f .env.production ]; then
  echo "Missing .env.production: cp infrastructure/aws-ec2/production.env.example .env.production and fill it in" >&2
  exit 1
fi
COMMIT=$(git rev-parse HEAD)
SHORT=$(git rev-parse --short HEAD)
if [ -n "$(git status --porcelain)" ]; then
  echo "Note: uncommitted changes are NOT deployed. Deploying commit $SHORT."
fi

SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "ubuntu@$HOST")
SRC=$(mktemp -d)
trap 'rm -rf "$SRC"' EXIT
git archive --format=tar HEAD | tar -x -C "$SRC"

echo "==> Waiting for the server's first-boot setup (only slow on a new server)"
"${SSH[@]}" 'cloud-init status --wait >/dev/null; command -v docker >/dev/null'

if [ "${SKIP_IMAGES:-}" = 1 ]; then
  echo "==> SKIP_IMAGES=1: keeping the images already on the server"

elif [ "${BUILD_LOCAL:-}" = 1 ]; then
  echo "==> Building images for commit $SHORT here (linux/amd64)"
  DOCKER_DEFAULT_PLATFORM=linux/amd64 docker compose \
    -f "$SRC/infrastructure/aws-ec2/docker-compose.prod.yml" --env-file "$ROOT/.env.production" build
  echo "==> Uploading images (a few hundred MB)"
  docker save reachu-api:latest reachu-worker:latest reachu-web:latest | gzip -1 \
    | "${SSH[@]}" 'gunzip | docker load'

else
  git fetch -q origin main
  if ! git merge-base --is-ancestor HEAD origin/main; then
    echo "Commit $SHORT is not on GitHub yet: run  git push origin main  and deploy again." >&2
    exit 1
  fi
  OWNER=$(gh repo view --json owner --jq .owner.login | tr '[:upper:]' '[:lower:]')

  echo "==> Waiting for GitHub Actions to build the images for $SHORT"
  RUN=""
  for _ in $(seq 1 30); do
    RUN=$(gh run list --workflow docker-images.yml --commit "$COMMIT" --limit 1 \
      --json databaseId --jq '.[0].databaseId // empty')
    [ -n "$RUN" ] && break
    sleep 5
  done
  [ -n "$RUN" ] || { echo "No 'Docker images' run found for $SHORT" >&2; exit 1; }
  gh run watch "$RUN" --exit-status --interval 15 >/dev/null \
    || { echo "The image build failed: gh run view $RUN --log-failed" >&2; exit 1; }

  echo "==> Pulling the images on the server"
  "${SSH[@]}" "set -e; for t in api worker web; do
      docker pull -q ghcr.io/$OWNER/reachu-\$t:$COMMIT
      docker tag ghcr.io/$OWNER/reachu-\$t:$COMMIT reachu-\$t:latest
      docker rmi -f ghcr.io/$OWNER/reachu-\$t:$COMMIT >/dev/null
    done"
fi

echo "==> Uploading settings and code"
"${SSH[@]}" 'umask 077 && cat > /opt/reachu/.env.production' < .env.production
tar -cz -C "$SRC" . | "${SSH[@]}" \
  'set -e; cd /opt/reachu; rm -rf app.new; mkdir app.new; tar -xz -C app.new; rm -rf app; mv app.new app'

echo "==> Migrating and restarting on the server"
"${SSH[@]}" 'bash /opt/reachu/app/infrastructure/aws-ec2/server-deploy.sh'
