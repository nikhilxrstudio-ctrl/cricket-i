"""Task 13 — Unit & DB Integration Tests for Verified Cricket Intelligence Persistence."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from intelligence.verified_intelligence_pipeline import (
    ALLOWED_STATUSES,
    insert_raw_evidence,
    upsert_verified_fact_with_conflict_check,
)


class TestVerifiedIntelligenceStore(unittest.TestCase):
    def test_allowed_statuses_complete(self) -> None:
        self.assertEqual(
            set(ALLOWED_STATUSES),
            {"PENDING_REVIEW", "VERIFIED", "REJECTED", "CONFLICTED", "EXPIRED"},
        )

    def test_dedup_and_conflict_preservation_in_rolled_back_tx(self) -> None:
        # Uses a real local PostgreSQL transaction and ROLLBACK so no test rows remain.
        with get_connection() as conn:
            cur = conn.cursor()
            try:
                eid1, created1 = insert_raw_evidence(
                    cur,
                    source_name="UNIT_TEST_SRC",
                    source_url="https://example.invalid/unit-test",
                    source_type="TEST",
                    source_licence="UNIT_TEST",
                    entity_type="match",
                    entity_id=999999,
                    raw_content="Unit test cricket evidence payload",
                    raw_payload_json={"unitTest": True},
                    published_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                )
                eid2, created2 = insert_raw_evidence(
                    cur,
                    source_name="UNIT_TEST_SRC",
                    source_url="https://example.invalid/unit-test",
                    source_type="TEST",
                    source_licence="UNIT_TEST",
                    entity_type="match",
                    entity_id=999999,
                    raw_content="Unit test cricket evidence payload",
                    raw_payload_json={"unitTest": True},
                    published_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                )
                self.assertTrue(created1)
                self.assertFalse(created2)
                self.assertEqual(eid1, eid2)

                # First fact insert
                fid1, act1 = upsert_verified_fact_with_conflict_check(
                    cur,
                    raw_evidence_id=eid1,
                    fact_key="unit_test_toss",
                    entity_type="match",
                    entity_id=999999,
                    fact_category="GENERAL_NEWS",
                    fact_value_json={"winner": "Team A"},
                    verification_status="PENDING_REVIEW",
                    verification_level="SINGLE_SOURCE",
                    verification_method="unit_test",
                    confidence_score=0.8,
                    source_refs_json=["UNIT_TEST_SRC"],
                    first_published_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                    point_in_time_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                    point_in_time_verified=True,
                )
                self.assertEqual(act1, "FACT_CREATED")

                # Identical duplicate fact -> skipped
                fid_dup, act_dup = upsert_verified_fact_with_conflict_check(
                    cur,
                    raw_evidence_id=eid1,
                    fact_key="unit_test_toss",
                    entity_type="match",
                    entity_id=999999,
                    fact_category="GENERAL_NEWS",
                    fact_value_json={"winner": "Team A"},
                    verification_status="PENDING_REVIEW",
                    verification_level="SINGLE_SOURCE",
                    verification_method="unit_test",
                    confidence_score=0.8,
                    source_refs_json=["UNIT_TEST_SRC"],
                    first_published_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                    point_in_time_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                    point_in_time_verified=True,
                )
                self.assertEqual(act_dup, "DUPLICATE_SKIPPED")
                self.assertEqual(fid1, fid_dup)

                # Conflicting value -> preserved & marked CONFLICTED
                fid_conf, act_conf = upsert_verified_fact_with_conflict_check(
                    cur,
                    raw_evidence_id=eid1,
                    fact_key="unit_test_toss",
                    entity_type="match",
                    entity_id=999999,
                    fact_category="GENERAL_NEWS",
                    fact_value_json={"winner": "Team B"},
                    verification_status="PENDING_REVIEW",
                    verification_level="SINGLE_SOURCE",
                    verification_method="unit_test",
                    confidence_score=0.7,
                    source_refs_json=["UNIT_TEST_SRC_2"],
                    first_published_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                    point_in_time_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
                    point_in_time_verified=True,
                )
                self.assertEqual(act_conf, "FACT_CONFLICT_RECORDED")
                self.assertNotEqual(fid1, fid_conf)
                cur.execute(
                    "SELECT verification_status FROM ai_verified_facts WHERE id = %s",
                    (fid_conf,),
                )
                self.assertEqual(cur.fetchone()["verification_status"], "CONFLICTED")
            finally:
                conn.rollback()


if __name__ == "__main__":
    unittest.main()
