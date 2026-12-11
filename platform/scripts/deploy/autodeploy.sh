#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 077

# Automated production deployer for Snezhok.
# Watches origin/<branch> and deploys every newly pushed 40-char revision
# through deploy-production.sh with locking, failure de-duplication, and rollback.

FORCE=false
[[ ${1:-} == "--force" ]] && FORCE=true

CHECKOUT_ROOT=${SNEZHOK_CHECKOUT_ROOT:-/home/merchedits/sites/snezhok-v3}
PLATFORM_ROOT="$CHECKOUT_ROOT/platform"
DEPLOY_USER=${SNEZHOK_DEPLOY_USER:-merchedits}
BRANCH=${SNEZHOK_AUTODEPLOY_BRANCH:-codex/production-rewrite}
STATE_DIR=/var/lib/snezhok-autodeploy
LOCK_FILE=/run/snezhok-autodeploy.lock
API_HEALTH_URL=${SNEZHOK_API_HEALTH_URL:-http://127.0.0.1:3003/api/v1/health}

[[ $EUID -eq 0 ]] || { echo "autodeploy.sh must run as root" >&2; exit 1; }
[[ -d "$CHECKOUT_ROOT/.git" && -d "$PLATFORM_ROOT" ]] || { echo "canonical production checkout missing: $CHECKOUT_ROOT" >&2; exit 1; }
[[ "$BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "invalid branch name: $BRANCH" >&2; exit 1; }

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "another Snezhok deployment is already in progress; skipping"
  exit 0
fi

install -d -o root -g root -m 0700 "$STATE_DIR"
failed_file="$STATE_DIR/failed-revision"

runuser -u "$DEPLOY_USER" -- git -C "$CHECKOUT_ROOT" fetch --quiet origin "$BRANCH"
target_revision=$(runuser -u "$DEPLOY_USER" -- git -C "$CHECKOUT_ROOT" rev-parse --verify "refs/remotes/origin/$BRANCH")
[[ "$target_revision" =~ ^[0-9a-f]{40}$ ]] || { echo "could not resolve target revision for origin/$BRANCH" >&2; exit 1; }

live_health=$(curl --fail --silent --show-error --max-time 10 "$API_HEALTH_URL")
live_revision=$(node -e 'const body=JSON.parse(process.argv[1]); if(!/^[0-9a-f]{40}$/.test(body.revision)) process.exit(1); process.stdout.write(body.revision)' "$live_health")

if [[ "$target_revision" == "$live_revision" ]] && ! $FORCE; then
  rm -f -- "$failed_file"
  exit 0
fi

if [[ -f "$failed_file" ]] && ! $FORCE; then
  last_failed=$(cat "$failed_file" 2>/dev/null || true)
  if [[ "$last_failed" == "$target_revision" ]]; then
    echo "skipping previously failed revision $target_revision (push a new commit or run with --force)"
    exit 0
  fi
fi

echo "new Snezhok revision detected on origin/$BRANCH: $live_revision -> $target_revision"
(umask 022 && runuser -u "$DEPLOY_USER" -- git -C "$CHECKOUT_ROOT" checkout --quiet --detach "$target_revision")

if bash "$PLATFORM_ROOT/scripts/deploy/deploy-production.sh" "$target_revision"; then
  rm -f -- "$failed_file"
  echo "auto-deploy succeeded for $target_revision"
else
  status=$?
  printf '%s\n' "$target_revision" >"$failed_file"
  runuser -u "$DEPLOY_USER" -- git -C "$CHECKOUT_ROOT" checkout --quiet --detach "$live_revision" || true
  echo "auto-deploy failed for $target_revision (exit $status); live checkout restored to $live_revision" >&2
  exit "$status"
fi
