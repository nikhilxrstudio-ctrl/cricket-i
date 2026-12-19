import json
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from providers.cricketdata_client import parse_overs_to_legal_balls


def ensure_data_source(conn, code: str, name: str, base_url: str) -> int:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO data_sources (code, name, base_url, license_name, commercial_allowed, is_active, last_synced_at, updated_at)
            VALUES (%s, %s, %s, 'Provider API Terms', false, true, %s, %s)
            ON CONFLICT (code) DO UPDATE SET last_synced_at = EXCLUDED.last_synced_at, updated_at = EXCLUDED.updated_at
            RETURNING id
            """,
            (code, name, base_url, datetime.now(timezone.utc), datetime.now(timezone.utc)),
        )
        return int(cur.fetchone()["id"])


def upsert_team(conn, source_id: int, name: str, short_name: Optional[str] = None, logo_url: Optional[str] = None) -> int:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO teams (source_id, name, short_name, logo_url, gender)
            VALUES (%s, %s, %s, %s, 'male')
            ON CONFLICT (name, gender) DO UPDATE
            SET short_name = COALESCE(EXCLUDED.short_name, teams.short_name),
                logo_url = COALESCE(EXCLUDED.logo_url, teams.logo_url)
            RETURNING id
            """,
            (source_id, name, short_name, logo_url),
        )
        return int(cur.fetchone()["id"])


def upsert_player(conn, source_id: int, name: str, external_id: Optional[str] = None) -> int:
    with conn.cursor() as cur:
        if external_id:
            cur.execute(
                """
                SELECT internal_id FROM provider_entity_maps
                WHERE source_code = 'cricketdata' AND entity_type = 'player' AND external_id = %s
                """,
                (external_id,),
            )
            mapped = cur.fetchone()
            if mapped:
                return int(mapped["internal_id"])

        cur.execute("SELECT id FROM players WHERE LOWER(name) = LOWER(%s) LIMIT 1", (name,))
        existing = cur.fetchone()
        if existing:
            pid = int(existing["id"])
        else:
            cur.execute(
                """
                INSERT INTO players (source_id, external_id, name, full_name)
                VALUES (%s, %s, %s, %s)
                RETURNING id
                """,
                (source_id, external_id, name, name),
            )
            pid = int(cur.fetchone()["id"])

        if external_id:
            cur.execute(
                """
                INSERT INTO provider_entity_maps (source_code, entity_type, external_id, internal_id)
                VALUES ('cricketdata', 'player', %s, %s)
                ON CONFLICT (source_code, entity_type, external_id) DO NOTHING
                """,
                (external_id, pid),
            )
        return pid


def find_existing_match_id(
    conn, source_id: int, external_match_id: str, fmt: str, team1_id: int, team2_id: int, start_dt: datetime
) -> tuple[Optional[int], bool]:
    """Return (match_id, uncertain_mapping_flag). Checks provider ID first, then strict team+format+date window."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id FROM matches WHERE source_id = %s AND external_match_id = %s LIMIT 1
            """,
            (source_id, external_match_id),
        )
        by_ext = cur.fetchone()
        if by_ext:
            return int(by_ext["id"]), False

        # Secondary check: same teams, same format, within +-1 day (e.g. pre-seeded scheduled fixture)
        date_min = (start_dt - timedelta(days=1)).date()
        date_max = (start_dt + timedelta(days=1)).date()
        cur.execute(
            """
            SELECT id FROM matches
            WHERE format = %s
              AND match_date BETWEEN %s AND %s
              AND ((team1_id = %s AND team2_id = %s) OR (team1_id = %s AND team2_id = %s))
            LIMIT 2
            """,
            (fmt, date_min, date_max, team1_id, team2_id, team2_id, team1_id),
        )
        candidates = cur.fetchall()
        if len(candidates) == 1:
            return int(candidates[0]["id"]), False
        if len(candidates) > 1:
            # Ambiguous double-header or duplicate: flag uncertain instead of merging blindly
            return None, True
        return None, False


