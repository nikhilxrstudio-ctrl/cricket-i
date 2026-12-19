"""Idempotent Cricsheet-to-PostgreSQL ingestion pipeline."""

import argparse
import json
import os
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import psycopg2
import psycopg2.extras
from dotenv import load_dotenv
from tqdm import tqdm

PIPELINE_ROOT = Path(__file__).resolve().parent.parent
PROJECT_ROOT = PIPELINE_ROOT.parent
sys.path.insert(0, str(PIPELINE_ROOT))

from download.cricsheet_downloader import DEFAULT_CRICSHEET_URL, ensure_cricsheet_data  # noqa: E402
from parsers.cricsheet_parser import NON_BOWLER_WICKET_KINDS, ParsedMatch, parse_cricsheet_file  # noqa: E402
from processors.weather_client import OpenMeteoClient  # noqa: E402
from validators.match_validator import validate_match  # noqa: E402


def get_db_connection(database_url: str):
    """Create a PostgreSQL connection from DATABASE_URL (stripping Prisma query params)."""
    clean_url = database_url.split("?")[0]
    return psycopg2.connect(clean_url)


def ensure_data_source(cur, source_url: str) -> int:
    """Ensure Cricsheet exists in data_sources and return its ID."""
    cur.execute(
        """
        INSERT INTO data_sources (code, name, base_url, license_name, commercial_allowed, is_active, coverage_notes, updated_at)
        VALUES ('cricsheet', 'Cricsheet', %s, 'ODC-By', true, true, 'Official ball-by-ball JSON archive', NOW())
        ON CONFLICT (code) DO UPDATE SET base_url = EXCLUDED.base_url, updated_at = NOW()
        RETURNING id
        """,
        (source_url,),
    )
    return cur.fetchone()[0]


def get_or_create_competition(cur, source_id: int, name: Optional[str], fmt: str, gender: str) -> Optional[int]:
    if not name:
        return None
    cur.execute(
        """
        INSERT INTO competitions (source_id, name, format, gender)
        VALUES (%s, %s, %s, %s)
        ON CONFLICT (source_id, name, gender) DO UPDATE SET format = COALESCE(competitions.format, EXCLUDED.format)
        RETURNING id
        """,
        (source_id, name, fmt, gender),
    )
    return cur.fetchone()[0]


def get_or_create_season(cur, competition_id: Optional[int], label: Optional[str]) -> Optional[int]:
    if not competition_id or not label:
        return None
    cur.execute(
        """
        INSERT INTO seasons (competition_id, label)
        VALUES (%s, %s)
        ON CONFLICT (competition_id, label) DO UPDATE SET label = EXCLUDED.label
        RETURNING id
        """,
        (competition_id, label),
    )
    return cur.fetchone()[0]


def get_or_create_team(cur, source_id: int, name: str, gender: str) -> int:
    cur.execute(
        """
        INSERT INTO teams (source_id, name, gender)
        VALUES (%s, %s, %s)
        ON CONFLICT (name, gender) DO UPDATE SET name = EXCLUDED.name
        RETURNING id
        """,
        (source_id, name, gender),
    )
    return cur.fetchone()[0]


def get_or_create_venue(
    cur,
    venue_name: Optional[str],
    city: Optional[str],
    weather_client: OpenMeteoClient,
) -> Tuple[Optional[int], Optional[float], Optional[float]]:
    if not venue_name:
        return None, None, None

    cur.execute(
        "SELECT id, latitude, longitude FROM venues WHERE name = %s AND (city = %s OR (city IS NULL AND %s IS NULL))",
        (venue_name, city, city),
    )
    row = cur.fetchone()
    if row:
        return row[0], row[1], row[2]

    coords = weather_client.geocode_city(city)
    lat, lon, tz, coord_src = (coords[0], coords[1], coords[2], "open-meteo-geocoding") if coords else (None, None, None, None)

    cur.execute(
        """
        INSERT INTO venues (name, city, latitude, longitude, timezone, coordinate_source)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (name, city) DO UPDATE SET
            latitude = COALESCE(venues.latitude, EXCLUDED.latitude),
            longitude = COALESCE(venues.longitude, EXCLUDED.longitude)
        RETURNING id, latitude, longitude
        """,
        (venue_name, city, lat, lon, tz, coord_src),
    )
    inserted = cur.fetchone()
    return inserted[0], inserted[1], inserted[2]


