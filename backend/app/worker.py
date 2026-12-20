import json
import os
import time
from uuid import uuid4
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import delete, event, select, text, update
from sqlalchemy.orm import sessionmaker

from app.db import SessionLocal, engine
from app.models import BackgroundJob, JobSnapshotItem, JobUpload, Project, ProjectMember, ProjectShare, UserSession, User
from app.exporters import write_bundle, validate as validate_export_format
from app.schemas import validate_conversation_data
from app.import_errors import internal_import_error


def public_export_error_code(exc: Exception) -> str:
    """Map known export failures to stable codes without retaining diagnostics."""
    if isinstance(exc, ValueError) and exc.args == ("FORMAT_UNSUPPORTED",):
        return "FORMAT_UNSUPPORTED"
    if isinstance(exc, RuntimeError) and exc.args == ("ACCESS_REVOKED",):
        return "ACCESS_REVOKED"
    return "JOB_FAILED"


def output_root() -> Path:
    root = Path(os.environ.get("CDF_JOB_DIR", "/data/jobs"))
    root.mkdir(parents=True, exist_ok=True)
    return root


def export_project_info(project_id: str, options: dict) -> dict:
    """Use the enqueue-time name when present; fall back for jobs created earlier."""
    info = {"id": project_id}
    if "project_name" in options:
        info["name"] = options["project_name"]
    else:
        with SessionLocal() as db:
            project = db.get(Project, project_id)
            if project:
                info["name"] = project.name
    return info


def process_one() -> bool:
    artifact = None
    publishing = False
    with SessionLocal() as db:
        row = db.scalar(select(BackgroundJob).where(BackgroundJob.state == "queued").order_by(BackgroundJob.created_at).with_for_update(skip_locked=True).limit(1))
        if row is None:
            return False
        row.state, row.progress = "running", 1
        row.updated_at = datetime.now(timezone.utc)
        db.commit()
        job_id, kind, options, project_id, user_id, session_id = row.id, row.kind, row.options or {}, row.project_id, row.user_id, row.session_id
    try:
        if kind == "import":
            process_import(job_id, project_id, user_id, session_id, options)
            return True
        fmt = options.get("format", "jsonl")
        dataset_type = options.get("dataset_type", "sft")
        validate_export_format(fmt, dataset_type)
        artifact = output_root() / f"{job_id}-{uuid4().hex}.{fmt}"
        with SessionLocal() as db:
            total = db.query(JobSnapshotItem).filter(JobSnapshotItem.job_id == job_id).count()

        def snapshot_rows():
            offset = 0
            while True:
                with SessionLocal() as db:
                    live = db.get(BackgroundJob, job_id)
                    if not live or live.state == "cancelled":
                        raise RuntimeError("JOB_CANCELLED")
                    sess = db.get(UserSession, live.session_id)
                    member = db.get(ProjectMember, (live.project_id, live.user_id))
                    project = db.get(Project, live.project_id)
                    account = db.get(User, live.user_id)
                    share = db.get(ProjectShare, live.share_id) if live.share_id else None
                    share_valid = bool(share and not share.revoked_at and share.expires_at > datetime.now(timezone.utc) and share.allow_export) if live.access_context == "share" else True
                    if live.access_context == "share":
                        allowed = bool(project and not project.deleted_at and share_valid)
                    else:
                        allowed = bool(sess and sess.expires_at > datetime.now(timezone.utc) and account and account.active and project and not project.deleted_at and (project.owner_id == live.user_id or (member and member.role in {"reader", "editor", "coowner"})))
                    if not allowed:
                        live.state, live.error_code = "failed", "ACCESS_REVOKED"
                        live.finished_at = datetime.now(timezone.utc)
                        db.commit()
                        raise RuntimeError("ACCESS_REVOKED")
                    batch = db.scalars(select(JobSnapshotItem).where(JobSnapshotItem.job_id == job_id, JobSnapshotItem.ordinal >= offset).order_by(JobSnapshotItem.ordinal).limit(250)).all()
                    live.progress = min(99, int(min(total, offset + len(batch)) * 100 / max(1, total)))
                    live.updated_at = datetime.now(timezone.utc)
                    db.commit()
                    data = [item.data for item in batch]
                if not data:
                    break
                yield from data
                offset += len(data)
        project_info = export_project_info(project_id, options)
        extension, warnings = write_bundle(snapshot_rows(), fmt, dataset_type, options, project_info, artifact)
        if extension != fmt:
            renamed = artifact.with_suffix(f".{extension}")
            artifact.rename(renamed)
            artifact = renamed
        with SessionLocal() as db:
            live = db.get(BackgroundJob, job_id)
            if not live or live.state != "running":
                artifact.unlink(missing_ok=True)
                return True
            if live.access_context == "share":
                share = db.get(ProjectShare, live.share_id)
                project = db.get(Project, live.project_id)
                if not (share and not share.revoked_at and share.expires_at > datetime.now(timezone.utc) and share.allow_export and project and not project.deleted_at):
                    artifact.unlink(missing_ok=True)
                    live.state, live.error_code = "failed", "ACCESS_REVOKED"
                    live.finished_at = datetime.now(timezone.utc)
                    db.commit()
                    return True
            else:
                sess = db.get(UserSession, live.session_id)
                account = db.get(User, live.user_id)
                project = db.get(Project, live.project_id)
                member = db.get(ProjectMember, (live.project_id, live.user_id))
                if not (sess and sess.expires_at > datetime.now(timezone.utc) and account and account.active and project and not project.deleted_at and (project.owner_id == live.user_id or (member and member.role in {"reader", "editor", "coowner"}))):
                    artifact.unlink(missing_ok=True)
                    live.state, live.error_code = "failed", "ACCESS_REVOKED"
                    live.finished_at = datetime.now(timezone.utc)
                    db.commit()
                    return True
            live.state, live.progress, live.artifact_path = "succeeded", 100, str(artifact)
            live.report = {**(live.report or {}), "warnings": warnings}
            live.finished_at = live.updated_at = datetime.now(timezone.utc)
            # A lost commit response is ambiguous. Keep this attempt's file
            # in case the succeeded row was committed by PostgreSQL.
            publishing = True
            db.commit()
    except Exception as exc:
        if kind == "export" and not publishing:
            if artifact is not None:
                artifact.unlink(missing_ok=True)
                Path(str(artifact).rsplit(".", 1)[0] + ".zip").unlink(missing_ok=True)
        with SessionLocal() as db:
            live = db.get(BackgroundJob, job_id)
            if live and live.state not in {"cancelled", "succeeded"}:
                live.state, live.error_code = "failed", "JOB_FAILED" if kind == "import" else public_export_error_code(exc)
                live.finished_at = datetime.now(timezone.utc)
                db.commit()
    return True


