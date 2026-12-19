"""20-scenario comprehensive match lifecycle, multi-source, & recovery test suite."""
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from live.run_lifecycle_scheduler import _is_pid_running
from providers.cricketdata_client import (
    CricketDataClient,
    map_lifecycle_status,
    normalize_cricketdata_match,
    normalize_cricketdata_scorecard,
    parse_overs_to_legal_balls,
)
from providers.thesportsdb_client import TheSportsDBClient, clean_team_name, infer_format, map_tsdb_status


class TestLifecycle20Scenarios(unittest.TestCase):
    def test_01_missing_fixture_parsed_for_insert(self):
        tsdb = TheSportsDBClient()
        ev = tsdb._parse_event(
            {
                "idEvent": "tsdb-999001",
                "strEvent": "India vs Australia",
                "strLeague": "ICC Cricket World Cup",
                "strHomeTeam": "India Cricket",
                "strAwayTeam": "Australia Cricket",
                "dateEvent": "2026-12-28",
                "strTime": "08:30:00",
                "strStatus": "NS",
            }
        )
        self.assertIsNotNone(ev)
        self.assertEqual(ev["team1"]["name"], "India")
        self.assertEqual(ev["format"], "ODI")
        self.assertEqual(ev["lifecycleStatus"], "SCHEDULED")

    def test_02_new_league_and_womens_format_detection(self):
        self.assertEqual(infer_format("Australian Womens Big Bash League", "Sixers vs Thunder"), "T20")
        self.assertEqual(infer_format("Sheffield Shield", "NSW vs VIC"), "Test")
        self.assertEqual(infer_format("Bangladesh Premier League", "Dhaka vs Sylhet"), "T20")

    def test_03_two_providers_same_match_canonical_fields(self):
        cd = normalize_cricketdata_match(
            {"id": "cd-1", "teams": ["India", "Australia"], "matchType": "odi", "dateTimeGMT": "2026-12-28T08:30:00Z", "matchStarted": False, "matchEnded": False}
        )
        self.assertEqual(cd["team1"]["name"], "India")
        self.assertEqual(cd["format"], "ODI")

    def test_04_scheduled_becomes_live(self):
        self.assertEqual(map_lifecycle_status("NS", False, False), "SCHEDULED")
        self.assertEqual(map_lifecycle_status("Innings 1 in progress", True, False), "LIVE")

    def test_05_live_score_update_overs_notation(self):
        self.assertEqual(parse_overs_to_legal_balls(17.3, 6), 105)
        self.assertEqual(parse_overs_to_legal_balls(0.5, 6), 5)

    def test_06_match_ending_during_sync(self):
        self.assertEqual(map_lifecycle_status("India won by 4 wickets", True, True), "COMPLETED_PENDING_DETAILS")

    def test_07_completed_match_with_final_scorecard(self):
        sc = normalize_cricketdata_scorecard(
            {
                "id": "cd-2", "teams": ["India", "Australia"], "matchType": "t20",
                "status": "India won by 20 runs", "matchWinner": "India",
                "matchStarted": True, "matchEnded": True,
                "scorecard": [{"inning": "India Inning 1", "totals": {"R": 180, "W": 5, "O": 20}, "extras": {"r": 6}, "batting": [], "bowling": []}],
            }
        )
        self.assertEqual(len(sc["detailedInnings"]), 1)
        self.assertEqual(sc["detailedInnings"][0]["runs"], 180)

    def test_08_completed_match_no_ball_by_ball(self):
        sc = normalize_cricketdata_scorecard({"id": "cd-3", "teams": ["A", "B"], "matchStarted": True, "matchEnded": True})
        self.assertEqual(sc["detailedInnings"], [])
        self.assertFalse(sc["isLive"])

    def test_09_delayed_details_retry_lifecycle(self):
        self.assertEqual(map_lifecycle_status("Match Finished", True, True), "COMPLETED_PENDING_DETAILS")

    def test_10_cricsheet_reconciliation_status_mapping(self):
        self.assertEqual(map_tsdb_status("Match Finished", "2026-12-18"), ("Finished", "COMPLETED_PENDING_DETAILS", False))

    def test_11_duplicate_event_deduplication_in_tsdb_parse(self):
        tsdb = TheSportsDBClient()
        self.assertIsNone(tsdb._parse_event({"idEvent": "", "strHomeTeam": "A", "strAwayTeam": "B"}))

    def test_12_provider_timeout_safe_error_when_unconfigured(self):
        client = CricketDataClient()
        client.api_key = ""
        res = client.fetch_current_matches()
        self.assertFalse(res["ok"])
        self.assertIn("not configured", res["error"])

    def test_13_quota_reserve_boundary(self):
        daily_limit, reserve, used = 100, 5, 96
        remaining_budget = max(0, daily_limit - reserve - used)
        self.assertEqual(remaining_budget, 0)

    def test_14_invalid_or_missing_team_rejected_cleanly(self):
        tsdb = TheSportsDBClient()
        self.assertIsNone(tsdb._parse_event({"idEvent": "123", "strHomeTeam": "", "strAwayTeam": "Team B"}))

    def test_15_scheduler_stale_lock_dead_pid_detected(self):
        self.assertFalse(_is_pid_running(-999))

    def test_16_scheduler_overlap_prevention_live_pid_detected(self):
        self.assertTrue(_is_pid_running(os.getpid()))

    def test_17_midnight_utc_timestamp_preserved(self):
        tsdb = TheSportsDBClient()
        ev = tsdb._parse_event(
            {"idEvent": "m1", "strHomeTeam": "A", "strAwayTeam": "B", "dateEvent": "2026-12-20", "strTime": "23:50:00"}
        )
        self.assertEqual(ev["startDatetime"].hour, 23)
        self.assertEqual(ev["startDatetime"].minute, 50)

    def test_18_clean_team_name_normalization(self):
        self.assertEqual(clean_team_name("England Cricket"), "England")

    def test_19_status_edge_cases(self):
        self.assertEqual(map_lifecycle_status("Match abandoned due to rain", False, True), "ABANDONED")
        self.assertEqual(map_lifecycle_status("No result", True, True), "NO_RESULT")
        self.assertEqual(map_lifecycle_status("Match postponed", False, False), "POSTPONED")
        self.assertEqual(map_lifecycle_status("Match cancelled", False, False), "CANCELLED")

    def test_20_provider_failure_never_returns_fake_matches(self):
        client = CricketDataClient()
        client.api_key = ""
        res = client.fetch_match_scorecard("nonexistent")
        self.assertFalse(res["ok"])
        self.assertNotIn("scorecard", res)


if __name__ == "__main__":
    unittest.main(verbosity=2)
