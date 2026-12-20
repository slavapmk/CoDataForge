# Local Compose smoke and restore runbook

This is a manual acceptance run for a disposable local instance. It checks the Compose deployment path and persisted state; it is not a production deployment procedure or recovery-time guarantee. Run from the repository root in PowerShell with Docker Desktop and Compose v2.24.4 or later already available. Do not install Docker as part of this run.

## 1. Resolve and start the base stack

Use a new disposable checkout or a known-empty set of Compose volumes. Do not run `down -v` against a stack containing data you need. Create the root `.env` from `backend/.env.example`, set a unique URL-safe `POSTGRES_PASSWORD`, and set the same value in `CDF_DATABASE_URL`. For this loopback HTTP smoke set `CDF_COOKIE_SECURE=false` and retain the default `APP_PORT=8080`.

```powershell
docker compose version
docker compose -f docker-compose.yaml config --quiet
$cfg = docker compose -f docker-compose.yaml config
if ($LASTEXITCODE -ne 0) { throw 'Base Compose config failed' }
if ($cfg -notmatch '127\.0\.0\.1:8080:80') { throw 'Frontend is not bound to loopback port 8080' }
docker compose -f docker-compose.yaml up --build -d
docker compose ps
```

Confirm `db` and `api` report healthy, `migrate` exited successfully, and worker and frontend are running. Compose dependencies gate API and worker on successful migration, and frontend on API health. Check `http://127.0.0.1:8080/health` returns HTTP 200 and open `http://127.0.0.1:8080`.

## 2. Check proxy override without starting it

The proxy profile expects an already-created private external Docker network. Resolve its config only; this does not create a network or start containers. Compose output may contain secrets, so do not paste or attach the resolved output.

```powershell
docker compose -f docker-compose.yaml -f docker-compose.proxy.yaml config --quiet
$proxy = docker compose -f docker-compose.yaml -f docker-compose.proxy.yaml config
if ($LASTEXITCODE -ne 0) { throw 'Proxy Compose config failed' }
if ($proxy -match '(?m)^\s+ports:') { throw 'Proxy frontend unexpectedly publishes a host port' }
```

For a proxy-backed runtime check, first create/use an authorized private network and TLS proxy separately. Verify the proxy can reach the `codataforge-web` alias, while host access to `127.0.0.1:8080` is absent. Never publish database or API ports. Do not treat a config-only check as evidence of live proxy connectivity.

## 3. Exercise synthetic import and export

Use the newly initialized disposable account only. Complete the first-login credential change in the UI. Create a project named `compose-smoke-<date>-<random>` and import a small JSONL file with synthetic content, for example:

```json
{"messages":[{"role":"user","content":"Synthetic compose smoke prompt"},{"role":"assistant","content":"Synthetic compose smoke reply"}]}
```

Wait for the import job to reach `succeeded`, then confirm the project contains the expected conversation. Request a JSONL export for that project and wait for its export job to reach `succeeded`; download the artifact and confirm it contains the synthetic prompt/reply. Use the UI or `/api/v1/docs` for the supported upload and export request shapes. The worker consumes durable jobs asynchronously, so a request being accepted is not a completion check.

## 4. Back up and verify restart persistence

Wait for all jobs to finish. Back up PostgreSQL and the shared job volume as a matching set while services are stopped, avoiding an inconsistent live copy. The following captures a logical PostgreSQL dump and an archive of the named Docker volume. Replace the marker with your disposable project slug if the directory name differs.

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $env:TEMP "codataforge-smoke-backup-$stamp"
New-Item -ItemType Directory -Path $backup | Out-Null
docker compose stop api worker frontend
$db = docker compose ps -q db
docker compose exec -T db pg_dump -U codataforge -d codataforge -Fc -f /tmp/codataforge.dump
docker cp "${db}:/tmp/codataforge.dump" (Join-Path $backup 'database.dump')
$jobVolume = (docker volume ls --format '{{.Name}}' | Where-Object { $_ -match '_job_data$' } | Select-Object -First 1)
if (-not $jobVolume) { throw 'Could not identify Compose job_data volume' }
docker run --rm -v "${jobVolume}:/data:ro" -v "${backup}:/backup" alpine:3.20 tar -czf /backup/job-data.tar.gz -C /data .
docker compose start api worker frontend
```

Confirm the dump and archive are non-empty. Keep the backup directory private because it contains user data.

After services restart, repeat the health check, verify the synthetic project and conversation remain, and download the export artifact again if it has not expired (exports expire after 24 hours). If service restart itself was intended to test recovery, use `docker compose restart api worker frontend` before the persistence checks.

## 5. Restore into a clean disposable stack

Never restore over data you need. Stop the stack and create fresh volumes (or use a separate disposable Compose project name). Restore both halves of the backup together; paths in PostgreSQL refer to job files in `job_data`.

```powershell
docker compose down
docker compose up -d db
$db = docker compose ps -q db
docker cp (Join-Path $backup 'database.dump') "${db}:/tmp/codataforge.dump"
docker compose exec -T db pg_restore -U codataforge -d codataforge --clean --if-exists /tmp/codataforge.dump
$jobVolume = (docker volume ls --format '{{.Name}}' | Where-Object { $_ -match '_job_data$' } | Select-Object -First 1)
docker run --rm -v "${jobVolume}:/data" -v "${backup}:/backup:ro" alpine:3.20 sh -c 'find /data -mindepth 1 -delete && tar -xzf /backup/job-data.tar.gz -C /data'
docker compose up -d
```

Verify migration, API health, worker/frontend status, account login, project/conversation presence, and the exported artifact. This confirms the tested backup pair can be restored in this disposable environment; it does not establish a production backup cadence, retention policy, or RPO/RTO.

## Record results

Record Compose version, checkout revision, timestamps, health state, import/export job IDs and terminal states, restart result, backup file sizes, and restore verification. Redact credentials, cookies, `.env`, resolved Compose output, and synthetic data containing anything sensitive.
