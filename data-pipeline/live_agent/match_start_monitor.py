"""Match Start-Time Monitoring Engine for CricketLiveIntelligenceAgent."""
from datetime import datetime, timedelta, timezone
from typing import Any

from live_agent.models import MonitoredMatch, MonitoringTier


def _classify_tier(
    lifecycle_status: str,
    is_live: bool,
    start_dt: datetime | None,
    match_date,
    now_utc: datetime,
) -> tuple[MonitoringTier, int, float | None]:
    if is_live or lifecycle_status == "LIVE":
        return "ACTIVE_LIVE", 60, None
    if lifecycle_status in ("COMPLETED_PENDING_DETAILS", "FINAL_SCORECARD_PENDING", "FINALIZING"):
        return "FINALIZATION_PENDING", 300, None

    effective_start = start_dt
    if effective_start is None:
        effective_start = datetime(match_date.year, match_date.month, match_date.day, 12, 0, tzinfo=timezone.utc)
    elif effective_start.tzinfo is None:
        effective_start = effective_start.replace(tzinfo=timezone.utc)

    minutes_from_start = (now_utc - effective_start).total_seconds() / 60.0
    # Positive means past scheduled start; negative means before start
    if minutes_from_start >= 480:
        return "STALE_PAST_START", 60, round(minutes_from_start, 1)
    if minutes_from_start >= -15:
        return "START_WINDOW_ACTIVE", 60, round(minutes_from_start, 1)
    if minutes_from_start >= -60:
        return "PRE_MATCH_IMMINENT", 120, round(minutes_from_start, 1)
    if minutes_from_start >= -1440:
        return "PRE_MATCH_APPROACHING", 600, round(minutes_from_start, 1)
    return "PRE_MATCH_FAR", 1800, round(minutes_from_start, 1)


def get_monitored_matches(conn) -> list[MonitoredMatch]:
    """Load all upcoming, live, stale-scheduled, and pending-finalization matches in [-10d, +14d]."""
    now_utc = datetime.now(timezone.utc)
    min_date = (now_utc - timedelta(days=10)).date()
    max_date = (now_utc + timedelta(days=14)).date()

    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT m.id, m.match_date, m.start_datetime, m.format, m.lifecycle_status, m.is_live,
                   m.team1_id, t1.name AS team1_name,
                   m.team2_id, t2.name AS team2_name,
                   v.name AS venue_name, c.name AS competition_name,
                   m.external_match_id, ds.code AS source_code,
                   m.winner_id, m.match_status, m.data_completeness
            FROM matches m
            JOIN teams t1 ON m.team1_id = t1.id
            JOIN teams t2 ON m.team2_id = t2.id
            LEFT JOIN venues v ON m.venue_id = v.id
            LEFT JOIN competitions c ON m.competition_id = c.id
            LEFT JOIN data_sources ds ON m.source_id = ds.id
            WHERE m.match_date BETWEEN %s AND %s
              AND m.lifecycle_status IN (
                'SCHEDULED', 'LIVE', 'DELAYED', 'INTERRUPTED',
                'COMPLETED_PENDING_DETAILS', 'FINAL_SCORECARD_PENDING', 'FINALIZING'
              )
            ORDER BY m.match_date ASC, m.start_datetime ASC NULLS LAST, m.id ASC
            """,
            (min_date, max_date),
        )
        rows = cur.fetchall()

    monitored: list[MonitoredMatch] = []
    for r in rows:
        tier, interval, mins = _classify_tier(
            r["lifecycle_status"], bool(r["is_live"]), r["start_datetime"], r["match_date"], now_utc
        )
        monitored.append(
            MonitoredMatch(
                id=int(r["id"]),
                match_date=r["match_date"],
                start_datetime=r["start_datetime"],
                format=r["format"],
                lifecycle_status=r["lifecycle_status"],
                is_live=bool(r["is_live"]),
                team1_id=int(r["team1_id"]),
                team1_name=r["team1_name"],
                team2_id=int(r["team2_id"]),
                team2_name=r["team2_name"],
                venue_name=r["venue_name"],
                competition_name=r["competition_name"],
                external_match_id=r["external_match_id"],
                source_code=r["source_code"],
                winner_id=r["winner_id"],
                match_status=r["match_status"],
                data_completeness=r["data_completeness"],
                tier=tier,
                recommended_interval_sec=interval,
                minutes_from_start=mins,
            )
        )
    return monitored


def summarize_tiers(matches: list[MonitoredMatch]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for m in matches:
        counts[m.tier] = counts.get(m.tier, 0) + 1
    return counts
