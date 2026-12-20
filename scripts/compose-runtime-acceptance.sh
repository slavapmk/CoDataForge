#!/usr/bin/env bash
set -Eeuo pipefail

# Disposable GitHub-hosted runner acceptance. Never use this on a persistent host.
run_nonce="$(openssl rand -hex 12)"
source_project="cdf-accept-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-${run_nonce}"
restore_project="${source_project}-restore"
port="${APP_PORT:-18080}"
base="http://127.0.0.1:${port}"
password="$(openssl rand -hex 24)"
login="compose-${GITHUB_RUN_ID:-local}@example.invalid"
work="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/${source_project}"
mkdir -m 700 "$work"
source_owned=0
restore_owned=0
source "$(dirname "$0")/compose-isolation.sh"
cleanup() {
  rc=$?
  trap - EXIT
  if [[ "$source_owned" == 1 ]]; then
    remove_owned_compose_project "$source_project" || rc=1
  fi
  if [[ "$restore_owned" == 1 ]]; then
    remove_owned_compose_project "$restore_project" || rc=1
  fi
  rm -rf -- "$work"
  exit "$rc"
}
trap cleanup EXIT

export APP_PORT="$port" POSTGRES_PASSWORD="$password"
export CDF_DATABASE_URL="postgresql+psycopg://codataforge:${password}@db:5432/codataforge"
export CDF_COOKIE_SECURE=false CDF_REGISTRATION_ENABLED=true CDF_BOOTSTRAP_ADMIN_ENABLED=false

# config --quiet validates interpolation without displaying resolved credentials.
docker compose -p "$source_project" -f docker-compose.yaml config --quiet
ensure_loopback_port_free "$port"
assert_project_unused "$source_project" "${source_project}_postgres_data" "${source_project}_job_data"
source_owned=1
docker compose -p "$source_project" -f docker-compose.yaml up --build -d --wait --wait-timeout 240
assert_frontend_binding "$source_project" "$port"
for svc in db api worker frontend; do
  docker compose -p "$source_project" ps --status running --services | grep -Fx "$svc" >/dev/null || { echo "service not running: $svc" >&2; exit 1; }
done
curl --fail --silent --show-error "$base/api/v1/health" | grep -F '"status":"ok"' >/dev/null

# Register through the same-origin NGINX route and use its normal session/CSRF cookies.
curl --fail --silent --show-error -c "$work/cookies" -H "Origin: $base" -H 'Content-Type: application/json' \
  --data "{\"login\":\"$login\",\"password\":\"$password\"}" "$base/api/v1/auth/register" > "$work/session.json"
csrf="$(awk '$6=="csrf_token" {print $7}' "$work/cookies")"
[[ -n "$csrf" ]] || { echo 'registration did not set CSRF cookie' >&2; exit 1; }
curl --fail --silent --show-error -b "$work/cookies" "$base/api/v1/auth/me" | grep -F "$login" >/dev/null
curl --fail --silent --show-error -b "$work/cookies" -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' \
  --data '{"name":"compose-disposable","dataset_type":"sft"}' "$base/api/v1/projects" > "$work/project.json"
project_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$work/project.json")"
curl --fail --silent --show-error -b "$work/cookies" -H "X-CSRF-Token: $csrf" -H 'X-Tab-ID: compose-smoke' -H 'Content-Type: application/json' \
  --data '{"data":{"type":"sft","messages":[{"role":"user","content":"Synthetic compose acceptance prompt"},{"role":"assistant","content":"Synthetic compose acceptance reply"}],"split":"train"}}' \
  "$base/api/v1/projects/$project_id/conversations" > "$work/conversation.json"
conversation_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$work/conversation.json")"
# Export includes the newly created draft record explicitly.
curl --fail --silent --show-error -b "$work/cookies" -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' \
  --data '{"kind":"export","idempotency_key":"compose-smoke-export-0001","options":{"format":"jsonl","dataset_type":"sft","statuses":["draft"]}}' \
  "$base/api/v1/projects/$project_id/jobs" > "$work/export.json"
job_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$work/export.json")"
for _ in $(seq 1 60); do
  curl --fail --silent --show-error -b "$work/cookies" "$base/api/v1/jobs/$job_id" > "$work/job.json"
  state="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["state"])' "$work/job.json")"
  [[ "$state" == succeeded ]] && break
  [[ "$state" != failed && "$state" != cancelled ]] || { echo "export job ended in $state" >&2; exit 1; }
  sleep 2
done
[[ "${state:-}" == succeeded ]] || { echo 'export timed out' >&2; exit 1; }
curl --fail --silent --show-error -b "$work/cookies" "$base/api/v1/jobs/$job_id/artifact" -o "$work/result.jsonl"
grep -F 'Synthetic compose acceptance prompt' "$work/result.jsonl" >/dev/null

