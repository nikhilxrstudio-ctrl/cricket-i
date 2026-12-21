"""
Pre-Task 30 Read-Only Baseline & Duplicate Audit for BOTH Local Dev and Neon PROD.
NEVER prints credentials or connection strings. NEVER modifies any database!
"""
import json
import os
import psycopg2
from dotenv import load_dotenv

load_dotenv(os.path.join("backend", ".env"))

# Identify keys safely without printing values
prod_key = None
for k in ["PROD_DATABASE_URL", "NEON_DATABASE_URL", "DATABASE_URL_PROD"]:
    if os.environ.get(k):
        prod_key = k
        break

print(f"Local DB key: DATABASE_URL (is_localhost={'localhost' in os.environ.get('DATABASE_URL', '') or '127.0.0.1' in os.environ.get('DATABASE_URL', '')})")
print(f"Prod DB key found: {prod_key}")

def audit_db(label: str, db_url: str):
    conn = psycopg2.connect(db_url.split("?")[0] + ("?sslmode=require" if "neon.tech" in db_url else ""))
    cur = conn.cursor()
    cur.execute("SELECT current_database()")
    dbname = cur.fetchone()[0]
    cur.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")
    tables = [r[0] for r in cur.fetchall()]

    target_tables = [
        "matches", "players", "teams", "venues", "batting_scorecards", "bowling_scorecards",
        "match_predictions", "prediction_evaluations", "provider_entity_maps",
        "ci_sources", "ci_research_jobs", "ci_extracted_records", "ci_conflict_records",
        "ci_promotion_batches", "ci_player_profile_facts", "ci_batter_bowler_matchups",
    ]
    counts = {}
    for t in target_tables:
        if t in tables:
            cur.execute(f"SELECT COUNT(*)::int FROM {t}")
            counts[t] = cur.fetchone()[0]
        else:
            counts[t] = "MISSING_TABLE"

    # Duplicate checks on critical tables
    dups = {}
    if "matches" in tables:
        cur.execute("SELECT COUNT(*)::int FROM (SELECT source_id, external_match_id FROM matches GROUP BY 1,2 HAVING COUNT(*) > 1) s")
        dups["matches_source_external_dups"] = cur.fetchone()[0]
    if "prediction_evaluations" in tables:
        cur.execute("SELECT COUNT(*)::int - COUNT(DISTINCT prediction_id)::int FROM prediction_evaluations")
        dups["prediction_evaluations_dups"] = cur.fetchone()[0]
    if "provider_entity_maps" in tables:
        cur.execute("SELECT COUNT(*)::int FROM (SELECT source_code, entity_type, external_id FROM provider_entity_maps GROUP BY 1,2,3 HAVING COUNT(*) > 1) s")
        dups["provider_entity_maps_dups"] = cur.fetchone()[0]
    if "ci_player_profile_facts" in tables:
        cur.execute("SELECT COUNT(*)::int FROM (SELECT player_id, fact_key, source_code FROM ci_player_profile_facts GROUP BY 1,2,3 HAVING COUNT(*) > 1) s")
        dups["ci_player_profile_facts_dups"] = cur.fetchone()[0]
    if "ci_batter_bowler_matchups" in tables:
        cur.execute("SELECT COUNT(*)::int FROM (SELECT batter_id, bowler_id, format, phase FROM ci_batter_bowler_matchups GROUP BY 1,2,3,4 HAVING COUNT(*) > 1) s")
        dups["ci_batter_bowler_matchups_dups"] = cur.fetchone()[0]

    # Separate reltuples estimate for match_deliveries (fast & safe on both Local & Neon)
    cur.execute("SELECT reltuples::bigint FROM pg_class WHERE relname = 'match_deliveries'")
    deliv_est = int(cur.fetchone()[0])

    conn.close()
    return {"label": label, "dbName": dbname, "tableCount": len(tables), "counts": counts, "matchDeliveriesReltuples": deliv_est, "duplicates": dups}

local_res = audit_db("LOCAL_DEV", os.environ["DATABASE_URL"])
print(json.dumps(local_res, indent=2))

if prod_key:
    prod_res = audit_db("NEON_PROD", os.environ[prod_key])
    print(json.dumps(prod_res, indent=2))
else:
    print("NEON_PROD URL not found in backend/.env — checking existing sync scripts...")