def get_or_create_player(cur, source_id: int, name: str, registry_id: Optional[str]) -> int:
    if registry_id:
        cur.execute(
            """
            INSERT INTO players (source_id, cricsheet_registry_id, name)
            VALUES (%s, %s, %s)
            ON CONFLICT (cricsheet_registry_id) DO UPDATE SET name = EXCLUDED.name
            RETURNING id
            """,
            (source_id, registry_id, name),
        )
        return cur.fetchone()[0]

    cur.execute("SELECT id FROM players WHERE name = %s AND cricsheet_registry_id IS NULL LIMIT 1", (name,))
    row = cur.fetchone()
    if row:
        return row[0]

    cur.execute("INSERT INTO players (source_id, name) VALUES (%s, %s) RETURNING id", (source_id, name))
    return cur.fetchone()[0]


def compute_overs_float(legal_balls: int, balls_per_over: int = 6) -> float:
    completed = legal_balls // balls_per_over
    rem = legal_balls % balls_per_over
    return float(f"{completed}.{rem}")


def ingest_match(
    cur,
    source_id: int,
    source_url: str,
    job_id: int,
    parsed: ParsedMatch,
    weather_client: OpenMeteoClient,
) -> Tuple[int, int, bool]:
    """Insert a single match, its innings, deliveries, derived scorecards, and optional weather."""
    comp_id = get_or_create_competition(cur, source_id, parsed.competition_name, parsed.format, parsed.gender)
    season_id = get_or_create_season(cur, comp_id, parsed.season_label)
    venue_id, lat, lon = get_or_create_venue(cur, parsed.venue_name, parsed.city, weather_client)

    team_ids: Dict[str, int] = {
        parsed.team1: get_or_create_team(cur, source_id, parsed.team1, parsed.gender),
        parsed.team2: get_or_create_team(cur, source_id, parsed.team2, parsed.gender),
    }

    toss_winner_id = team_ids.get(parsed.toss_winner) if parsed.toss_winner else None
    winner_id = team_ids.get(parsed.winner) if parsed.winner else None

    cur.execute(
        """
        INSERT INTO matches (
            source_id, external_match_id, competition_id, season_id, venue_id,
            format, match_type, gender, match_date, end_date, overs_limit, balls_per_over,
            team1_id, team2_id, toss_winner_id, toss_decision, winner_id, result_type,
            win_margin_runs, win_margin_wickets, player_of_match, raw_archive_path, source_url
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING id
        """,
        (
            source_id,
            parsed.external_match_id,
            comp_id,
            season_id,
            venue_id,
            parsed.format,
            parsed.match_type,
            parsed.gender,
            parsed.match_date,
            parsed.end_date,
            parsed.overs_limit,
            parsed.balls_per_over,
            team_ids[parsed.team1],
            team_ids[parsed.team2],
            toss_winner_id,
            parsed.toss_decision,
            winner_id,
            parsed.result_type,
            parsed.win_margin_runs,
            parsed.win_margin_wickets,
            parsed.player_of_match,
            parsed.raw_archive_path,
            source_url,
        ),
    )
    match_id = cur.fetchone()[0]

    # Resolve all players appearing in lineups or deliveries
    player_ids: Dict[str, int] = {}

    def resolve_player(name: Optional[str]) -> Optional[int]:
        if not name:
            return None
        if name not in player_ids:
            reg_id = parsed.registry_people.get(name)
            player_ids[name] = get_or_create_player(cur, source_id, name, reg_id)
        return player_ids[name]

    # Lineups & PlayerTeamHistory
    for team_name, plist in parsed.players_by_team.items():
        t_id = team_ids.get(team_name)
        if not t_id:
            continue
        for order_idx, pname in enumerate(plist, start=1):
            p_id = resolve_player(pname)
            if p_id is None:
                continue
            cur.execute(
                """
                INSERT INTO match_lineups (match_id, team_id, player_id, playing_xi_order)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (match_id, team_id, player_id) DO NOTHING
                """,
                (match_id, t_id, p_id, order_idx),
            )
            cur.execute(
                """
                INSERT INTO player_team_history (player_id, team_id, competition_id, season_id, first_seen_date, last_seen_date)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (player_id, team_id, competition_id, season_id) DO UPDATE SET
                    first_seen_date = LEAST(player_team_history.first_seen_date, EXCLUDED.first_seen_date),
                    last_seen_date = GREATEST(player_team_history.last_seen_date, EXCLUDED.last_seen_date)
                """,
                (p_id, t_id, comp_id, season_id, parsed.match_date, parsed.match_date),
            )

    total_deliveries_inserted = 0
    player_match_agg: Dict[int, Dict[str, Any]] = defaultdict(
        lambda: {"team_id": None, "runs": 0, "balls": 0, "fours": 0, "sixes": 0, "wickets": 0, "conceded": 0, "bowled": 0}
    )
    team_match_agg: Dict[int, Dict[str, Any]] = defaultdict(
        lambda: {"runs": 0, "wickets": 0, "extras": 0, "legal_balls": 0}
    )

    for inn in parsed.innings:
        bat_team_id = team_ids[inn.batting_team]
        bowl_team_id = team_ids[inn.bowling_team]

        inn_runs = sum(d.runs_total for d in inn.deliveries)
        inn_wickets = sum(1 for d in inn.deliveries if d.is_wicket)
        inn_legal_balls = sum(1 for d in inn.deliveries if d.is_legal_delivery)
        inn_extras = sum(d.runs_extras for d in inn.deliveries)
        inn_overs = compute_overs_float(inn_legal_balls, parsed.balls_per_over)

        team_match_agg[bat_team_id]["runs"] += inn_runs
        team_match_agg[bat_team_id]["wickets"] += inn_wickets
        team_match_agg[bat_team_id]["legal_balls"] += inn_legal_balls
        team_match_agg[bowl_team_id]["extras"] += inn_extras

        cur.execute(
            """
            INSERT INTO match_innings (
                match_id, innings_number, batting_team_id, bowling_team_id,
                total_runs, total_wickets, overs_bowled, legal_balls, extras_total,
                is_super_over, declared
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (
                match_id,
                inn.innings_number,
                bat_team_id,
                bowl_team_id,
                inn_runs,
                inn_wickets,
                inn_overs,
                inn_legal_balls,
                inn_extras,
                inn.is_super_over,
                inn.declared,
            ),
        )
        innings_id = cur.fetchone()[0]

        delivery_rows = []
        batting_cards: Dict[int, Dict[str, Any]] = {}
        bat_order = 0
        bowling_cards: Dict[int, Dict[str, Any]] = defaultdict(
            lambda: {
                "legal_balls": 0,
                "runs": 0,
                "wickets": 0,
                "wides": 0,
                "noballs": 0,
                "dots": 0,
                "over_runs": defaultdict(int),
                "over_legal_balls": defaultdict(int),
            }
        )

        for d in inn.deliveries:
            batter_id = resolve_player(d.batter_name)
            non_striker_id = resolve_player(d.non_striker_name)
            bowler_id = resolve_player(d.bowler_name)
            player_out_id = resolve_player(d.player_out_name)

            delivery_rows.append(
                (
                    match_id,
                    innings_id,
                    d.innings_number,
                    d.over_number,
                    d.delivery_number,
                    d.legal_ball_number,
                    d.is_legal_delivery,
                    batter_id,
                    non_striker_id,
                    bowler_id,
                    d.runs_batter,
                    d.runs_extras,
                    d.runs_total,
                    d.wide_runs,
                    d.noball_runs,
                    d.bye_runs,
                    d.legbye_runs,
                    d.penalty_runs,
                    d.is_wicket,
                    d.wicket_kind,
                    player_out_id,
                    d.fielder_name,
                )
            )

            # Batting card accumulation (wides do not count as balls faced)
            for pid in (batter_id, non_striker_id):
                if pid and pid not in batting_cards:
                    bat_order += 1
                    batting_cards[pid] = {
                        "pos": bat_order,
                        "runs": 0,
                        "balls": 0,
                        "fours": 0,
                        "sixes": 0,
                        "is_out": False,
                        "kind": None,
                        "bowler_id": None,
                        "fielder": None,
                    }

            if batter_id:
                bc = batting_cards[batter_id]
                bc["runs"] += d.runs_batter
                if d.wide_runs == 0:
                    bc["balls"] += 1
                if d.runs_batter == 4:
                    bc["fours"] += 1
                elif d.runs_batter == 6:
                    bc["sixes"] += 1

                pm = player_match_agg[batter_id]
                pm["team_id"] = pm["team_id"] or bat_team_id
                pm["runs"] += d.runs_batter
                if d.wide_runs == 0:
                    pm["balls"] += 1
                if d.runs_batter == 4:
                    pm["fours"] += 1
                elif d.runs_batter == 6:
                    pm["sixes"] += 1

            if d.is_wicket and player_out_id and player_out_id in batting_cards:
                bc_out = batting_cards[player_out_id]
                kind_lower = (d.wicket_kind or "").strip().lower()
                bc_out["is_out"] = kind_lower not in {"retired hurt", "retired not out"}
                bc_out["kind"] = d.wicket_kind
                bc_out["fielder"] = d.fielder_name
                if d.wicket_kind and d.wicket_kind.lower() not in NON_BOWLER_WICKET_KINDS:
                    bc_out["bowler_id"] = bowler_id

            # Bowling card accumulation (byes/legbyes/penalty excluded from bowler runs conceded)
            if bowler_id:
                bw = bowling_cards[bowler_id]
                bowler_runs = d.runs_batter + d.wide_runs + d.noball_runs
                bw["runs"] += bowler_runs
                bw["over_runs"][d.over_number] += bowler_runs
                if d.is_legal_delivery:
                    bw["legal_balls"] += 1
                    bw["over_legal_balls"][d.over_number] += 1
                    if d.runs_total == 0:
                        bw["dots"] += 1
                if d.wide_runs > 0:
                    bw["wides"] += 1
                if d.noball_runs > 0:
                    bw["noballs"] += 1

                is_bowler_wicket = d.is_wicket and (d.wicket_kind or "").lower() not in NON_BOWLER_WICKET_KINDS
                if is_bowler_wicket:
                    bw["wickets"] += 1

                pm_bw = player_match_agg[bowler_id]
                pm_bw["team_id"] = pm_bw["team_id"] or bowl_team_id
                pm_bw["conceded"] += bowler_runs
                if d.is_legal_delivery:
                    pm_bw["bowled"] += 1
                if is_bowler_wicket:
                    pm_bw["wickets"] += 1

        if delivery_rows:
            psycopg2.extras.execute_values(
                cur,
                """
                INSERT INTO match_deliveries (
                    match_id, innings_id, innings_number, over_number, delivery_number,
                    legal_ball_number, is_legal_delivery, batter_id, non_striker_id, bowler_id,
                    runs_batter, runs_extras, runs_total, wide_runs, noball_runs,
                    bye_runs, legbye_runs, penalty_runs, is_wicket, wicket_kind,
                    player_out_id, fielder_name
                ) VALUES %s
                """,
                delivery_rows,
                page_size=500,
            )
            total_deliveries_inserted += len(delivery_rows)

        if batting_cards:
            bat_rows = [
                (
                    match_id,
                    innings_id,
                    pid,
                    c["pos"],
                    c["runs"],
                    c["balls"],
                    c["fours"],
                    c["sixes"],
                    round((c["runs"] / c["balls"]) * 100, 2) if c["balls"] > 0 else 0.0,
                    c["is_out"],
                    c["kind"],
                    c["bowler_id"],
                    c["fielder"],
                )
                for pid, c in batting_cards.items()
            ]
            psycopg2.extras.execute_values(
                cur,
                """
                INSERT INTO batting_scorecards (
                    match_id, innings_id, player_id, batting_position, runs, balls_faced,
                    fours, sixes, strike_rate, is_out, dismissal_kind, bowler_id, fielder_name
                ) VALUES %s
                """,
                bat_rows,
            )

        if bowling_cards:
            bowl_rows = []
            for pid, bw in bowling_cards.items():
                lb = bw["legal_balls"]
                overs_f = compute_overs_float(lb, parsed.balls_per_over)
                econ = round((bw["runs"] / (lb / parsed.balls_per_over)), 2) if lb > 0 else 0.0
                maidens = sum(
                    1
                    for ov, r in bw["over_runs"].items()
                    if r == 0 and bw["over_legal_balls"][ov] >= parsed.balls_per_over
                )
                bowl_rows.append(
                    (match_id, innings_id, pid, overs_f, lb, maidens, bw["runs"], bw["wickets"], econ, bw["wides"], bw["noballs"], bw["dots"])
                )
            psycopg2.extras.execute_values(
                cur,
                """
                INSERT INTO bowling_scorecards (
                    match_id, innings_id, player_id, overs, legal_balls, maidens,
                    runs_conceded, wickets, economy, wides, noballs, dot_balls
                ) VALUES %s
                """,
                bowl_rows,
            )

    # Player match statistics
    if player_match_agg:
        pm_rows = [
            (match_id, pid, agg["team_id"] or team_ids[parsed.team1], agg["runs"], agg["balls"], agg["fours"], agg["sixes"], agg["wickets"], agg["conceded"], agg["bowled"])
            for pid, agg in player_match_agg.items()
        ]
        psycopg2.extras.execute_values(
            cur,
            """
            INSERT INTO player_match_statistics (
                match_id, player_id, team_id, runs_scored, balls_faced, fours, sixes,
                wickets_taken, runs_conceded, balls_bowled
            ) VALUES %s
            ON CONFLICT (match_id, player_id) DO NOTHING
            """,
            pm_rows,
        )

    # Team match statistics
    tm_rows = []
    for t_id in team_ids.values():
        agg = team_match_agg[t_id]
        rr = round((agg["runs"] / (agg["legal_balls"] / parsed.balls_per_over)), 2) if agg["legal_balls"] > 0 else 0.0
        tm_rows.append((match_id, t_id, agg["runs"], agg["wickets"], agg["extras"], rr, t_id == winner_id))
    psycopg2.extras.execute_values(
        cur,
        """
        INSERT INTO team_match_statistics (match_id, team_id, total_runs, total_wickets, extras_conceded, run_rate, is_winner)
        VALUES %s
        ON CONFLICT (match_id, team_id) DO NOTHING
        """,
        tm_rows,
    )

    # Data quality logs
    issues = validate_match(parsed)
    if issues:
        dq_rows = [(job_id, match_id, iss.severity, iss.category, iss.message) for iss in issues]
        psycopg2.extras.execute_values(
            cur,
            "INSERT INTO data_quality_logs (job_id, match_id, severity, category, message) VALUES %s",
            dq_rows,
        )

    # Optional non-blocking weather enrichment
    weather_matched = False
    weather_data = weather_client.fetch_match_weather(lat, lon, parsed.match_date)
    if weather_data:
        cur.execute(
            """
            INSERT INTO match_weather (
                match_id, venue_id, weather_date, source_name, is_external_observation,
                temperature_c, relative_humidity_pct, precipitation_mm, rain_mm,
                wind_speed_kmh, wind_direction_deg
            )
            VALUES (%s, %s, %s, 'open-meteo', true, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (match_id) DO NOTHING
            """,
            (
                match_id,
                venue_id,
                parsed.match_date,
                weather_data["temperature_c"],
                weather_data["relative_humidity_pct"],
                weather_data["precipitation_mm"],
                weather_data["rain_mm"],
                weather_data["wind_speed_kmh"],
                weather_data["wind_direction_deg"],
            ),
        )
        weather_matched = True

    return match_id, total_deliveries_inserted, weather_matched


def main() -> None:
    load_dotenv(PROJECT_ROOT / "backend" / ".env")
    parser = argparse.ArgumentParser(description="Import Cricsheet JSON matches into PostgreSQL")
    parser.add_argument("--days-back", type=int, default=int(os.getenv("INGEST_DAYS_BACK", "365")))
    parser.add_argument("--force-download", action="store_true")
    parser.add_argument("--skip-weather", action="store_true")
    parser.add_argument("--limit", type=int, default=0, help="Optional cap on matches to import (0 = all in range)")
    args = parser.parse_args()

    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise RuntimeError("DATABASE_URL is not set. Copy backend/.env.example to backend/.env first.")

    raw_dir = (PROJECT_ROOT / "data" / "raw" / "cricsheet").resolve()
    reports_dir = (PROJECT_ROOT / "data" / "reports").resolve()
    reports_dir.mkdir(parents=True, exist_ok=True)
    source_url = os.getenv("CRICSHEET_ALL_JSON_URL", DEFAULT_CRICSHEET_URL)

    manifest = ensure_cricsheet_data(raw_dir=raw_dir, url=source_url, force_download=args.force_download)
    json_files = sorted((raw_dir / "json").glob("*.json"))
    total_discovered = len(json_files)
    cutoff_date = date.today() - timedelta(days=args.days_back)

    weather_client = OpenMeteoClient(enabled=False if args.skip_weather else None)

    conn = get_db_connection(database_url)
    conn.autocommit = False

    with conn.cursor() as cur:
        source_id = ensure_data_source(cur, source_url)
        cur.execute(
            "INSERT INTO data_import_jobs (source_id, status, days_back, matches_discovered) VALUES (%s, 'RUNNING', %s, %s) RETURNING id",
            (source_id, args.days_back, total_discovered),
        )
        job_id = cur.fetchone()[0]
        cur.execute("SELECT external_match_id FROM matches WHERE source_id = %s", (source_id,))
        existing_ids: Set[str] = {r[0] for r in cur.fetchall()}
        conn.commit()

    stats = {
        "matches_discovered_in_archive": total_discovered,
        "cutoff_date": cutoff_date.isoformat(),
        "matches_in_date_range": 0,
        "matches_imported": 0,
        "duplicates_skipped": 0,
        "failed_count": 0,
        "deliveries_imported": 0,
        "weather_matched": 0,
        "failures": [],
    }

    for jf in tqdm(json_files, desc=f"Processing Cricsheet (last {args.days_back}d)", unit="match"):
        ext_id = jf.stem
        try:
            parsed = parse_cricsheet_file(jf)
        except Exception as exc:
            stats["failed_count"] += 1
            stats["failures"].append({"file": jf.name, "error": str(exc)})
            continue

        if parsed.match_date < cutoff_date:
            continue

        stats["matches_in_date_range"] += 1

        if ext_id in existing_ids:
            stats["duplicates_skipped"] += 1
            continue

        try:
            with conn.cursor() as cur:
                _, del_count, w_matched = ingest_match(cur, source_id, source_url, job_id, parsed, weather_client)
            conn.commit()
            existing_ids.add(ext_id)
            stats["matches_imported"] += 1
            stats["deliveries_imported"] += del_count
            if w_matched:
                stats["weather_matched"] += 1
        except Exception as exc:
            conn.rollback()
            stats["failed_count"] += 1
            stats["failures"].append({"file": jf.name, "error": str(exc)})

        if args.limit > 0 and stats["matches_imported"] >= args.limit:
            break

    report_path = reports_dir / f"cricsheet_import_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.json"
    report_payload = {
        "job_id": job_id,
        "source_url": source_url,
        "manifest": manifest,
        "stats": stats,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report_payload, f, indent=2)

    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE data_import_jobs
            SET status = %s,
                matches_in_range = %s,
                matches_imported = %s,
                duplicates_skipped = %s,
                failed_count = %s,
                deliveries_imported = %s,
                report_path = %s,
                finished_at = NOW()
            WHERE id = %s
            """,
            (
                "COMPLETED" if stats["failed_count"] == 0 else "COMPLETED_WITH_ERRORS",
                stats["matches_in_date_range"],
                stats["matches_imported"],
                stats["duplicates_skipped"],
                stats["failed_count"],
                stats["deliveries_imported"],
                str(report_path),
                job_id,
            ),
        )
        cur.execute("UPDATE data_sources SET last_synced_at = NOW() WHERE id = %s", (source_id,))
        conn.commit()

    conn.close()
    try:
        from scripts.refresh_dashboard_summary import refresh_summary
        refresh_summary()
    except Exception:
        pass
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
