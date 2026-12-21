"""
Task 23:
1. Reclassify Task 22 Wikipedia/Wikidata facts honestly:
   - Single-source Wikipedia -> SOURCE_REPORTED (NOT OFFICIAL_VERIFIED!)
   - Cross-corroborated (Wikipedia + Wikidata) -> INDEPENDENTLY_CORROBORATED
2. Download & ingest Cricsheet Register people.csv (ODC-By v1.0) cross-platform player IDs
   into existing `provider_entity_maps` (idempotent, zero duplicates, LOCAL DEV ONLY).
"""
import csv
import io
import os
import urllib.request
from datetime import datetime, timezone

import psycopg2
from psycopg2.extras import execute_values
from dotenv import load_dotenv

UA = "CricketIntelligenceResearch/1.0 (local-dev; contact=dev@localhost)"
PEOPLE_URL = "https://cricsheet.org/register/people.csv"

KEY_MAP = {
    "key_bcci": "bcci",
    "key_bigbash": "bigbash",
    "key_cricbuzz": "cricbuzz",
    "key_cricinfo": "cricinfo",
    "key_cricketarchive": "cricketarchive",
    "key_nvplay": "nvplay",
    "key_opta": "opta",
    "key_pulse": "pulse",
}


def main():
    load_dotenv(os.path.join("backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    conn = psycopg2.connect(db_url.split("?")[0])
    cur = conn.cursor()

    # 1. Reclassify Wikipedia & Wikidata facts honestly
    print("=== Step 1: Reclassifying Task 22 Wikipedia/Wikidata Facts Honestly ===")
    cur.execute("""
        UPDATE ci_player_profile_facts
        SET fact_origin = 'INDEPENDENTLY_CORROBORATED', updated_at = NOW()
        WHERE source_code = 'wikipedia_cricket_api'
          AND fact_origin = 'OFFICIAL_VERIFIED'
          AND verification_status = 'VERIFIED'
          AND COALESCE((evidence_json->>'wikidata_corroborated')::boolean, false) = true
          AND fact_key = 'date_of_birth'
    """)
    reclass_corr_wiki = cur.rowcount

    cur.execute("""
        UPDATE ci_player_profile_facts
        SET fact_origin = 'INDEPENDENTLY_CORROBORATED', updated_at = NOW()
        WHERE source_code = 'wikidata_entity_api'
          AND fact_origin = 'OFFICIAL_VERIFIED'
          AND verification_status = 'VERIFIED'
    """)
    reclass_corr_wd = cur.rowcount

    cur.execute("""
        UPDATE ci_player_profile_facts
        SET fact_origin = 'SOURCE_REPORTED', updated_at = NOW()
        WHERE source_code = 'wikipedia_cricket_api'
          AND fact_origin = 'OFFICIAL_VERIFIED'
    """)
    reclass_sr = cur.rowcount
    conn.commit()
    print(f"  Reclassified: wiki_dob_corroborated={reclass_corr_wiki}, wd_corroborated={reclass_corr_wd}, wiki_source_reported={reclass_sr}")

    # 2. Ensure cricsheet_people_registry source exists
    cur.execute("""
        INSERT INTO ci_sources (
          code, name, category, base_url, access_method, license_name,
          commercial_permission, attribution_required, rate_limit_note,
          reliability_status, enabled, created_at, updated_at
        ) VALUES (
          'cricsheet_people_registry', 'Cricsheet Register people.csv (Cross-Platform IDs)',
          'STATS', %s, 'DATASET', 'ODC-By v1.0', 'PERMITTED', true,
          'Single cached CSV download; maps BCCI, Cricbuzz, BigBash, Opta, CricketArchive, Cricinfo IDs',
          'VERIFIED', true, NOW(), NOW()
        ) ON CONFLICT (code) DO NOTHING
    """, (PEOPLE_URL,))
    conn.commit()

    # 3. Download people.csv & map to canonical players via cricsheet_registry_id
    print("=== Step 2: Ingesting Cricsheet people.csv Cross-Platform Player IDs ===")
    req = urllib.request.Request(PEOPLE_URL, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        csv_text = r.read().decode("utf-8", errors="replace")

    cur.execute("SELECT id, cricsheet_registry_id FROM players WHERE cricsheet_registry_id IS NOT NULL")
    reg_to_pid = {str(reg).strip(): pid for pid, reg in cur.fetchall()}
    print(f"  Canonical players with cricsheet_registry_id: {len(reg_to_pid)}")

    rows_to_insert = []
    matched_players = set()
    reader = csv.DictReader(io.StringIO(csv_text))
    for rec in reader:
        reg_id = (rec.get("identifier") or "").strip()
        pid = reg_to_pid.get(reg_id)
        if not pid:
            continue
        matched_players.add(pid)
        for col, src_code in KEY_MAP.items():
            ext_id = (rec.get(col) or "").strip()
            if ext_id:
                rows_to_insert.append((src_code, "player", ext_id, pid))

    if rows_to_insert:
        execute_values(
            cur,
            """
            INSERT INTO provider_entity_maps (source_code, entity_type, external_id, internal_id, created_at)
            VALUES %s
            ON CONFLICT (source_code, entity_type, external_id) DO NOTHING
            """,
            rows_to_insert,
            template="(%s,%s,%s,%s,NOW())",
            page_size=2000,
        )
    inserted_est = cur.rowcount
    cur.execute(
        "UPDATE ci_sources SET last_success_at = %s, last_error_message = NULL WHERE code = 'cricsheet_people_registry'",
        (datetime.now(timezone.utc),),
    )
    conn.commit()

    print(f"  Matched canonical players in people.csv: {len(matched_players)}")
    print(f"  Candidate cross-platform ID tuples: {len(rows_to_insert)}")
    cur.execute("SELECT source_code, COUNT(*)::int FROM provider_entity_maps WHERE entity_type = 'player' GROUP BY 1 ORDER BY 2 DESC")
    print("  === provider_entity_maps (player) counts ===")
    for r in cur.fetchall():
        print(f"    {r[0]}: {r[1]}")

    conn.close()


if __name__ == "__main__":
    main()
