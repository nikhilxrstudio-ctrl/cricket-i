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
        run_id = start_job_run(conn, "discover_live_matches")
        if not client.is_configured():
            msg = "CRICKETDATA_API_KEY is not configured in backend/.env"
            log_provider_sync(conn, "cricketdata", "/v1/currentMatches", "UNCONFIGURED", error_message=msg)
            finish_job_run(conn, run_id, "UNCONFIGURED", int((time.time() - started) * 1000), error_message=msg)
            return {"status": "UNCONFIGURED", "message": msg}

        ok_quota, remaining = check_quota_available(conn, "cricketdata", client.daily_limit)
        if not ok_quota:
            msg = f"Daily quota reserve reached (remaining={remaining})"
            finish_job_run(conn, run_id, "SKIPPED_QUOTA", int((time.time() - started) * 1000), error_message=msg)
            return {"status": "SKIPPED_QUOTA", "message": msg}

        res = client.fetch_current_matches()
        if not res.get("ok"):
            err = res.get("error", "Provider request failed")
            log_provider_sync(
                conn,
                "cricketdata",
                "/v1/currentMatches",
                "FAILED",
                response_status=res.get("http_status"),
                error_message=err,
                quota_remaining=res.get("remaining"),
                duration_ms=res.get("duration_ms"),
            )
            finish_job_run(
                conn, run_id, "FAILED", int((time.time() - started) * 1000), requests_used=1, error_message=err
            )
            return {"status": "FAILED", "message": err}

        source_id = ensure_data_source(conn, "cricketdata", "CricketData.org (CricAPI)", client.base_url)
        matches = res.get("matches") or []
        inserted, updated = 0, 0
        for fx in matches:
            _, action = upsert_discovered_match(conn, source_id, fx)
            if action == "inserted":
                inserted += 1
            else:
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
            records_inserted=inserted,
            records_updated=updated,
            requests_used=1,
            details={"remaining_quota": res.get("remaining")},
        )
        return {"status": "SUCCESS", "fetched": len(matches), "inserted": inserted, "updated": updated}


if __name__ == "__main__":
    print(run())
