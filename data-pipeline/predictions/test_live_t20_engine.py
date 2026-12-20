"""Unit & Integration Tests for Dedicated Live T20 Chasing Engine (Task 10 Phase 10)."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCORER = str(REPO_ROOT / "data-pipeline" / "predictions" / "predict_live_t20.py")


def run_scorer(payload: str):
    return subprocess.run([sys.executable, SCORER], input=payload, text=True, capture_output=True, timeout=15)


class TestLiveT20Engine(unittest.TestCase):
    def test_1_adkr_screenshot_state_exact_overs_and_normalization(self):
        res = run_scorer(json.dumps({"target": 145, "runs": 111, "wickets": 0, "overs": "13.3"}))
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout.strip())
        self.assertTrue(data["isLiveModel"])
        self.assertEqual(data["modelVersion"], "live-t20-chase-v1")
        self.assertEqual(data["legalBalls"], 81)
        self.assertEqual(data["runsRequired"], 34)
        self.assertEqual(data["ballsRemaining"], 39)
        self.assertEqual(data["wicketsRemaining"], 10)
        self.assertAlmostEqual(data["crr"], 8.22, places=2)
        self.assertAlmostEqual(data["rrr"], 5.23, places=2)
        self.assertAlmostEqual(data["chaseWinProb"] + data["defendWinProb"], 100.0, places=1)
        self.assertGreater(data["chaseWinProb"], 90.0)

    def test_2_completed_chase_and_all_out(self):
        won = json.loads(run_scorer(json.dumps({"target": 145, "runs": 145, "wickets": 0, "legalBalls": 100})).stdout.strip())
        self.assertEqual(won["status"], "COMPLETED_CHASE_WON")
        self.assertEqual(won["chaseWinProb"], 100.0)

        lost = json.loads(run_scorer(json.dumps({"target": 145, "runs": 120, "wickets": 10, "legalBalls": 110})).stdout.strip())
        self.assertEqual(lost["status"], "COMPLETED_DEFEND_WON")
        self.assertEqual(lost["chaseWinProb"], 0.0)

    def test_3_invalid_inputs_rejected(self):
        self.assertNotEqual(run_scorer("").returncode, 0)
        self.assertNotEqual(run_scorer(json.dumps({"target": 145, "runs": -5, "wickets": 0, "legalBalls": 50})).returncode, 0)
        self.assertNotEqual(run_scorer(json.dumps({"target": 145, "runs": 100, "wickets": 0, "overs": "13.6"})).returncode, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
