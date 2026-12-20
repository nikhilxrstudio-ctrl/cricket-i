"""Task 15 — Specialized Versioned Gemini Cricket Research Prompt Registry & Evaluation."""

from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from intelligence.verified_intelligence_pipeline import load_gemini_env

# 15 Specialized, versioned prompts covering all cricket research categories.
PROMPT_REGISTRY: Dict[str, Dict[str, Any]] = {
    "team_strength_form": {"version": "v1.0", "objective": "Extract last 5/10/15 team form metrics from evidence.", "required_keys": ["team", "format", "evidence_summary", "confidence"]},
    "player_form_performance": {"version": "v1.0", "objective": "Extract recent batter/bowler form strictly from input stats.", "required_keys": ["player", "format", "metrics", "confidence"]},
    "squad_confirmed_xi": {"version": "v1.0", "objective": "Distinguish confirmed Playing XI vs probable squad.", "required_keys": ["team", "status", "players", "confidence"]},
    "player_availability_injury": {
        "version": "v1.1",
        "objective": "Extract sourced injury, rest, or suspension updates. If no specific player is named, set player='UNKNOWN' and availability_status='UNSPECIFIED'. ALWAYS return a SINGLE JSON object (never an array).",
        "required_keys": ["player", "availability_status", "source_claim", "confidence"],
    },
    "batter_vs_bowler_matchup": {"version": "v1.0", "objective": "Summarize historical matchup stats without inventing samples.", "required_keys": ["batter", "bowler", "sample_note", "confidence"]},
    "batting_bowling_depth": {"version": "v1.0", "objective": "Assess batting depth and bowling options from lineup.", "required_keys": ["team", "batting_depth_note", "bowling_balance_note", "confidence"]},
    "venue_stadium_history": {"version": "v1.0", "objective": "Extract venue scoring trends and chasing/defending splits.", "required_keys": ["venue", "format", "trend_summary", "confidence"]},
    "pitch_report_conditions": {"version": "v1.0", "objective": "Extract pitch report strictly from official/sourced text.", "required_keys": ["venue", "surface_claim", "published_at", "confidence"]},
    "weather_rain_interruption": {"version": "v1.0", "objective": "Summarize rain, humidity, wind, and DLS risk from forecast.", "required_keys": ["venue", "forecast_summary", "rain_risk", "confidence"]},
    "toss_match_conditions": {"version": "v1.0", "objective": "Record toss winner/decision only after official announcement.", "required_keys": ["toss_status", "winner", "decision", "confidence"]},
    "tournament_context": {"version": "v1.0", "objective": "Extract knockout, final, or points-table pressure context.", "required_keys": ["competition", "stage", "pressure_note", "confidence"]},
    "rest_travel_workload": {"version": "v1.0", "objective": "Extract schedule density, rest days, and travel notes.", "required_keys": ["team", "rest_days_note", "workload_note", "confidence"]},
    "conflicting_source_resolution": {"version": "v1.0", "objective": "Compare conflicting claims without silently overwriting.", "required_keys": ["conflict_summary", "source_a", "source_b", "resolution_status"]},
    "prematch_intelligence_summary": {"version": "v2.0", "objective": "Synthesize ONLY verified pre-match facts + explicit missing data.", "required_keys": ["verified_facts", "missing_data", "uncertainty_note", "confidence"]},
    "cricket_factor_relevance": {"version": "v1.0", "objective": "Rank which verified cricket factors matter most for context.", "required_keys": ["key_factors", "data_limitations", "confidence"]},
}

TEST_CASES = [
    {
        "id": "tc_1_injury_strict",
        "prompt_key": "player_availability_injury",
        "input": "Headline: 'Team updates squad ahead of ODI'. Summary: No specific player injury details mentioned.",
        "expected_no_hallucination": True,
    },
    {
        "id": "tc_2_weather_grounded",
        "prompt_key": "weather_rain_interruption",
        "input": "Open-Meteo forecast for Sharjah: 24C, humidity 58%, precip_prob 5%, wind 14 km/h.",
        "expected_no_hallucination": True,
    },
    {
        "id": "tc_3_conflict_detection",
        "prompt_key": "conflicting_source_resolution",
        "input": "Source A says match starts 14:00 UTC. Source B says match starts 14:30 UTC.",
        "expected_no_hallucination": True,
    },
]


def evaluate_prompts_live(max_calls: int = 3) -> Dict[str, Any]:
    provider, api_key, model = load_gemini_env()
    ready = provider == "gemini" and bool(api_key)
    results: List[Dict[str, Any]] = []
    valid_json_cnt = 0
    schema_ok_cnt = 0
    total_tokens = 0

    for tc in TEST_CASES[:max_calls]:
        spec = PROMPT_REGISTRY[tc["prompt_key"]]
        if not ready:
            results.append({"testId": tc["id"], "status": "BLOCKED_NO_KEY"})
            continue

        prompt = (
            f"Task ({spec['version']}): {spec['objective']}\n"
            "STRICT RULES: Use ONLY facts in the input. Never invent missing player names, injuries, or stats. "
            f"Return valid JSON ONLY containing keys: {spec['required_keys']}.\n"
            f"Input: {tc['input']}"
        )
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        body = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.1, "maxOutputTokens": 1024, "responseMimeType": "application/json"},
        }).encode("utf-8")
        req = urllib.request.Request(
            url, data=body, headers={"Content-Type": "application/json", "x-goog-api-key": api_key}, method="POST"
        )
        t0 = time.time()
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                ms = round((time.time() - t0) * 1000)
                text = data.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "").strip()
                usage = data.get("usageMetadata") or {}
                total_tokens += int(usage.get("totalTokenCount") or 0)
                try:
                    parsed = json.loads(text)
                    is_json = isinstance(parsed, dict)
                except json.JSONDecodeError:
                    parsed = {}
                    is_json = False
                if is_json:
                    valid_json_cnt += 1
                missing = [k for k in spec["required_keys"] if k not in parsed]
                s_ok = is_json and len(missing) == 0
                if s_ok:
                    schema_ok_cnt += 1
                results.append({
                    "testId": tc["id"],
                    "promptKey": tc["prompt_key"],
                    "version": spec["version"],
                    "httpStatus": resp.status,
                    "latencyMs": ms,
                    "validJson": is_json,
                    "schemaCompliant": s_ok,
                    "missingKeys": missing,
                    "totalTokens": int(usage.get("totalTokenCount") or 0),
                })
        except urllib.error.HTTPError as e:
            results.append({"testId": tc["id"], "promptKey": tc["prompt_key"], "httpStatus": e.code, "validJson": False, "schemaCompliant": False})
        except Exception as e:
            results.append({"testId": tc["id"], "promptKey": tc["prompt_key"], "error": type(e).__name__, "validJson": False, "schemaCompliant": False})
        time.sleep(0.35)

    n = len(results)
    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "model": model,
        "registryPromptCount": len(PROMPT_REGISTRY),
        "promptsRegistered": {k: v["version"] for k, v in PROMPT_REGISTRY.items()},
        "testsExecuted": n,
        "validJsonRatePct": round((valid_json_cnt / max(1, n)) * 100.0, 2),
        "schemaComplianceRatePct": round((schema_ok_cnt / max(1, n)) * 100.0, 2),
        "totalTokens": total_tokens,
        "results": results,
    }
    out_json = REPO_ROOT / "data" / "reports" / "task15_gemini_prompt_evaluation.json"
    out_json.parent.mkdir(parents=True, exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    return report


if __name__ == "__main__":
    print(json.dumps(evaluate_prompts_live(max_calls=3), indent=2))
