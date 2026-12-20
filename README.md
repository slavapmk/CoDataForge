# CoDataForge

CoDataForge is a server-backed workspace for creating and reviewing training conversations. The API stores project data in PostgreSQL. A separate worker handles accepted import and export jobs.

## Local Compose startup

Use Docker Compose v2.24.4 or later. The proxy override uses `!override` to remove the base frontend port publication.

1. Copy `backend/.env.example` to a private `.env` file and replace the placeholder database password with a strong random URL-safe value, such as 32 random bytes encoded as hexadecimal. Keep `POSTGRES_PASSWORD` and the password in `CDF_DATABASE_URL` identical.
2. For local HTTP on a trusted machine, set `CDF_COOKIE_SECURE=false` in `.env`. For HTTPS behind a TLS proxy, keep it `true`.
3. Run `docker compose up --build -d` from the repository root.
4. Open `http://127.0.0.1:8080`. The first empty database creates the one-time `admin` / `admin` account. Immediately replace both values using the forced credential form before exposing the service.

The frontend container listens on port 80 and proxies `/api/` to the API on the internal Compose network. The published port binds to loopback by default. An external NGINX can proxy to `127.0.0.1:8080` and terminate TLS; it must overwrite `X-Forwarded-Proto` with the client-facing scheme and `X-Forwarded-For` with the client address. The frontend forwards those values to the API. Set `CDF_TRUSTED_PROXY_IPS` to the frontend container source address as seen by the API, which can be inspected with `docker network inspect codataforge_default`. To attach the frontend to a pre-created external Docker network, run `docker network create codataforge-proxy` once and start with `docker compose -f docker-compose.yaml -f docker-compose.proxy.yaml up --build -d`. The proxy configuration removes the frontend host port; the proxy must reach it on the external network. Do not publish PostgreSQL or the API port to the host.

Only Uvicorn peers listed in `CDF_TRUSTED_PROXY_IPS` are trusted to supply forwarded headers. Leave it empty for direct local access. For an external proxy, allow the frontend container's address, not a public client range. The frontend is the API's immediate peer and only it should be trusted to forward client scheme and address. Keep the proxy network private to the frontend and the trusted TLS proxy.

To inspect the resolved configuration on the authorized host without starting containers, run the following from the repository root with the intended `.env` in place. Compose configuration output can contain credentials; do not share it. The base frontend must have a `127.0.0.1` port binding, while the proxy configuration must have no frontend `ports`. Both configurations should show `unless-stopped` for db, api, worker and frontend, `no` for migrate, and the intended `CDF_SESSION_DAYS` for api (30 when unset or empty).

```sh
docker compose version
docker compose -f docker-compose.yaml config
docker compose -f docker-compose.yaml -f docker-compose.proxy.yaml config
```

## Persistence and backups

PostgreSQL data is in the `postgres_data` volume. Accepted upload files, job reports and export artifacts are in `job_data`. Back up both volumes together with a PostgreSQL-consistent dump. Restore the database and job files as a matching set so stored artifact paths continue to work. The user is responsible for scheduling and retaining backups.

Completed export files expire after 24 hours. Staged uploads that were never accepted expire after one day. Configure upload limits with `CDF_MAX_UPLOAD_BYTES`.

## PostgreSQL worker acceptance

To run the worker crash and recovery acceptance test against a new, empty, disposable PostgreSQL database, follow [Worker ownership acceptance](docs/worker-ownership-acceptance.md). The test uses synthetic data and a test-only connection setting to observe a killed worker session. Its timing is not a production recovery SLA.

## API and jobs

OpenAPI is served at `/api/v1/openapi.json`; interactive API docs are at `/api/v1/docs`. The API can run independently with `uvicorn app.main:app --host 127.0.0.1 --port 8000` from `backend/` after installing `requirements.txt` and running `alembic upgrade head`. Run a worker separately with `python -m app.worker`. Workers require a direct PostgreSQL connection or a session-pooling proxy. Only one worker consumes jobs at a time; other replicas wait for its database session lock and recover interrupted jobs only after PostgreSQL releases the old session and its lock. Session release after a process or network failure can be delayed. Before the first deployment of this worker version, stop all older workers, because they do not honor the lock. The shared job volume must be accessible to the API and every worker replica.

