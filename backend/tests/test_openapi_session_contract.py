import unittest
from pathlib import Path

import yaml

from app.main import app


class SessionOpenApiContractTest(unittest.TestCase):
    def test_generated_contract(self):
        schema = app.openapi()
        operation = schema["paths"]["/api/v1/auth/preferences"]["patch"]
        header = next(p for p in operation["parameters"] if p["name"] == "X-Expected-Session")
        self.assertEqual(header["in"], "header")
        self.assertFalse(header["required"])
        error = operation["responses"]["409"]["content"]["application/json"]["schema"]
        self.assertEqual(error["properties"]["error"]["properties"]["code"]["const"], "SESSION_CHANGED")
        session = schema["components"]["schemas"]["SessionOut"]
        self.assertIn("session_id", session["required"])
        for path, method, status in [
            ("/api/v1/auth/register", "post", "201"),
            ("/api/v1/auth/login", "post", "200"),
            ("/api/v1/auth/login", "patch", "200"),
            ("/api/v1/auth/me", "get", "200"),
            ("/api/v1/auth/password", "post", "200"),
            ("/api/v1/auth/credentials/bootstrap", "patch", "200"),
        ]:
            with self.subTest(path=path, method=method):
                response = schema["paths"][path][method]["responses"][status]
                self.assertEqual(response["content"]["application/json"]["schema"]["$ref"], "#/components/schemas/SessionOut")

    def test_generated_job_warning_contract_matches_public_warning_fields(self):
        schema = app.openapi()
        warning = schema["components"]["schemas"]["JobWarning"]["properties"]
        self.assertTrue({"code", "detail", "detail_en", "detail_ru", "affected_count", "sample_ids"}.issubset(warning))
        array_schema = next(schema for schema in warning["sample_ids"]["anyOf"] if schema.get("type") == "array")
        self.assertEqual(array_schema["maxItems"], 5)
        static = yaml.safe_load(Path(__file__).parents[1].joinpath("openapi.yaml").read_text(encoding="utf-8"))
        static_warning = static["components"]["schemas"]["Job"]["properties"]["report"]["properties"]["warnings"]["items"]["properties"]
        self.assertEqual(set(static_warning), set(warning))
        self.assertEqual(static_warning["sample_ids"]["maxItems"], array_schema["maxItems"])
