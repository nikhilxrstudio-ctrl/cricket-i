"""Task 16 — Permanent Regression Prevention Tests."""

from __future__ import annotations

import hashlib
import json
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from intelligence.gemini_prompt_registry import PROMPT_REGISTRY


class TestTask16Regressions(unittest.TestCase):
    def test_champion_model_checksums_unchanged(self) -> None:
        def sha256(p: Path) -> str:
            h = hashlib.sha256()
            with open(p, "rb") as f:
                for chunk in iter(lambda: f.read(65536), b""):
                    h.update(chunk)
            return h.hexdigest()

        self.assertEqual(
            sha256(REPO_ROOT / "data" / "models" / "match_winner_model.pkl"),
            "d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a",
        )
        self.assertEqual(
            sha256(REPO_ROOT / "data" / "models" / "live_t20_chase_model.pkl"),
            "6b0044275c907f7d22638abba696c1f4f0de29e07545ba43994ae90062dda488",
        )

    def test_home_venue_country_enrichment_non_zero(self) -> None:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute("SELECT COUNT(country) AS cnt FROM venues")
            venues_with_country = int(cur.fetchone()["cnt"])
            cur.execute("SELECT COUNT(country) AS cnt FROM teams")
            teams_with_country = int(cur.fetchone()["cnt"])
        self.assertGreaterEqual(venues_with_country, 300)
        self.assertGreaterEqual(teams_with_country, 100)

    def test_manifest_reproducibility_hashes_present(self) -> None:
        mpath = REPO_ROOT / "data" / "reports" / "task16_v18_experiment_manifest.json"
        self.assertTrue(mpath.exists())
        m = json.loads(mpath.read_text(encoding="utf-8"))
        for k in ("trainMatchIdsSha256", "testMatchIdsSha256", "testLabelsSha256", "featureSchemaSha256", "testFeatureMatrixSha256"):
            self.assertEqual(len(m["reproducibilityHashes"][k]), 64)
        self.assertGreater(m["homeFeatureStdAfterEnrichment"]["t1_is_home_std"], 0.3)

    def test_injury_prompt_upgraded_to_v1_1(self) -> None:
        spec = PROMPT_REGISTRY["player_availability_injury"]
        self.assertEqual(spec["version"], "v1.1")
        self.assertIn("SINGLE JSON object", spec["objective"])


if __name__ == "__main__":
    unittest.main()
