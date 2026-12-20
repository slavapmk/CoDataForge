import unittest

from app.schemas import JobReportOut


class JobImportReportTests(unittest.TestCase):
    def test_import_count_is_preserved_for_partial_success(self):
        report = JobReportOut.model_validate({"imported": 2, "error_count": 1, "errors": []})
        self.assertEqual(report.model_dump(), {"imported": 2, "error_count": 1, "errors": [], "warnings": []})

    def test_import_count_is_preserved_for_full_success_and_empty_result(self):
        self.assertEqual(JobReportOut.model_validate({"imported": 3}).imported, 3)
        self.assertEqual(JobReportOut.model_validate({"imported": 0}).imported, 0)

    def test_legacy_report_does_not_claim_zero_imported(self):
        report = JobReportOut.model_validate({"error_count": 1, "errors": []})
        self.assertIsNone(report.imported)
        self.assertNotIn("imported", report.model_dump(exclude_unset=True))


if __name__ == "__main__":
    unittest.main()
