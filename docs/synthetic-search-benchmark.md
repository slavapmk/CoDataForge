# Synthetic search, import, and export benchmark

This benchmark uses a new disposable PostgreSQL database for each fixture size. It runs the repository's normal Alembic migrations, starts the unmodified FastAPI application and background worker, and creates an ordinary synthetic owner session. Search requests use that session. It then uploads one synthetic JSONL row through the normal upload route, waits for the worker to finish import, enqueues an export through the normal API, waits for the worker, downloads the completed artifact, and records its byte size.

## Prerequisites

Use a disposable PostgreSQL instance listening only on loopback. The URL supplied below must connect to an administrative database and have `CREATEDB` permission. Do not point it at a user, shared, staging, or production database. The script enforces a loopback hostname and generates a unique `codataforge_bench_*` database name; it drops only that exact generated database after shutting down the API and worker.

An earlier attempt on commit `90a80c3` failed SCRAM authentication because SQLAlchemy's default URL rendering masked the password; it created no benchmark database. The user subsequently reported a successful full run on exact commit `093a5c5`; evidence and its limits are listed below. The later safety candidate in this worktree parses the admin URI once, rejects query parameters, passes parsed admin fields only in the parent, and gives children the generated runtime URL. The password is not printed or included in output. The safety candidate has not yet been rerun against PostgreSQL.

From the repository root, install backend requirements, then in PowerShell set a local admin URL and invoke the script:

```powershell
python -m pip install -r backend/requirements.txt
$env:CDF_BENCHMARK_ADMIN_DATABASE_URL = 'postgresql://postgres:local-only-password@127.0.0.1:5432/postgres'
python backend/scripts/synthetic_search_benchmark.py --sizes 100,1000,10000 --limits 10,50,100 --repeats 5 --output (Join-Path $env:TEMP 'synthetic-benchmark-result.json')
Remove-Item Env:CDF_BENCHMARK_ADMIN_DATABASE_URL
```

The user must arrange the disposable PostgreSQL listener and its credentials separately. The API and worker use a unique temporary database URL and `CDF_JOB_DIR` under a temporary directory. Each fixture seed runs in its own child process so the app's import-time SQLAlchemy engine cannot carry a previous database URL into the next size. Readiness checks use `/api/v1/health`. Upload/job POSTs carry the session cookie, CSRF token, matching loopback `Origin`, and the browser client's `file` multipart field. No Docker or external service is started by the script.

## Recorded fields and limits

The JSON output includes exact repository SHA, fixture sizes, requested/effective search limits, returned rows, migration and seed wall time, min/median/max search latency, sampled maximum RSS of API/worker when `psutil` is installed, import count and wall time, export wall time, and downloaded artifact bytes. A warm-up search is excluded from latency statistics. The current endpoint clamps page limits to 100. RSS is sampled after requests and is not an operating-system peak measurement.

The search query matches every fixture row. Import submits one synthetic valid JSONL record. Export includes all ready synthetic SFT rows. Runs are serial and should remain modest; this is a functional smoke/benchmark, not a concurrent load test. Results describe the supplied local PostgreSQL instance and machine only. The script does not claim performance for other machines or deployments.

## Reported evidence for 093a5c5

A user-reported disposable PostgreSQL 16.2 SCRAM run on exact commit `093a5c5` covered a 10/100-row smoke and a main sweep at 100, 1,000, and 10,000 synthetic rows. The main sweep used five measured requests for each search limit 10, 50, and 100. At 10,000 rows, reported median search latencies were 32.106 ms, 30.773 ms, and 40.846 ms respectively; export including download took 1.464 s and produced 1,747,780 bytes. Import submitted one row per fixture size, so these numbers do not measure a 10,000-row import. The run reported zero leftover temporary databases after cleanup. These measurements apply only to that reported run and commit; they are not evidence for later commits or other machines.
