"""Incremental sync of Cricsheet recently_played_7_json.zip for newly completed matches."""
import io
import json
import sys
import time
import zipfile
from pathlib import Path
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection, get_database_url
from common.sync_logger import finish_job_run, start_job_run
from parsers.cricsheet_parser import parse_cricsheet_file
from scripts.import_cricsheet import ensure_data_source, get_db_connection, ingest_match
from processors.weather_client import OpenMeteoClient

RECENT_7D_URL = "https://cricsheet.org/downloads/recently_played_7_json.zip"


def run() -> dict:
    started = time.time()
    repo_root = Path(__file__).resolve().parents[2]
    recent_dir = repo_root / "data" / "raw" / "cricsheet" / "recent_7d"
    recent_dir.mkdir(parents=True, exist_ok=True)

    resp = requests.get(RECENT_7D_URL, timeout=30)
    resp.raise_for_status()
    with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
        zf.extractall(recent_dir)

    json_files = sorted(recent_dir.glob("*.json"))
    weather_client = OpenMeteoClient(enabled=False)

    imported, skipped, failed = 0, 0, 0
    with get_connection() as log_conn:
        run_id = start_job_run(log_conn, "ball_by_ball_reconciliation")

    conn = get_db_connection(get_database_url())
    conn.autocommit = False
    try:
        with conn.cursor() as cur:
            source_id = ensure_data_source(cur, "https://cricsheet.org/downloads/all_json.zip")
            cur.execute(
                "INSERT INTO data_import_jobs (source_id, status, days_back, matches_discovered) VALUES (%s, 'RUNNING', 7, %s) RETURNING id",
                (source_id, len(json_files)),
            )
            import_job_id = int(cur.fetchone()[0])
            cur.execute("SELECT external_match_id FROM matches WHERE source_id = %s", (source_id,))
            existing_ids = {r[0] for r in cur.fetchall()}
            conn.commit()

        for jf in json_files:
            ext_id = jf.stem
            if ext_id in existing_ids:
                skipped += 1
                continue
            try:
                parsed = parse_cricsheet_file(jf)
                with conn.cursor() as cur:
                    match_id, _, _ = ingest_match(cur, source_id, RECENT_7D_URL, import_job_id, parsed, weather_client)
                    cur.execute(
                        "UPDATE matches SET lifecycle_status = 'FINALIZED', finalization_status = 'FINALIZED', data_completeness = 'FULL' WHERE id = %s",
                        (match_id,),
                    )
                conn.commit()
                existing_ids.add(ext_id)
                imported += 1
            except Exception:
                conn.rollback()
                failed += 1

        with conn.cursor() as cur:
            cur.execute(
                "UPDATE data_import_jobs SET status = 'COMPLETED', matches_imported = %s, duplicates_skipped = %s, failed_count = %s, finished_at = NOW() WHERE id = %s",
                (imported, skipped, failed, import_job_id),
            )
            conn.commit()
    finally:
        conn.close()

    with get_connection() as log_conn:
        finish_job_run(
            log_conn,
            run_id,
            "SUCCESS",
            int((time.time() - started) * 1000),
            records_fetched=len(json_files),
            records_inserted=imported,
            records_skipped=skipped,
            failed_count=failed,
        )

    return {"status": "SUCCESS", "discovered": len(json_files), "imported": imported, "skipped": skipped, "failed": failed}


if __name__ == "__main__":
    print(run())
