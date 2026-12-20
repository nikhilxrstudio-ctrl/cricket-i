"""GPT-Assisted Prediction Error Investigation & Deterministic Audit.

Reads real stored v18 predictions & outcomes from PostgreSQL, flags the highest-confidence
incorrect predictions, and computes verifiable data-completeness checks.
If OPENAI_FEATURE_ENABLED=true and OPENAI_API_KEY is configured, calls GPT to propose
structured hypotheses (strictly separated from verifiedFacts). Otherwise runs cleanly in
offline mode without fabricating any GPT output.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from intelligence.gpt_intelligence import GptIntelligenceClient

OUTPUT_PATH = REPO_ROOT / "data" / "reports" / "task11_error_investigation.json"
PROMPT_VERSION = "err-inv-v1.0"
SYSTEM_PROMPT = (
    "You are a cricket ML error-analysis assistant. Analyze ONLY the supplied verified match JSON. "
    "NEVER invent players, injuries, weather, or scores not present in the JSON. "
    "Return a JSON object with keys: "
    "verified_facts (list of strings directly grounded in input), "
    "hypotheses (list of strings clearly labeled as unverified hypotheses), "
    "recommended_features (list of strings), "
    "confidence (float 0.0 to 1.0)."
)


def fetch_real_error_cases(limit: int = 20) -> Dict[str, Any]:
    with get_connection() as conn:
        cur = conn.cursor()
        # Check prediction_evaluations schema dynamically to stay accurate across migrations.
        cur.execute(
            """
            SELECT column_name FROM information_schema.columns
            WHERE table_name = 'prediction_evaluations'
            """
        )
        eval_cols = {r["column_name"] for r in cur.fetchall()}

        has_correct = "correct_outcome" in eval_cols
        cur.execute(
            """
            SELECT
                mp.id AS prediction_id,
                mp.match_id,
                mp.model_version,
                mp.predicted_team_id,
                mp.team_a_win_probability,
                mp.team_b_win_probability,
                mp.confidence_level,
                mp.generated_at,
                m.match_date,
                m.format,
                m.winner_id,
                m.team1_id,
                m.team2_id,
                t1.name AS team1_name,
                t2.name AS team2_name,
                tw.name AS actual_winner_name,
                v.name AS venue_name,
                (SELECT COUNT(*) FROM match_lineups ml WHERE ml.match_id = m.id) AS lineup_count,
                (SELECT COUNT(*) FROM match_weather mw WHERE mw.match_id = m.id) AS weather_count
            FROM match_predictions mp
            JOIN matches m ON m.id = mp.match_id
            JOIN teams t1 ON t1.id = m.team1_id
            JOIN teams t2 ON t2.id = m.team2_id
            LEFT JOIN teams tw ON tw.id = m.winner_id
            LEFT JOIN venues v ON v.id = m.venue_id
            WHERE mp.model_version = 'v18.0-elo-player-ml'
              AND m.winner_id IS NOT NULL
            ORDER BY ABS(COALESCE(mp.team_a_win_probability, 0.5) - 0.5) DESC, m.match_date DESC
            """
        )
        rows = cur.fetchall()

        total_resolved = len(rows)
        correct_count = 0
        incorrect_cases: List[Dict[str, Any]] = []
        for r in rows:
            p1 = float(r["team_a_win_probability"]) if r["team_a_win_probability"] is not None else 0.5
            p2 = float(r["team_b_win_probability"]) if r["team_b_win_probability"] is not None else (1.0 - p1)
            pred_id = r["predicted_team_id"]
            if pred_id is None:
                pred_id = r["team1_id"] if p1 >= p2 else r["team2_id"]
            is_correct = int(pred_id) == int(r["winner_id"])
            if is_correct:
                correct_count += 1
            else:
                pred_prob = p1 if int(pred_id) == int(r["team1_id"]) else p2
                incorrect_cases.append(
                    {
                        "predictionId": r["prediction_id"],
                        "matchId": r["match_id"],
                        "matchDate": str(r["match_date"]),
                        "format": r["format"],
                        "teams": f"{r['team1_name']} vs {r['team2_name']}",
                        "venue": r["venue_name"],
                        "predictedTeamId": pred_id,
                        "predictedProb": round(pred_prob, 4),
                        "actualWinner": r["actual_winner_name"],
                        "confidenceLabel": r["confidence_level"],
                        "verifiedDataGaps": {
                            "lineupsRecorded": int(r["lineup_count"]),
                            "weatherRecords": int(r["weather_count"]),
                        },
                    }
                )

    return {
        "hasEvaluationCorrectCol": has_correct,
        "resolvedV18Predictions": total_resolved,
        "correctV18Predictions": correct_count,
        "incorrectV18Predictions": len(incorrect_cases),
        "accuracyPct": round((correct_count / total_resolved) * 100.0, 2) if total_resolved else None,
        "topConfidentErrors": incorrect_cases[:limit],
    }


def run_error_investigation() -> Dict[str, Any]:
    client = GptIntelligenceClient()
    gpt_status = client.get_status()
    summary = fetch_real_error_cases(limit=15)

    gpt_analyses: List[Dict[str, Any]] = []
    if gpt_status["mode"] == "live":
        # Cap GPT calls strictly to top 3 confident errors for cost control.
        for case in summary["topConfidentErrors"][:3]:
            res = client.analyze_structured(
                task_name="error_investigation",
                prompt_version=PROMPT_VERSION,
                system_prompt=SYSTEM_PROMPT,
                user_payload=case,
                schema_name="error_investigation_v1",
                required_keys={
                    "verified_facts": list,
                    "hypotheses": list,
                    "recommended_features": list,
                    "confidence": (int, float),
                },
                unit_interval_fields=("confidence",),
            )
            gpt_analyses.append(
                {
                    "matchId": case["matchId"],
                    "status": res["status"],
                    "ok": res["ok"],
                    "model": res.get("model"),
                    "promptVersion": res.get("promptVersion"),
                    "result": res.get("data"),
                    "error": res.get("error"),
                }
            )

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersionAudited": "v18.0-elo-player-ml",
        "gptMode": gpt_status["mode"],
        "gptModel": gpt_status["model"],
        "gptReason": gpt_status["reason"],
        "resolvedSummary": summary,
        "gptAnalyses": gpt_analyses,
        "note": (
            "Verified facts come directly from PostgreSQL. "
            "No GPT hypotheses were fabricated when GPT is disabled or unconfigured."
        ),
    }
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, default=str)
    return report


if __name__ == "__main__":
    rep = run_error_investigation()
    print(json.dumps({
        "outputPath": str(OUTPUT_PATH),
        "gptMode": rep["gptMode"],
        "resolvedV18Predictions": rep["resolvedSummary"]["resolvedV18Predictions"],
        "incorrectV18Predictions": rep["resolvedSummary"]["incorrectV18Predictions"],
        "gptAnalysesCount": len(rep["gptAnalyses"]),
    }, indent=2))
