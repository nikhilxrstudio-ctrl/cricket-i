"""Unit tests for GPT Cricket Intelligence layer (offline-safe, zero network calls)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from intelligence.gpt_intelligence import (
    GptConfig,
    GptIntelligenceClient,
    estimate_cost_usd,
    validate_structured_payload,
)


class TestGptIntelligence(unittest.TestCase):
    def test_disabled_by_flag_never_fabricates(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            cfg = GptConfig(
                api_key="",
                model="gpt-6.2-sol",
                reasoning_effort="medium",
                max_output_tokens=500,
                timeout_ms=5000,
                max_daily_budget_usd=1.0,
                feature_enabled=False,
                cache_path=Path(td) / "cache.json",
                ledger_path=Path(td) / "ledger.json",
            )
            client = GptIntelligenceClient(cfg)
            self.assertEqual(client.get_status()["mode"], "disabled_by_flag")
            res = client.analyze_structured(
                task_name="unit_test",
                prompt_version="v1",
                system_prompt="Return json",
                user_payload={"matchId": 1},
                schema_name="test_schema",
                required_keys={"verified_facts": list},
            )
            self.assertFalse(res["ok"])
            self.assertEqual(res["status"], "disabled_by_flag")
            self.assertIsNone(res["data"])

    def test_enabled_without_key_returns_disabled_no_key(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            cfg = GptConfig(
                api_key="",
                model="gpt-6.3-astra",
                reasoning_effort="low",
                max_output_tokens=500,
                timeout_ms=5000,
                max_daily_budget_usd=1.0,
                feature_enabled=True,
                cache_path=Path(td) / "cache.json",
                ledger_path=Path(td) / "ledger.json",
            )
            client = GptIntelligenceClient(cfg)
            self.assertEqual(client.get_status()["mode"], "disabled_no_key")
            res = client.analyze_structured(
                task_name="unit_test",
                prompt_version="v1",
                system_prompt="Return json",
                user_payload={"matchId": 2},
                schema_name="test_schema",
                required_keys={"verified_facts": list},
            )
            self.assertFalse(res["ok"])
            self.assertEqual(res["status"], "disabled_no_key")

    def test_budget_guard_blocks_before_http_call(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ledger_path = Path(td) / "ledger.json"
            cache_path = Path(td) / "cache.json"
            cfg = GptConfig(
                api_key="sk-test-fake-key-for-unit-test",
                model="gpt-6.2-sol",
                reasoning_effort="medium",
                max_output_tokens=500,
                timeout_ms=5000,
                max_daily_budget_usd=0.0,
                feature_enabled=True,
                cache_path=cache_path,
                ledger_path=ledger_path,
            )
            client = GptIntelligenceClient(cfg)
            with patch("urllib.request.urlopen") as mock_open:
                res = client.analyze_structured(
                    task_name="budget_test",
                    prompt_version="v1",
                    system_prompt="Return json",
                    user_payload={"matchId": 3},
                    schema_name="test_schema",
                    required_keys={"verified_facts": list},
                )
                mock_open.assert_not_called()
            self.assertFalse(res["ok"])
            self.assertEqual(res["status"], "budget_exceeded")

    def test_schema_validation_rejects_bad_types_and_bounds(self) -> None:
        ok, errs = validate_structured_payload(
            {"verified_facts": ["a"], "confidence": 0.8, "status": "verified"},
            required_keys={"verified_facts": list, "confidence": (int, float), "status": str},
            enum_fields={"status": ("verified", "unverified")},
            unit_interval_fields=("confidence",),
        )
        self.assertTrue(ok)
        self.assertEqual(errs, [])

        ok_bad, errs_bad = validate_structured_payload(
            {"verified_facts": "not-a-list", "confidence": True, "status": "guessed"},
            required_keys={"verified_facts": list, "confidence": (int, float), "status": str},
            enum_fields={"status": ("verified", "unverified")},
            unit_interval_fields=("confidence",),
        )
        self.assertFalse(ok_bad)
        self.assertGreaterEqual(len(errs_bad), 3)

    def test_mocked_live_call_caches_and_prevents_duplicate_request(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            cfg = GptConfig(
                api_key="sk-test-fake-key-for-unit-test",
                model="gpt-6.2-sol",
                reasoning_effort="medium",
                max_output_tokens=500,
                timeout_ms=5000,
                max_daily_budget_usd=2.0,
                feature_enabled=True,
                cache_path=Path(td) / "cache.json",
                ledger_path=Path(td) / "ledger.json",
            )
            client = GptIntelligenceClient(cfg)
            fake_payload = {
                "output_text": json.dumps({
                    "verified_facts": ["Team A played 10 matches"],
                    "hypotheses": ["Pitch moisture could help seamers"],
                    "confidence": 0.72,
                }),
                "usage": {"input_tokens": 1000, "output_tokens": 200},
            }
            mock_resp = MagicMock()
            mock_resp.read.return_value = json.dumps(fake_payload).encode("utf-8")
            mock_resp.__enter__.return_value = mock_resp
            mock_resp.__exit__.return_value = False

            with patch("urllib.request.urlopen", return_value=mock_resp) as mock_open:
                r1 = client.analyze_structured(
                    task_name="cache_test",
                    prompt_version="v1",
                    system_prompt="Return json",
                    user_payload={"matchId": 99},
                    schema_name="err_inv",
                    required_keys={"verified_facts": list, "hypotheses": list, "confidence": (int, float)},
                    unit_interval_fields=("confidence",),
                )
                r2 = client.analyze_structured(
                    task_name="cache_test",
                    prompt_version="v1",
                    system_prompt="Return json",
                    user_payload={"matchId": 99},
                    schema_name="err_inv",
                    required_keys={"verified_facts": list, "hypotheses": list, "confidence": (int, float)},
                    unit_interval_fields=("confidence",),
                )
                self.assertEqual(mock_open.call_count, 1)

            self.assertTrue(r1["ok"])
            self.assertEqual(r1["status"], "ok")
            self.assertTrue(r2["ok"])
            self.assertEqual(r2["status"], "cache_hit")
            self.assertEqual(estimate_cost_usd("gpt-6.2-sol", 1000, 200), 0.0045)


if __name__ == "__main__":
    unittest.main()
