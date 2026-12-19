import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from providers.cricketdata_client import (
    map_lifecycle_status,
    normalize_cricketdata_match,
    normalize_cricketdata_scorecard,
    parse_overs_to_legal_balls,
)


class TestLifecycleE2E(unittest.TestCase):
    def test_1_lifecycle_state_machine_mapping(self):
        self.assertEqual(map_lifecycle_status("Match starts at 14:00 GMT", False, False), "SCHEDULED")
        self.assertEqual(map_lifecycle_status("India elected to bat", False, False), "TOSS_COMPLETED")
        self.assertEqual(map_lifecycle_status("India need 45 runs in 30 balls", True, False), "LIVE")
        self.assertEqual(map_lifecycle_status("Innings Break", True, False), "INNINGS_BREAK")
        self.assertEqual(map_lifecycle_status("India won by 6 wickets", True, True), "COMPLETED_PENDING_DETAILS")
        self.assertEqual(map_lifecycle_status("Match abandoned due to rain", False, True), "ABANDONED")
        self.assertEqual(map_lifecycle_status("No result", True, True), "NO_RESULT")
        self.assertEqual(map_lifecycle_status("Match postponed", False, False), "POSTPONED")

    def test_2_normalize_live_match_and_overs(self):
        raw = {
            "id": "fixture-test-001",
            "name": "India vs Australia, 1st T20I",
            "matchType": "t20",
            "status": "India need 24 runs in 15 balls",
            "venue": "Wankhede Stadium, Mumbai",
            "dateTimeGMT": "2026-12-18T14:00:00Z",
            "teams": ["India", "Australia"],
            "matchStarted": True,
            "matchEnded": False,
            "score": [
                {"inning": "Australia Inning 1", "r": 179, "w": 6, "o": 20},
                {"inning": "India Inning 1", "r": 156, "w": 4, "o": 17.3},
            ],
        }
        norm = normalize_cricketdata_match(raw)
        self.assertEqual(norm["externalMatchId"], "fixture-test-001")
        self.assertEqual(norm["format"], "T20")
        self.assertTrue(norm["isLive"])
        self.assertEqual(norm["lifecycleStatus"], "LIVE")
        self.assertEqual(norm["innings"][1]["legalBalls"], 105)
        self.assertEqual(parse_overs_to_legal_balls(17.3, 6), 105)

    def test_3_normalize_completed_scorecard(self):
        raw = {
            "id": "fixture-test-002",
            "name": "India vs Australia, Final",
            "matchType": "odi",
            "status": "India won by 5 wickets",
            "matchWinner": "India",
            "teams": ["India", "Australia"],
            "matchStarted": True,
            "matchEnded": True,
            "score": [{"inning": "Australia Inning 1", "r": 250, "w": 10, "o": 48.2}],
            "scorecard": [
                {
                    "inning": "Australia Inning 1",
                    "totals": {"R": 250, "W": 10, "O": 48.2},
                    "extras": {"r": 12},
                    "batting": [
                        {
                            "batsman": {"id": "p1", "name": "Batter One"},
                            "r": 85,
                            "b": 92,
                            "4s": 8,
                            "6s": 1,
                            "sr": 92.39,
                            "dismissal": "caught",
                            "dismissal-text": "c Keeper b Bowler",
                        }
                    ],
                    "bowling": [
                        {
                            "bowler": {"id": "p2", "name": "Bowler One"},
                            "o": 10,
                            "m": 1,
                            "r": 44,
                            "w": 3,
                            "eco": 4.4,
                            "wd": 2,
                            "nb": 0,
                        }
                    ],
                }
            ],
        }
        sc = normalize_cricketdata_scorecard(raw)
        self.assertFalse(sc["isLive"])
        self.assertEqual(sc["lifecycleStatus"], "COMPLETED_PENDING_DETAILS")
        self.assertEqual(sc["matchWinner"], "India")
        self.assertEqual(len(sc["detailedInnings"]), 1)
        self.assertEqual(sc["detailedInnings"][0]["batting"][0]["runs"], 85)
        self.assertEqual(sc["detailedInnings"][0]["bowling"][0]["wickets"], 3)
        self.assertEqual(sc["detailedInnings"][0]["bowling"][0]["ballsBowled"], 60)


if __name__ == "__main__":
    unittest.main(verbosity=2)
