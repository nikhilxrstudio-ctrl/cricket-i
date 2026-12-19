"""Fetch permitted cricket news headlines & links from BBC Sport Cricket RSS (Task 16)."""
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection

BBC_CRICKET_RSS = "https://feeds.bbci.co.uk/sport/cricket/rss.xml"
TEAMS_KEYWORDS = [
    "India", "Australia", "England", "Pakistan", "South Africa", "New Zealand",
    "Sri Lanka", "Bangladesh", "West Indies", "Afghanistan", "Ireland", "Zimbabwe",
]


def fetch_and_store_news() -> dict:
    resp = requests.get(BBC_CRICKET_RSS, timeout=12, headers={"User-Agent": "CricketIntelligence/1.0"})
    resp.raise_for_status()
    root = ET.fromstring(resp.content)
    items = root.findall("./channel/item")

    inserted, skipped = 0, 0
    with get_connection() as conn:
        with conn.cursor() as cur:
            for item in items[:30]:
                title = (item.findtext("title") or "").strip()
                link = (item.findtext("link") or "").strip()
                desc = (item.findtext("description") or "").strip()
                pub_raw = (item.findtext("pubDate") or "").strip()
                if not title or not link:
                    continue

                pub_dt = None
                if pub_raw:
                    try:
                        pub_dt = parsedate_to_datetime(pub_raw)
                    except Exception:
                        pub_dt = None

                mentioned = [t for t in TEAMS_KEYWORDS if t.lower() in f"{title} {desc}".lower()]
                cur.execute(
                    """
                    INSERT INTO cricket_news_items (
                      source_name, url, title, summary, published_at, retrieved_at, teams_mentioned, licence_note
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (url) DO NOTHING
                    RETURNING id
                    """,
                    (
                        "BBC Sport Cricket RSS",
                        link,
                        title,
                        desc[:400] if desc else None,
                        pub_dt,
                        datetime.now(timezone.utc),
                        ", ".join(mentioned) if mentioned else None,
                        "Headline, link & RSS summary only per BBC RSS terms",
                    ),
                )
                if cur.fetchone():
                    inserted += 1
                else:
                    skipped += 1

    return {"source": "BBC Sport Cricket RSS", "fetched": len(items[:30]), "inserted": inserted, "skipped": skipped}


if __name__ == "__main__":
    print(fetch_and_store_news())
