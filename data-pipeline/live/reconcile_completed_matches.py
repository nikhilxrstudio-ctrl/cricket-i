import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.sync_logger import finish_job_run, start_job_run


def run() -> dict:
    started = time.time()
    with get_connection() as conn:
        run_id = start_job_run(conn, "reconcile_completed_matches")
        with conn.cursor() as cur:
            # Find completed provider matches missing scorecards and mark them for finalization retry
            cur.execute(
                """
                UPDATE matches m
                SET lifecycle_status = 'FINAL_SCORECARD_PENDING',
                    finalization_status = 'RETRY_PENDING'
                FROM data_sources ds
                WHERE m.source_id = ds.id
                  AND ds.code <> 'cricsheet'
                  AND m.is_live = false
                  AND m.lifecycle_status IN ('FINALIZED', 'COMPLETED_PENDING_DETAILS')
                  AND NOT EXISTS (SELECT 1 FROM batting_scorecards bs WHERE bs.match_id = m.id)
                  AND m.finalization_retries < 5
                RETURNING m.id
                """
            )
            queued = len(cur.fetchall())

            # Cross-reconcile past external fixtures against finalized Cricsheet matches (same teams + +-1 day)
            cur.execute(
                """
                UPDATE matches ext
                SET lifecycle_status = 'FINALIZED',
                    finalization_status = 'FINALIZED',
                    winner_id = cs.winner_id,
                    result_type = cs.result_type,
                    data_completeness = 'RECONCILED_WITH_CRICSHEET',
                    finalized_at = NOW()
                FROM matches cs
                JOIN data_sources dscs ON dscs.id = cs.source_id AND dscs.code = 'cricsheet',
                data_sources dsext
                WHERE dsext.id = ext.source_id
                  AND dsext.code <> 'cricsheet'
                  AND ext.lifecycle_status IN ('SCHEDULED', 'COMPLETED_PENDING_DETAILS', 'FINAL_SCORECARD_PENDING')
                  AND ext.match_date <= CURRENT_DATE
                  AND cs.match_date BETWEEN ext.match_date - INTERVAL '1 day' AND ext.match_date + INTERVAL '1 day'
                  AND (
                    (ext.team1_id = cs.team1_id AND ext.team2_id = cs.team2_id)
                    OR (ext.team1_id = cs.team2_id AND ext.team2_id = cs.team1_id)
                  )
                RETURNING ext.id
                """
            )
            reconciled_cricsheet = len(cur.fetchall())

            # Detect duplicate provider external_match_id mappings if any
            cur.execute(
                """
                SELECT COUNT(*) AS dup_cnt FROM (
                  SELECT source_id, external_match_id
                  FROM matches
                  WHERE external_match_id IS NOT NULL
                  GROUP BY source_id, external_match_id
                  HAVING COUNT(*) > 1
                ) sub
                """
            )
            dup_cnt = int(cur.fetchone()["dup_cnt"])

        finish_job_run(
            conn,
            run_id,
            "SUCCESS",
            int((time.time() - started) * 1000),
            records_updated=queued + reconciled_cricsheet,
            details={
                "queued_for_scorecard_sync": queued,
                "reconciled_with_cricsheet": reconciled_cricsheet,
                "duplicate_provider_mappings": dup_cnt,
            },
        )
        return {
            "status": "SUCCESS",
            "queued_for_scorecard_sync": queued,
            "reconciled_with_cricsheet": reconciled_cricsheet,
            "duplicate_provider_mappings": dup_cnt,
        }


if __name__ == "__main__":
    print(run())