class ImportRecordError(Exception):
    def __init__(self, code: str):
        self.code = code


def process_import(job_id: str, project_id: str, user_id: str, session_id: str, options: dict) -> None:
    import json
    from sqlalchemy import select
    from app.models import Conversation, JobImportRecord, JobReportError, Project, ProjectMember, User, UserSession
    path = Path(options["upload_path"])
    errors = []
    with SessionLocal() as db:
        error_count = db.query(JobReportError).filter(JobReportError.job_id == job_id).count()
    imported = 0
    with path.open("rb") as source:
        total = max(1, sum(1 for _ in source))
    with path.open("r", encoding="utf-8-sig") as source:
        for line_no, line in enumerate(source, 1):
            with SessionLocal() as db:
                job = db.scalar(select(BackgroundJob).where(BackgroundJob.id == job_id).with_for_update())
                if not job or job.state == "cancelled":
                    path.unlink(missing_ok=True)
                    return
                session = db.get(UserSession, session_id)
                user = db.get(User, user_id)
                project = db.get(Project, project_id)
                member = db.get(ProjectMember, (project_id, user_id))
                allowed = bool(session and session.expires_at > datetime.now(timezone.utc) and user and user.active and project and not project.deleted_at and (project.owner_id == user_id or (member and member.role in {"editor", "coowner"})))
                if not allowed:
                    job.state, job.error_code, job.finished_at = "failed", "ACCESS_REVOKED", datetime.now(timezone.utc)
                    db.commit()
                    path.unlink(missing_ok=True)
                    return
                try:
                    try:
                        item = json.loads(line)
                    except json.JSONDecodeError:
                        raise ImportRecordError("INVALID_JSON") from None
                    if not isinstance(item, dict):
                        raise ImportRecordError("INVALID_STRUCTURE")
                    try:
                        validate_conversation_data(item)
                    except ValueError:
                        raise ImportRecordError("INVALID_STRUCTURE") from None
                    committed = db.get(JobImportRecord, (job_id, line_no))
                    if committed:
                        imported += 1
                        job.progress = min(99, int(line_no * 100 / total))
                        job.report = {"imported": imported, "error_count": error_count, "errors": errors}
                        job.updated_at = datetime.now(timezone.utc)
                        db.commit()
                        continue
                    row = Conversation(project_id=project_id, status="draft", version=1, data=item)
                    db.add(row)
                    db.flush()
                    db.add(JobImportRecord(job_id=job_id, row_number=line_no, conversation_id=row.id))
                    db.commit()
                    imported += 1
                except Exception as exc:
                    db.rollback()
                    error = internal_import_error(line_no, exc.code if isinstance(exc, ImportRecordError) else "IMPORT_ERROR")
                    previous_error = db.get(JobReportError, (job_id, line_no))
                    if previous_error is None:
                        db.add(JobReportError(job_id=job_id, row_number=line_no, code=error["code"], message=error["message"]))
                        db.flush()
                        error_count += 1
                    if len(errors) < 1000:
                        errors.append(error)
                job = db.get(BackgroundJob, job_id)
                job.progress = min(99, int(line_no * 100 / total))
                job.report = {"imported": imported, "error_count": error_count, "errors": errors}
                job.updated_at = datetime.now(timezone.utc)
                db.commit()
    with SessionLocal() as db:
        job = db.scalar(select(BackgroundJob).where(BackgroundJob.id == job_id).with_for_update())
        if job and job.state == "running":
            job.state, job.progress = "succeeded", 100
            job.finished_at = job.updated_at = datetime.now(timezone.utc)
            db.commit()
    path.unlink(missing_ok=True)


