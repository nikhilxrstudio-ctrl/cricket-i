"""Verify and register TIGZIG unauthenticated historical cricket database (ODC-BY 1.0)."""

import gzip
import io
import json
import os
from pathlib import Path

import pandas as pd
import psycopg2
import requests
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
MANIFEST_URL = "https://api.tigzig.com/cricket/v1/downloads/manifest"
MATCH_INFO_CSV_GZ_URL = "https://api.tigzig.com/cricket/v1/download/match_info.csv.gz"


def main() -> None:
    load_dotenv(PROJECT_ROOT / "backend" / ".env")
    manifest = requests.get(MANIFEST_URL, timeout=20).json()
    print("TIGZIG Manifest generated_at:", manifest.get("generated_at"))
    print("TIGZIG License:", manifest.get("license"))
    print("TIGZIG ball_by_ball.parquet rows:", manifest["files"]["ball_by_ball.parquet"]["row_count"])
    print("TIGZIG match_info.parquet rows:", manifest["files"]["match_info.parquet"]["row_count"])

    # Download match_info.csv.gz (~358 KB) to verify actual schema & recent records without authentication
    resp = requests.get(MATCH_INFO_CSV_GZ_URL, timeout=30)
    resp.raise_for_status()
    raw_dir = PROJECT_ROOT / "data" / "raw" / "tigzig"
    raw_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / "match_info.csv.gz").write_bytes(resp.content)

    with gzip.open(io.BytesIO(resp.content), "rt", encoding="utf-8") as gz:
        df = pd.read_csv(gz, nrows=5)
    print("TIGZIG match_info columns:", list(df.columns))

    db_url = os.getenv("DATABASE_URL", "").split("?")[0]
    conn = psycopg2.connect(db_url)
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO data_sources (code, name, base_url, license_name, commercial_allowed, is_active, coverage_notes, last_synced_at, updated_at)
            VALUES ('tigzig', 'TIGZIG Cricket Database', %s, 'ODC-BY 1.0', true, true, %s, NOW(), NOW())
            ON CONFLICT (code) DO UPDATE SET
                last_synced_at = NOW(),
                coverage_notes = EXCLUDED.coverage_notes,
                updated_at = NOW()
            """,
            (
                MANIFEST_URL,
                f"Unauthenticated Cricsheet mirror ({manifest['files']['match_info.parquet']['row_count']} matches, {manifest['files']['ball_by_ball.parquet']['row_count']} deliveries)",
            ),
        )
        conn.commit()
    conn.close()
    print("Registered TIGZIG in PostgreSQL data_sources.")


if __name__ == "__main__":
    main()
