"""Regression and unit test suite for CricketLiveIntelligenceAgent (Dubai/Gulf & lifecycle scenarios)."""
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from live_agent.google_search_research import check_robots_allowed
from live_agent.live_data_validator import apply_validated_outcome
from live_agent.match_start_monitor import _classify_tier
from live_agent.models import CollectedMatchOutcome, MonitoredMatch


class LiveAgentRegressionTests(unittest.TestCase):
    def test_robots_compliance_blocks_restricted_domains(self):
        self.assertFalse(check_robots_allowed("https://crex.live/scoreboard"))
        self.assertFalse(check_robots_allowed("https://static.cricinfo.com/rss/livescores.xml"))

    def test_adaptive_start_time_tiers(self):
        now = datetime(2026, 12, 19, 12, 0, tzinfo=timezone.utc)
        d = date(2026, 12, 19)
        self.assertEqual(_classify_tier("LIVE", True, now, d, now)[0], "ACTIVE_LIVE")
        self.assertEqual(_classify_tier("COMPLETED_PENDING_DETAILS", False, now, d, now)[0], "FINALIZATION_PENDING")
        self.assertEqual(_classify_tier("SCHEDULED", False, now - timedelta(hours=10), d, now)[0], "STALE_PAST_START")
        self.assertEqual(_classify_tier("SCHEDULED", False, now - timedelta(minutes=5), d, now)[0], "START_WINDOW_ACTIVE")
        self.assertEqual(_classify_tier("SCHEDULED", False, now + timedelta(minutes=30), d, now)[0], "PRE_MATCH_IMMINENT")
        self.assertEqual(_classify_tier("SCHEDULED", False, now + timedelta(hours=6), d, now)[0], "PRE_MATCH_APPROACHING")
        self.assertEqual(_classify_tier("SCHEDULED", False, now + timedelta(hours=48), d, now)[0], "PRE_MATCH_FAR")

    def test_validation_rejects_invalid_margins(self):
        with self.assertRaises(ValueError):
            CollectedMatchOutcome(
                match_id=1, lifecycle_status="COMPLETED_PENDING_DETAILS", is_live=False,
                match_status_text="Bad", source_name="test", source_priority=1, confidence=0.9,
                win_margin_runs=-5,
            )
        with self.assertRaises(ValueError):
            CollectedMatchOutcome(
                match_id=1, lifecycle_status="COMPLETED_PENDING_DETAILS", is_live=False,
                match_status_text="Bad", source_name="test", source_priority=1, confidence=0.9,
                win_margin_wickets=11,
            )

    def test_finalized_match_is_never_overwritten(self):
        m = MonitoredMatch(
            id=23649, match_date=date(2026, 12, 17), format="T20", lifecycle_status="FINALIZED",
            is_live=False, team1_id=558, team1_name="Dubai Capitals", team2_id=557, team2_name="MI Emirates",
            tier="FINALIZATION_PENDING", recommended_interval_sec=300,
        )
        out = CollectedMatchOutcome(
            match_id=23649, lifecycle_status="COMPLETED_PENDING_DETAILS", is_live=False,
            match_status_text="Should not overwrite", source_name="test", source_priority=4, confidence=0.5,
        )
        with get_connection() as conn:
            res = apply_validated_outcome(conn, m, out)
            self.assertEqual(res["action"], "skipped_already_finalized")

    def test_dubai_gulf_regression_match_23645_and_bbl_2776_updated_in_db(self):
        with get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, lifecycle_status, is_live, winner_id, data_completeness FROM matches WHERE id IN (23645, 2776)"
                )
                rows = {int(r["id"]): r for r in cur.fetchall()}
        self.assertIn(23645, rows)
        self.assertEqual(rows[23645]["lifecycle_status"], "COMPLETED_PENDING_DETAILS")
        self.assertFalse(rows[23645]["is_live"])
        self.assertEqual(rows[23645]["winner_id"], 559)
        self.assertEqual(rows[23645]["data_completeness"], "PARTIAL")

        self.assertIn(2776, rows)
        self.assertEqual(rows[2776]["lifecycle_status"], "COMPLETED_PENDING_DETAILS")
        self.assertEqual(rows[2776]["winner_id"], 168)


if __name__ == "__main__":
    unittest.main(verbosity=2)
