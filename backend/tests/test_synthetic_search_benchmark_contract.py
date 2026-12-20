import sys
import unittest
from email import policy
from email.parser import BytesParser
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import synthetic_search_benchmark as benchmark
from sqlalchemy.engine import make_url


class SyntheticBenchmarkContractTests(unittest.TestCase):
    def test_database_urls_preserve_password_only_for_driver_connections(self):
        admin_url = benchmark.parse_admin_database_url("postgresql://bench:synthetic-secret@localhost:5432/postgres")
        with patch("psycopg.connect") as connect:
            database_name, runtime_url = benchmark.create_database(admin_url)

        self.assertTrue(database_name.startswith("codataforge_bench_"))
        self.assertEqual(make_url(runtime_url).password, "synthetic-secret")
        self.assertEqual(connect.call_args.kwargs["password"], "synthetic-secret")
        self.assertEqual(connect.call_args.kwargs["autocommit"], True)

    def test_database_url_rejects_non_loopback_before_connecting(self):
        with patch("psycopg.connect") as connect:
            with self.assertRaisesRegex(ValueError, "loopback"):
                benchmark.parse_admin_database_url("postgresql://bench:secret@example.invalid/postgres")
        connect.assert_not_called()

    def test_database_url_rejects_all_query_parameters_without_connecting(self):
        with patch("psycopg.connect") as connect:
            with self.assertRaisesRegex(ValueError, "query parameters"):
                benchmark.parse_admin_database_url("postgresql://bench:secret@127.0.0.1/postgres?host=example.invalid")
        connect.assert_not_called()

    def test_admin_uri_is_parsed_once_then_url_object_is_reused_for_cleanup(self):
        parsed = benchmark.parse_admin_database_url("postgresql://bench:synthetic-secret@localhost/postgres")
        with patch.object(benchmark, "make_url", wraps=make_url) as parse_url, patch("psycopg.connect"):
            db_name, _ = benchmark.create_database(parsed)
            benchmark.drop_database(parsed, db_name)
        parse_url.assert_not_called()

    def test_child_environment_drops_parent_admin_and_override_settings(self):
        child = benchmark.child_environment({
            "PATH": "synthetic-path",
            "CDF_BENCHMARK_ADMIN_DATABASE_URL": "postgresql://admin-secret",
            "CDF_BOOTSTRAP_ADMIN_ENABLED": "true",
            "CDF_DATABASE_URL": "postgresql://old-target",
            "PGPASSWORD": "admin-secret",
        }, "postgresql+psycopg://bench:runtime-secret@127.0.0.1/codataforge_bench_1234567890abcdef", Path("C:/temp/jobs"))
        self.assertNotIn("CDF_BENCHMARK_ADMIN_DATABASE_URL", child)
        self.assertNotIn("PGPASSWORD", child)
        self.assertEqual(child["CDF_DATABASE_URL"], "postgresql+psycopg://bench:runtime-secret@127.0.0.1/codataforge_bench_1234567890abcdef")
        self.assertEqual(child["CDF_BOOTSTRAP_ADMIN_ENABLED"], "false")
        self.assertEqual(child["CDF_REGISTRATION_ENABLED"], "false")
        self.assertEqual(child["CDF_TRUSTED_PROXY_IPS"], "")

    def test_readiness_uses_versioned_health_route(self):
        self.assertEqual(benchmark.HEALTH_PATH, "/api/v1/health")

    def test_each_fixture_is_seeded_in_a_fresh_child_process(self):
        child_output = '{"project_id":"synthetic-project","user_id":"synthetic-user","session_id":"synthetic-session","csrf_token":"synthetic-csrf"}'
        with patch.object(benchmark.subprocess, "run", return_value=SimpleNamespace(stdout=child_output)) as run:
            fixture = benchmark.seed_database(Path("C:/backend"), 123, {"CDF_DATABASE_URL": "synthetic-url"})

        self.assertEqual(fixture["project_id"], "synthetic-project")
        self.assertIn("--seed-child", run.call_args.args[0])
        self.assertEqual(run.call_args.kwargs["env"]["CDF_DATABASE_URL"], "synthetic-url")

    def test_owner_requests_include_cookie_csrf_and_matching_origin(self):
        headers = benchmark.owner_headers({"session_id": "synthetic-session", "csrf_token": "synthetic-csrf"}, "http://127.0.0.1:43123")
        self.assertIn("cdf_session=synthetic-session", headers["Cookie"])
        self.assertEqual(headers["X-CSRF-Token"], "synthetic-csrf")
        self.assertEqual(headers["Origin"], "http://127.0.0.1:43123")

    def test_upload_form_and_import_export_job_payloads_match_api_contract(self):
        boundary, body = benchmark.multipart_upload("synthetic.jsonl", {"type": "sft", "messages": []})
        message = BytesParser(policy=policy.default).parsebytes(
            f"Content-Type: multipart/form-data; boundary={boundary}\r\nMIME-Version: 1.0\r\n\r\n".encode() + body
        )
        part = next(message.iter_parts())
        self.assertEqual(part.get_param("name", header="content-disposition"), "file")
        self.assertEqual(part.get_filename(), "synthetic.jsonl")
        self.assertEqual(part.get_content().strip(), b'{"type":"sft","messages":[]}')

        from app.schemas import JobCreate
        imported = JobCreate.model_validate(benchmark.import_job_payload("synthetic-upload"))
        exported = JobCreate.model_validate(benchmark.export_job_payload())
        self.assertEqual(imported.kind, "import")
        self.assertEqual(imported.upload_id, "synthetic-upload")
        self.assertEqual(exported.kind, "export")
        self.assertEqual(exported.options.format, "jsonl")


if __name__ == "__main__":
    unittest.main()
