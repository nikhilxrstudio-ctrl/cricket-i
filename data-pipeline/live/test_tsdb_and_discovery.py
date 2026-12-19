import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from providers.thesportsdb_client import clean_team_name, infer_format, map_tsdb_status


class TestTsdbAndDiscovery(unittest.TestCase):
    def test_1_infer_format_and_team_cleanup(self):
        self.assertEqual(infer_format("Australian Big Bash League", "Stars vs Heat"), "T20")
        self.assertEqual(infer_format("ICC Cricket World Cup", "India vs Australia"), "ODI")
        self.assertEqual(infer_format("The Ashes", "England vs Australia 1st Test"), "Test")
        self.assertEqual(clean_team_name("India Cricket"), "India")

    def test_2_status_mapping(self):
        self.assertEqual(map_tsdb_status("NS", "2026-12-20"), ("SCHEDULED", "SCHEDULED", False))
        self.assertEqual(map_tsdb_status("Match Finished", "2026-12-18"), ("Finished", "COMPLETED_PENDING_DETAILS", False))
        self.assertEqual(map_tsdb_status("Abandoned", "2026-12-18"), ("Abandoned", "ABANDONED", False))
        self.assertEqual(map_tsdb_status("In Play", "2026-12-19"), ("LIVE", "LIVE", True))


if __name__ == "__main__":
    unittest.main(verbosity=2)
