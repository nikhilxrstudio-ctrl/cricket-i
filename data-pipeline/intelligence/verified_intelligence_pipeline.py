"""Task 13 — Verified Cricket Intelligence & Gemini Extraction Pipeline.

Flow:
  Permitted local DB evidence (cricket_news_items + match_weather metadata)
  -> SHA-256 deduplicated insert into ai_raw_evidence
  -> Bounded Gemini structured extraction (x-goog-api-key header, NEVER printed)
  -> JSON/schema validation
  -> Point-in-time anti-leakage verification
  -> Conflict detection (preserves conflicting records; NEVER overwrites silently)
  -> Persist into ai_verified_facts + ai_intelligence_audit_logs

Guarantees:
- Never modifies v18.0-elo-player-ml or live-t20-chase-v1.
- Never inserts unverified Gemini claims into matches/players tables.
- Never invents missing facts; labels single-source vs unverified explicitly.
"""

from __future__ import annotations

import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection

ALLOWED_STATUSES = ("PENDING_REVIEW", "VERIFIED", "REJECTED", "CONFLICTED", "EXPIRED")
VALID_CATEGORIES = (
    "PLAYER_AVAILABILITY",
    "INJURY_UPDATE",
    "PLAYING_XI",
    "SQUAD_CHANGE",
    "PITCH_REPORT",
    "WEATHER_CONDITION",
    "TEAM_FORM_CONTEXT",
    "VENUE_CONTEXT",
    "GENERAL_NEWS",
)


def load_gemini_env() -> Tuple[str, str, str]:
    """Read AI_PROVIDER, GEMINI_API_KEY, GEMINI_MODEL from backend/.env safely."""
    provider = "deterministic"
    key = ""
    model = "gemini-3-flash-preview"
    env_path = REPO_ROOT / "backend" / ".env"
    if not env_path.exists():
        return provider, key, model
    with open(env_path, "r", encoding="utf-8") as f:
        for line in f:
            st = line.strip()
            if not st or st.startswith("#") or "=" not in st:
                continue
            k, v = st.split("=", 1)
            val = v.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
                val = val[1:-1]
            ku = k.strip().upper()
            if ku == "AI_PROVIDER":
                provider = val.strip().lower()
            elif ku == "GEMINI_API_KEY":
                key = val.strip()
            elif ku == "GEMINI_MODEL" and val.strip():
                model = val.strip()
    return provider, key, model


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def insert_raw_evidence(
    cur,
    *,
    source_name: str,
    source_url: Optional[str],
    source_type: str,
    source_licence: str,
    entity_type: str,
    entity_id: Optional[int],
    raw_content: str,
    raw_payload_json: Optional[Dict[str, Any]],
    published_at: Optional[datetime],
    provider_model: Optional[str] = None,
) -> Tuple[int, bool]:
    """Insert deduplicated raw evidence row; returns (id, created_new)."""
    content_hash = sha256_text(f"{source_name}|{source_url or ''}|{raw_content}")
    cur.execute(
        """
        INSERT INTO ai_raw_evidence (
            content_hash, source_name, source_url, source_type, source_licence,
            provider_model, entity_type, entity_id, raw_content, raw_payload_json,
            extraction_status, published_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, 'PENDING', %s)
        ON CONFLICT (content_hash) DO NOTHING
        RETURNING id
        """,
        (
            content_hash,
            source_name,
            source_url,
            source_type,
            source_licence,
            provider_model,
            entity_type,
            entity_id,
            raw_content,
            json.dumps(raw_payload_json, default=str) if raw_payload_json is not None else None,
            published_at,
        ),
    )
    row = cur.fetchone()
    if row:
        eid = int(row["id"])
        cur.execute(
            """
            INSERT INTO ai_intelligence_audit_logs (raw_evidence_id, action, actor, details_json)
            VALUES (%s, 'EVIDENCE_INGESTED', 'verified_intelligence_pipeline', %s::jsonb)
            """,
            (eid, json.dumps({"sourceName": source_name, "contentHash": content_hash})),
        )
        return eid, True
    cur.execute("SELECT id FROM ai_raw_evidence WHERE content_hash = %s", (content_hash,))
    existing = cur.fetchone()
    return int(existing["id"]), False


