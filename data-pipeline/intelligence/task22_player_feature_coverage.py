"""
Task 22: Read-only Point-in-Time-Safe Player Intelligence Feature Coverage Report.
Checks how much player intelligence data is available strictly BEFORE match_date
for historical T20/ODI matches (zero champion model modifications).
"""
import json
import os
import psycopg2
from dotenv import load_dotenv

load_dotenv(os.path.join("backend", ".env"))
conn = psycopg2.connect(os.environ["DATABASE_URL"].split("?")[0])
cur = conn.cursor()

cur.execute("""
    SELECT
      COUNT(*)::int AS total_players,
      COUNT(batting_style)::int AS with_batting_style,
      COUNT(bowling_style)::int AS with_bowling_style,
      COUNT(role)::int AS with_role,
      COUNT(date_of_birth)::int AS with_dob,
      COUNT(country)::int AS with_country
    FROM players
""")
p = cur.fetchone()

cur.execute("""
    SELECT fact_origin, COUNT(*)::int AS rows, COUNT(DISTINCT player_id)::int AS distinct_players
    FROM ci_player_profile_facts
    GROUP BY 1 ORDER BY 2 DESC
""")
facts = [{"origin": r[0], "rows": r[1], "distinctPlayers": r[2]} for r in cur.fetchall()]

cur.execute("""
    SELECT format, phase, COUNT(*)::int AS rows,
           SUM(CASE WHEN reliability = 'STRONG_SAMPLE' THEN 1 ELSE 0 END)::int AS strong_sample
    FROM ci_batter_bowler_matchups
    GROUP BY 1, 2 ORDER BY 1, 2
""")
matchups = [{"format": r[0], "phase": r[1], "rows": r[2], "strongSample": r[3]} for r in cur.fetchall()]

# Measure strict point-in-time historical coverage:
# For recent 500 completed T20 matches, how many have batters/bowlers with prior scorecards strictly < match_date?
cur.execute("""
    WITH recent_m AS (
      SELECT id, match_date FROM matches
      WHERE UPPER(format) = 'T20' AND winner_id IS NOT NULL
      ORDER BY match_date DESC, id DESC
      LIMIT 500
    ),
    m_cov AS (
      SELECT
        rm.id,
        COUNT(DISTINCT bs.player_id)::int AS batters,
        COUNT(DISTINCT CASE WHEN EXISTS (
          SELECT 1 FROM batting_scorecards prev_bs
          JOIN matches prev_m ON prev_m.id = prev_bs.match_id
          WHERE prev_bs.player_id = bs.player_id AND prev_m.match_date < rm.match_date
        ) THEN bs.player_id END)::int AS batters_with_prior_history
      FROM recent_m rm
      JOIN batting_scorecards bs ON bs.match_id = rm.id
      GROUP BY rm.id
    )
    SELECT
      COUNT(*)::int,
      COALESCE(SUM(batters), 0)::int,
      COALESCE(SUM(batters_with_prior_history), 0)::int
    FROM m_cov
""")
pit = cur.fetchone()
pit_pct = round(pit[2] * 100.0 / pit[1], 2) if pit[1] else 0.0

report = {
    "playersMasterCoverage": {
        "totalPlayers": p[0],
        "withBattingStyle": p[1],
        "withBowlingStyle": p[2],
        "withRole": p[3],
        "withDob": p[4],
        "withCountry": p[5],
    },
    "factsByOrigin": facts,
    "persistedMatchups": matchups,
    "pointInTimeHistoryCheck": {
        "sampleRecentCompletedT20Matches": pit[0],
        "totalBatterAppearances": pit[1],
        "appearancesWithStrictlyPriorHistory": pit[2],
        "coveragePct": pit_pct,
        "leakageGuarantee": "Uses prev_m.match_date < rm.match_date strictly",
    },
}
print(json.dumps(report, indent=2))
conn.close()
