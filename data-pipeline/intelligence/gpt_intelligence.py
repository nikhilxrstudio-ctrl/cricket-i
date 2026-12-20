"""Configurable, cost-controlled OpenAI GPT Cricket Intelligence Layer.

Design guarantees:
- Never modifies or replaces v18.0-elo-player-ml or live-t20-chase-v1 probabilities.
- Never fabricates OpenAI API responses when OPENAI_API_KEY is missing or disabled.
- Enforces file-backed caching (SHA-256 request key) to avoid duplicate paid calls.
- Enforces daily USD budget guard persisted in data/reports/gpt_usage_ledger.json.
- Validates structured JSON payloads strictly against required schemas.
- Keeps verified facts strictly separated from hypotheses and model speculation.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CACHE_PATH = REPO_ROOT / "data" / "cache" / "gpt_intelligence_cache.json"
DEFAULT_LEDGER_PATH = REPO_ROOT / "data" / "reports" / "gpt_usage_ledger.json"

# Conservative per-1M-token USD pricing estimates for budget guard accounting only.
# Actual billing is determined by OpenAI.
MODEL_PRICING_PER_1M: Dict[str, Dict[str, float]] = {
    "gpt-6.3-astra": {"input": 5.00, "output": 20.00},
    "gpt-6.2-sol": {"input": 2.50, "output": 10.00},
    "gpt-6-luna": {"input": 0.40, "output": 1.60},
}
DEFAULT_PRICING = {"input": 2.50, "output": 10.00}

SUPPORTED_MODELS = ("gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna")


@dataclass(frozen=True)
class GptConfig:
    api_key: str
    model: str
    reasoning_effort: str
    max_output_tokens: int
    timeout_ms: int
    max_daily_budget_usd: float
    feature_enabled: bool
    api_url: str = "https://api.openai.com/v1/responses"
    cache_path: Path = DEFAULT_CACHE_PATH
    ledger_path: Path = DEFAULT_LEDGER_PATH

    @property
    def key_configured(self) -> bool:
        return bool(self.api_key and self.api_key.strip())

    @property
    def mode(self) -> str:
        if not self.feature_enabled:
            return "disabled_by_flag"
        if not self.key_configured:
            return "disabled_no_key"
        return "live"

    @classmethod
    def from_env(
        cls,
        *,
        cache_path: Optional[Path] = None,
        ledger_path: Optional[Path] = None,
    ) -> "GptConfig":
        raw_enabled = os.environ.get("OPENAI_FEATURE_ENABLED", "false").strip().lower()
        feature_enabled = raw_enabled in ("1", "true", "yes", "on")
        model = os.environ.get("OPENAI_MODEL", "gpt-6.2-sol").strip() or "gpt-6.2-sol"
        effort = os.environ.get("OPENAI_REASONING_EFFORT", "medium").strip().lower() or "medium"
        if effort not in ("low", "medium", "high"):
            effort = "medium"
        max_tokens = _safe_int(os.environ.get("OPENAI_MAX_OUTPUT_TOKENS"), 1200, min_v=64, max_v=16000)
        timeout_ms = _safe_int(os.environ.get("OPENAI_TIMEOUT_MS"), 15000, min_v=1000, max_v=120000)
        max_budget = _safe_float(os.environ.get("OPENAI_MAX_DAILY_BUDGET"), 2.0, min_v=0.0, max_v=1000.0)
        api_url = os.environ.get("OPENAI_RESPONSES_API_URL", "https://api.openai.com/v1/responses").strip()
        return cls(
            api_key=os.environ.get("OPENAI_API_KEY", "").strip(),
            model=model,
            reasoning_effort=effort,
            max_output_tokens=max_tokens,
            timeout_ms=timeout_ms,
            max_daily_budget_usd=max_budget,
            feature_enabled=feature_enabled,
            api_url=api_url,
            cache_path=cache_path or DEFAULT_CACHE_PATH,
            ledger_path=ledger_path or DEFAULT_LEDGER_PATH,
        )


def _safe_int(val: Optional[str], default: int, *, min_v: int, max_v: int) -> int:
    try:
        parsed = int(str(val).strip()) if val is not None else default
    except (TypeError, ValueError):
        return default
    return max(min_v, min(max_v, parsed))


def _safe_float(val: Optional[str], default: float, *, min_v: float, max_v: float) -> float:
    try:
        parsed = float(str(val).strip()) if val is not None else default
    except (TypeError, ValueError):
        return default
    return max(min_v, min(max_v, parsed))


def estimate_cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    pricing = MODEL_PRICING_PER_1M.get(model, DEFAULT_PRICING)
    cost = (max(0, input_tokens) * pricing["input"] + max(0, output_tokens) * pricing["output"]) / 1_000_000.0
    return round(cost, 6)


def compute_request_key(
    *,
    task_name: str,
    prompt_version: str,
    model: str,
    reasoning_effort: str,
    system_prompt: str,
    user_payload: Dict[str, Any],
    schema_name: str,
) -> str:
    canonical = json.dumps(
        {
            "task": task_name,
            "promptVersion": prompt_version,
            "model": model,
            "reasoningEffort": reasoning_effort,
            "systemPrompt": system_prompt,
            "userPayload": user_payload,
            "schemaName": schema_name,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _today_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _load_json_file(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return default


def _save_json_file(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    tmp_path.replace(path)


def validate_structured_payload(
    payload: Any,
    *,
    required_keys: Dict[str, type | tuple[type, ...]],
    enum_fields: Optional[Dict[str, tuple[str, ...]]] = None,
    unit_interval_fields: Optional[tuple[str, ...]] = None,
) -> tuple[bool, List[str]]:
    """Strictly validate a parsed JSON dict returned by GPT before persisting."""
    errors: List[str] = []
    if not isinstance(payload, dict):
        return False, ["Payload must be a JSON object"]

    for key, expected_type in required_keys.items():
        if key not in payload:
            errors.append(f"Missing required field: {key}")
            continue
        val = payload[key]
        # bool is a subclass of int in Python; prevent booleans passing numeric checks.
        if expected_type in (int, float, (int, float)) and isinstance(val, bool):
            errors.append(f"Field '{key}' must be numeric, not bool")
        elif not isinstance(val, expected_type):
            errors.append(f"Field '{key}' has wrong type: expected {expected_type}, got {type(val).__name__}")

    if enum_fields:
        for key, allowed in enum_fields.items():
            if key in payload and payload[key] not in allowed:
                errors.append(f"Field '{key}' value '{payload[key]}' not in allowed {allowed}")

    if unit_interval_fields:
        for key in unit_interval_fields:
            if key in payload:
                val = payload[key]
                if isinstance(val, bool) or not isinstance(val, (int, float)) or not (0.0 <= float(val) <= 1.0):
                    errors.append(f"Field '{key}' must be a float in [0.0, 1.0]")

    return len(errors) == 0, errors


class GptIntelligenceClient:
    """Feature-flagged OpenAI Responses API client with cache, budget guard, and schema checks."""

    def __init__(self, config: Optional[GptConfig] = None) -> None:
        self.config = config or GptConfig.from_env()

    def _read_ledger(self) -> Dict[str, Any]:
        return _load_json_file(
            self.config.ledger_path,
            {"schemaVersion": "1.0", "days": {}, "totalCalls": 0, "totalEstimatedUsd": 0.0},
        )

    def _today_stats(self, ledger: Dict[str, Any]) -> Dict[str, Any]:
        day = _today_utc()
        return ledger.setdefault(
            "days", {}
        ).setdefault(
            day,
            {
                "calls": 0,
                "cacheHits": 0,
                "errors": 0,
                "inputTokens": 0,
                "outputTokens": 0,
                "estimatedUsd": 0.0,
                "byTask": {},
            },
        )

    def get_status(self) -> Dict[str, Any]:
        ledger = self._read_ledger()
        today = self._today_stats(ledger)
        mode = self.config.mode
        if mode == "disabled_by_flag":
            reason = "OPENAI_FEATURE_ENABLED is false (feature-flagged off). Existing ML models run normally."
        elif mode == "disabled_no_key":
            reason = "OPENAI_API_KEY is not configured. Existing ML models run normally; no OpenAI calls made."
        else:
            reason = f"OpenAI Responses API enabled with model {self.config.model}."

        return {
            "provider": "openai-responses-api",
            "mode": mode,
            "featureEnabled": self.config.feature_enabled,
            "apiKeyConfigured": self.config.key_configured,
            "model": self.config.model,
            "supportedModels": list(SUPPORTED_MODELS),
            "reasoningEffort": self.config.reasoning_effort,
            "maxOutputTokens": self.config.max_output_tokens,
            "timeoutMs": self.config.timeout_ms,
            "maxDailyBudgetUsd": self.config.max_daily_budget_usd,
            "todayUtc": _today_utc(),
            "todayUsage": {
                "calls": today["calls"],
                "cacheHits": today["cacheHits"],
                "errors": today["errors"],
                "inputTokens": today["inputTokens"],
                "outputTokens": today["outputTokens"],
                "estimatedUsd": round(float(today["estimatedUsd"]), 6),
                "budgetRemainingUsd": round(max(0.0, self.config.max_daily_budget_usd - float(today["estimatedUsd"])), 6),
            },
            "reason": reason,
            "probabilityAuthority": "ml-models-only (v18.0-elo-player-ml & live-t20-chase-v1)",
        }

    def analyze_structured(
        self,
        *,
        task_name: str,
        prompt_version: str,
        system_prompt: str,
        user_payload: Dict[str, Any],
        schema_name: str,
        required_keys: Dict[str, type | tuple[type, ...]],
        enum_fields: Optional[Dict[str, tuple[str, ...]]] = None,
        unit_interval_fields: Optional[tuple[str, ...]] = None,
        max_retries: int = 2,
    ) -> Dict[str, Any]:
        """Run a cached, budget-guarded, schema-validated structured GPT analysis.

        Never fabricates output when disabled or unconfigured.
        """
        req_key = compute_request_key(
            task_name=task_name,
            prompt_version=prompt_version,
            model=self.config.model,
            reasoning_effort=self.config.reasoning_effort,
            system_prompt=system_prompt,
            user_payload=user_payload,
            schema_name=schema_name,
        )

        # 1. Check cache first (even if offline, cached verified results can be replayed with provenance).
        cache = _load_json_file(self.config.cache_path, {})
        if req_key in cache:
            entry = cache[req_key]
            ledger = self._read_ledger()
            today = self._today_stats(ledger)
            today["cacheHits"] += 1
            _save_json_file(self.config.ledger_path, ledger)
            return {
                "ok": True,
                "status": "cache_hit",
                "cacheKey": req_key,
                "model": entry.get("model"),
                "promptVersion": entry.get("promptVersion"),
                "generatedAt": entry.get("generatedAt"),
                "data": entry.get("data"),
                "usage": entry.get("usage"),
            }

        # 2. Honest offline/disabled gate.
        if self.config.mode != "live":
            return {
                "ok": False,
                "status": self.config.mode,
                "cacheKey": req_key,
                "model": self.config.model,
                "promptVersion": prompt_version,
                "error": (
                    "OPENAI_FEATURE_ENABLED is false"
                    if self.config.mode == "disabled_by_flag"
                    else "OPENAI_API_KEY is missing"
                ),
                "data": None,
            }

        # 3. Budget guard check before issuing request.
        ledger = self._read_ledger()
        today = self._today_stats(ledger)
        if float(today["estimatedUsd"]) >= self.config.max_daily_budget_usd:
            return {
                "ok": False,
                "status": "budget_exceeded",
                "cacheKey": req_key,
                "model": self.config.model,
                "promptVersion": prompt_version,
                "error": (
                    f"Daily GPT budget reached: ${today['estimatedUsd']:.4f} "
                    f">= ${self.config.max_daily_budget_usd:.4f}"
                ),
                "data": None,
            }

        # 4. Call OpenAI Responses API with exponential backoff retry.
        body = {
            "model": self.config.model,
            "reasoning": {"effort": self.config.reasoning_effort},
            "max_output_tokens": self.config.max_output_tokens,
            "input": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
            ],
            "text": {"format": {"type": "json_object"}},
        }
        raw_bytes = json.dumps(body).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.config.api_key}",
        }
        timeout_s = max(1.0, self.config.timeout_ms / 1000.0)

        last_error = "Unknown error"
        response_json: Optional[Dict[str, Any]] = None
        for attempt in range(max_retries + 1):
            req = urllib.request.Request(self.config.api_url, data=raw_bytes, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                    response_json = json.loads(resp.read().decode("utf-8"))
                    break
            except urllib.error.HTTPError as exc:
                last_error = f"HTTP {exc.code}"
                if exc.code in (429, 500, 502, 503, 504) and attempt < max_retries:
                    time.sleep(0.5 * (2 ** attempt))
                    continue
                break
            except Exception as exc:
                last_error = f"{type(exc).__name__}: {exc}"
                if attempt < max_retries:
                    time.sleep(0.5 * (2 ** attempt))
                    continue
                break

        if response_json is None:
            today["errors"] += 1
            _save_json_file(self.config.ledger_path, ledger)
            return {
                "ok": False,
                "status": "api_error",
                "cacheKey": req_key,
                "model": self.config.model,
                "promptVersion": prompt_version,
                "error": last_error,
                "data": None,
            }

        # 5. Extract text output and token usage.
        output_text = _extract_responses_text(response_json)
        usage_raw = response_json.get("usage") or {}
        in_tokens = int(usage_raw.get("input_tokens") or 0)
        out_tokens = int(usage_raw.get("output_tokens") or 0)
        est_cost = estimate_cost_usd(self.config.model, in_tokens, out_tokens)

        today["calls"] += 1
        today["inputTokens"] += in_tokens
        today["outputTokens"] += out_tokens
        today["estimatedUsd"] = round(float(today["estimatedUsd"]) + est_cost, 6)
        task_bucket = today["byTask"].setdefault(task_name, {"calls": 0, "estimatedUsd": 0.0})
        task_bucket["calls"] += 1
        task_bucket["estimatedUsd"] = round(float(task_bucket["estimatedUsd"]) + est_cost, 6)
        ledger["totalCalls"] = int(ledger.get("totalCalls", 0)) + 1
        ledger["totalEstimatedUsd"] = round(float(ledger.get("totalEstimatedUsd", 0.0)) + est_cost, 6)
        _save_json_file(self.config.ledger_path, ledger)

        # 6. Parse & strictly validate JSON output.
        try:
            parsed = json.loads(output_text)
        except (TypeError, json.JSONDecodeError) as exc:
            today["errors"] += 1
            _save_json_file(self.config.ledger_path, ledger)
            return {
                "ok": False,
                "status": "invalid_json",
                "cacheKey": req_key,
                "model": self.config.model,
                "promptVersion": prompt_version,
                "error": f"Failed to parse model JSON: {exc}",
                "usage": {"inputTokens": in_tokens, "outputTokens": out_tokens, "estimatedUsd": est_cost},
                "data": None,
            }

        valid, errors = validate_structured_payload(
            parsed,
            required_keys=required_keys,
            enum_fields=enum_fields,
            unit_interval_fields=unit_interval_fields,
        )
        if not valid:
            today["errors"] += 1
            _save_json_file(self.config.ledger_path, ledger)
            return {
                "ok": False,
                "status": "schema_validation_failed",
                "cacheKey": req_key,
                "model": self.config.model,
                "promptVersion": prompt_version,
                "error": "; ".join(errors),
                "usage": {"inputTokens": in_tokens, "outputTokens": out_tokens, "estimatedUsd": est_cost},
                "data": None,
            }

        generated_at = datetime.now(timezone.utc).isoformat()
        usage_summary = {"inputTokens": in_tokens, "outputTokens": out_tokens, "estimatedUsd": est_cost}
        cache[req_key] = {
            "model": self.config.model,
            "promptVersion": prompt_version,
            "schemaName": schema_name,
            "generatedAt": generated_at,
            "usage": usage_summary,
            "data": parsed,
        }
        _save_json_file(self.config.cache_path, cache)

        return {
            "ok": True,
            "status": "ok",
            "cacheKey": req_key,
            "model": self.config.model,
            "promptVersion": prompt_version,
            "generatedAt": generated_at,
            "usage": usage_summary,
            "data": parsed,
        }


def _extract_responses_text(response_json: Dict[str, Any]) -> str:
    if isinstance(response_json.get("output_text"), str):
        return response_json["output_text"]
    output = response_json.get("output")
    if isinstance(output, list):
        chunks: List[str] = []
        for item in output:
            if not isinstance(item, dict):
                continue
            for content in item.get("content") or []:
                if isinstance(content, dict) and isinstance(content.get("text"), str):
                    chunks.append(content["text"])
        return "".join(chunks)
    return ""


if __name__ == "__main__":
    print(json.dumps(GptIntelligenceClient().get_status(), indent=2))
