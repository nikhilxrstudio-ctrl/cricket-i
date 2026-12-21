"""
Task 23: Full-Population Eligible Phase-Level Matchup Persistence & Reconciliation.
Persists ALL eligible batter-vs-bowler pairs (>= 24 legal balls faced) across T20 & ODI
into existing `ci_batter_bowler_matchups` table (ALL + POWERPLAY + MIDDLE + DEATH),
using clean PostgreSQL aggregation (no giant VALUES strings, fast set-based upsert).
LOCAL DEV ONLY.
"""
import argparse
import os
import time
import psycopg2
from dotenv import load_dotenv

NON_BOWLER = (
    "run out", "retired hurt", "retired out", "retired not out",
    "obstructing the field", "handled the ball", "timed out",
)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--min-balls", type=int, default=24)
    args = parser.parse_args()

    load_dotenv(os.path.join("backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    conn = psycopg2.connect(db_url.split("?")[0])
    cur = conn.cursor()

    total_upserted = 0
    for fmt, pp_end, mid_end in [("T20", 6, 15), ("ODI", 10, 40)]:
        t0 = time.time()
        print(f"=== Persisting ALL eligible {fmt} pairs (>= {args.min_balls} balls) ===")

        # 1. Upsert phase rows (POWERPLAY / MIDDLE / DEATH) set-based inside PostgreSQL
        cur.execute(
            f"""
            WITH eligible AS (
              SELECT d.batter_id, d.bowler_id
              FROM match_deliveries d
              JOIN matches m ON m.id = d.match_id
              WHERE UPPER(m.format) = %s
                AND d.batter_id IS NOT NULL
                AND d.bowler_id IS NOT NULL
              GROUP BY d.batter_id, d.bowler_id
              HAVING SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END) >= %s
            ),
            phase_agg AS (
              SELECT
                d.batter_id,
                d.bowler_id,
                %s::text AS format,
                CASE
                  WHEN d.over_number < {pp_end} THEN 'POWERPLAY'
                  WHEN d.over_number < {mid_end} THEN 'MIDDLE'
                  ELSE 'DEATH'
                END AS phase,
                COUNT(DISTINCT d.match_id)::int AS matches,
                SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END)::int AS balls,
                COALESCE(SUM(d.runs_batter), 0)::int AS runs,
                SUM(CASE WHEN d.is_wicket AND d.player_out_id = d.batter_id
                  AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN %s THEN 1 ELSE 0 END)::int AS dismissals,
                SUM(CASE WHEN d.wide_runs = 0 AND d.runs_batter = 0 THEN 1 ELSE 0 END)::int AS dots,
                SUM(CASE WHEN d.runs_batter = 4 THEN 1 ELSE 0 END)::int AS fours,
                SUM(CASE WHEN d.runs_batter = 6 THEN 1 ELSE 0 END)::int AS sixes
              FROM match_deliveries d
              JOIN matches m ON m.id = d.match_id
              JOIN eligible e ON e.batter_id = d.batter_id AND e.bowler_id = d.bowler_id
              WHERE UPPER(m.format) = %s
              GROUP BY d.batter_id, d.bowler_id, 4
            )
            INSERT INTO ci_batter_bowler_matchups (
              batter_id, bowler_id, format, phase, matches, balls, runs, dismissals,
              dots, fours, sixes, strike_rate, average, dot_ball_pct, boundary_pct,
              reliability, source_code, updated_at
            )
            SELECT
              batter_id, bowler_id, format, phase, matches, balls, runs, dismissals,
              dots, fours, sixes,
              CASE WHEN balls > 0 THEN ROUND((runs * 100.0 / balls)::numeric, 2)::float ELSE NULL END,
              CASE WHEN dismissals > 0 THEN ROUND((runs * 1.0 / dismissals)::numeric, 2)::float ELSE NULL END,
              CASE WHEN balls > 0 THEN ROUND((dots * 100.0 / balls)::numeric, 1)::float ELSE NULL END,
              CASE WHEN balls > 0 THEN ROUND(((fours + sixes) * 100.0 / balls)::numeric, 1)::float ELSE NULL END,
              CASE WHEN balls <= 0 THEN 'NO_DATA' WHEN balls < 18 THEN 'LOW_SAMPLE' WHEN balls < 48 THEN 'MODERATE_SAMPLE' ELSE 'STRONG_SAMPLE' END,
              'cricsheet_stats_engine',
              NOW()
            FROM phase_agg
            ON CONFLICT (batter_id, bowler_id, format, phase) DO UPDATE SET
              matches = EXCLUDED.matches,
              balls = EXCLUDED.balls,
              runs = EXCLUDED.runs,
              dismissals = EXCLUDED.dismissals,
              dots = EXCLUDED.dots,
              fours = EXCLUDED.fours,
              sixes = EXCLUDED.sixes,
              strike_rate = EXCLUDED.strike_rate,
              average = EXCLUDED.average,
              dot_ball_pct = EXCLUDED.dot_ball_pct,
              boundary_pct = EXCLUDED.boundary_pct,
              reliability = EXCLUDED.reliability,
              updated_at = NOW()
            """,
            (fmt, args.min_balls, fmt, NON_BOWLER, fmt),
        )
        ph_count = cur.rowcount

        # 2. Upsert ALL rows directly from phase rows (with exact distinct match count from deliveries)
        cur.execute(
            """
            WITH phase_sum AS (
              SELECT
                batter_id, bowler_id, format,
                SUM(balls)::int AS balls,
                SUM(runs)::int AS runs,
                SUM(dismissals)::int AS dismissals,
                SUM(dots)::int AS dots,
                SUM(fours)::int AS fours,
                SUM(sixes)::int AS sixes,
                MAX(matches)::int AS matches
              FROM ci_batter_bowler_matchups
              WHERE format = %s AND phase <> 'ALL'
              GROUP BY batter_id, bowler_id, format
            )
            INSERT INTO ci_batter_bowler_matchups (
              batter_id, bowler_id, format, phase, matches, balls, runs, dismissals,
              dots, fours, sixes, strike_rate, average, dot_ball_pct, boundary_pct,
              reliability, source_code, updated_at
            )
            SELECT
              batter_id, bowler_id, format, 'ALL', matches, balls, runs, dismissals,
              dots, fours, sixes,
              CASE WHEN balls > 0 THEN ROUND((runs * 100.0 / balls)::numeric, 2)::float ELSE NULL END,
              CASE WHEN dismissals > 0 THEN ROUND((runs * 1.0 / dismissals)::numeric, 2)::float ELSE NULL END,
              CASE WHEN balls > 0 THEN ROUND((dots * 100.0 / balls)::numeric, 1)::float ELSE NULL END,
              CASE WHEN balls > 0 THEN ROUND(((fours + sixes) * 100.0 / balls)::numeric, 1)::float ELSE NULL END,
              CASE WHEN balls <= 0 THEN 'NO_DATA' WHEN balls < 18 THEN 'LOW_SAMPLE' WHEN balls < 48 THEN 'MODERATE_SAMPLE' ELSE 'STRONG_SAMPLE' END,
              'cricsheet_stats_engine',
              NOW()
            FROM phase_sum
            ON CONFLICT (batter_id, bowler_id, format, phase) DO UPDATE SET
              matches = EXCLUDED.matches,
              balls = EXCLUDED.balls,
              runs = EXCLUDED.runs,
              dismissals = EXCLUDED.dismissals,
              dots = EXCLUDED.dots,
              fours = EXCLUDED.fours,
              sixes = EXCLUDED.sixes,
              strike_rate = EXCLUDED.strike_rate,
              average = EXCLUDED.average,
              dot_ball_pct = EXCLUDED.dot_ball_pct,
              boundary_pct = EXCLUDED.boundary_pct,
              reliability = EXCLUDED.reliability,
              updated_at = NOW()
            """,
            (fmt,),
        )
        all_count = cur.rowcount
        conn.commit()
        total_upserted += ph_count + all_count
        print(f"  {fmt}: phase_rows={ph_count}, all_rows={all_count} in {time.time()-t0:.2f}s")

    # Full-population reconciliation check
    cur.execute("""
        WITH all_rows AS (
          SELECT batter_id, bowler_id, format, balls, runs, dismissals
          FROM ci_batter_bowler_matchups WHERE phase = 'ALL'
        ),
        ph_sum AS (
          SELECT batter_id, bowler_id, format, SUM(balls) AS balls, SUM(runs) AS runs, SUM(dismissals) AS dismissals
          FROM ci_batter_bowler_matchups WHERE phase <> 'ALL'
          GROUP BY batter_id, bowler_id, format
        )
        SELECT a.format,
               COUNT(*)::int AS total_pairs,
               SUM(CASE WHEN a.balls = p.balls AND a.runs = p.runs AND a.dismissals = p.dismissals THEN 1 ELSE 0 END)::int AS matched_pairs,
               SUM(CASE WHEN a.balls <> p.balls OR a.runs <> p.runs OR a.dismissals <> p.dismissals THEN 1 ELSE 0 END)::int AS mismatched_pairs
        FROM all_rows a
        JOIN ph_sum p ON p.batter_id = a.batter_id AND p.bowler_id = a.bowler_id AND p.format = a.format
        GROUP BY a.format ORDER BY a.format
    """)
    print("=== FULL-POPULATION RECONCILIATION ===")
    for r in cur.fetchall():
        print(f"  {r[0]}: total_pairs={r[1]}, matched={r[2]}, mismatched={r[3]}")

    cur.execute("SELECT COUNT(*)::int FROM ci_batter_bowler_matchups")
    print(f"TOTAL ROWS IN ci_batter_bowler_matchups: {cur.fetchone()[0]}")
    conn.close()


if __name__ == "__main__":
    main()
