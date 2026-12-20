"""Run against a new, disposable PostgreSQL database via CDF_TEST_POSTGRES_URL."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.orm import Session

from app.auth import digest
from app.db import Base
from app.main import create_job
from app.schemas import JobCreate
from app.models import BackgroundJob, Conversation, JobImportRecord, JobSnapshotItem, Project, User, UserSession


URL = os.environ.get("CDF_TEST_POSTGRES_URL")


@unittest.skipUnless(URL, "CDF_TEST_POSTGRES_URL must name a new disposable PostgreSQL database")
class PostgreSQLWorkerAcceptance(unittest.TestCase):
    def test_competing_workers_crash_recovery_and_artifact(self):
        engine = create_engine(URL)
        self.assertEqual(engine.dialect.name, "postgresql")
        self.assertEqual(inspect(engine).get_table_names(), [], "Use an empty disposable database")
        Base.metadata.create_all(engine)
        blocker = engine.connect()
        processes = []

        def wait_for(predicate, label):
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if predicate():
                    return
                time.sleep(0.1)
            self.fail(f"Timed out waiting for {label}")

        def query(sql):
            with engine.connect() as conn:
                return conn.execute(text(sql)).scalar()

        def start(name, directory):
            env = {**os.environ, "CDF_DATABASE_URL": URL, "CDF_JOB_DIR": directory, "PGAPPNAME": name}
            process = subprocess.Popen([sys.executable, "-m", "app.worker"], env=env,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            processes.append(process)
            return process

        try:
            with tempfile.TemporaryDirectory() as directory:
                upload = Path(directory) / "synthetic.jsonl"
                rows = [{"test_marker": marker, "messages": [{"role": "user", "content": marker}]}
                        for marker in ("first", "second")]
                upload.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
                with Session(engine) as db:
                    db.add(User(id="u", login="synthetic", password_hash="unused"))
                    db.add(Project(id="p", name="Synthetic", owner_id="u"))
                    db.add(UserSession(id="s", public_id="public", user_id="u", csrf_hash=digest("csrf"),
                                       expires_at=datetime.now(timezone.utc) + timedelta(days=1)))
                    db.add(BackgroundJob(id="import", project_id="p", user_id="u", session_id="s",
                                         kind="import", state="queued", idempotency_key="import-key",
                                         options={"upload_path": str(upload)}))
                    db.commit()
                with engine.begin() as conn:
                    conn.execute(text("""CREATE FUNCTION pause_second_import() RETURNS trigger AS $$
                    BEGIN
                      IF NEW.data->>'test_marker' = 'second' THEN
                        PERFORM pg_advisory_xact_lock(123456789);
                      END IF;
                      RETURN NEW;
                    END; $$ LANGUAGE plpgsql"""))
                    conn.execute(text("CREATE TRIGGER pause_second BEFORE INSERT ON conversations FOR EACH ROW EXECUTE FUNCTION pause_second_import()"))
                blocker.execute(text("SELECT pg_advisory_lock(123456789)"))
                blocker.commit()
                first = start("ownership-a", directory)
                wait_for(lambda: query("SELECT count(*) FROM job_import_records") == 1 and
                         query("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid=123456789") == 1,
                         "first receipt and blocked second insert")
                second = start("ownership-b", directory)
                wait_for(lambda: query("SELECT count(*) FROM pg_stat_activity WHERE application_name='ownership-b' AND query LIKE '%pg_try_advisory_lock%'") == 1,
                         "second worker lock attempt")
                self.assertEqual(query("SELECT state FROM background_jobs WHERE id='import'"), "running")
                self.assertEqual(query("SELECT count(*) FROM job_import_records"), 1)
                self.assertIsNone(first.poll())
                self.assertIsNone(second.poll())
                first.kill()
                first.wait(timeout=10)
                wait_for(lambda: query("SELECT count(*) FROM pg_stat_activity WHERE application_name='ownership-a'") == 0,
                         "first worker connection to close")
                blocker.execute(text("SELECT pg_advisory_unlock(123456789)"))
                blocker.commit()
                wait_for(lambda: query("SELECT state FROM background_jobs WHERE id='import'") == "succeeded", "recovered import")
                self.assertEqual(query("SELECT count(*) FROM job_import_records"), 2)
                self.assertEqual(query("SELECT count(*) FROM conversations"), 2)
                with Session(engine) as db:
                    receipt = create_job("p", JobCreate(kind="import", idempotency_key="import-key"),
                                         share_token=None, csrf_header="csrf",
                                         auth=(db.get(User, "u"), db.get(UserSession, "s")), db=db)
                    self.assertEqual(receipt.id, "import")
                    self.assertEqual(receipt.state, "succeeded")

                # Kill the lock-owning database session while its process is
                # blocked on the second row. It must not silently reconnect.
                upload2 = Path(directory) / "synthetic-second.jsonl"
                rows2 = [{"test_marker": marker, "messages": [{"role": "user", "content": marker}]}
                         for marker in ("third", "second")]
                upload2.write_text("".join(json.dumps(row) + "\n" for row in rows2), encoding="utf-8")
                blocker.execute(text("SELECT pg_advisory_lock(123456789)"))
                blocker.commit()
                with Session(engine) as db:
                    db.add(BackgroundJob(id="import2", project_id="p", user_id="u", session_id="s",
                                         kind="import", state="queued", idempotency_key="import2",
                                         options={"upload_path": str(upload2)}))
                    db.commit()
                wait_for(lambda: query("SELECT count(*) FROM job_import_records") == 3 and
                         query("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid=123456789") == 1,
                         "second import blocked after its first receipt")
                with engine.begin() as conn:
                    conn.execute(text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='ownership-b'"))
                wait_for(lambda: second.poll() is not None, "worker to stop after losing its session")
                third = start("ownership-c", directory)
                blocker.execute(text("SELECT pg_advisory_unlock(123456789)"))
                blocker.commit()
                wait_for(lambda: query("SELECT state FROM background_jobs WHERE id='import2'") == "succeeded", "second recovered import")
                self.assertIsNone(third.poll())
                self.assertEqual(query("SELECT count(*) FROM job_import_records"), 4)
                self.assertEqual(query("SELECT count(*) FROM conversations"), 4)
                with Session(engine) as db:
                    db.add(BackgroundJob(id="export", project_id="p", user_id="u", session_id="s",
                                         kind="export", state="queued", idempotency_key="export",
                                         options={"format": "jsonl", "dataset_type": "sft"}))
                    db.flush()
                    for number, row in enumerate(rows):
                        db.add(JobSnapshotItem(job_id="export", ordinal=number, conversation_id=str(number),
                                               conversation_version=1, status="draft", data=row))
                    db.commit()
                wait_for(lambda: query("SELECT state FROM background_jobs WHERE id='export'") == "succeeded", "export")
                with Session(engine) as db:
                    artifact = Path(db.get(BackgroundJob, "export").artifact_path)
                    exported = [json.loads(line) for line in artifact.read_text(encoding="utf-8").splitlines()]
                    self.assertEqual([row["messages"][0]["content"] for row in exported], ["first", "second"])
        finally:
            for process in processes:
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=10)
            blocker.invalidate()
            blocker.close()
            engine.dispose()
