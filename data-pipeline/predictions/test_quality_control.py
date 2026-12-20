"""Automated Quality Control & 41-Feature Parity Suite (Task 2 Phase 3 & 12)."""
import hashlib
import json
import os
import pickle
import re
import subprocess
import sys
import unittest
from pathlib import Path

from dotenv import load_dotenv
import psycopg2

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from predictions.feature_engineering import FEATURE_COLUMNS_V2

load_dotenv(REPO_ROOT / "backend" / ".env")


class TestPredictionQualityControl(unittest.TestCase):
    def test_1_feature_list_order_and_count_parity(self):
        self.assertEqual(len(FEATURE_COLUMNS_V2), 47)
        with open(REPO_ROOT / "data" / "models" / "match_winner_weights.json") as f:
            weights = json.load(f)
        with open(REPO_ROOT / "data" / "models" / "match_winner_model.pkl", "rb") as f:
            bundle = pickle.load(f)
        self.assertEqual(weights["features"], FEATURE_COLUMNS_V2)
        self.assertEqual(bundle["features"], FEATURE_COLUMNS_V2)
        self.assertEqual(len(weights["mean"]), 47)
        self.assertEqual(len(weights["std"]), 47)
        self.assertEqual(len(weights["weights"]), 47)

    def test_2_model_artifact_and_registry_consistency(self):
        with open(REPO_ROOT / "data" / "models" / "match_winner_model.pkl", "rb") as f:
            bundle = pickle.load(f)
        with open(REPO_ROOT / "data" / "reports" / "ml_backtest_report.json") as f:
            report = json.load(f)

        self.assertEqual(bundle["modelVersion"], report["modelVersion"])
        self.assertEqual(bundle["bestModelName"], report["bestModel"])

        conn = psycopg2.connect(re.sub(r"\?schema=[^&]+", "", os.environ["DATABASE_URL"]))
        cur = conn.cursor()
        cur.execute(
            "SELECT model_name, version, accuracy, log_loss FROM prediction_model_versions WHERE is_active = true"
        )
        rows = cur.fetchall()
        conn.close()
        self.assertEqual(len(rows), 1)
        model_name, version, acc, ll = rows[0]
        self.assertEqual(model_name, bundle["bestModelName"])
        self.assertEqual(version, bundle["modelVersion"])
        self.assertAlmostEqual(acc, report["modelComparison"][model_name]["accuracy"], places=4)
        self.assertAlmostEqual(ll, report["modelComparison"][model_name]["logLoss"], places=4)

    def test_3_chronological_no_leakage_split(self):
        with open(REPO_ROOT / "data" / "reports" / "ml_backtest_report.json") as f:
            report = json.load(f)
        tr_end = report["dataset"]["trainDateRange"][1]
        te_start = report["dataset"]["testDateRange"][0]
        self.assertLessEqual(tr_end, te_start)

    def test_4_database_prediction_integrity(self):
        conn = psycopg2.connect(re.sub(r"\?schema=[^&]+", "", os.environ["DATABASE_URL"]))
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
              COUNT(*) AS total,
              COUNT(*) FILTER (WHERE team_a_win_probability < 0 OR team_a_win_probability > 100 OR team_b_win_probability < 0 OR team_b_win_probability > 100) AS out_of_bounds,
              COUNT(*) FILTER (WHERE ABS((team_a_win_probability + team_b_win_probability) - 100.0) > 0.2) AS bad_sum,
              COUNT(*) FILTER (WHERE feature_data_snapshot IS NULL) AS missing_snapshot
            FROM match_predictions
            """
        )
        total, oob, bad_sum, missing_snap = cur.fetchone()
        conn.close()
        self.assertGreater(total, 0)
        self.assertEqual(oob, 0)
        self.assertEqual(bad_sum, 0)
        self.assertEqual(missing_snap, 0)

    def test_5_team_elos_artifact_valid(self):
        with open(REPO_ROOT / "data" / "models" / "team_elos.json") as f:
            elos = json.load(f)
        self.assertGreater(len(elos), 500)
        for k, v in list(elos.items())[:50]:
            self.assertRegex(k, r"^\d+:(T20|ODI|TEST)$")
            self.assertTrue(900.0 <= float(v) <= 2200.0)

    def test_6_model_checksum_and_scorer_error_handling(self):
        sha = hashlib.sha256((REPO_ROOT / "data" / "models" / "match_winner_model.pkl").read_bytes()).hexdigest()
        with open(REPO_ROOT / "data" / "reports" / "task5_independent_holdout.json") as f:
            holdout = json.load(f)
        self.assertEqual(sha, holdout["activeArtifactSha256"])

        scorer = str(REPO_ROOT / "data-pipeline" / "predictions" / "predict_match_v2.py")
        bad = subprocess.run([sys.executable, scorer], input="", text=True, capture_output=True, timeout=15)
        self.assertNotEqual(bad.returncode, 0)

        good = subprocess.run(
            [sys.executable, scorer],
            input=json.dumps({"t1_elo": 1600, "t2_elo": 1500, "elo_diff": 100, "is_t20": 1}),
            text=True,
            capture_output=True,
            timeout=15,
        )
        self.assertEqual(good.returncode, 0)
        parsed = json.loads(good.stdout.strip())
        self.assertEqual(parsed["modelName"], "xgboost")
        self.assertEqual(parsed["modelVersion"], "v18.0-elo-player-ml")
        self.assertAlmostEqual(parsed["p1"] + parsed["p2"], 100.0, places=1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
