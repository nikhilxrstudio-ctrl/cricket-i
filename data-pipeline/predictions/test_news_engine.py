import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from predictions.match_news_engine import classify_news_for_match, is_similar_headline


class TestMatchNewsEngine(unittest.TestCase):
    def test_1_headline_deduplication(self):
        self.assertTrue(
            is_similar_headline(
                "India name playing XI for Pakistan clash in Mumbai",
                "India name playing XI for Pakistan clash at Mumbai",
            )
        )
        self.assertFalse(
            is_similar_headline(
                "India name playing XI for Pakistan clash",
                "England tour of South Africa schedule announced",
            )
        )

    def test_2_relevance_and_impact_classification(self):
        rel, impact, inc, excl = classify_news_for_match(
            "India playing XI confirmed ahead of Pakistan clash",
            "Bumrah fit and selected",
            "India",
            "Pakistan",
            "Champions Trophy",
            "Dubai",
        )
        self.assertEqual(rel, "DIRECT_MATCH")
        self.assertEqual(impact, "CRITICAL")
        self.assertTrue(inc)
        self.assertIsNone(excl)

        rel2, _, inc2, excl2 = classify_news_for_match(
            "County Championship signs new sponsor",
            "Domestic deal announced",
            "India",
            "Pakistan",
            "Champions Trophy",
            "Dubai",
        )
        self.assertEqual(rel2, "GENERAL_CRICKET")
        self.assertFalse(inc2)
        self.assertIsNotNone(excl2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
