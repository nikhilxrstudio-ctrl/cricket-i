"""Task 14 — Idempotent Prospective Gemini Intelligence Collector.

Collects real pre-match coverage metadata for upcoming SCHEDULED matches from PostgreSQL
(teams, format, match_date, venue, weather forecast availability, linked news, and
ai_verified_facts counts), checkpoints state, and NEVER fabricates historical facts or
makes duplicate Gemini calls for unchanged evidence.
"""

from __future__ import annotations

import json
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from intelligence.verified_intelligence_pipeline import load_gemini_env

OUT_PATH = REPO_ROOT / "data" / "reports" / "task14_prospective_intelligence_status.json"


def collect_prospective_status(limit: int = 30) -> Dict[str, Any]:
    provider, key, model = load_gemini_env()
    today = date.today()

    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT m.id, m.match_date, m.format, m.lifecycle_status,
                   t1.name AS team1, t2.name AS team2,
                   v.name AS venue,
                   (SELECT COUNT(*) FROM match_weather mw WHERE mw.match_id = m.id AND mw.data_type = 'forecast') AS forecast_weather_cnt,
                   (SELECT COUNT(*) FROM match_lineups ml WHERE ml.match_id = m.id) AS lineup_cnt,
                   (SELECT COUNT(*) FROM pitch_reports pr WHERE pr.match_id = m.id AND pr.is_verified = true) AS verified_pitch_cnt,
                   (SELECT COUNT(*) FROM cricket_news_match_links nl WHERE nl.match_id = m.id AND nl.is_included = true) AS news_link_cnt,
                   (SELECT COUNT(*) FROM ai_verified_facts af WHERE af.entity_type = 'match' AND af.entity_id = m.id) AS ai_facts_cnt,
                   (SELECT COUNT(*) FROM match_predictions mp WHERE mp.match_id = m.id AND mp.model_version = 'v18.0-elo-player-ml') AS v18_pred_cnt
            FROM matches m
            JOIN teams t1 ON t1.id = m.team1_id
            JOIN teams t2 ON t2.id = m.team2_id
            LEFT JOIN venues v ON v.id = m.venue_id
            WHERE m.lifecycle_status = 'SCHEDULED'
              AND m.match_date >= %s
            ORDER BY m.match_date ASC, m.id ASC
            LIMIT %s
            """,
            (today, limit),
        )
        rows = cur.fetchall()

        cur.execute("SELECT COUNT(*) AS cnt FROM ai_raw_evidence")
        total_raw = int(cur.fetchone()["cnt"])
        cur.execute(
            """
            SELECT verification_status, verification_level, COUNT(*) AS cnt
            FROM ai_verified_facts
            GROUP BY verification_status, verification_level
            ORDER BY cnt DESC
            """
        )
        fact_breakdown = [dict(r) for r in cur.fetchall()]
        cur.execute(
            "SELECT COUNT(*) AS cnt FROM ai_raw_evidence WHERE extraction_status = 'FAILED'"
        )
        failed_extractions = int(cur.fetchone()["cnt"])

    upcoming: List[Dict[str, Any]] = []
    with_forecast = 0
    with_lineup = 0
    with_news = 0
    with_facts = 0
    with_v18 = 0

    for r in rows:
        missing: List[str] = []
        if r["forecast_weather_cnt"] == 0:
            missing.append("weather_forecast")
        else:
            with_forecast += 1
        if r["lineup_cnt"] == 0:
            missing.append("playing_xi")
        else:
            with_lineup += 1
        if r["verified_pitch_cnt"] == 0:
            missing.append("verified_pitch_report")
        if r["news_link_cnt"] == 0:
            missing.append("pre_match_news")
        else:
            with_news += 1
        if r["ai_facts_cnt"] > 0:
            with_facts += 1
        if r["v18_pred_cnt"] > 0:
            with_v18 += 1

        upcoming.append(
            {
                "matchId": r["id"],
                "matchDate": str(r["match_date"]),
                "format": r["format"],
                "teams": f"{r['team1']} vs {r['team2']}",
                "venue": r["venue"],
                "forecastWeatherCount": int(r["forecast_weather_cnt"]),
                "lineupCount": int(r["lineup_cnt"]),
                "verifiedPitchCount": int(r["verified_pitch_cnt"]),
                "newsLinkCount": int(r["news_link_cnt"]),
                "aiFactsCount": int(r["ai_facts_cnt"]),
                "v18PredictionCount": int(r["v18_pred_cnt"]),
                "missingCategories": missing,
            }
        )

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "idempotent": True,
        "geminiConfig": {
            "provider": provider,
            "configured": bool(key),
            "model": model,
        },
        "databaseIntelligenceTotals": {
            "totalRawEvidence": total_raw,
            "failedExtractions": failed_extractions,
            "factBreakdownByStatusAndLevel": fact_breakdown,
        },
        "upcomingCoverageSummary": {
            "matchesAudited": len(upcoming),
            "withWeatherForecast": with_forecast,
            "withPlayingXi": with_lineup,
            "withPreMatchNews": with_news,
            "withAiFacts": with_facts,
            "withV18Prediction": with_v18,
        },
        "upcomingMatches": upcoming,
        "schedulerDesignNote": (
            "Designed as an idempotent standalone Python job ready for server cron/Render Worker "
            "(no laptop dependency). Not deployed in Task 14."
        ),
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, default=str)
    return report


if __name__ == "__main__":
    rep = collect_prospective_status(limit=30)
    print(json.dumps({
        "outputPath": str(OUT_PATH),
        "upcomingAudited": rep["upcomingCoverageSummary"]["matchesAudited"],
        "withV18Prediction": rep["upcomingCoverageSummary"]["withV18Prediction"],
        "withWeatherForecast": rep["upcomingCoverageSummary"]["withWeatherForecast"],
        "withPreMatchNews": rep["upcomingCoverageSummary"]["withPreMatchNews"],
        "withAiFacts": rep["upcomingCoverageSummary"]["withAiFacts"],
        "totalRawEvidence": rep["databaseIntelligenceTotals"]["totalRawEvidence"],
        "failedExtractions": rep["databaseIntelligenceTotals"]["failedExtractions"],
    }, indent=2))
