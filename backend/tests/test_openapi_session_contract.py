import unittest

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
