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


def worker_pgoptions(existing):
    # Preserve inherited libpq options, but give this test's setting priority.
    return f"{existing} -c client_connection_check_interval=100ms".strip()


class WorkerConnectionOptionsTest(unittest.TestCase):
    def test_preserves_inherited_options(self):
        self.assertEqual(worker_pgoptions("-c statement_timeout=60s"),
                         "-c statement_timeout=60s -c client_connection_check_interval=100ms")
        self.assertEqual(worker_pgoptions(""), "-c client_connection_check_interval=100ms")


@unittest.skipUnless(URL, "CDF_TEST_POSTGRES_URL must name a new disposable PostgreSQL database")
class PostgreSQLWorkerAcceptance(unittest.TestCase):
    def test_competing_workers_crash_recovery_and_artifact(self):
        engine = create_engine(URL)
        self.assertEqual(engine.dialect.name, "postgresql")
        self.assertEqual(inspect(engine).get_table_names(), [], "Use an empty disposable database")
        Base.metadata.create_all(engine)
        blocker = engine.connect()
        processes = []
        logs = []
        expected_exits = set()

        def wait_for(predicate, label):
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                for name, process in processes:
                    if process.poll() is not None and process not in expected_exits:
                        self.fail(f"{name} exited unexpectedly with code {process.returncode} while waiting for {label}")
                if predicate():
                    return
                time.sleep(0.1)
            self.fail(f"Timed out waiting for {label}")

        def query(sql):
            with engine.connect() as conn:
                return conn.execute(text(sql)).scalar()

        def start(name, directory):
            env = {**os.environ, "CDF_DATABASE_URL": URL, "CDF_JOB_DIR": directory, "PGAPPNAME": name,
                   "PGOPTIONS": worker_pgoptions(os.environ.get("PGOPTIONS", ""))}
            # Verify the effective setting on the worker's connection. A URL
            # options parameter can override PGOPTIONS. Instrument only the
            # contender's failed lock attempt, before it commits or retries.
            script = """
import os
from pathlib import Path
from sqlalchemy import text
from sqlalchemy.engine import Connection
from app import worker
with worker.engine.connect() as connection:
    interval = connection.scalar(text("SELECT setting::integer FROM pg_settings WHERE name = 'client_connection_check_interval'"))
    if interval != 100:
        raise RuntimeError("Expected client_connection_check_interval=100ms on the worker connection; "
                           "check whether the database URL's options parameter overrides PGOPTIONS")
original_scalar = Connection.scalar
def observed_scalar(self, statement, *args, **kwargs):
    result = original_scalar(self, statement, *args, **kwargs)
    if 'pg_try_advisory_lock' in str(statement) and result is False:
        Path(os.environ['CDF_TEST_LOCK_ATTEMPT']).write_text('not acquired', encoding='utf-8')
    return result
if os.environ['PGAPPNAME'] == 'ownership-b':
    Connection.scalar = observed_scalar
worker.run_forever()
"""
            if name == "ownership-b":
                env["CDF_TEST_LOCK_ATTEMPT"] = str(Path(directory) / "contender-attempt")
            command = [sys.executable, "-c", script]
            stdout = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
            stderr = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
            logs.append((name, stdout, stderr))
            process = subprocess.Popen(command, env=env, stdout=stdout, stderr=stderr)
            processes.append((name, process))
            return process

        try:
            with tempfile.TemporaryDirectory() as directory:
                upload = Path(directory) / "synthetic.jsonl"
                rows = [{"test_marker": marker, "messages": [{"role": "user", "content": marker}]}
                        for marker in ("first", "second")]
                upload.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
                with Session(engine) as db:
                    db.add(User(id="u", login="synthetic", password_hash="unused"))
                    db.flush()
                    db.add(Project(id="p", name="Synthetic", owner_id="u"))
                    db.add(UserSession(id="s", public_id="public", user_id="u", csrf_hash=digest("csrf"),
                                       expires_at=datetime.now(timezone.utc) + timedelta(days=1)))
                    db.flush()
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
                wait_for(lambda: (Path(directory) / "contender-attempt").exists(),
                         "second worker lock attempt returning false")
                self.assertEqual(query("SELECT state FROM background_jobs WHERE id='import'"), "running")
                self.assertEqual(query("SELECT count(*) FROM job_import_records"), 1)
                self.assertIsNone(first.poll())
                self.assertIsNone(second.poll())
                expected_exits.add(first)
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
                expected_exits.add(second)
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
        except BaseException:
            for _, process in processes:
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=10)
            for name, stdout, stderr in logs:
                for stream_name, stream in (("stdout", stdout), ("stderr", stderr)):
                    stream.seek(0)
                    print(f"\n--- {name} {stream_name} ---\n{stream.read()}", file=sys.stderr)
            raise
        finally:
            for _, process in processes:
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=10)
            for _, stdout, stderr in logs:
                stdout.close()
                stderr.close()
            blocker.invalidate()
            blocker.close()
            engine.dispose()
