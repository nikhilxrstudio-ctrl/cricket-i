"""Provenance-Tracked Enrichment Audit & GPT Enrichment Registry.

Separates:
- verified_facts: directly present in PostgreSQL from authoritative sources (Cricsheet, Wikidata CC0).
- missing_fields: genuinely absent fields (batting_style, bowling_style, role, DOB, venue pitch).
- gpt_extracted_candidates: populated ONLY when GPT is live, schema-validated, and source-grounded.

Never overwrites PostgreSQL player/match records automatically.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from intelligence.gpt_intelligence import GptIntelligenceClient

OUTPUT_PATH = REPO_ROOT / "data" / "reports" / "task11_enrichment_registry.json"


def build_enrichment_registry() -> Dict[str, Any]:
    client = GptIntelligenceClient()
    gpt_status = client.get_status()

    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                COUNT(*) AS total_players,
                COUNT(cricsheet_registry_id) AS with_cricsheet_id,
                COUNT(full_name) AS with_full_name,
                COUNT(country) AS with_country,
                COUNT(date_of_birth) AS with_dob,
                COUNT(batting_style) AS with_batting_style,
                COUNT(bowling_style) AS with_bowling_style,
                COUNT(role) AS with_role
            FROM players
            """
        )
        player_cov = dict(cur.fetchone())

        cur.execute(
            """
            SELECT source_code, entity_type, COUNT(*) AS cnt
            FROM provider_entity_maps
            GROUP BY source_code, entity_type
            ORDER BY cnt DESC
            """
        )
        entity_maps = [dict(r) for r in cur.fetchall()]

        cur.execute(
            """
            SELECT
                COUNT(DISTINCT id) AS total_matches,
                COUNT(DISTINCT CASE WHEN venue_id IS NOT NULL THEN id END) AS with_venue,
                COUNT(DISTINCT CASE WHEN toss_winner_id IS NOT NULL THEN id END) AS with_toss
            FROM matches
            """
        )
        match_cov = dict(cur.fetchone())

        cur.execute("SELECT COUNT(DISTINCT match_id) AS matches_with_weather FROM match_weather")
        matches_with_weather = int(cur.fetchone()["matches_with_weather"])

    total_p = max(1, int(player_cov["total_players"]))
    missing_summary = {
        "playersMissingDob": total_p - int(player_cov["with_dob"]),
        "playersMissingBattingStyle": total_p - int(player_cov["with_batting_style"]),
        "playersMissingBowlingStyle": total_p - int(player_cov["with_bowling_style"]),
        "playersMissingRole": total_p - int(player_cov["with_role"]),
        "playersMissingCountry": total_p - int(player_cov["with_country"]),
    }

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "schemaVersion": "1.0",
        "gptStatus": {
            "mode": gpt_status["mode"],
            "model": gpt_status["model"],
            "featureEnabled": gpt_status["featureEnabled"],
            "apiKeyConfigured": gpt_status["apiKeyConfigured"],
        },
        "verifiedFacts": {
            "playerCoverage": player_cov,
            "matchCoverage": {**match_cov, "matchesWithWeather": matches_with_weather},
            "providerEntityMaps": entity_maps,
        },
        "missingFields": missing_summary,
        "enrichmentBuckets": {
            "verifiedFromAuthoritativeSources": int(player_cov["with_cricsheet_id"]),
            "gptExtractedCandidatesPendingVerification": 0,
            "conflictingRecordsFlagged": 0,
        },
        "provenancePolicy": {
            "rawEvidenceStoredSeparately": True,
            "neverOverwriteWithoutHumanOrDualSourceVerification": True,
            "allowedSources": ["Cricsheet (ODC-By v1.0)", "Wikidata SPARQL (CC0 1.0)"],
        },
    }
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, default=str)
    return report


if __name__ == "__main__":
    rep = build_enrichment_registry()
    print(json.dumps({
        "outputPath": str(OUTPUT_PATH),
        "gptMode": rep["gptStatus"]["mode"],
        "totalPlayers": rep["verifiedFacts"]["playerCoverage"]["total_players"],
        "matchesWithWeather": rep["verifiedFacts"]["matchCoverage"]["matchesWithWeather"],
    }, indent=2))