# Preserve DB and shared artifact volume as a stopped, matching backup pair.
docker compose -p "$source_project" stop api worker frontend
source_db="${source_project}_postgres_data"
source_jobs="${source_project}_job_data"

[[ "$(docker volume inspect -f '{{ index .Labels "com.docker.compose.project" }}' "$source_db")" == "$source_project" ]]
[[ "$(docker volume inspect -f '{{ index .Labels "com.docker.compose.project" }}' "$source_jobs")" == "$source_project" ]]
db_cid="$(docker compose -p "$source_project" ps -q db)"
docker exec "$db_cid" pg_dump -U codataforge -d codataforge -Fc -f /tmp/acceptance.dump
docker cp "$db_cid:/tmp/acceptance.dump" "$work/database.dump"
docker run --rm -v "$source_jobs:/data:ro" -v "$work:/backup" alpine:3.20 tar -czf /backup/jobs.tar.gz -C /data .
[[ -s "$work/database.dump" && -s "$work/jobs.tar.gz" ]]
docker compose -p "$source_project" start api worker frontend
docker compose -p "$source_project" restart api worker frontend
curl --retry 20 --retry-connrefused --retry-delay 2 --fail --silent --show-error "$base/api/v1/health" >/dev/null
curl --fail --silent --show-error -b "$work/cookies" "$base/api/v1/projects/$project_id/conversations/$conversation_id" | grep -F 'Synthetic compose acceptance prompt' >/dev/null
curl --fail --silent --show-error -b "$work/cookies" "$base/api/v1/jobs/$job_id/artifact" -o "$work/restarted.jsonl"
cmp "$work/result.jsonl" "$work/restarted.jsonl"

# Restore DB and artifact volume into separately named, previously absent volumes.
restore_db="${restore_project}_postgres_data"
restore_jobs="${restore_project}_job_data"
ensure_loopback_port_free "$((port + 1))"
assert_project_unused "$restore_project" "$restore_db" "$restore_jobs"
restore_owned=1
export APP_PORT="$((port + 1))"
docker compose -p "$restore_project" up -d --wait --wait-timeout 240 db
# Materialize the Compose-owned job volume without starting worker/migrations.
docker compose -p "$restore_project" up --build --no-start worker
[[ "$(docker volume inspect -f '{{ index .Labels "com.docker.compose.project" }}' "$restore_db")" == "$restore_project" ]]
[[ "$(docker volume inspect -f '{{ index .Labels "com.docker.compose.project" }}' "$restore_jobs")" == "$restore_project" ]]
restore_cid="$(docker compose -p "$restore_project" ps -q db)"
docker cp "$work/database.dump" "$restore_cid:/tmp/acceptance.dump"
docker exec "$restore_cid" pg_restore --exit-on-error -U codataforge -d codataforge /tmp/acceptance.dump
docker run --rm -v "$restore_jobs:/data" -v "$work:/backup:ro" alpine:3.20 sh -ec 'tar -tzf /backup/jobs.tar.gz >/dev/null; tar -xzf /backup/jobs.tar.gz -C /data; test -n "$(ls -A /data)"'
# Start API/worker/frontend only after both isolated restore volumes are populated.
ensure_loopback_port_free "$APP_PORT"
docker compose -p "$restore_project" up --build -d --wait --wait-timeout 240
assert_frontend_binding "$restore_project" "$((port + 1))"
restore_base="http://127.0.0.1:$((port + 1))"
curl --fail --silent --show-error -b "$work/cookies" "$restore_base/api/v1/projects/$project_id/conversations/$conversation_id" | grep -F 'Synthetic compose acceptance prompt' >/dev/null
curl --fail --silent --show-error -b "$work/cookies" "$restore_base/api/v1/jobs/$job_id/artifact" -o "$work/restored.jsonl"
cmp "$work/result.jsonl" "$work/restored.jsonl"
# The second host port stays loopback-only; verify restored ordinary DB record
# and artifact through container-local NGINX, keeping all traffic on loopback.
docker compose -p "$restore_project" exec -T frontend wget -qO- "http://127.0.0.1/api/v1/health" | grep -F '"status":"ok"' >/dev/null
# Matching file bytes prove the restored artifact remains present and readable in the job volume.
docker run --rm -v "$restore_jobs:/data:ro" alpine:3.20 sh -ec 'test -n "$(find /data -type f -print -quit)"'
echo 'Compose disposable acceptance passed: same-origin login, record/export, restart persistence, isolated restore.'

echo 'External TLS not-run: no disposable TLS proxy fixture is configured.'
