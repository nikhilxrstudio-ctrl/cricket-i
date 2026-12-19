"""Discover upcoming and recent cricket fixtures across TheSportsDB (30d window) and CricketData."""
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.match_mapper import ensure_data_source
from common.sync_logger import finish_job_run, log_provider_sync, start_job_run
from providers.thesportsdb_client import TheSportsDBClient


def run(days_back: int = 3, days_ahead: int = 60) -> dict:
    started = time.time()
    tsdb = TheSportsDBClient()
    events = tsdb.fetch_events_window(days_back=days_back, days_ahead=days_ahead)

    inserted, updated = 0, 0
    with get_connection() as conn:
        run_id = start_job_run(conn, "upcoming_match_discovery")
        source_id = ensure_data_source(
            conn, "thesportsdb", "TheSportsDB Cricket Schedule", tsdb.base_url
        )

        with conn.cursor() as cur:
            for ev in events:
                cur.execute(
                    """
                    INSERT INTO competitions (source_id, name, format, gender)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (source_id, name, gender) DO UPDATE SET format = EXCLUDED.format
                    RETURNING id
                    """,
                    (source_id, ev["leagueName"], ev["format"], ev["gender"]),
                )
                comp_id = int(cur.fetchone()["id"])

                venue_id = None
                if ev["venueName"]:
                    cur.execute(
                        "SELECT id FROM venues WHERE LOWER(name) = LOWER(%s) LIMIT 1",
                        (ev["venueName"],),
                    )
                    v_row = cur.fetchone()
                    if v_row:
                        venue_id = int(v_row["id"])
                    else:
                        cur.execute(
                            """
                            INSERT INTO venues (name, city, country)
                            VALUES (%s, %s, %s)
                            ON CONFLICT (name, city) DO UPDATE SET country = COALESCE(venues.country, EXCLUDED.country)
                            RETURNING id
                            """,
                            (ev["venueName"], ev["city"] or "", ev["country"]),
                        )
                        venue_id = int(cur.fetchone()["id"])

                team_ids = []
                for t in (ev["team1"], ev["team2"]):
                    cur.execute(
                        """
                        INSERT INTO teams (source_id, name, logo_url, gender)
                        VALUES (%s, %s, %s, %s)
                        ON CONFLICT (name, gender) DO UPDATE
                        SET logo_url = COALESCE(teams.logo_url, EXCLUDED.logo_url)
                        RETURNING id
                        """,
                        (source_id, t["name"], t["logoUrl"], ev["gender"]),
                    )
                    team_ids.append(int(cur.fetchone()["id"]))

                cur.execute(
                    "SELECT id, lifecycle_status FROM matches WHERE source_id = %s AND external_match_id = %s",
                    (source_id, ev["externalMatchId"]),
                )
                existing = cur.fetchone()
                if existing:
                    cur.execute(
                        """
                        UPDATE matches
                        SET start_datetime = COALESCE(%s, start_datetime),
                            match_date = %s,
                            venue_id = COALESCE(%s, venue_id),
                            match_status = CASE WHEN lifecycle_status IN ('FINALIZED', 'LIVE', 'COMPLETED_PENDING_DETAILS', 'FINALIZING') THEN match_status ELSE %s END,
                            lifecycle_status = CASE WHEN lifecycle_status IN ('FINALIZED', 'LIVE', 'COMPLETED_PENDING_DETAILS', 'FINALIZING') THEN lifecycle_status ELSE %s END,
                            is_live = CASE WHEN lifecycle_status IN ('LIVE') THEN true ELSE %s END,
                            provider_updated_at = %s
                        WHERE id = %s
                        """,
                        (
                            ev["startDatetime"],
                            ev["matchDate"],
                            venue_id,
                            ev["statusText"],
                            ev["lifecycleStatus"],
                            ev["isLive"],
                            datetime.now(timezone.utc),
                            existing["id"],
                        ),
                    )
                    updated += 1
                else:
                    cur.execute(
                        """
                        INSERT INTO matches (
                          source_id, external_match_id, competition_id, venue_id, format, match_type,
                          gender, match_date, start_datetime, team1_id, team2_id, is_live,
                          match_status, lifecycle_status, data_completeness, provider_updated_at
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'SCHEDULED_METADATA', %s)
                        """,
                        (
                            source_id,
                            ev["externalMatchId"],
                            comp_id,
                            venue_id,
                            ev["format"],
                            ev["format"],
                            ev["gender"],
                            ev["matchDate"],
                            ev["startDatetime"],
                            team_ids[0],
                            team_ids[1],
                            ev["isLive"],
                            ev["statusText"],
                            ev["lifecycleStatus"],
                            datetime.now(timezone.utc),
                        ),
                    )
                    inserted += 1

        log_provider_sync(
            conn,
            "thesportsdb",
            "/eventsday.php",
            "SUCCESS",
            response_status=200,
            records_received=len(events),
            duration_ms=int((time.time() - started) * 1000),
        )
        finish_job_run(
            conn,
            run_id,
            "SUCCESS",
            int((time.time() - started) * 1000),
            records_fetched=len(events),
            records_inserted=inserted,
            records_updated=updated,
            requests_used=days_back + days_ahead + 1,
        )

    return {
        "status": "SUCCESS",
        "discovered": len(events),
        "inserted": inserted,
        "updated": updated,
        "windowDays": f"-{days_back}..+{days_ahead}",
    }


if __name__ == "__main__":
    print(run())
