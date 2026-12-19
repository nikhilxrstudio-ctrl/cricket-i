import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.match_mapper import ensure_data_source, upsert_discovered_match
from common.quota_manager import check_quota_available
from common.sync_logger import finish_job_run, log_provider_sync, start_job_run
from providers.cricketdata_client import CricketDataClient


def run() -> dict:
    started = time.time()
    client = CricketDataClient()
    with get_connection() as conn:
        run_id = start_job_run(conn, "sync_live_scores")
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) AS cnt FROM matches WHERE is_live = true")
            active_count = int(cur.fetchone()["cnt"])

        if active_count == 0 and not client.is_configured():
            msg = "CRICKETDATA_API_KEY is not configured in backend/.env"
            finish_job_run(conn, run_id, "UNCONFIGURED", int((time.time() - started) * 1000), error_message=msg)
            return {"status": "UNCONFIGURED", "message": msg}

        if not client.is_configured():
            msg = "CRICKETDATA_API_KEY is not configured in backend/.env"
            finish_job_run(conn, run_id, "UNCONFIGURED", int((time.time() - started) * 1000), error_message=msg)
            return {"status": "UNCONFIGURED", "message": msg}

        ok_quota, remaining = check_quota_available(conn, "cricketdata", client.daily_limit)
        if not ok_quota:
            msg = f"Daily quota reserve reached (remaining={remaining})"
            finish_job_run(conn, run_id, "SKIPPED_QUOTA", int((time.time() - started) * 1000), error_message=msg)
            return {"status": "SKIPPED_QUOTA", "message": msg}

        res = client.fetch_current_matches()
        if not res.get("ok"):
            err = res.get("error", "Sync failed")
            log_provider_sync(conn, "cricketdata", "/v1/currentMatches", "FAILED", error_message=err)
            finish_job_run(conn, run_id, "FAILED", int((time.time() - started) * 1000), requests_used=1, error_message=err)
            return {"status": "FAILED", "message": err}

        source_id = ensure_data_source(conn, "cricketdata", "CricketData.org (CricAPI)", client.base_url)
        matches = res.get("matches") or []
        updated = 0
        for fx in matches:
            match_id, _ = upsert_discovered_match(conn, source_id, fx)
            # Save live snapshot when innings data exists
            if fx.get("innings"):
                latest = fx["innings"][-1]
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO live_match_snapshots (match_id, innings_number, score, wickets, overs, legal_balls)
                        VALUES (%s, %s, %s, %s, %s, %s)
                        """,
                        (match_id, latest["inningsNumber"], latest["runs"], latest["wickets"], latest["overs"], latest["legalBalls"]),
                    )
            updated += 1

        log_provider_sync(
            conn,
            "cricketdata",
            "/v1/currentMatches",
            "SUCCESS",
            response_status=res.get("http_status"),
            records_received=len(matches),
            quota_remaining=res.get("remaining"),
            duration_ms=res.get("duration_ms"),
        )
        finish_job_run(
            conn,
            run_id,
            "SUCCESS",
            int((time.time() - started) * 1000),
            records_fetched=len(matches),
            records_updated=updated,
            requests_used=1,
        )
        return {"status": "SUCCESS", "synced": updated}


if __name__ == "__main__":
    print(run())
