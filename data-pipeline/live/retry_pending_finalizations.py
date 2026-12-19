import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.sync_logger import finish_job_run, start_job_run
from live.sync_final_scorecards import run as run_final_scorecards


def run(max_retries: int = 5) -> dict:
    started = time.time()
    with get_connection() as conn:
        run_id = start_job_run(conn, "retry_pending_finalizations")
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT COUNT(*) AS cnt FROM matches
                WHERE lifecycle_status IN ('COMPLETED_PENDING_DETAILS', 'FINAL_SCORECARD_PENDING')
                  AND finalization_retries < %s
                """,
                (max_retries,),
            )
            eligible = int(cur.fetchone()["cnt"])

    if eligible == 0:
        with get_connection() as conn:
            finish_job_run(conn, run_id, "SUCCESS", int((time.time() - started) * 1000), records_fetched=0)
        return {"status": "SUCCESS", "eligible": 0}

    result = run_final_scorecards(limit=5)
    with get_connection() as conn:
        finish_job_run(
            conn,
            run_id,
            result.get("status", "SUCCESS"),
            int((time.time() - started) * 1000),
            records_fetched=eligible,
            records_updated=result.get("finalized", 0),
            failed_count=result.get("failed", 0),
        )
    return {"status": "SUCCESS", "eligible": eligible, "scorecard_sync": result}


if __name__ == "__main__":
    print(run())
