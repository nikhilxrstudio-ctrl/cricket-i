"""Validation, idempotent PostgreSQL persistence, and duplicate-fixture cleanup for CricketLiveIntelligenceAgent."""
from datetime import datetime, timezone
from typing import Any

from live_agent.models import CollectedMatchOutcome, MonitoredMatch
from providers.cricketdata_client import parse_overs_to_legal_balls


def apply_validated_outcome(conn, match: MonitoredMatch, outcome: CollectedMatchOutcome) -> dict[str, Any]:
    """Idempotently persist validated status/result/toss updates without overwriting FINALIZED data."""
    if match.lifecycle_status == "FINALIZED":
        return {"match_id": match.id, "action": "skipped_already_finalized"}

    now = datetime.now(timezone.utc)
    toss_winner_id = None
    if outcome.toss_winner_name:
        if outcome.toss_winner_name.lower() == match.team1_name.lower():
            toss_winner_id = match.team1_id
        elif outcome.toss_winner_name.lower() == match.team2_name.lower():
            toss_winner_id = match.team2_id

    completeness = "PARTIAL" if outcome.lifecycle_status == "COMPLETED_PENDING_DETAILS" else (match.data_completeness or "NONE")
    finalization_status = "PENDING" if outcome.lifecycle_status == "COMPLETED_PENDING_DETAILS" else ("LIVE" if outcome.is_live else "PENDING")

    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE matches
            SET is_live = %s,
                lifecycle_status = CASE
                  WHEN lifecycle_status = 'FINALIZED' THEN 'FINALIZED'
                  ELSE %s
                END,
                match_status = %s,
                winner_id = COALESCE(%s, winner_id),
                result_type = COALESCE(%s, result_type),
                win_margin_runs = COALESCE(%s, win_margin_runs),
                win_margin_wickets = COALESCE(%s, win_margin_wickets),
                toss_winner_id = COALESCE(%s, toss_winner_id),
                toss_decision = COALESCE(%s, toss_decision),
                target_runs = COALESCE(%s, target_runs),
                current_innings_number = COALESCE(%s, current_innings_number),
                source_url = COALESCE(%s, source_url),
                data_completeness = CASE
                  WHEN data_completeness = 'FULL' THEN 'FULL'
                  ELSE %s
                END,
                finalization_status = CASE
                  WHEN finalization_status = 'FINALIZED' THEN 'FINALIZED'
                  ELSE %s
                END,
                provider_updated_at = %s,
                live_note = %s
            WHERE id = %s
            RETURNING id, lifecycle_status, is_live, winner_id, match_status
            """,
            (
                outcome.is_live,
                outcome.lifecycle_status,
                outcome.match_status_text,
                outcome.winner_team_id,
                outcome.result_type,
                outcome.win_margin_runs,
                outcome.win_margin_wickets,
                toss_winner_id,
                outcome.toss_decision,
                outcome.target_runs,
                outcome.current_innings_number,
                outcome.source_url,
                completeness,
                finalization_status,
                now,
                f"[{outcome.source_name}] {outcome.evidence_summary[:220]}",
                match.id,
            ),
        )
        updated = cur.fetchone()

        # Idempotently upsert verified innings score snapshots if supplied and no Cricsheet deliveries exist
        if outcome.innings_snapshots:
            cur.execute("SELECT COUNT(*) AS cnt FROM match_deliveries WHERE match_id = %s", (match.id,))
            deliv_cnt = int(cur.fetchone()["cnt"])
            if deliv_cnt == 0:
                for snap in outcome.innings_snapshots:
                    t_name = str(snap.get("teamName") or "")
                    if t_name.lower() == match.team1_name.lower():
                        bat_id, bowl_id = match.team1_id, match.team2_id
                    else:
                        bat_id, bowl_id = match.team2_id, match.team1_id
                    overs_val = float(snap.get("oversText") or 0.0)
                    legal_balls = parse_overs_to_legal_balls(overs_val)
                    inn_num = int(snap["inningsNumber"])
                    new_runs = int(snap["runs"])
                    new_wkts = int(snap["wickets"])

                    # Stale-snapshot guard: never overwrite higher score/overs in the same innings
                    cur.execute(
                        "SELECT total_runs, total_wickets, legal_balls FROM match_innings WHERE match_id = %s AND innings_number = %s",
                        (match.id, inn_num),
                    )
                    existing_inn = cur.fetchone()
                    if existing_inn:
                        ex_runs = int(existing_inn["total_runs"])
                        ex_balls = int(existing_inn["legal_balls"])
                        if new_runs < ex_runs or (new_runs == ex_runs and legal_balls < ex_balls):
                            continue

                    cur.execute(
                        """
                        INSERT INTO match_innings (match_id, innings_number, batting_team_id, bowling_team_id, total_runs, total_wickets, overs_bowled, legal_balls)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (match_id, innings_number) DO UPDATE
                        SET batting_team_id = EXCLUDED.batting_team_id,
                            bowling_team_id = EXCLUDED.bowling_team_id,
                            total_runs = EXCLUDED.total_runs,
                            total_wickets = EXCLUDED.total_wickets,
                            overs_bowled = EXCLUDED.overs_bowled,
                            legal_balls = EXCLUDED.legal_balls
                        """,
                        (
                            match.id,
                            inn_num,
                            bat_id,
                            bowl_id,
                            new_runs,
                            new_wkts,
                            overs_val,
                            legal_balls,
                        ),
                    )
                latest_snap = outcome.innings_snapshots[-1]
                latest_ov = float(latest_snap.get("oversText") or 0.0)
                latest_lb = parse_overs_to_legal_balls(latest_ov)
                cur.execute(
                    """
                    SELECT score, wickets, legal_balls FROM live_match_snapshots
                    WHERE match_id = %s ORDER BY captured_at DESC LIMIT 1
                    """,
                    (match.id,),
                )
                prev_snap = cur.fetchone()
                if (
                    not prev_snap
                    or int(prev_snap["score"]) != int(latest_snap["runs"])
                    or int(prev_snap["wickets"]) != int(latest_snap["wickets"])
                    or int(prev_snap["legal_balls"]) != latest_lb
                ):
                    cur.execute(
                        """
                        INSERT INTO live_match_snapshots (match_id, innings_number, score, wickets, overs, legal_balls)
                        VALUES (%s, %s, %s, %s, %s, %s)
                        """,
                        (
                            match.id,
                            int(latest_snap["inningsNumber"]),
                            int(latest_snap["runs"]),
                            int(latest_snap["wickets"]),
                            latest_ov,
                            latest_lb,
                        ),
                    )
    conn.commit()
    return {
        "match_id": match.id,
        "action": "updated",
        "lifecycle_status": updated["lifecycle_status"] if updated else outcome.lifecycle_status,
        "winner_id": updated["winner_id"] if updated else outcome.winner_team_id,
        "source": outcome.source_name,
    }


def reconcile_duplicate_scheduled_matches(conn) -> int:
    """Merge duplicate SCHEDULED fixtures sharing same teams + match_date + format (e.g. 2776 & 2790)."""
    merged = 0
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT m1.id AS keep_id, m2.id AS dup_id
            FROM matches m1
            JOIN matches m2
              ON m1.id < m2.id
             AND m1.match_date = m2.match_date
             AND m1.format = m2.format
             AND (
               (m1.team1_id = m2.team1_id AND m1.team2_id = m2.team2_id)
               OR (m1.team1_id = m2.team2_id AND m1.team2_id = m2.team1_id)
             )
            WHERE m2.lifecycle_status = 'SCHEDULED'
              AND NOT EXISTS (SELECT 1 FROM match_innings mi WHERE mi.match_id = m2.id)
              AND NOT EXISTS (SELECT 1 FROM match_deliveries md WHERE md.match_id = m2.id)
            """
        )
        pairs = cur.fetchall()
        for p in pairs:
            cur.execute("DELETE FROM matches WHERE id = %s", (p["dup_id"],))
            merged += 1
    if merged:
        conn.commit()
    return merged
