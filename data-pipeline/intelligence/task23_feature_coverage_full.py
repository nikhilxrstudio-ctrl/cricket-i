"""
Task 23: Complete Point-in-Time-Safe Player Feature Coverage Audit (BATTERS + BOWLERS, T20 + ODI).
Strictly read-only. Guarantees prev_m.match_date < rm.match_date (zero future leakage).
"""
import json
import os
import psycopg2
from dotenv import load_dotenv

load_dotenv(os.path.join("backend", ".env"))
conn = psycopg2.connect(os.environ["DATABASE_URL"].split("?")[0])
cur = conn.cursor()

report = {"pointInTimeByFormat": {}, "profileCoverage": {}, "providerEntityMaps": {}, "matchupPopulation": {}}

# 1. Profile coverage
cur.execute("""
    SELECT COUNT(*)::int, COUNT(full_name)::int, COUNT(date_of_birth)::int,
           COUNT(country)::int, COUNT(batting_style)::int, COUNT(bowling_style)::int, COUNT(role)::int
    FROM players
""")
p = cur.fetchone()
report["profileCoverage"] = {
    "totalPlayers": p[0], "withFullName": p[1], "withDob": p[2],
    "withCountry": p[3], "withBattingStyle": p[4], "withBowlingStyle": p[5], "withRole": p[6],
}

# 2. Cross-platform IDs
cur.execute("SELECT source_code, COUNT(*)::int FROM provider_entity_maps WHERE entity_type = 'player' GROUP BY 1 ORDER BY 2 DESC")
report["providerEntityMaps"] = {r[0]: r[1] for r in cur.fetchall()}

# 3. Persisted matchup population summary
cur.execute("""
    SELECT format, phase, COUNT(*)::int AS rows,
           SUM(CASE WHEN reliability = 'STRONG_SAMPLE' THEN 1 ELSE 0 END)::int AS strong_sample
    FROM ci_batter_bowler_matchups
    GROUP BY 1, 2 ORDER BY 1, 2
""")
for fmt, ph, rows, strong in cur.fetchall():
    report["matchupPopulation"].setdefault(fmt, {})[ph] = {"rows": rows, "strongSample": strong}

# 4. Point-in-time strictly prior history coverage for BOTH batters AND bowlers (T20 & ODI)
for fmt in ["T20", "ODI"]:
    # Batters
    cur.execute("""
        WITH recent_m AS (
          SELECT id, match_date FROM matches
          WHERE UPPER(format) = %s AND winner_id IS NOT NULL
          ORDER BY match_date DESC, id DESC LIMIT 500
        )
        SELECT
          COUNT(DISTINCT rm.id)::int,
          COUNT(*)::int,
          SUM(CASE WHEN EXISTS (
            SELECT 1 FROM batting_scorecards prev_bs
            JOIN matches prev_m ON prev_m.id = prev_bs.match_id
            WHERE prev_bs.player_id = bs.player_id AND prev_m.match_date < rm.match_date
          ) THEN 1 ELSE 0 END)::int,
          SUM(CASE WHEN EXISTS (
            SELECT 1 FROM batting_scorecards prev_bs
            JOIN matches prev_m ON prev_m.id = prev_bs.match_id
            WHERE prev_bs.player_id = bs.player_id
              AND prev_m.match_date < rm.match_date
              AND prev_m.match_date >= rm.match_date - INTERVAL '180 days'
          ) THEN 1 ELSE 0 END)::int
        FROM recent_m rm
        JOIN batting_scorecards bs ON bs.match_id = rm.id
    """, (fmt,))
    bm, b_tot, b_prior, b_180 = cur.fetchone()

    # Bowlers
    cur.execute("""
        WITH recent_m AS (
          SELECT id, match_date FROM matches
          WHERE UPPER(format) = %s AND winner_id IS NOT NULL
          ORDER BY match_date DESC, id DESC LIMIT 500
        )
        SELECT
          COUNT(DISTINCT rm.id)::int,
          COUNT(*)::int,
          SUM(CASE WHEN EXISTS (
            SELECT 1 FROM bowling_scorecards prev_bw
            JOIN matches prev_m ON prev_m.id = prev_bw.match_id
            WHERE prev_bw.player_id = bw.player_id AND prev_m.match_date < rm.match_date
          ) THEN 1 ELSE 0 END)::int,
          SUM(CASE WHEN EXISTS (
            SELECT 1 FROM bowling_scorecards prev_bw
            JOIN matches prev_m ON prev_m.id = prev_bw.match_id
            WHERE prev_bw.player_id = bw.player_id
              AND prev_m.match_date < rm.match_date
              AND prev_m.match_date >= rm.match_date - INTERVAL '180 days'
          ) THEN 1 ELSE 0 END)::int
        FROM recent_m rm
        JOIN bowling_scorecards bw ON bw.match_id = rm.id
    """, (fmt,))
    wm, w_tot, w_prior, w_180 = cur.fetchone()

    report["pointInTimeByFormat"][fmt] = {
        "batters": {
            "matchesSampled": bm,
            "appearances": b_tot,
            "priorHistoryCount": b_prior,
            "priorHistoryPct": round(b_prior * 100.0 / b_tot, 2) if b_tot else 0.0,
            "recent180dFormCount": b_180,
            "recent180dFormPct": round(b_180 * 100.0 / b_tot, 2) if b_tot else 0.0,
        },
        "bowlers": {
            "matchesSampled": wm,
            "appearances": w_tot,
            "priorHistoryCount": w_prior,
            "priorHistoryPct": round(w_prior * 100.0 / w_tot, 2) if w_tot else 0.0,
            "recent180dFormCount": w_180,
            "recent180dFormPct": round(w_180 * 100.0 / w_tot, 2) if w_tot else 0.0,
        },
        "leakageGuarantee": "Strict prev_m.match_date < rm.match_date",
    }

print(json.dumps(report, indent=2))
conn.close()