def upsert_discovered_match(conn, source_id: int, fx: dict[str, Any]) -> tuple[int, str]:
    """Idempotently insert or update a discovered match, its innings, and live_fixture_state. Returns (match_id, action)."""
    t1_id = upsert_team(conn, source_id, fx["team1"]["name"], fx["team1"].get("shortName"), fx["team1"].get("logoUrl"))
    t2_id = upsert_team(conn, source_id, fx["team2"]["name"], fx["team2"].get("shortName"), fx["team2"].get("logoUrl"))

    existing_id, uncertain = find_existing_match_id(
        conn, source_id, fx["externalMatchId"], fx["format"], t1_id, t2_id, fx["startDatetime"]
    )

    innings_list = fx.get("innings") or []
    latest_inn_num = innings_list[-1]["inningsNumber"] if innings_list else None
    target_runs = (innings_list[0]["runs"] + 1) if len(innings_list) >= 2 and fx["format"] != "TEST" else None
    now = datetime.now(timezone.utc)

    with conn.cursor() as cur:
        if existing_id:
            cur.execute(
                """
                UPDATE matches
                SET is_live = %s,
                    match_status = %s,
                    lifecycle_status = CASE
                      WHEN lifecycle_status = 'FINALIZED' THEN 'FINALIZED'
                      ELSE %s
                    END,
                    current_innings_number = COALESCE(%s, current_innings_number),
                    target_runs = COALESCE(%s, target_runs),
                    provider_updated_at = %s,
                    live_note = %s
                WHERE id = %s
                """,
                (
                    fx["isLive"],
                    fx["statusText"],
                    fx["lifecycleStatus"],
                    latest_inn_num,
                    target_runs,
                    now,
                    fx["statusText"],
                    existing_id,
                ),
            )
            match_id = existing_id
            action = "updated"
        else:
            ext_id_to_store = f"{fx['externalMatchId']}__pending" if uncertain else fx["externalMatchId"]
            cur.execute(
                """
                INSERT INTO matches (
                  source_id, external_match_id, format, match_type, match_date, start_datetime,
                  team1_id, team2_id, is_live, match_status, lifecycle_status,
                  current_innings_number, target_runs, provider_updated_at, live_note, data_completeness
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'SCORE_ONLY')
                ON CONFLICT (source_id, external_match_id) DO UPDATE
                SET is_live = EXCLUDED.is_live,
                    match_status = EXCLUDED.match_status,
                    provider_updated_at = EXCLUDED.provider_updated_at
                RETURNING id
                """,
                (
                    source_id,
                    ext_id_to_store,
                    fx["format"],
                    fx["format"],
                    fx["startDatetime"].date(),
                    fx["startDatetime"],
                    t1_id,
                    t2_id,
                    fx["isLive"],
                    fx["statusText"],
                    fx["lifecycleStatus"],
                    latest_inn_num,
                    target_runs,
                    now,
                    fx["statusText"],
                ),
            )
            match_id = int(cur.fetchone()["id"])
            action = "inserted"

        for inn in innings_list:
            bat_id = t2_id if inn["battingTeamName"] == fx["team2"]["name"] else t1_id
            bowl_id = t2_id if bat_id == t1_id else t1_id
            cur.execute(
                """
                INSERT INTO match_innings (
                  match_id, innings_number, batting_team_id, bowling_team_id,
                  total_runs, total_wickets, overs_bowled, legal_balls
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (match_id, innings_number) DO UPDATE
                SET total_runs = EXCLUDED.total_runs,
                    total_wickets = EXCLUDED.total_wickets,
                    overs_bowled = EXCLUDED.overs_bowled,
                    legal_balls = EXCLUDED.legal_balls
                """,
                (
                    match_id,
                    inn["inningsNumber"],
                    bat_id,
                    bowl_id,
                    inn["runs"],
                    inn["wickets"],
                    inn["overs"],
                    inn["legalBalls"],
                ),
            )

        cur.execute(
            """
            INSERT INTO live_fixture_states (
              match_id, source_code, freshness_status, pending_review,
              last_successful_sync_at, last_attempted_sync_at, raw_provider_payload, updated_at
            )
            VALUES (%s, 'cricketdata', 'FRESH', %s, %s, %s, %s::jsonb, %s)
            ON CONFLICT (match_id) DO UPDATE
            SET freshness_status = 'FRESH',
                pending_review = EXCLUDED.pending_review,
                last_successful_sync_at = EXCLUDED.last_successful_sync_at,
                last_attempted_sync_at = EXCLUDED.last_attempted_sync_at,
                raw_provider_payload = EXCLUDED.raw_provider_payload,
                updated_at = EXCLUDED.updated_at
            """,
            (match_id, uncertain, now, now, json.dumps(fx.get("raw") or {}), now),
        )

    return match_id, action