# One session-level PostgreSQL lock protects recovery and every worker DB
# transaction. Reserve this key for the CoDataForge background consumer.
WORKER_LOCK_KEY = 0x434446574F524B52


def run_forever() -> None:
    global SessionLocal
    if engine.dialect.name != "postgresql":
        raise RuntimeError("The background worker requires PostgreSQL")

    while True:
        connection = engine.connect()
        acquired = connection.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": WORKER_LOCK_KEY})
        connection.commit()
        if acquired:
            break
        connection.close()
        time.sleep(1)

    # All sessions use the lock-owning connection. If it dies, a checkout must
    # never reconnect silently: the advisory lock belonged to the old session.
    def reject_reconnect(*_args):
        raise RuntimeError("Worker database connection lost; restart required")

    event.listen(engine, "checkout", reject_reconnect)
    original_session_local = SessionLocal
    SessionLocal = sessionmaker(bind=connection, expire_on_commit=False)
    try:
        with SessionLocal() as db:
            db.execute(update(BackgroundJob).where(BackgroundJob.state == "running").values(state="queued", progress=0))
            db.commit()
        while True:
            cleanup_expired()
            if not process_one():
                time.sleep(1)
    finally:
        connection.invalidate()
        connection.close()
        event.remove(engine, "checkout", reject_reconnect)
        SessionLocal = original_session_local


def cleanup_expired() -> None:
    now = datetime.now(timezone.utc)
    paths_to_remove = []
    with SessionLocal() as db:
        rows = db.scalars(select(BackgroundJob).where(BackgroundJob.finished_at.is_not(None), BackgroundJob.finished_at < now - timedelta(hours=24), BackgroundJob.artifact_path.is_not(None))).all()
        for row in rows:
            Path(row.artifact_path).unlink(missing_ok=True)
            row.artifact_path = None
        # Lock candidate uploads first. On PostgreSQL READ COMMITTED, the
        # following statement then sees any import that committed before its
        # upload lock was acquired; a new enqueue blocks on that same upload.
        uploads = db.scalars(select(JobUpload).where(
            (JobUpload.state == "deleting") |
            ((JobUpload.created_at < now - timedelta(days=1)) & JobUpload.state.in_(("staged", "accepted")))
        ).with_for_update(skip_locked=True)).all()
        active_imports = db.scalars(select(BackgroundJob).where(
            BackgroundJob.kind == "import",
            BackgroundJob.state.in_(("queued", "running")),
        )).all()
        active_upload_ids = {
            (job.options or {}).get("upload_id")
            for job in active_imports
            if (job.options or {}).get("upload_id")
        }
        for upload in uploads:
            # Also protect resumed "deleting" claims if a job was already
            # active when an earlier cleanup attempt lost its transaction.
            if upload.id in active_upload_ids:
                continue
            # Commit ownership before touching the file. Enqueue locks and
            # revalidates this row, so it cannot accept a path being removed.
            upload.state = "deleting"
            paths_to_remove.append((upload.id, upload.path))
        db.commit()
    # Re-read and conditionally remove only our claimed rows. A concurrent
    # recovery pass skips these row locks and a later pass resumes "deleting".
    for upload_id, upload_path in paths_to_remove:
        Path(upload_path).unlink(missing_ok=True)
        with SessionLocal() as db:
            db.execute(delete(JobUpload).where(JobUpload.id == upload_id, JobUpload.state == "deleting"))
            db.commit()


if __name__ == "__main__":
    run_forever()
