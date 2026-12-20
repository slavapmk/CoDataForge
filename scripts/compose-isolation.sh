#!/usr/bin/env bash

ensure_loopback_port_free() {
  local port="$1"
  python3 - "$port" <<'PY'
import socket, sys
port = int(sys.argv[1])
with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
    try:
        sock.bind(("127.0.0.1", port))
    except OSError:
        raise SystemExit(f"Loopback port {port} is already in use; refusing to start Compose")
PY
}

assert_frontend_binding() {
  local project="$1" port="$2" cid actual expected
  cid="$(docker compose -p "$project" ps -q frontend)"
  [[ -n "$cid" ]] || { echo "frontend container missing for Compose project $project" >&2; return 1; }
  actual="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}|{{ index .Config.Labels "com.docker.compose.service" }}|{{range (index .NetworkSettings.Ports "80/tcp")}}{{.HostIp}}:{{.HostPort}}{{end}}' "$cid")"
  expected="${project}|frontend|127.0.0.1:${port}"
  [[ "$actual" == "$expected" ]] || {
    echo "frontend binding mismatch: expected $expected, got $actual" >&2
    return 1
  }
}

assert_project_unused() {
  local project="$1" volume
  if [[ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$project")" ]] ||
     [[ -n "$(docker network ls -q --filter "label=com.docker.compose.project=$project")" ]] ||
     [[ -n "$(docker volume ls -q --filter "label=com.docker.compose.project=$project")" ]]; then
    echo "Compose project resources already exist: $project" >&2
    return 1
  fi
  for volume in "$@"; do
    if docker volume inspect "$volume" >/dev/null 2>&1; then
      echo "Refusing pre-existing volume: $volume" >&2
      return 1
    fi
  done
}

# The caller invokes this only after a successful pre-use ownership check.
# Verify both Compose labels before removing explicitly named data volumes.
remove_owned_compose_project() {
  local project="$1" suffix volume expected actual rc=0
  docker compose -p "$project" down >/dev/null 2>&1 || rc=1
  for suffix in postgres_data job_data; do
    volume="${project}_${suffix}"
    expected="${project}|${suffix}"
    if actual="$(docker volume inspect -f '{{ index .Labels "com.docker.compose.project" }}|{{ index .Labels "com.docker.compose.volume" }}' "$volume" 2>/dev/null)"; then
      if [[ "$actual" == "$expected" ]]; then
        docker volume rm "$volume" >/dev/null || rc=1
      else
        echo "Skipping volume with unexpected ownership: $volume" >&2
        rc=1
      fi
    fi
  done
  return "$rc"
}