def finalize_match_scorecard(conn, source_id: int, match_id: int, sc: dict[str, Any]) -> bool:
    """Idempotently store final result, innings, batting_scorecards, and bowling_scorecards in one transaction."""
    detailed = sc.get("detailedInnings") or []
    if not detailed:
        return False

    t1_id = upsert_team(conn, source_id, sc["team1"]["name"])
    t2_id = upsert_team(conn, source_id, sc["team2"]["name"])

    winner_id = None
    if sc.get("matchWinner"):
        mw = sc["matchWinner"].lower()
        if mw in sc["team1"]["name"].lower():
            winner_id = t1_id
        elif mw in sc["team2"]["name"].lower():
            winner_id = t2_id

    now = datetime.now(timezone.utc)
    with conn.cursor() as cur:
        for inn in detailed:
            label = inn.get("inningLabel", "").lower()
            bat_id = t2_id if sc["team2"]["name"].lower() in label else t1_id
            bowl_id = t2_id if bat_id == t1_id else t1_id
            legal_balls = parse_overs_to_legal_balls(inn["overs"], 6)

            cur.execute(
                """
                INSERT INTO match_innings (
                  match_id, innings_number, batting_team_id, bowling_team_id,
                  total_runs, total_wickets, overs_bowled, legal_balls, extras_total
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (match_id, innings_number) DO UPDATE
                SET total_runs = EXCLUDED.total_runs,
                    total_wickets = EXCLUDED.total_wickets,
                    overs_bowled = EXCLUDED.overs_bowled,
                    legal_balls = EXCLUDED.legal_balls,
                    extras_total = EXCLUDED.extras_total
                RETURNING id
                """,
                (
                    match_id,
                    inn["inningsNumber"],
                    bat_id,
                    bowl_id,
                    inn["runs"],
                    inn["wickets"],
                    inn["overs"],
                    legal_balls,
                    inn["extrasTotal"],
                ),
            )
            innings_id = int(cur.fetchone()["id"])

            for b in inn.get("batting") or []:
                pid = upsert_player(conn, source_id, b["playerName"], b.get("externalPlayerId"))
                cur.execute(
                    """
                    INSERT INTO batting_scorecards (
                      match_id, innings_id, player_id, batting_position,
                      runs, balls_faced, fours, sixes, strike_rate,
                      is_out, dismissal_kind, dismissal_text
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (innings_id, player_id) DO UPDATE
                    SET batting_position = EXCLUDED.batting_position,
                        runs = EXCLUDED.runs,
                        balls_faced = EXCLUDED.balls_faced,
                        fours = EXCLUDED.fours,
                        sixes = EXCLUDED.sixes,
                        strike_rate = EXCLUDED.strike_rate,
                        is_out = EXCLUDED.is_out,
                        dismissal_kind = EXCLUDED.dismissal_kind,
                        dismissal_text = EXCLUDED.dismissal_text
                    """,
                    (
                        match_id,
                        innings_id,
                        pid,
                        b["battingPosition"],
                        b["runs"],
                        b["ballsFaced"],
                        b["fours"],
                        b["sixes"],
                        b["strikeRate"],
                        b["isOut"],
                        b["dismissalKind"],
                        b["dismissalText"],
                    ),
                )

            for bw in inn.get("bowling") or []:
                pid = upsert_player(conn, source_id, bw["playerName"], bw.get("externalPlayerId"))
                cur.execute(
                    """
                    INSERT INTO bowling_scorecards (
                      match_id, innings_id, player_id, overs, balls_bowled,
                      maidens, runs_conceded, wickets, economy, wides, noballs
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (innings_id, player_id) DO UPDATE
                    SET overs = EXCLUDED.overs,
                        balls_bowled = EXCLUDED.balls_bowled,
                        maidens = EXCLUDED.maidens,
                        runs_conceded = EXCLUDED.runs_conceded,
                        wickets = EXCLUDED.wickets,
                        economy = EXCLUDED.economy,
                        wides = EXCLUDED.wides,
                        noballs = EXCLUDED.noballs
                    """,
                    (
                        match_id,
                        innings_id,
                        pid,
                        bw["overs"],
                        bw["ballsBowled"],
                        bw["maidens"],
                        bw["runsConceded"],
                        bw["wickets"],
                        bw["economy"],
                        bw["wides"],
                        bw["noballs"],
                    ),
                )

        cur.execute(
            """
            UPDATE matches
            SET is_live = false,
                winner_id = COALESCE(%s, winner_id),
                result_type = COALESCE(result_type, 'win'),
                match_status = %s,
                lifecycle_status = 'FINALIZED',
                finalization_status = 'FINALIZED',
                finalized_at = %s,
                data_completeness = 'SCORECARD_ONLY',
                provider_updated_at = %s
            WHERE id = %s
            """,
            (winner_id, sc["statusText"], now, now, match_id),
        )
    return True
