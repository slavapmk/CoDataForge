# Release process

This document defines how to review the prepared `2.0.0-rc.1` cloud candidate and, later, a stable production release. No release tag or automatic deployment is part of this process.

## Versioning and source identity

- Use Semantic Versioning for the CoDataForge application. The prepared line is `2.0.0`; use `2.0.0-rc.1`, `2.0.0-rc.2`, and so on for successive release candidates. Increment the RC number for each new candidate; do not reuse or rewrite a tag.
- Create an RC tag only when its exact source commit has been reviewed and the candidate can be built. The tag must identify that exact commit. Record the source commit SHA, CI run and result, build inputs, and digests of the produced artifacts in the candidate record.
- Before packaging an RC, make its displayed/package version and tag agree on the same prerelease identifier. This candidate sets `frontend/package.json` to `2.0.0-rc.1`; that metadata change alone is not evidence of a built or published release.
- Update this changelog alongside the changes included in each candidate. At stable release, move the shipped entries under the actual release date and retain a new `Unreleased` section.
- Keep the API contract version separate. `/api/v1` and the OpenAPI version `1.0.0` describe the API interface, not the application release. Change them only as part of an explicitly reviewed API compatibility decision.

## Cloud release candidate: definition of done

An RC is ready for cloud review when all of the following are true:

1. The candidate source is a reviewed, immutable commit, and its RC tag and packaged version identify the same `2.0.0-rc.N` candidate.
2. The candidate CI/build completes for the intended cloud artifact. Record the exact commit, CI run, build inputs, and artifact digests so the tested artifact can be identified and reproduced.
3. Run the applicable editor, account, import/export, persistence/restart, and restore checks in an isolated cloud target using synthetic data. Record pass/fail and the target configuration. No real model training or GPU run is required for an editor release.
4. Review known acceptance gaps against [the acceptance matrix](acceptance-matrix.md). Label the RC accurately: the recorded checks cover selected normal flows and configurations; production and external HTTPS, the full role/error/zoom matrix, and exact license/bundle reconciliation are not established by the current evidence.
5. Publish the candidate for review only after the checks and evidence are attached to that exact build. Do not treat an RC as stable or production-ready by default.

For this prepared `2.0.0-rc.1`, the package metadata and changelog entry are present, but the candidate build, CI run, artifact digests, and cloud checks have not been recorded. Therefore this is a prepared review artifact, not a validated or ready-to-deploy RC. Release coordination may tag or publish only after reviewing the exact diff and arranging the cloud checks above.

## Stable release: definition of done

Promote to stable `2.0.0` only after an owner explicitly authorizes release and all of these gates pass:

1. Freeze and review the exact release commit; ensure its changelog and application version are final, and create an immutable `v2.0.0` tag on that commit. Never move, delete-and-recreate, or otherwise rewrite a published tag.
2. Complete the agreed acceptance matrix in the intended production-equivalent target, including the role and error cases in scope, production deployment and externally terminated HTTPS checks, and backup/restore. Resolve or explicitly accept each remaining gap before calling the release stable.
3. Reconcile licenses and the exact contents of the artifacts intended for distribution. The existing inventory is partial and does not establish this gate.
4. Record the exact commit, CI run, target, build inputs, and artifact digests with the release evidence. Verify the deployed artifact matches those recorded digests.
5. Deploy only through an explicitly authorized, reviewed operational action. Creating a tag or passing CI must not trigger an automatic deployment.

If a gate is not evidenced, mark it unverified or incomplete and do not claim stable release completion. No time estimate is implied by this process.