def upsert_verified_fact_with_conflict_check(
    cur,
    *,
    raw_evidence_id: Optional[int],
    fact_key: str,
    entity_type: str,
    entity_id: Optional[int],
    fact_category: str,
    fact_value_json: Dict[str, Any],
    verification_status: str,
    verification_level: str,
    verification_method: str,
    confidence_score: Optional[float],
    source_refs_json: List[str],
    first_published_at: Optional[datetime],
    point_in_time_at: Optional[datetime],
    point_in_time_verified: bool,
) -> Tuple[int, str]:
    """Insert a fact while preserving conflicts instead of silently overwriting."""
    if verification_status not in ALLOWED_STATUSES:
        verification_status = "PENDING_REVIEW"

    canonical_new = json.dumps(fact_value_json, sort_keys=True, ensure_ascii=True)

    cur.execute(
        """
        SELECT id, fact_value_json, verification_status
        FROM ai_verified_facts
        WHERE entity_type = %s
          AND COALESCE(entity_id, -1) = COALESCE(%s, -1)
          AND fact_key = %s
        ORDER BY id DESC
        LIMIT 1
        """,
        (entity_type, entity_id, fact_key),
    )
    existing = cur.fetchone()
    if existing:
        canonical_old = json.dumps(existing["fact_value_json"], sort_keys=True, ensure_ascii=True)
        if canonical_old == canonical_new:
            return int(existing["id"]), "DUPLICATE_SKIPPED"
        # Different value for same entity & fact_key -> preserve BOTH and mark CONFLICTED.
        verification_status = "CONFLICTED"
        action = "FACT_CONFLICT_RECORDED"
    else:
        action = "FACT_CREATED"

    cur.execute(
        """
        INSERT INTO ai_verified_facts (
            raw_evidence_id, fact_key, entity_type, entity_id, fact_category,
            fact_value_json, verification_status, verification_level, verification_method,
            confidence_score, source_refs_json, first_published_at,
            point_in_time_at, point_in_time_verified, updated_at
        )
        VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, NOW())
        RETURNING id
        """,
        (
            raw_evidence_id,
            fact_key,
            entity_type,
            entity_id,
            fact_category,
            json.dumps(fact_value_json, default=str),
            verification_status,
            verification_level,
            verification_method,
            confidence_score,
            json.dumps(source_refs_json),
            first_published_at,
            point_in_time_at,
            point_in_time_verified,
        ),
    )
    fid = int(cur.fetchone()["id"])
    cur.execute(
        """
        INSERT INTO ai_intelligence_audit_logs (raw_evidence_id, fact_id, action, actor, details_json)
        VALUES (%s, %s, %s, 'verified_intelligence_pipeline', %s::jsonb)
        """,
        (
            raw_evidence_id,
            fid,
            action,
            json.dumps(
                {
                    "factKey": fact_key,
                    "status": verification_status,
                    "pointInTimeVerified": point_in_time_verified,
                }
            ),
        ),
    )
    return fid, action


