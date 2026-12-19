import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.sync_logger import finish_job_run, start_job_run


def run() -> dict:
    started = time.time()
    with get_connection() as conn:
        run_id = start_job_run(conn, "detect_completed_matches")
        with conn.cursor() as cur:
            # Transition matches whose status indicates completion, abandonment, or no-result into pending finalization
            cur.execute(
                """
                UPDATE matches
                SET is_live = false,
                    lifecycle_status = CASE
                      WHEN LOWER(COALESCE(match_status, '')) LIKE '%%abandon%%' THEN 'ABANDONED'
                      WHEN LOWER(COALESCE(match_status, '')) LIKE '%%no result%%' THEN 'NO_RESULT'
                      ELSE 'COMPLETED_PENDING_DETAILS'
                    END,
                    finalization_status = CASE
                      WHEN LOWER(COALESCE(match_status, '')) LIKE '%%abandon%%'
                        OR LOWER(COALESCE(match_status, '')) LIKE '%%no result%%' THEN 'FINALIZED'
                      ELSE 'PENDING'
                    END
                WHERE is_live = true
                  AND (
                    LOWER(COALESCE(match_status, '')) LIKE '%%won by%%'
                    OR LOWER(COALESCE(match_status, '')) LIKE '%%match tied%%'
                    OR LOWER(COALESCE(match_status, '')) LIKE '%%abandon%%'
                    OR LOWER(COALESCE(match_status, '')) LIKE '%%no result%%'
                    OR LOWER(COALESCE(match_status, '')) LIKE '%%finished%%'
                  )
                RETURNING id
                """
            )
            detected = len(cur.fetchall())

        finish_job_run(
            conn,
            run_id,
            "SUCCESS",
            int((time.time() - started) * 1000),
            records_updated=detected,
        )
        return {"status": "SUCCESS", "completed_detected": detected}


if __name__ == "__main__":
    print(run())
