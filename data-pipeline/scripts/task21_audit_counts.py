import os
import psycopg2
from dotenv import load_dotenv

load_dotenv(os.path.join("backend", ".env"))
db_url = os.environ.get("DATABASE_URL", "")
assert "localhost" in db_url or "127.0.0.1" in db_url, f"ABORT: Not localhost DB! host check failed"

conn = psycopg2.connect(db_url.split("?")[0])
cur = conn.cursor()

queries = [
    ("matches_total", "SELECT COUNT(*) FROM matches"),
    ("players_total", "SELECT COUNT(*) FROM players"),
    ("players_full_name", "SELECT COUNT(*) FROM players WHERE full_name IS NOT NULL"),
    ("players_dob", "SELECT COUNT(*) FROM players WHERE date_of_birth IS NOT NULL"),
    ("players_country", "SELECT COUNT(*) FROM players WHERE country IS NOT NULL"),
    ("players_batting_style", "SELECT COUNT(*) FROM players WHERE batting_style IS NOT NULL"),
    ("players_bowling_style", "SELECT COUNT(*) FROM players WHERE bowling_style IS NOT NULL"),
    ("players_role", "SELECT COUNT(*) FROM players WHERE role IS NOT NULL"),
    ("players_with_batting_cards", "SELECT COUNT(DISTINCT player_id) FROM batting_scorecards"),
    ("players_with_bowling_cards", "SELECT COUNT(DISTINCT player_id) FROM bowling_scorecards"),
    ("batting_scorecards", "SELECT COUNT(*) FROM batting_scorecards"),
    ("bowling_scorecards", "SELECT COUNT(*) FROM bowling_scorecards"),
    ("match_deliveries_reltuples", "SELECT reltuples::bigint FROM pg_class WHERE relname = 'match_deliveries'"),
    ("match_deliveries_exact", "SELECT COUNT(*) FROM match_deliveries"),
    ("ci_sources", "SELECT COUNT(*) FROM ci_sources"),
    ("ci_research_jobs", "SELECT COUNT(*) FROM ci_research_jobs"),
    ("ci_extracted_records", "SELECT COUNT(*) FROM ci_extracted_records"),
    ("ci_conflict_records", "SELECT COUNT(*) FROM ci_conflict_records"),
    ("ci_player_profile_facts", "SELECT COUNT(*) FROM ci_player_profile_facts"),
    ("ci_player_profile_facts_distinct_players", "SELECT COUNT(DISTINCT player_id) FROM ci_player_profile_facts"),
]

print("=== LOCAL DB AUDIT (BEFORE TASK 21) ===")
for name, sql in queries:
    try:
        cur.execute(sql)
        print(f"{name}: {cur.fetchone()[0]}")
    except Exception as e:
        conn.rollback()
        print(f"{name}: ERROR {e}")

print("\n=== ci_player_profile_facts by fact_key ===")
cur.execute("SELECT fact_key, fact_origin, COUNT(*) FROM ci_player_profile_facts GROUP BY 1, 2 ORDER BY 3 DESC")
for r in cur.fetchall():
    print(f"  {r[0]} ({r[1]}): {r[2]}")

print("\n=== Top formats in matches ===")
cur.execute("SELECT format, COUNT(*) FROM matches GROUP BY 1 ORDER BY 2 DESC")
for r in cur.fetchall():
    print(f"  {r[0]}: {r[1]}")

conn.close()
