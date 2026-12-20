# Local Compose smoke and restore runbook

This is a manual acceptance run for a disposable local instance. It checks the Compose deployment path and persisted state; it is not a production deployment procedure or recovery-time guarantee. Run from the repository root in the same PowerShell session with Docker Desktop and Compose v2.24.4 or later already available. Do not install Docker as part of this run. Every Docker CLI invocation goes through `Invoke-DockerChecked`, which captures stdout and throws immediately on any non-zero native exit code. Do not replace wrapped calls with direct Docker commands.

## 1. Resolve and start the base stack

Use a new disposable checkout. Give the source and restore stacks explicit, different Compose project names; the restore section below refuses to proceed if either target volume already exists. Do not run `down -v` against a stack containing data you need. Create the root `.env` from `backend/.env.example`, set a unique URL-safe `POSTGRES_PASSWORD`, and set the same value in `CDF_DATABASE_URL`. For this loopback HTTP smoke set `CDF_COOKIE_SECURE=false` and retain the default `APP_PORT=8080`.

```powershell
function Invoke-DockerChecked {
  param([Parameter(Mandatory)][string[]]$Arguments)
  $output = & docker @Arguments
  $exitCode = $LASTEXITCODE
  if ($exitCode -ne 0) { throw "docker $($Arguments -join ' ') failed with exit code $exitCode" }
  return $output
}

Invoke-DockerChecked -Arguments @('compose', 'version')
$sourceProject = 'cdf-smoke-source-20260610-a1b2'
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, '-f', 'docker-compose.yaml', 'config', '--quiet')
$cfg = (Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, '-f', 'docker-compose.yaml', 'config')) -join [Environment]::NewLine
if ($cfg -notmatch '127\.0\.0\.1:8080:80') { throw 'Frontend is not bound to loopback port 8080' }
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, '-f', 'docker-compose.yaml', 'up', '--build', '-d')
Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, 'ps')
```

Confirm `db` and `api` report healthy, `migrate` exited successfully, and worker and frontend are running. Compose dependencies gate API and worker on successful migration, and frontend on API health. Check `http://127.0.0.1:8080/health` returns HTTP 200 and open `http://127.0.0.1:8080`.

## 2. Check proxy override without starting it

The proxy profile expects an already-created private external Docker network. Resolve its config only; this does not create a network or start containers. Compose output may contain secrets, so do not paste or attach the resolved output.

```powershell
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, '-f', 'docker-compose.yaml', '-f', 'docker-compose.proxy.yaml', 'config', '--quiet')
$proxy = (Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, '-f', 'docker-compose.yaml', '-f', 'docker-compose.proxy.yaml', 'config')) -join [Environment]::NewLine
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
New-Item -ItemType Directory -Path $backup -ErrorAction Stop | Out-Null
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, 'stop', 'api', 'worker', 'frontend')
$db = (Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, 'ps', '-q', 'db') | Select-Object -First 1)
if (-not $db) { throw 'Source database container is missing' }
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, 'exec', '-T', 'db', 'pg_dump', '-U', 'codataforge', '-d', 'codataforge', '-Fc', '-f', '/tmp/codataforge.dump')
$null = Invoke-DockerChecked -Arguments @('cp', "${db}:/tmp/codataforge.dump", (Join-Path $backup 'database.dump'))
$jobVolume = "${sourceProject}_job_data"
$sourceVolume = @((Invoke-DockerChecked -Arguments @('volume', 'inspect', $jobVolume) | ConvertFrom-Json))[0]
if (-not $sourceVolume -or $sourceVolume.Labels.'com.docker.compose.project' -ne $sourceProject -or $sourceVolume.Labels.'com.docker.compose.volume' -ne 'job_data') { throw 'Source job volume name/labels do not match this Compose project' }
$sourceListing = Invoke-DockerChecked -Arguments @('run', '--rm', '-v', "${jobVolume}:/data:ro", 'alpine:3.20', 'find', '/data', '-maxdepth', '3', '-type', 'f', '-printf', '%u:%g %m %p\n')
$sourceListing | Set-Content -Encoding utf8 -ErrorAction Stop (Join-Path $backup 'source-job-files.txt')
if (-not (Test-Path -LiteralPath (Join-Path $backup 'source-job-files.txt'))) { throw 'Could not save source file ownership/mode listing' }
$null = Invoke-DockerChecked -Arguments @('run', '--rm', '-v', "${jobVolume}:/data:ro", '-v', "${backup}:/backup", 'alpine:3.20', 'tar', '-czf', '/backup/job-data.tar.gz', '-C', '/data', '.')
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, 'start', 'api', 'worker', 'frontend')
```

Confirm the dump and archive are non-empty with `Get-Item -LiteralPath (Join-Path $backup 'database.dump'), (Join-Path $backup 'job-data.tar.gz') | Select-Object FullName, Length`; both lengths must be greater than zero before continuing. Keep the backup directory private because it contains user data.

After services restart, repeat the health check, verify the synthetic project and conversation remain, and download the export artifact again if it has not expired (exports expire after 24 hours). To specifically test a service restart, run `$null = Invoke-DockerChecked -Arguments @('compose', '-p', $sourceProject, 'restart', 'api', 'worker', 'frontend')` before checking persistence.

## 5. Restore into new, isolated volumes (guarded)

Never restore over an existing volume. Keep the source stack and its volumes untouched. Use a fresh explicit restore project name that differs from `$sourceProject`, and a separate disposable copy of the repository with the same Compose files and `.env`. The target names below are derived only from that project: `<restore-project>_postgres_data` and `<restore-project>_job_data`. The commands abort if either target exists, if Docker volume labels do not match the exact project and logical volume, or if a target volume is not empty. Do not add `down -v`, `pg_restore --clean`, wildcard volume selection, or recursive deletion to this flow.

