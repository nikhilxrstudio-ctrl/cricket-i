"""Precompute and refresh dashboard_summary_snapshots for fast /api/dashboard/overview."""
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common.database import get_connection


def refresh_summary() -> dict:
    started = time.time()
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) AS c FROM matches")
            total_matches = int(cur.fetchone()["c"])
            cur.execute("SELECT COUNT(*) AS c FROM match_deliveries")
            total_deliveries = int(cur.fetchone()["c"])

            cur.execute(
                """
                SELECT v.id, v.name, v.city, COUNT(m.id)::int AS matches
                FROM venues v JOIN matches m ON m.venue_id = v.id
                GROUP BY v.id, v.name, v.city
                ORDER BY matches DESC LIMIT 5
                """
            )
            top_venues = [dict(r) for r in cur.fetchall()]

            cur.execute(
                """
                SELECT v.id, v.name, v.city, COUNT(DISTINCT m.id)::int AS matches,
                       ROUND(AVG(mi.total_runs)::numeric, 1)::float AS avg_score
                FROM venues v
                JOIN matches m ON m.venue_id = v.id AND m.format = 'T20'
                JOIN match_innings mi ON mi.match_id = m.id
                GROUP BY v.id, v.name, v.city
                HAVING COUNT(DISTINCT m.id) >= 5
                ORDER BY avg_score DESC LIMIT 5
                """
            )
            top_t20_venues = [dict(r) for r in cur.fetchall()]

            cur.execute(
                """
                SELECT v.id, v.name, v.city, COUNT(DISTINCT m.id)::int AS matches,
                       ROUND(AVG(mi.total_runs)::numeric, 1)::float AS avg_score
                FROM venues v
                JOIN matches m ON m.venue_id = v.id AND m.format = 'ODI'
                JOIN match_innings mi ON mi.match_id = m.id
                GROUP BY v.id, v.name, v.city
                HAVING COUNT(DISTINCT m.id) >= 5
                ORDER BY avg_score DESC LIMIT 5
                """
            )
            top_odi_venues = [dict(r) for r in cur.fetchall()]

            cur.execute(
                """
                SELECT bs.player_id AS "playerId", COALESCE(p.full_name, p.name) AS "playerName",
                       p.image_url AS "imageUrl", COUNT(bs.id)::int AS innings,
                       SUM(bs.runs)::int AS runs, SUM(bs.balls_faced)::int AS "ballsFaced"
                FROM batting_scorecards bs
                JOIN players p ON p.id = bs.player_id
                GROUP BY bs.player_id, p.full_name, p.name, p.image_url
                ORDER BY runs DESC LIMIT 10
                """
            )
            top_run_scorers = [dict(r) for r in cur.fetchall()]

            cur.execute(
                """
                SELECT bw.player_id AS "playerId", COALESCE(p.full_name, p.name) AS "playerName",
                       p.image_url AS "imageUrl", COUNT(bw.id)::int AS innings,
                       SUM(bw.wickets)::int AS wickets, SUM(bw.runs_conceded)::int AS "runsConceded"
                FROM bowling_scorecards bw
                JOIN players p ON p.id = bw.player_id
                GROUP BY bw.player_id, p.full_name, p.name, p.image_url
                ORDER BY wickets DESC LIMIT 10
                """
            )
            top_wicket_takers = [dict(r) for r in cur.fetchall()]

            # Single-pass PvP aggregation over match_deliveries (replaces 2 separate scans!)
            cur.execute(
                """
                WITH pvp AS (
                  SELECT d.batter_id, d.bowler_id,
                         SUM(d.runs_batter)::int AS runs,
                         COUNT(*) FILTER (WHERE d.wide_runs = 0)::int AS balls,
                         COUNT(*) FILTER (
                           WHERE d.is_wicket AND d.player_out_id = d.batter_id
                             AND LOWER(COALESCE(d.wicket_kind,'')) NOT IN ('run out','retired hurt','retired out','obstructing the field')
                         )::int AS dismissals
                  FROM match_deliveries d
                  GROUP BY d.batter_id, d.bowler_id
                )
                SELECT 'runs' AS kind, p.batter_id, b.name AS batter_name, p.bowler_id, bw.name AS bowler_name, p.runs, p.balls, p.dismissals
                FROM (SELECT * FROM pvp ORDER BY runs DESC LIMIT 5) p
                JOIN players b ON b.id = p.batter_id JOIN players bw ON bw.id = p.bowler_id
                UNION ALL
                SELECT 'dismissals' AS kind, p.batter_id, b.name AS batter_name, p.bowler_id, bw.name AS bowler_name, p.runs, p.balls, p.dismissals
                FROM (SELECT * FROM pvp ORDER BY dismissals DESC, balls ASC LIMIT 5) p
                JOIN players b ON b.id = p.batter_id JOIN players bw ON bw.id = p.bowler_id
                """
            )
            pvp_rows = [dict(r) for r in cur.fetchall()]
            pvp_runs = [{k: v for k, v in r.items() if k != "kind"} for r in pvp_rows if r["kind"] == "runs"]
            pvp_dismissals = [{k: v for k, v in r.items() if k != "kind"} for r in pvp_rows if r["kind"] == "dismissals"]

            payload = {
                "topVenuesByMatches": top_venues,
                "highestScoringVenuesByFormat": {"T20": top_t20_venues, "ODI": top_odi_venues},
                "pvpHighlights": {"topMatchupRuns": pvp_runs, "topMatchupDismissals": pvp_dismissals},
                "topRunScorers": top_run_scorers,
                "topWicketTakers": top_wicket_takers,
            }

            cur.execute(
                """
                INSERT INTO dashboard_summary_snapshots (
                  summary_key, total_matches, total_deliveries, payload_json, source_info, updated_at
                )
                VALUES ('overview_heavy_aggregates', %s, %s, %s::jsonb, 'Python single-pass PostgreSQL summary', %s)
                ON CONFLICT (summary_key) DO UPDATE
                SET total_matches = EXCLUDED.total_matches,
                    total_deliveries = EXCLUDED.total_deliveries,
                    payload_json = EXCLUDED.payload_json,
                    source_info = EXCLUDED.source_info,
                    updated_at = EXCLUDED.updated_at
                """,
                (total_matches, total_deliveries, json.dumps(payload), datetime.now(timezone.utc)),
            )

    return {
        "totalMatches": total_matches,
        "totalDeliveries": total_deliveries,
        "durationMs": int((time.time() - started) * 1000),
    }


if __name__ == "__main__":
    print(refresh_summary())