def call_gemini_extract(
    api_key: str,
    model: str,
    title: str,
    summary: str,
    source_name: str,
    published_at: Optional[str],
) -> Dict[str, Any]:
    """Call Gemini generateContent via x-goog-api-key header with strict JSON output."""
    prompt = (
        "Extract ONLY facts explicitly stated in the cricket news snippet below. "
        "NEVER invent injuries, playing XIs, pitch reports, weather, or statistics.\n"
        f"Source: {source_name}\n"
        f"PublishedAt: {published_at or 'UNKNOWN'}\n"
        f"Title: {title}\n"
        f"Summary: {summary or ''}\n\n"
        "Return valid JSON ONLY (no markdown fences) with schema:\n"
        '{"facts": [{"fact_key": "short_snake_case", "category": "PLAYER_AVAILABILITY|INJURY_UPDATE|PLAYING_XI|SQUAD_CHANGE|PITCH_REPORT|WEATHER_CONDITION|TEAM_FORM_CONTEXT|VENUE_CONTEXT|GENERAL_NEWS", '
        '"statement": "concise factual statement strictly grounded in input", "confidence": 0.0}]}'
    )
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    body = json.dumps(
        {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.1,
                "maxOutputTokens": 1024,
                "responseMimeType": "application/json",
            },
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            text = (
                data.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
                .strip()
            )
            usage = data.get("usageMetadata") or {}
            parsed = json.loads(text) if text else {"facts": []}
            if not isinstance(parsed, dict) or not isinstance(parsed.get("facts"), list):
                return {"ok": False, "error": "INVALID_SCHEMA", "usage": usage, "facts": []}
            return {"ok": True, "error": None, "usage": usage, "facts": parsed["facts"]}
    except urllib.error.HTTPError as e:
        return {"ok": False, "error": f"HTTP_{e.code}", "usage": {}, "facts": []}
    except Exception as e:
        return {"ok": False, "error": type(e).__name__, "usage": {}, "facts": []}


def run_pipeline(max_gemini_calls: int = 5) -> Dict[str, Any]:
    provider, api_key, model = load_gemini_env()
    gemini_ready = provider == "gemini" and bool(api_key)

    stats: Dict[str, Any] = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "geminiReady": gemini_ready,
        "geminiModel": model,
        "rawEvidenceInserted": 0,
        "rawEvidenceDuplicates": 0,
        "geminiCallsAttempted": 0,
        "geminiCallsSucceeded": 0,
        "geminiErrors": [],
        "tokens": {"prompt": 0, "candidates": 0, "total": 0},
        "factsCreated": 0,
        "factsDuplicatesSkipped": 0,
        "factsConflicted": 0,
        "factsPointInTimeVerified": 0,
        "factsPointInTimeUnverified": 0,
    }

    with get_connection() as conn:
        cur = conn.cursor()

        # 1. Ingest permitted cricket_news_items into ai_raw_evidence (deduplicated).
        cur.execute(
            """
            SELECT n.id, n.source_name, n.url, n.title, n.summary, n.published_at,
                   n.retrieved_at, n.teams_mentioned, n.licence_note,
                   (SELECT ml.match_id FROM cricket_news_match_links ml WHERE ml.news_id = n.id LIMIT 1) AS linked_match_id
            FROM cricket_news_items n
            ORDER BY n.published_at DESC NULLS LAST, n.id DESC
            """
        )
        news_rows = cur.fetchall()
        for r in news_rows:
            raw_content = f"{r['title']}\n{r['summary'] or ''}".strip()
            eid, created = insert_raw_evidence(
                cur,
                source_name=r["source_name"],
                source_url=r["url"],
                source_type="NEWS_RSS_METADATA",
                source_licence=r["licence_note"] or "RSS metadata / headline attribution only",
                entity_type="match" if r["linked_match_id"] else "news",
                entity_id=r["linked_match_id"],
                raw_content=raw_content,
                raw_payload_json={
                    "newsItemId": r["id"],
                    "title": r["title"],
                    "summary": r["summary"],
                    "teamsMentioned": r["teams_mentioned"],
                },
                published_at=r["published_at"],
                provider_model=None,
            )
            if created:
                stats["rawEvidenceInserted"] += 1
            else:
                stats["rawEvidenceDuplicates"] += 1

        # 2. Ingest a bounded batch of verified match_weather evidence summaries (20 most recent).
        cur.execute(
            """
            SELECT mw.match_id, m.match_date, mw.data_type, mw.temperature_c,
                   mw.relative_humidity_pct, mw.precip_prob_pct, mw.wind_speed_kmh,
                   mw.source_name
            FROM match_weather mw
            JOIN matches m ON m.id = mw.match_id
            ORDER BY m.match_date DESC
            LIMIT 20
            """
        )
        for r in cur.fetchall():
            content = (
                f"Weather ({r['data_type']}) for match {r['match_id']} ({r['match_date']}): "
                f"temp={r['temperature_c']}C, humidity={r['relative_humidity_pct']}%, "
                f"precip_prob={r['precip_prob_pct']}%, wind={r['wind_speed_kmh']}km/h"
            )
            eid, created = insert_raw_evidence(
                cur,
                source_name=r["source_name"] or "Open-Meteo",
                source_url=None,
                source_type="WEATHER_API",
                source_licence="Open-Meteo Free (NON-COMMERCIAL ONLY)",
                entity_type="match",
                entity_id=r["match_id"],
                raw_content=content,
                raw_payload_json=dict(r),
                published_at=None,
                provider_model=None,
            )
            if created:
                stats["rawEvidenceInserted"] += 1
            else:
                stats["rawEvidenceDuplicates"] += 1

            # Weather historical archive rows lack original publication timestamp -> mark PIT unverified for strict honesty.
            pit_verified = r["data_type"] == "forecast"
            fid, action = upsert_verified_fact_with_conflict_check(
                cur,
                raw_evidence_id=eid,
                fact_key="match_weather_summary",
                entity_type="match",
                entity_id=r["match_id"],
                fact_category="WEATHER_CONDITION",
                fact_value_json={
                    "dataType": r["data_type"],
                    "temperatureC": float(r["temperature_c"]) if r["temperature_c"] is not None else None,
                    "humidityPct": float(r["relative_humidity_pct"]) if r["relative_humidity_pct"] is not None else None,
                    "precipProbPct": float(r["precip_prob_pct"]) if r["precip_prob_pct"] is not None else None,
                    "windSpeedKmh": float(r["wind_speed_kmh"]) if r["wind_speed_kmh"] is not None else None,
                },
                verification_status="VERIFIED",
                verification_level="SINGLE_SOURCE",
                verification_method="open_meteo_structured_ingest",
                confidence_score=0.90,
                source_refs_json=[r["source_name"] or "Open-Meteo"],
                first_published_at=None,
                point_in_time_at=None,
                point_in_time_verified=pit_verified,
            )
            if action == "FACT_CREATED":
                stats["factsCreated"] += 1
            elif action == "FACT_CONFLICT_RECORDED":
                stats["factsConflicted"] += 1
            else:
                stats["factsDuplicatesSkipped"] += 1
            if pit_verified:
                stats["factsPointInTimeVerified"] += 1
            else:
                stats["factsPointInTimeUnverified"] += 1

        conn.commit()

        # 3. Run bounded Gemini extraction on PENDING news evidence rows.
        if gemini_ready and max_gemini_calls > 0:
            cur.execute(
                """
                SELECT id, source_name, source_url, entity_type, entity_id,
                       raw_content, raw_payload_json, published_at
                FROM ai_raw_evidence
                WHERE source_type = 'NEWS_RSS_METADATA'
                  AND extraction_status = 'PENDING'
                ORDER BY published_at DESC NULLS LAST, id DESC
                LIMIT %s
                """,
                (max_gemini_calls,),
            )
            pending_rows = cur.fetchall()
            for r in pending_rows:
                payload = r["raw_payload_json"] or {}
                title = str(payload.get("title") or r["raw_content"][:200])
                summary = str(payload.get("summary") or "")
                pub_dt = r["published_at"]
                pub_iso = pub_dt.isoformat() if pub_dt else None

                stats["geminiCallsAttempted"] += 1
                res = call_gemini_extract(api_key, model, title, summary, r["source_name"], pub_iso)
                usage = res.get("usage") or {}
                stats["tokens"]["prompt"] += int(usage.get("promptTokenCount") or 0)
                stats["tokens"]["candidates"] += int(usage.get("candidatesTokenCount") or 0)
                stats["tokens"]["total"] += int(usage.get("totalTokenCount") or 0)

                if not res["ok"]:
                    stats["geminiErrors"].append({"evidenceId": r["id"], "error": res["error"]})
                    cur.execute(
                        "UPDATE ai_raw_evidence SET extraction_status = 'FAILED', provider_model = %s WHERE id = %s",
                        (model, r["id"]),
                    )
                    conn.commit()
                    time.sleep(0.4)
                    continue

                stats["geminiCallsSucceeded"] += 1
                for idx, fact in enumerate(res["facts"][:5]):
                    if not isinstance(fact, dict) or not fact.get("statement"):
                        continue
                    cat = str(fact.get("category") or "GENERAL_NEWS").upper()
                    if cat not in VALID_CATEGORIES:
                        cat = "GENERAL_NEWS"
                    fkey = str(fact.get("fact_key") or f"news_fact_{r['id']}_{idx}")[:120]
                    conf = fact.get("confidence")
                    try:
                        conf_f = max(0.0, min(1.0, float(conf))) if conf is not None else 0.5
                    except (TypeError, ValueError):
                        conf_f = 0.5

                    # Strict PIT check: only verified if original published_at is present.
                    pit_verified = pub_dt is not None
                    fid, action = upsert_verified_fact_with_conflict_check(
                        cur,
                        raw_evidence_id=r["id"],
                        fact_key=fkey,
                        entity_type=r["entity_type"],
                        entity_id=r["entity_id"],
                        fact_category=cat,
                        fact_value_json={
                            "statement": str(fact["statement"]),
                            "sourceName": r["source_name"],
                        },
                        verification_status="PENDING_REVIEW",
                        verification_level="SINGLE_SOURCE",
                        verification_method=f"gemini_extract:{model}",
                        confidence_score=conf_f,
                        source_refs_json=[r["source_url"] or r["source_name"]],
                        first_published_at=pub_dt,
                        point_in_time_at=pub_dt,
                        point_in_time_verified=pit_verified,
                    )
                    if action == "FACT_CREATED":
                        stats["factsCreated"] += 1
                    elif action == "FACT_CONFLICT_RECORDED":
                        stats["factsConflicted"] += 1
                    else:
                        stats["factsDuplicatesSkipped"] += 1
                    if pit_verified:
                        stats["factsPointInTimeVerified"] += 1
                    else:
                        stats["factsPointInTimeUnverified"] += 1

                cur.execute(
                    "UPDATE ai_raw_evidence SET extraction_status = 'EXTRACTED', provider_model = %s WHERE id = %s",
                    (model, r["id"]),
                )
                conn.commit()
                time.sleep(0.4)

        # Final DB counts
        cur.execute("SELECT COUNT(*) AS cnt FROM ai_raw_evidence")
        stats["totalRawEvidenceInDb"] = int(cur.fetchone()["cnt"])
        cur.execute(
            "SELECT verification_status, COUNT(*) AS cnt FROM ai_verified_facts GROUP BY verification_status"
        )
        stats["factsByStatus"] = {r["verification_status"]: int(r["cnt"]) for r in cur.fetchall()}

    out_path = REPO_ROOT / "data" / "reports" / "task13_gemini_extraction_report.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2, default=str)
    return stats


if __name__ == "__main__":
    print(json.dumps(run_pipeline(max_gemini_calls=5), indent=2, default=str))