```powershell
$restoreProject = 'cdf-smoke-restore-20260610-c3d4'
if ($restoreProject -eq $sourceProject -or $restoreProject -notmatch '^cdf-smoke-restore-[a-z0-9-]+$') { throw 'Use a distinct explicitly named restore project' }
$restoreDbVolume = "${restoreProject}_postgres_data"
$restoreJobVolume = "${restoreProject}_job_data"
foreach ($name in @($restoreDbVolume, $restoreJobVolume)) {
  $allVolumeNames = Invoke-DockerChecked -Arguments @('volume', 'ls', '--format', '{{.Name}}')
  if ($allVolumeNames -contains $name) { throw "Refusing existing target volume: $name" }
}
$null = Invoke-DockerChecked -Arguments @('volume', 'create', '--label', "com.docker.compose.project=$restoreProject", '--label', 'com.docker.compose.volume=postgres_data', $restoreDbVolume)
$null = Invoke-DockerChecked -Arguments @('volume', 'create', '--label', "com.docker.compose.project=$restoreProject", '--label', 'com.docker.compose.volume=job_data', $restoreJobVolume)
foreach ($pair in @(@($restoreDbVolume, 'postgres_data'), @($restoreJobVolume, 'job_data'))) {
  $v = @(Invoke-DockerChecked -Arguments @('volume', 'inspect', $pair[0]) | ConvertFrom-Json)[0]
  if (-not $v -or $v.Name -ne $pair[0] -or $v.Labels.'com.docker.compose.project' -ne $restoreProject -or $v.Labels.'com.docker.compose.volume' -ne $pair[1]) { throw "Target volume identity/labels mismatch: $($pair[0])" }
}
$dbEmptyCheck = Invoke-DockerChecked -Arguments @('run', '--rm', '-v', "${restoreDbVolume}:/data", 'alpine:3.20', 'sh', '-c', 'test -z "$(ls -A /data)"')
$jobEmptyCheck = Invoke-DockerChecked -Arguments @('run', '--rm', '-v', "${restoreJobVolume}:/data", 'alpine:3.20', 'sh', '-c', 'test -z "$(ls -A /data)"')
$null = $dbEmptyCheck, $jobEmptyCheck
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $restoreProject, 'up', '-d', 'db', '--wait')
$db = (Invoke-DockerChecked -Arguments @('compose', '-p', $restoreProject, 'ps', '-q', 'db') | Select-Object -First 1)
if (-not $db) { throw 'Restore database container is missing' }
$null = Invoke-DockerChecked -Arguments @('cp', (Join-Path $backup 'database.dump'), "${db}:/tmp/codataforge.dump")
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $restoreProject, 'exec', '-T', 'db', 'pg_restore', '--exit-on-error', '-U', 'codataforge', '-d', 'codataforge', '/tmp/codataforge.dump')
$null = Invoke-DockerChecked -Arguments @('run', '--rm', '-v', "${restoreJobVolume}:/data", '-v', "${backup}:/backup:ro", 'alpine:3.20', 'sh', '-c', 'tar -tzf /backup/job-data.tar.gz >/dev/null && tar -xzf /backup/job-data.tar.gz -C /data && test -n "$(ls -A /data)"')
$jobListing = Invoke-DockerChecked -Arguments @('run', '--rm', '-v', "${restoreJobVolume}:/data:ro", 'alpine:3.20', 'find', '/data', '-maxdepth', '3', '-type', 'f', '-printf', '%u:%g %m %p\n')
if (-not $jobListing) { throw 'Restored job files are missing or unreadable' }
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $restoreProject, 'run', '--rm', '--no-deps', 'api', 'sh', '-c', 'test -r /data/jobs')
$null = Invoke-DockerChecked -Arguments @('compose', '-p', $restoreProject, 'up', '-d')
Invoke-DockerChecked -Arguments @('compose', '-p', $restoreProject, 'ps')
```

The `run --rm` permission check only checks directory readability; compare owner/mode output in `$jobListing` with `source-job-files.txt` before allowing services to start. If files are not readable/writable by the application container identity, stop here and resolve ownership in a disposable target using a reviewed, explicit UID/GID mapping. Do not recursively chown/delete until identity is confirmed. Once ownership and modes are verified, start services and check migration completion, API health, worker/frontend status, account login, project/conversation presence, and artifact access. The restore target uses its own explicitly named volumes; it never mounts or modifies the source volumes. This only verifies the backup pair in a disposable environment, not a production backup cadence, retention policy, or RPO/RTO.

Static review evidence: the target volume names are constructed from `$restoreProject`, and both Compose ownership labels are checked before use. Existing target names cause an immediate exception, then both newly allocated volumes are required to be empty. Database restore uses `--exit-on-error` without cleanup flags; job files are extracted only after archive listing succeeds into the verified empty target. Services are started only after restore, file presence and readable-directory checks pass.

Failure-handling evidence: all Docker commands are routed through `Invoke-DockerChecked`, including calls whose stdout is assigned, piped, or suppressed. The helper captures `$LASTEXITCODE` immediately after the native invocation and throws on non-zero status. Target-volume nonexistence is checked only after a successful `docker volume ls`, so daemon failures cannot be mistaken for absence. The documented PowerShell blocks parse successfully; a mocked `docker` function returned success and a simulated exit code 17, and the helper returned normally in the first case and threw in the second. No real Docker or restore command was run for this review.

## Record results

Record Compose version, checkout revision, timestamps, health state, import/export job IDs and terminal states, restart result, backup file sizes, and restore verification. Redact credentials, cookies, `.env`, resolved Compose output, and synthetic data containing anything sensitive.
