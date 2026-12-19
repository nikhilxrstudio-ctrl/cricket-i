"""Match-specific 5-day cricket news intelligence engine (Task 17)."""
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from predictions.fetch_cricket_news import fetch_and_store_news


def _tokens(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if len(w) > 2}


def is_similar_headline(a: str, b: str) -> bool:
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return False
    return (len(ta & tb) / len(ta | tb)) >= 0.70


def classify_news_for_match(
    title: str,
    summary: str,
    team1_name: str,
    team2_name: str,
    comp_name: Optional[str],
    venue_city: Optional[str],
) -> tuple[str, str, bool, Optional[str]]:
    blob = f"{title} {summary or ''}".lower()
    t1_hit = team1_name.lower() in blob
    t2_hit = team2_name.lower() in blob
    comp_hit = bool(comp_name and len(comp_name) > 3 and comp_name.lower() in blob)
    venue_hit = bool(venue_city and len(venue_city) > 3 and venue_city.lower() in blob)

    if t1_hit and t2_hit:
        rel = "DIRECT_MATCH"
        included = True
        excl = None
    elif t1_hit or t2_hit:
        rel = "TEAM"
        included = True
        excl = None
    elif comp_hit:
        rel = "TOURNAMENT"
        included = True
        excl = None
    elif venue_hit:
        rel = "VENUE"
        included = True
        excl = None
    else:
        rel = "GENERAL_CRICKET"
        included = False
        excl = "General cricket news without direct match, team, tournament, or venue connection"

    if any(k in blob for k in ("playing xi", "squad", "named", "line-up", "lineup")):
        impact = "CRITICAL"
    elif any(k in blob for k in ("injury", "injured", "ruled out", "fit", "fitness", "captain", "pitch", "withdraw")):
        impact = "HIGH"
    elif any(k in blob for k in ("rain", "weather", "selection", "rested", "form", "test", "odi", "t20")):
        impact = "MEDIUM"
    else:
        impact = "INFORMATIONAL"

    return rel, impact, included, excl


def run_match_news_research() -> dict:
    fetch_res = fetch_and_store_news()
    links_upserted = 0
    relevant_count = 0

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT m.id, m.match_date, m.start_datetime,
                       t1.name AS team1_name, t2.name AS team2_name,
                       c.name AS comp_name, v.city AS venue_city
                FROM matches m
                JOIN teams t1 ON t1.id = m.team1_id
                JOIN teams t2 ON t2.id = m.team2_id
                LEFT JOIN competitions c ON c.id = m.competition_id
                LEFT JOIN venues v ON v.id = m.venue_id
                WHERE m.winner_id IS NULL AND m.is_live = false AND m.match_date >= CURRENT_DATE - INTERVAL '1 day'
                ORDER BY m.match_date ASC
                LIMIT 50
                """
            )
            upcoming = cur.fetchall()

            cur.execute(
                """
                SELECT id, title, summary, published_at, retrieved_at
                FROM cricket_news_items
                ORDER BY COALESCE(published_at, retrieved_at) DESC
                LIMIT 100
                """
            )
            news_rows = cur.fetchall()

            for m in upcoming:
                match_dt = m["start_datetime"] or datetime.combine(
                    m["match_date"], datetime.min.time(), tzinfo=timezone.utc
                )
                if match_dt.tzinfo is None:
                    match_dt = match_dt.replace(tzinfo=timezone.utc)
                window_start = match_dt - timedelta(days=5)

                seen_titles: list[str] = []
                for n in news_rows:
                    pub = n["published_at"] or n["retrieved_at"]
                    if pub.tzinfo is None:
                        pub = pub.replace(tzinfo=timezone.utc)
                    # Enforce 5-day pre-match window (or recent RSS within 5 days of today for upcoming fixtures)
                    if pub > match_dt:
                        continue
                    hours_before = round((match_dt - pub).total_seconds() / 3600.0, 2)
                    if pub < window_start and hours_before > 120:
                        bucket = "OUTSIDE_WINDOW"
                    elif hours_before <= 24:
                        bucket = "LAST_24H"
                    elif hours_before <= 72:
                        bucket = "DAYS_2_3"
                    else:
                        bucket = "DAYS_4_5"

                    if any(is_similar_headline(n["title"], prev) for prev in seen_titles):
                        continue
                    seen_titles.append(n["title"])

                    rel, impact, included, excl = classify_news_for_match(
                        n["title"],
                        n["summary"] or "",
                        m["team1_name"],
                        m["team2_name"],
                        m["comp_name"],
                        m["venue_city"],
                    )
                    if bucket == "OUTSIDE_WINDOW":
                        included = False
                        excl = "Published outside 5-day pre-match research window"

                    cur.execute(
                        """
                        INSERT INTO cricket_news_match_links (
                          news_id, match_id, relevance_category, impact_level,
                          window_bucket, hours_before_match, is_included, exclusion_reason
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (news_id, match_id) DO UPDATE
                        SET relevance_category = EXCLUDED.relevance_category,
                            impact_level = EXCLUDED.impact_level,
                            window_bucket = EXCLUDED.window_bucket,
                            hours_before_match = EXCLUDED.hours_before_match,
                            is_included = EXCLUDED.is_included,
                            exclusion_reason = EXCLUDED.exclusion_reason
                        """,
                        (n["id"], m["id"], rel, impact, bucket, hours_before, included, excl),
                    )
                    links_upserted += 1
                    if included:
                        relevant_count += 1

    return {
        "rssFetch": fetch_res,
        "upcomingMatchesProcessed": len(upcoming),
        "linksUpserted": links_upserted,
        "relevantLinks": relevant_count,
    }


if __name__ == "__main__":
    print(run_match_news_research())