Import currently accepts JSONL records whose objects contain a `messages` array. Valid rows are imported independently. Error details are stored by row number, paged in the API, and streamed in the full report download. Export requests validate against the DataForge framework/type matrix and use an immutable accepted snapshot. Framework exports are ZIP bundles with transformed data, metadata, format configs or scripts where DataForge supplies them, and a structured loss report. Check the referenced trainer version and selected model template before training.

### Format support

The server worker writes canonical JSON or JSONL records for SFT, DPO, KTO, and RL, applying system and reasoning options while preserving other canonical fields. Framework formats reshape those records and return a ZIP containing split data files, metadata and loss report; Axolotl, TRL, Unsloth, and LLaMA-Factory include their associated configuration or script files. Loss warnings are included for detected fields the selected target shape cannot carry. JSON and JSONL mean serialization formats, not a promise of compatibility with every trainer.

For framework export, pass `reasoning_style` as `inline` or `harmony`; optionally include a pair of `think_delimiters` for model-specific inline reasoning tokens. When omitted, inline `<think>` delimiters are used and a warning is returned. Text-only target formats inline reasoning even if the input style is Harmony, and the loss report records this transformation.

The DataForge browser exporter contains format-specific mappings. Its framework-by-type support matrix is:

| Dataset type | JSONL | Axolotl | TRL | LLaMA-Factory | MS-SWIFT | Unsloth | OpenAI fine-tuning | Alpaca | ShareGPT |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SFT | Supported | Supported | Supported | Supported | Supported | Supported | Supported | Supported | Supported |
| Preference / DPO | Supported | Supported | Supported | Supported | Supported | Supported | Supported | Supported | Unsupported |
| KTO | Supported | Supported | Supported | Supported | Supported | Supported | Unsupported | Unsupported | Unsupported |
| RL | Supported | Supported | Supported | Unsupported | Supported | Supported | Unsupported | Unsupported | Unsupported |

The table describes the browser and server framework-by-type mappings. The server also supports JSON array and JSONL serialization for all four dataset types. Legacy Alpaca and ShareGPT mappings and some framework-specific fields cannot represent every structural field. The browser exporter can include or strip reasoning, and server exports apply the same system and reasoning options.

Server framework exports are available for the supported combinations in the table. Framework ZIP bundles include transformed data, generated configuration or scripts where available, metadata, and `losses.json`. The job report also returns warning codes for detected losses and transformations. Review these warnings before training. Generated trainer configurations and scripts have not been run against the pinned framework versions, so runtime compatibility is not confirmed.

Saved conversation changes each create a version in history. This records changes at each accepted save, which is more frequent than a five-minute checkpoint during normal autosaving. Unsaved browser text is not part of server history; the client draft recovery flow is separate.

Job states are `queued`, `running`, `succeeded`, `failed`, and `cancelled`. A job survives browser closure and service restart. Artifact access checks the submitting account, session, and current project membership.

## Synthetic benchmark evidence

The reported synthetic PostgreSQL benchmark for exact commit `093a5c5` used disposable PostgreSQL 16.2 with SCRAM. Its main sweep covered fixtures of 100, 1,000, and 10,000 conversations, with five measured requests per search limit (10, 50, and 100). On the 10,000-row fixture, reported median search latency was 32.106 ms at limit 10, 30.773 ms at limit 50, and 40.846 ms at limit 100. Export including download took 1.464 s and returned a 1,747,780-byte artifact. Import submitted one row per fixture size, not 10,000 rows. The report stated that cleanup left zero temporary databases. These are bounds from the reported run on `093a5c5`, not a performance claim for later commits or other environments. See [synthetic benchmark procedure](docs/synthetic-search-benchmark.md).
