#!/usr/bin/env bash
# Health-gated, rollback-capable deploy (the F-24 fix; ENGINEERING_STANDARDS §11).
# Runs ON the VPS, invoked by .github/workflows/deploy.yml over ssh:
#   APP_DIR=~/ascii-game deploy.sh <image-tag>
#
# Contract:
#   - docker-compose.yml references images as ghcr.io/<owner>/<name>:${TAG:-latest};
#     this script pins TAG in .env, pulls, and health-gates the flip with
#     `compose up --wait` (every service defines a healthcheck).
#   - Success records the tag in .last-good-tag; failure rolls back to it.
#   - One-time server setup (documented in CONTRIBUTING.md): `docker login ghcr.io`
#     with a read:packages token, and CF_TUNNEL_TOKEN_1/2 + GUEST_TOKEN_SECRET in .env.
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/ascii-game}"
TAG="${1:?usage: deploy.sh <image-tag>}"
WAIT_TIMEOUT="${WAIT_TIMEOUT:-120}"
cd "$APP_DIR"
LAST_GOOD_FILE=".last-good-tag"

set_tag() {
  touch .env
  grep -v '^TAG=' .env > .env.tmp || true
  echo "TAG=$1" >> .env.tmp
  mv .env.tmp .env
}

rollout() { # $1 = tag being rolled out (for logs only; .env already carries it)
  # `&&` is load-bearing: inside an `if rollout` condition, bash suspends `set -e`
  # within the function, so without it a failed pull would fall through to `up` —
  # which then tries to BUILD from the compose build: sections against source that
  # does not exist on the VPS (exactly what the first real run did). --no-build
  # makes that class impossible: production only ever runs pulled images.
  docker compose pull --quiet \
    && docker compose up -d --wait --no-build --wait-timeout "$WAIT_TIMEOUT"
}

diagnose() {
  # Runs only on failure, straight into the CI log: a failed deploy carries its
  # own evidence (ps + logs of every container that is not up-and-healthy) so
  # nobody has to ssh in and ask "why" after the fact.
  echo "--- state at failure ---"
  docker compose ps -a
  docker compose ps -a --format '{{.Name}}|{{.Status}}' \
    | awk -F'|' '$2 ~ /unhealthy|health: starting|Restarting|Exited|Created/ {print $1}' \
    | while read -r c; do
        echo "--- logs: $c (last 25 lines) ---"
        docker logs --tail 25 "$c" 2>&1 || true
      done
}

set_tag "$TAG"
if rollout "$TAG"; then
  echo "$TAG" > "$LAST_GOOD_FILE"
  # nginx.conf arrives via scp into a bind mount: the running container never
  # re-reads it on its own, so a deploy that adds a route (new game) would 404
  # until someone restarts nginx. A graceful reload is free and drops nothing.
  docker compose exec -T nginx-gateway nginx -s reload \
    || echo "WARN: nginx reload failed - new routes (if any) are not live" >&2
  docker image prune -f >/dev/null 2>&1 || true
  echo "deploy OK: $TAG"
  exit 0
fi

echo "deploy FAILED for $TAG" >&2
diagnose >&2 || true
if [ -s "$LAST_GOOD_FILE" ]; then
  PREV="$(cat "$LAST_GOOD_FILE")"
  echo "rolling back to last good tag: $PREV" >&2
  set_tag "$PREV"
  if rollout "$PREV"; then
    echo "rollback OK: running $PREV" >&2
  else
    echo "ROLLBACK ALSO FAILED — manual intervention required" >&2
  fi
else
  echo "no last good tag recorded — leaving the failed state for inspection" >&2
fi
exit 1
