# Changelog

All notable changes to CoDataForge are recorded here. No earlier releases are reconstructed.

## [2.0.0-rc.1] - 2026-12-21

First prepared release candidate for the 2.0.0 application line. This is a candidate record, not a stable release announcement. The date records candidate preparation; no stable release date has been announced.

### Candidate scope

- Set the frontend package metadata to `2.0.0-rc.1` for this candidate. This does not change runtime behavior, dependencies, or the API contract.
- Record the prepared application line's existing capabilities: server-backed collaborative workspace with PostgreSQL persistence and separate import/export workers; account and project membership workflows; conversation editing, version history and draft recovery; JSON/JSONL import and export; and framework bundle exports for supported combinations.
- Record existing evidence for selected normal account/editor flows, responsive layouts, native 200% zoom on three signed-in screens, isolated Compose persistence/restart and backup/restore, and test-image package inventory. This is historical evidence tied to the specific source commits, configurations, and test cases documented in [the acceptance matrix](docs/acceptance-matrix.md), not validation of this RC build.

### Known validation limits

The exact candidate build and cloud smoke checks passed; see [the verification record](docs/releases/2.0.0-rc.1.md) for scope, source and build identifiers. The repository evidence does not establish production deployment or external HTTPS, the complete role/error/zoom matrix, or exact license and distributed bundle reconciliation. The existing image inventory covers only specified isolated images. No model generation or training/GPU run is evidenced; these are not release gates for the editor unless a future release scope explicitly includes them.

## Unreleased

No additional changes recorded.

## Version boundaries

- The application candidate is `2.0.0-rc.1`. Stable `2.0.0` has not been released or announced.
- The API/OpenAPI version remains `1.0.0` at `/api/v1`; it versions the API contract independently of the application release line.
