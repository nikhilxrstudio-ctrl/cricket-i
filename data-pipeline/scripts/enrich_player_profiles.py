"""Enrich players.full_name from Cricsheet people.csv and verified Wikimedia portraits."""

import csv
import os
import urllib.parse
from pathlib import Path
from typing import Dict, Optional

import psycopg2
import requests
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
PEOPLE_CSV_URL = "https://cricsheet.org/register/people.csv"


def ensure_people_csv(dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1024:
        return dest
    resp = requests.get(PEOPLE_CSV_URL, timeout=60)
    resp.raise_for_status()
    dest.write_bytes(resp.content)
    return dest


def fetch_wikipedia_cricketer_image(full_name: str) -> Optional[str]:
    title = urllib.parse.quote(full_name.strip().replace(" ", "_"))
    url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{title}"
    try:
        resp = requests.get(
            url,
            headers={"User-Agent": "CricketIntelligenceDashboard/1.0 (research)"},
            timeout=8,
        )
        if resp.status_code != 200:
            return None
        data = resp.json()
        desc = (data.get("description") or "").lower()
        extract = (data.get("extract") or "").lower()
        if "cricket" not in desc and "cricket" not in extract:
            return None
        thumb = (data.get("thumbnail") or {}).get("source")
        return thumb
    except Exception:
        return None


def main() -> None:
    load_dotenv(PROJECT_ROOT / "backend" / ".env")
    db_url = os.getenv("DATABASE_URL", "").split("?")[0]
    csv_path = ensure_people_csv(PROJECT_ROOT / "data" / "raw" / "cricsheet" / "people.csv")

    reg_to_full: Dict[str, str] = {}
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            ident = (row.get("identifier") or "").strip()
            name = (row.get("name") or "").strip()
            if ident and name:
                reg_to_full[ident] = name

    conn = psycopg2.connect(db_url)
    updated_names = 0
    with conn.cursor() as cur:
        cur.execute("SELECT id, cricsheet_registry_id FROM players WHERE cricsheet_registry_id IS NOT NULL")
        rows = cur.fetchall()
        for pid, reg_id in rows:
            full_name = reg_to_full.get(reg_id)
            if full_name:
                cur.execute(
                    "UPDATE players SET full_name = %s WHERE id = %s AND (full_name IS NULL OR full_name <> %s)",
                    (full_name, pid, full_name),
                )
                updated_names += cur.rowcount
        conn.commit()

        # Enrich top 60 players (by runs + wickets) with verified Wikipedia cricketer portraits
        cur.execute(
            """
            SELECT p.id, COALESCE(p.full_name, p.name) as fname
            FROM players p
            LEFT JOIN (
                SELECT player_id, SUM(runs) AS r FROM batting_scorecards GROUP BY player_id
            ) b ON b.player_id = p.id
            LEFT JOIN (
                SELECT player_id, SUM(wickets) AS w FROM bowling_scorecards GROUP BY player_id
            ) bw ON bw.player_id = p.id
            WHERE p.image_url IS NULL AND p.full_name IS NOT NULL
            ORDER BY COALESCE(b.r, 0) + COALESCE(bw.w, 0) * 25 DESC
            LIMIT 60
            """
        )
        top_players = cur.fetchall()

        updated_images = 0
        for pid, fname in top_players:
            img = fetch_wikipedia_cricketer_image(fname)
            if img:
                cur.execute(
                    "UPDATE players SET image_url = %s, image_source = 'wikimedia' WHERE id = %s",
                    (img, pid),
                )
                updated_images += 1
        conn.commit()

    conn.close()
    print(f"Updated full_name for {updated_names} players; enriched {updated_images} verified cricketer portraits.")


if __name__ == "__main__":
    main()
