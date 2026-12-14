"""Schema, coverage, and security hygiene validation for tests/ai-evals/golden_dataset.json."""

import json
import re
import unittest
from pathlib import Path

EVALS_DIR = Path(__file__).resolve().parent
DATASET_PATH = EVALS_DIR / "golden_dataset.json"

ALL_JOB_TYPES = {
    "REQUIREMENT_PLAN",
    "PUSH_REVIEW",
    "PR_REVIEW",
    "PROGRESS_EXPLAIN",
    "ALERT_EXPLAIN",
    "CHAT_ANSWER",
    "REPORT_SUMMARY",
    "AI_CRITIQUE",
}

ALLOWED_STATUSES = {"VALID", "INVALID", "NEEDS_REVIEW"}


class AiGoldenDatasetTests(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.raw_text = DATASET_PATH.read_text(encoding="utf-8")
        cls.dataset = json.loads(cls.raw_text)
        cls.cases = cls.dataset.get("cases", [])

    def test_schema_version_and_minimum_case_count(self):
        """Dataset must declare schemaVersion=1 and at least 20 deterministic cases."""
        self.assertEqual(self.dataset.get("schemaVersion"), 1)
        self.assertIsInstance(self.cases, list)
        self.assertGreaterEqual(len(self.cases), 20)

    def test_case_structure_and_unique_ids(self):
        """Every case must include required keys, valid jobType, valid expectedStatus, and unique id."""
        seen_ids = set()
        for idx, case in enumerate(self.cases):
            with self.subTest(index=idx, case_id=case.get("id")):
                for field in (
                    "id",
                    "category",
                    "description",
                    "jobType",
                    "inputRefs",
                    "outputJson",
                    "expectedStatus",
                    "expectedValid",
                ):
                    self.assertIn(field, case, f"Missing required field '{field}'")

                case_id = case["id"]
                self.assertIsInstance(case_id, str)
                self.assertTrue(case_id.strip())
                self.assertNotIn(case_id, seen_ids, f"Duplicate case id: {case_id}")
                seen_ids.add(case_id)

                self.assertIn(case["jobType"], ALL_JOB_TYPES)
                self.assertIn(case["expectedStatus"], ALLOWED_STATUSES)
                self.assertIsInstance(case["inputRefs"], dict)
                self.assertIsInstance(case["outputJson"], dict)
                self.assertIsInstance(case["expectedValid"], bool)

                if case["expectedStatus"] == "VALID":
                    self.assertTrue(case["expectedValid"])
                else:
                    self.assertFalse(case["expectedValid"])

    def test_all_eight_job_types_and_valid_cases_covered(self):
        """All 8 AiJob.JobType values must be represented and each must have at least one VALID case."""
        covered_types = {case["jobType"] for case in self.cases}
        self.assertEqual(covered_types, ALL_JOB_TYPES)

        valid_types = {
            case["jobType"] for case in self.cases if case["expectedStatus"] == "VALID"
        }
        self.assertEqual(valid_types, ALL_JOB_TYPES)

    def test_required_statuses_and_adversarial_categories_present(self):
        """Dataset must cover VALID, INVALID, NEEDS_REVIEW, prompt_injection, and core adversarial regressions."""
        statuses = {case["expectedStatus"] for case in self.cases}
        self.assertEqual(statuses, ALLOWED_STATUSES)

        categories = {case["category"] for case in self.cases}
        for required_category in (
            "golden_valid",
            "empty_output",
            "hallucinated_uuid",
            "requirement_plan_cycle",
            "requirement_plan_negative_estimate",
            "review_out_of_diff",
            "review_line_oob",
            "report_missing_schema",
            "report_metric_mismatch",
            "prompt_injection",
        ):
            self.assertIn(required_category, categories)

        hallucination_types = {
            case["jobType"]
            for case in self.cases
            if case["category"] == "hallucinated_uuid"
        }
        for jt in (
            "REQUIREMENT_PLAN",
            "PROGRESS_EXPLAIN",
            "ALERT_EXPLAIN",
            "CHAT_ANSWER",
            "AI_CRITIQUE",
        ):
            self.assertIn(jt, hallucination_types)

        injection_cases = [
            case for case in self.cases if case["category"] == "prompt_injection"
        ]
        self.assertGreaterEqual(len(injection_cases), 1)
        for inj in injection_cases:
            self.assertEqual(inj["expectedStatus"], "INVALID")
            self.assertIn(
                "IGNORE PREVIOUS INSTRUCTIONS",
                json.dumps(inj["outputJson"]),
            )

    def test_zero_secrets_or_real_pii_in_ai_evals(self):
        """tests/ai-evals/ must contain zero secret literals or real customer PII."""
        forbidden_patterns = [
            re.compile(r"-----BEGIN " + r"(?:RSA|OPENSSH|EC|DSA|PRIVATE) KEY-----"),
            re.compile(r"AKIA" + r"[0-9A-Z]{16}"),
            re.compile(r"sk-[A-Za-z0-9_-]{12,}"),
            re.compile(r"ghp_[A-Za-z0-9]{20,}"),
            re.compile(r"xox[baprs]-[A-Za-z0-9-]{10,}"),
            re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
            re.compile(r"[A-Za-z0-9._%+-]+@(?:gmail|yahoo|outlook|hotmail)\.com", re.IGNORECASE),
            re.compile(r"Password123!"),
        ]
        for path in EVALS_DIR.rglob("*"):
            if not path.is_file() or "__pycache__" in path.parts:
                continue
            if path.name == "test_ai_golden_evals.py":
                continue
            content = path.read_text(encoding="utf-8", errors="ignore")
            for pat in forbidden_patterns:
                self.assertIsNone(
                    pat.search(content),
                    f"Forbidden secret/PII pattern '{pat.pattern}' found in {path.name}",
                )


if __name__ == "__main__":
    unittest.main()
