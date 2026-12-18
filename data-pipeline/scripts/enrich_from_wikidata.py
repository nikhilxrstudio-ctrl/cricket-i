"""Batch-enrich players (full_name, image_url, date_of_birth) via Cricsheet key_cricinfo -> Wikidata P2697."""

import csv
import os
import time
from datetime import date
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import psycopg2
import requests
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
PEOPLE_CSV = PROJECT_ROOT / "data" / "raw" / "cricsheet" / "people.csv"
WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"


def normalize_wikimedia_url(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    u = url.strip()
    if u.startswith("http://"):
        u = "https://" + u[len("http://"):]
    if "Special:FilePath/" in u and "width=" not in u:
        u = f"{u}?width=300"
    return u


def query_wikidata_batch(cricinfo_ids: List[str]) -> Dict[str, Tuple[str, Optional[str], Optional[date]]]:
    values = " ".join(f'"{cid}"' for cid in cricinfo_ids)
    sparql = f"""
    SELECT ?cricinfoId ?personLabel ?image ?dob WHERE {{
      VALUES ?cricinfoId {{ {values} }}
      ?person wdt:P2697 ?cricinfoId .
      OPTIONAL {{ ?person wdt:P18 ?image . }}
      OPTIONAL {{ ?person wdt:P569 ?dob . }}
      SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
    }}
    """
    resp = requests.get(
        WIKIDATA_SPARQL_URL,
        params={"query": sparql, "format": "json"},
        headers={"User-Agent": "CricketIntelligenceDashboard/1.0 (cricket-analytics)"},
        timeout=30,
    )
    resp.raise_for_status()
    results: Dict[str, Tuple[str, Optional[str], Optional[date]]] = {}
    for b in resp.json().get("results", {}).get("bindings", []):
        cid = b["cricinfoId"]["value"]
        label = b.get("personLabel", {}).get("value")
        img = normalize_wikimedia_url(b.get("image", {}).get("value"))
        dob_raw = b.get("dob", {}).get("value")
        dob: Optional[date] = None
        if dob_raw and len(dob_raw) >= 10:
            try:
                dob = date.fromisoformat(dob_raw[:10])
            except ValueError:
                dob = None
        # Prefer entries that have an image if multiple rows returned
        if cid not in results or (results[cid][1] is None and img is not None):
            if label and not label.startswith("Q"):
                results[cid] = (label, img, dob)
    return results


def main() -> None:
    load_dotenv(PROJECT_ROOT / "backend" / ".env")
    db_url = os.getenv("DATABASE_URL", "").split("?")[0]

    reg_to_cricinfo: Dict[str, str] = {}
    with open(PEOPLE_CSV, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            ident = (row.get("identifier") or "").strip()
            ci = (row.get("key_cricinfo") or "").strip()
            if ident and ci:
                reg_to_cricinfo[ident] = ci

    conn = psycopg2.connect(db_url)
    with conn.cursor() as cur:
        cur.execute("SELECT id, cricsheet_registry_id FROM players WHERE cricsheet_registry_id IS NOT NULL")
        db_players = cur.fetchall()

    cricinfo_to_pids: Dict[str, List[int]] = {}
    for pid, reg in db_players:
        ci = reg_to_cricinfo.get(reg)
        if ci:
            cricinfo_to_pids.setdefault(ci, []).append(pid)

    all_cids = list(cricinfo_to_pids.keys())
    print(f"Mapped {len(all_cids)} Cricsheet players to key_cricinfo IDs. Querying Wikidata in batches...")

    updated_names = 0
    updated_images = 0
    batch_size = 150

    for i in range(0, len(all_cids), batch_size):
        batch = all_cids[i : i + batch_size]
        try:
            wiki_map = query_wikidata_batch(batch)
        except Exception as exc:
            print(f"Batch {i} failed: {exc}")
            time.sleep(2)
            continue

        with conn.cursor() as cur:
            for cid, (label, img, dob) in wiki_map.items():
                for pid in cricinfo_to_pids.get(cid, []):
                    cur.execute(
                        """
                        UPDATE players
                        SET full_name = %s,
                            external_id = COALESCE(external_id, %s),
                            image_url = COALESCE(%s, image_url),
                            image_source = CASE WHEN %s IS NOT NULL THEN 'wikidata-wikimedia' ELSE image_source END,
                            date_of_birth = COALESCE(date_of_birth, %s)
                        WHERE id = %s
                        """,
                        (label, cid, img, img, dob, pid),
                    )
                    updated_names += 1
                    if img:
                        updated_images += 1
            conn.commit()
        time.sleep(0.3)

    conn.close()
    print(f"Wikidata enrichment complete: {updated_names} full names updated, {updated_images} player images populated.")


if __name__ == "__main__":
    main()
