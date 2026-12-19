import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.match_mapper import ensure_data_source, finalize_match_scorecard
from common.quota_manager import check_quota_available
from common.sync_logger import finish_job_run, log_provider_sync, start_job_run
from providers.cricketdata_client import CricketDataClient


def run(limit: int = 5) -> dict:
    started = time.time()
    client = CricketDataClient()
    with get_connection() as conn:
        run_id = start_job_run(conn, "sync_final_scorecards")
        if not client.is_configured():
            msg = "CRICKETDATA_API_KEY is not configured in backend/.env"
            finish_job_run(conn, run_id, "UNCONFIGURED", int((time.time() - started) * 1000), error_message=msg)
            return {"status": "UNCONFIGURED", "message": msg}

        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT m.id, m.external_match_id, m.finalization_retries
                FROM matches m
                JOIN data_sources ds ON ds.id = m.source_id
                WHERE ds.code = 'cricketdata'
                  AND m.lifecycle_status IN ('COMPLETED_PENDING_DETAILS', 'FINAL_SCORECARD_PENDING')
                  AND m.external_match_id NOT LIKE '%%__pending'
                ORDER BY m.provider_updated_at DESC NULLS LAST
                LIMIT %s
                """,
                (limit,),
            )
            pending = cur.fetchall()

        if not pending:
            finish_job_run(conn, run_id, "SUCCESS", int((time.time() - started) * 1000), records_fetched=0)
            return {"status": "SUCCESS", "finalized": 0, "pending": 0}

        source_id = ensure_data_source(conn, "cricketdata", "CricketData.org (CricAPI)", client.base_url)
        finalized, failed, reqs = 0, 0, 0
        for row in pending:
            ok_quota, _ = check_quota_available(conn, "cricketdata", client.daily_limit)
            if not ok_quota:
                break

            reqs += 1
            res = client.fetch_match_scorecard(row["external_match_id"])
            if res.get("ok") and finalize_match_scorecard(conn, source_id, row["id"], res["scorecard"]):
                finalized += 1
                log_provider_sync(
                    conn,
                    "cricketdata",
                    "/v1/match_scorecard",
                    "SUCCESS",
                    response_status=res.get("http_status"),
                    records_received=1,
                    quota_remaining=res.get("remaining"),
                    duration_ms=res.get("duration_ms"),
                    match_id=row["id"],
                )
            else:
                failed += 1
                err = res.get("error", "Scorecard not yet available")
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        UPDATE matches
                        SET lifecycle_status = CASE WHEN finalization_retries >= 4 THEN 'FINALIZATION_FAILED' ELSE 'FINAL_SCORECARD_PENDING' END,
                            finalization_status = CASE WHEN finalization_retries >= 4 THEN 'FAILED' ELSE 'RETRY_PENDING' END,
                            finalization_retries = finalization_retries + 1
                        WHERE id = %s
                        """,
                        (row["id"],),
                    )
                log_provider_sync(
                    conn,
                    "cricketdata",
                    "/v1/match_scorecard",
                    "FAILED",
                    response_status=res.get("http_status"),
                    error_message=err,
                    match_id=row["id"],
                )

        finish_job_run(
            conn,
            run_id,
            "SUCCESS" if failed == 0 else "PARTIAL",
            int((time.time() - started) * 1000),
            records_fetched=len(pending),
            records_updated=finalized,
            failed_count=failed,
            requests_used=reqs,
        )
        return {"status": "SUCCESS", "finalized": finalized, "failed": failed}


if __name__ == "__main__":
    print(run())
