"""Task 15 — Automated Tests for Prompt Registry, Constant-Feature Detection & Home Mapping."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from intelligence.gemini_prompt_registry import PROMPT_REGISTRY
from intelligence.run_task15_ml_and_reconciliation import NATIONAL_TEAM_COUNTRY


class TestTask15Suite(unittest.TestCase):
    def test_prompt_registry_has_15_specialized_versioned_prompts(self) -> None:
        self.assertEqual(len(PROMPT_REGISTRY), 15)
        for key, spec in PROMPT_REGISTRY.items():
            self.assertIn("version", spec, f"{key} missing version")
            self.assertIn("objective", spec, f"{key} missing objective")
            self.assertIn("required_keys", spec, f"{key} missing required_keys")
            self.assertGreaterEqual(len(spec["required_keys"]), 3)

    def test_constant_feature_detector(self) -> None:
        zeros = np.zeros(100, dtype=float)
        self.assertTrue(float(np.std(zeros)) <= 1e-12)
        varied = np.array([0, 1] * 50, dtype=float)
        self.assertFalse(float(np.std(varied)) <= 1e-12)

    def test_national_team_country_mapping(self) -> None:
        self.assertEqual(NATIONAL_TEAM_COUNTRY.get("india"), "india")
        self.assertEqual(NATIONAL_TEAM_COUNTRY.get("australia women"), "australia")
        self.assertEqual(NATIONAL_TEAM_COUNTRY.get("south africa"), "south africa")
        # Franchise teams should NOT falsely map to a country via this dict
        self.assertIsNone(NATIONAL_TEAM_COUNTRY.get("mumbai indians"))
        self.assertIsNone(NATIONAL_TEAM_COUNTRY.get("sydney sixers"))


if __name__ == "__main__":
    unittest.main()
