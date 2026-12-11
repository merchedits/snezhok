#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 077

REVISION=${1:-}
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
PLATFORM_ROOT=${PLATFORM_ROOT:-$(cd "$SCRIPT_DIR/../.." && pwd -P)}
COMPOSE_FILE=${COMPOSE_FILE:-$PLATFORM_ROOT/docker-compose.production.yml}
BUILD_NETWORK=${SNEZHOK_DOCKER_BUILD_NETWORK:-host}

[[ $EUID -eq 0 ]] || { echo "deploy-production.sh must run as root" >&2; exit 1; }
[[ "$REVISION" =~ ^[0-9a-f]{40}$ ]] || { echo "exact 40-character public source revision required" >&2; exit 1; }
[[ "$BUILD_NETWORK" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "invalid Docker build network" >&2; exit 1; }
[[ "$PLATFORM_ROOT" == "/home/merchedits/sites/snezhok-v3/platform" ]] \
  || { echo "deployment must run from the canonical production checkout" >&2; exit 1; }
[[ -f "$PLATFORM_ROOT/.env" && ! -L "$PLATFORM_ROOT/.env" ]] || { echo "protected production .env is missing" >&2; exit 1; }
env_mode=$(stat -c '%a' "$PLATFORM_ROOT/.env")
(( (8#$env_mode & 077) == 0 )) || { echo "production .env must not be group/world accessible" >&2; exit 1; }
configured_revision=$(awk -F= '$1=="IMAGE_TAG" {print $2}' "$PLATFORM_ROOT/.env" | tail -1 | tr -d '\r')

for command in docker curl git node runuser setfacl systemctl; do command -v "$command" >/dev/null || { echo "required command missing: $command" >&2; exit 1; }; done
docker compose version >/dev/null

compose_args=(--project-directory "$PLATFORM_ROOT" --file "$COMPOSE_FILE")
if [[ -f /etc/snezhok/recovery-paused.compose.yml ]]; then
  compose_args+=(--file /etc/snezhok/recovery-paused.compose.yml)
fi
if [[ -f /etc/snezhok/chat-subdomain.compose.yml ]]; then
  compose_args+=(--file /etc/snezhok/chat-subdomain.compose.yml)
fi

recovery_paused=false
if [[ -f /etc/snezhok/recovery-paused ]]; then
  recovery_paused=true
fi
if ! $recovery_paused; then
  systemctl is-enabled --quiet snezhok-backup.timer || { echo "maintenance timers must be installed before deployment" >&2; exit 1; }
fi

CHECKOUT_ROOT=$(dirname "$PLATFORM_ROOT")
checkout_revision=$(git -c safe.directory="$CHECKOUT_ROOT" -c safe.directory="$PLATFORM_ROOT" -C "$PLATFORM_ROOT" rev-parse --verify HEAD)
[[ "$checkout_revision" == "$REVISION" ]] || { echo "production checkout does not match the requested revision" >&2; exit 1; }
[[ -z "$(GIT_OPTIONAL_LOCKS=0 git -c safe.directory="$CHECKOUT_ROOT" -c safe.directory="$PLATFORM_ROOT" -C "$PLATFORM_ROOT" status --porcelain --untracked-files=normal)" ]] \
  || { echo "production checkout has uncommitted or untracked inputs" >&2; exit 1; }
node "$PLATFORM_ROOT/scripts/compliance/verify-public-source.mjs" \
  --revision "$REVISION" --repository https://github.com/merchedits/snezhok

# X-Accel-Redirect keeps authorization in the API and file transfer in Nginx.
# The checkout itself is intentionally private, so grant the Nginx worker only
# directory traversal on its root. Without this ACL the API returns an internal
# redirect successfully but Nginx replaces every attachment with HTTP 403.
CHECKOUT_ROOT=$(dirname "$PLATFORM_ROOT")
MEDIA_OBJECT_ROOT="$PLATFORM_ROOT/data-v3/storage/objects"
[[ "$CHECKOUT_ROOT" == "/home/merchedits/sites/snezhok-v3" && -d "$MEDIA_OBJECT_ROOT" ]] \
  || { echo "canonical media object directory is missing" >&2; exit 1; }
setfacl -m u:www-data:--x "$CHECKOUT_ROOT"
runuser -u www-data -- sh -c 'test -x "$1"' _ "$CHECKOUT_ROOT"
runuser -u www-data -- test -x "$MEDIA_OBJECT_ROOT"
"$SCRIPT_DIR/verify-media-storage.sh"

# The recovery point is made from the still-running release. Require its
# image tag and maintenance provenance to remain current until the synchronized
# backup has restored the old services. Switching IMAGE_TAG earlier would make
# Compose try to restore an image that has not been built yet.
current_health=$(curl --fail --silent --show-error --max-time 10 http://127.0.0.1:3003/api/v1/health)
current_revision=$(node -e 'const body=JSON.parse(process.argv[1]); if(!/^[0-9a-f]{40}$/.test(body.revision)) process.exit(1); process.stdout.write(body.revision)' "$current_health")
[[ "$configured_revision" == "$current_revision" ]] || { echo "IMAGE_TAG in .env does not match the running release" >&2; exit 1; }
maintenance_revision=$(awk -F= '$1=="SNEZHOK_SOURCE_REVISION" {print $2}' /etc/snezhok/maintenance.env | tail -1 | tr -d '\r')
[[ "$maintenance_revision" == "$current_revision" ]] \
  || { echo "maintenance provenance does not match the currently running release" >&2; exit 1; }

predeploy_dump="/tmp/snezhok-predeploy-${current_revision}.dump"
if $recovery_paused; then
  echo "continuous recovery is paused; capturing lightweight pre-deployment PostgreSQL snapshot"
  docker compose "${compose_args[@]}" exec -T postgres pg_dump -U snezhok -d snezhok --format=custom >"$predeploy_dump"
else
  echo "creating a synchronized encrypted pre-deployment recovery point"
  systemctl start snezhok-backup.service
  systemctl is-failed --quiet snezhok-backup.service && { echo "pre-deployment backup failed" >&2; exit 1; }
fi

# Preserve the exact running LiveKit image under the current release tag so the
# normal rollback path can always restore it cleanly.
current_livekit_container=$(docker compose "${compose_args[@]}" ps --quiet livekit)
[[ -n "$current_livekit_container" ]] || { echo "running LiveKit container is missing" >&2; exit 1; }
current_livekit_image_id=$(docker inspect --format '{{.Image}}' "$current_livekit_container")
[[ "$current_livekit_image_id" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "running LiveKit image identity is invalid" >&2; exit 1; }
docker image tag "$current_livekit_image_id" "snezhok-v3-livekit:$current_revision"

set_image_tag() {
  local revision=$1
  sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$revision/" "$PLATFORM_ROOT/.env"
  chmod 0600 "$PLATFORM_ROOT/.env"
  [[ "$(awk -F= '$1=="IMAGE_TAG" {print $2}' "$PLATFORM_ROOT/.env" | tail -1 | tr -d '\r')" == "$revision" ]]
}

web_dist_swapped=false
deployment_succeeded=false
rollback_tag() {
  if ! $deployment_succeeded; then
    set +e
    if $web_dist_swapped && [[ -d /etc/snezhok/web-dist-root.prev ]]; then
      rm -rf -- /etc/snezhok/web-dist-root.failed
      mv -- /etc/snezhok/web-dist-root /etc/snezhok/web-dist-root.failed 2>/dev/null
      mv -- /etc/snezhok/web-dist-root.prev /etc/snezhok/web-dist-root 2>/dev/null
      rm -rf -- /etc/snezhok/web-dist-root.failed
    fi
    set_image_tag "$current_revision"
    docker compose "${compose_args[@]}" \
      up -d --no-build --no-deps --wait --wait-timeout 90 app job-worker media-worker livekit >/dev/null 2>&1
  fi
}
trap rollback_tag EXIT
set_image_tag "$REVISION"

cd "$PLATFORM_ROOT"
echo "building immutable revision-tagged production images"
docker build --network "$BUILD_NETWORK" --build-arg SOURCE_REVISION="$REVISION" \
  --build-arg PUBLIC_BASE_PATH=/chat/ -t "snezhok-v3-app:$REVISION" -f Dockerfile .
docker build --network "$BUILD_NETWORK" --build-arg SOURCE_REVISION="$REVISION" \
  -t "snezhok-v3-media-worker:$REVISION" -f apps/media-worker/Dockerfile .
docker build --network "$BUILD_NETWORK" --build-arg SOURCE_REVISION="$REVISION" \
  -t "snezhok-v3-postgres:$REVISION" -f apps/postgres/Dockerfile .
docker build --network "$BUILD_NETWORK" --build-arg SOURCE_REVISION="$REVISION" \
  -t "snezhok-v3-livekit:$REVISION" -f apps/livekit/Dockerfile .
"$SCRIPT_DIR/verify-production-images.sh" "$REVISION"

# Sync root-path static frontend bundle for https://chat.merchedits.xyz/ when mounted.
if [[ -d /etc/snezhok/web-dist-root ]]; then
  echo "refreshing /etc/snezhok/web-dist-root from snezhok-v3-app:$REVISION"
  tmp_container=$(docker create "snezhok-v3-app:$REVISION")
  rm -rf -- /etc/snezhok/web-dist-root.next /etc/snezhok/web-dist-root.prev
  mkdir -p /etc/snezhok/web-dist-root.next
  if docker cp "$tmp_container:/app/apps/web/dist-root/." /etc/snezhok/web-dist-root.next; then
    docker rm -f "$tmp_container" >/dev/null
    chown -R merchedits:merchedits /etc/snezhok/web-dist-root.next
    chmod -R a+rX /etc/snezhok/web-dist-root.next
    mv -- /etc/snezhok/web-dist-root /etc/snezhok/web-dist-root.prev
    mv -- /etc/snezhok/web-dist-root.next /etc/snezhok/web-dist-root
    web_dist_swapped=true
  else
    docker rm -f "$tmp_container" >/dev/null || true
    rm -rf -- /etc/snezhok/web-dist-root.next
    echo "failed to extract /app/apps/web/dist-root from snezhok-v3-app:$REVISION" >&2
    exit 1
  fi
fi

chmod 0755 "$PLATFORM_ROOT/infra"
chmod 0644 "$PLATFORM_ROOT/infra/livekit-turn-tls.yaml"

echo "applying migrations, provisioning least-privilege roles, and waiting for health"
docker compose "${compose_args[@]}" up -d --wait --wait-timeout 180
"$SCRIPT_DIR/verify-production-release.sh" "$REVISION"
docker compose "${compose_args[@]}" rm -f migrate db-provision >/dev/null
if $recovery_paused; then
  sed -i "s/^SNEZHOK_SOURCE_REVISION=.*/SNEZHOK_SOURCE_REVISION=$REVISION/" /etc/snezhok/maintenance.env
  chmod 0600 /etc/snezhok/maintenance.env
  rm -f -- "$predeploy_dump"
  rm -rf -- /etc/snezhok/web-dist-root.prev
else
  SNEZHOK_SOURCE_REVISION="$REVISION" "$SCRIPT_DIR/install-maintenance.sh" "$REVISION" --enable
  rm -rf -- /etc/snezhok/web-dist-root.prev
fi

# Reclaim older Snezhok release images while keeping current and previous revisions for rollback.
for repo in snezhok-v3-app snezhok-v3-media-worker snezhok-v3-postgres snezhok-v3-livekit; do
  while IFS= read -r tag; do
    [[ -n "$tag" && "$tag" != "<none>" && "$tag" != "$REVISION" && "$tag" != "$current_revision" ]] || continue
    docker image rm "$repo:$tag" >/dev/null 2>&1 || true
  done < <(docker images --format '{{.Tag}}' "$repo")
done

deployment_succeeded=true
trap - EXIT
echo "production deployment completed and verified for $REVISION"
