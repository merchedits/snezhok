#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'

platform_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$platform_root"
compose=(docker compose --file docker-compose.production.yml)

cleanup() {
  result=$?
  set +e
  "${compose[@]}" down --remove-orphans --timeout 10 >/dev/null 2>&1
  docker volume rm snezhok_v3_postgres >/dev/null 2>&1
  exit "$result"
}
trap cleanup EXIT

docker volume create snezhok_v3_postgres >/dev/null
mkdir -p data-v3/storage/objects data-v3/storage/tmp runtime/releases
chmod 0777 data-v3/storage data-v3/storage/objects data-v3/storage/tmp
"${compose[@]}" up -d db-provision
"${compose[@]}" wait db-provision

owner_query() {
  "${compose[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -At -U snezhok -d snezhok -c "$1"
}
# The embedded PostgreSQL test harness lacks pg_trgm. Validate the executed
# production migration here as well as the opt-in TEST_POSTGRES_URL test.
[[ "$(owner_query "SELECT count(*) FROM pg_extension WHERE extname='pg_trgm';")" == "1" ]]
[[ "$(owner_query "SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am a ON a.oid=c.relam JOIN pg_opclass o ON o.oid=i.indclass[0] WHERE c.relname IN ('messages_text_trgm_idx','attachments_filename_trgm_idx','users_username_trgm_idx','users_display_name_trgm_idx') AND i.indisvalid AND a.amname='gin' AND o.opcname='gin_trgm_ops';")" == "4" ]]

[[ "$(owner_query "SELECT rolsuper::text||'|'||rolcreatedb::text||'|'||rolcreaterole::text FROM pg_roles WHERE rolname='snezhok_api';")" == "false|false|false" ]]
[[ "$(owner_query "SELECT rolsuper::text||'|'||rolcreatedb::text||'|'||rolcreaterole::text FROM pg_roles WHERE rolname='snezhok_worker';")" == "false|false|false" ]]

api_psql=("${compose[@]}" exec -T -e PGPASSWORD="$API_DATABASE_PASSWORD" postgres psql -v ON_ERROR_STOP=1 -h postgres -U snezhok_api -d snezhok)
worker_psql=("${compose[@]}" exec -T -e PGPASSWORD="$WORKER_DATABASE_PASSWORD" postgres psql -v ON_ERROR_STOP=1 -h postgres -U snezhok_worker -d snezhok)
"${api_psql[@]}" -c 'SELECT count(*) FROM users;' >/dev/null
if "${api_psql[@]}" -c 'CREATE TABLE public.ci_api_must_not_create(id integer);' >/dev/null 2>&1; then
  echo "API role unexpectedly created a schema object" >&2
  exit 1
fi
"${worker_psql[@]}" -c 'SELECT count(*) FROM media_jobs;' >/dev/null
[[ "$("${worker_psql[@]}" -Atc "SELECT has_function_privilege('snezhok_worker','publish_attachment_lifecycle(uuid)','EXECUTE');")" == "t" ]]
[[ "$(owner_query "SELECT prosecdef::text FROM pg_proc WHERE oid='publish_attachment_lifecycle(uuid)'::regprocedure;")" == "true" ]]
if "${worker_psql[@]}" -c 'SELECT count(*) FROM users;' >/dev/null 2>&1; then
  echo "media-worker role unexpectedly read users" >&2
  exit 1
fi

"${compose[@]}" up -d --wait app job-worker media-worker
"${compose[@]}" exec -T app sh -eu -c 'test -z "${POSTGRES_PASSWORD+x}"; test -z "${WORKER_DATABASE_PASSWORD+x}"; test -z "${API_DATABASE_PASSWORD+x}"'
"${compose[@]}" exec -T media-worker sh -eu -c 'test -z "${POSTGRES_PASSWORD+x}"; test -z "${API_DATABASE_PASSWORD+x}"; test -z "${WORKER_DATABASE_PASSWORD+x}"'
"${compose[@]}" exec -T job-worker sh -eu -c 'test -z "${POSTGRES_PASSWORD+x}"; test -z "${WORKER_DATABASE_PASSWORD+x}"'
echo "production migrations, runtime roles, and credential isolation verified"
