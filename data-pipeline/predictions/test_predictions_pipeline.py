import unittest
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from predictions.feature_engineering import FEATURE_COLUMNS_PRE_TOSS, build_leakage_free_dataset


class TestPredictionLeakageAndFeatures(unittest.TestCase):
    def test_1_zero_future_leakage(self):
        base_matches = [
            {
                "id": 1, "match_date": date(2025, 1, 1), "format": "T20", "venue_id": 10,
                "team1_id": 1, "team2_id": 2, "toss_winner_id": 1, "toss_decision": "bat",
                "winner_id": 1, "result_type": "win",
                "inn1_runs": 180, "inn1_bat_team_id": 1, "inn2_runs": 160, "inn2_bat_team_id": 2,
            },
            {
                "id": 2, "match_date": date(2025, 1, 5), "format": "T20", "venue_id": 10,
                "team1_id": 1, "team2_id": 2, "toss_winner_id": 2, "toss_decision": "field",
                "winner_id": 2, "result_type": "win",
                "inn1_runs": 140, "inn1_bat_team_id": 1, "inn2_runs": 142, "inn2_bat_team_id": 2,
            },
        ]
        # Mutate match 2's outcome and innings score; match 2's INPUT features MUST NOT change!
        mutated = [dict(base_matches[0]), dict(base_matches[1])]
        mutated[1]["winner_id"] = 1
        mutated[1]["inn1_runs"] = 250

        df1 = build_leakage_free_dataset(base_matches)
        df2 = build_leakage_free_dataset(mutated)
        for col in FEATURE_COLUMNS_PRE_TOSS:
            self.assertEqual(df1.iloc[1][col], df2.iloc[1][col], f"Leakage detected in {col}!")

    def test_2_format_separation_never_mixes_t20_and_odi(self):
        matches = [
            {
                "id": 1, "match_date": date(2025, 1, 1), "format": "T20", "venue_id": 10,
                "team1_id": 1, "team2_id": 2, "toss_winner_id": 1, "toss_decision": "bat",
                "winner_id": 1, "result_type": "win",
                "inn1_runs": 190, "inn1_bat_team_id": 1, "inn2_runs": 170, "inn2_bat_team_id": 2,
            },
            {
                "id": 2, "match_date": date(2025, 1, 3), "format": "ODI", "venue_id": 10,
                "team1_id": 1, "team2_id": 2, "toss_winner_id": 1, "toss_decision": "bat",
                "winner_id": 2, "result_type": "win",
                "inn1_runs": 280, "inn1_bat_team_id": 1, "inn2_runs": 284, "inn2_bat_team_id": 2,
            },
        ]
        df = build_leakage_free_dataset(matches)
        # Match 2 is ODI, so T20 prior history must NOT be counted as ODI recent_matches
        self.assertEqual(df.iloc[1]["t1_recent_matches"], 0)
        self.assertEqual(df.iloc[1]["is_odi"], 1)
        self.assertEqual(df.iloc[1]["is_t20"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
