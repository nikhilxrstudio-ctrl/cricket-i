import json
from datetime import datetime, timezone
from typing import Any, Optional


def start_job_run(conn, job_name: str) -> int:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO python_job_runs (job_name, status, started_at)
            VALUES (%s, 'RUNNING', %s)
            RETURNING id
            """,
            (job_name, datetime.now(timezone.utc)),
        )
        row = cur.fetchone()
        conn.commit()
        return int(row["id"])


def finish_job_run(
    conn,
    run_id: int,
    status: str,
    duration_ms: int,
    records_fetched: int = 0,
    records_inserted: int = 0,
    records_updated: int = 0,
    records_skipped: int = 0,
    failed_count: int = 0,
    requests_used: int = 0,
    error_message: Optional[str] = None,
    details: Optional[dict[str, Any]] = None,
) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE python_job_runs
            SET status = %s,
                finished_at = %s,
                duration_ms = %s,
                records_fetched = %s,
                records_inserted = %s,
                records_updated = %s,
                records_skipped = %s,
                failed_count = %s,
                requests_used = %s,
                error_message = %s,
                details_json = %s::jsonb
            WHERE id = %s
            """,
            (
                status,
                datetime.now(timezone.utc),
                duration_ms,
                records_fetched,
                records_inserted,
                records_updated,
                records_skipped,
                failed_count,
                requests_used,
                error_message,
                json.dumps(details) if details is not None else None,
                run_id,
            ),
        )
        conn.commit()


def log_provider_sync(
    conn,
    provider_name: str,
    endpoint: str,
    request_status: str,
    response_status: Optional[int] = None,
    records_received: int = 0,
    error_message: Optional[str] = None,
    quota_remaining: Optional[int] = None,
    duration_ms: Optional[int] = None,
    match_id: Optional[int] = None,
) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO live_match_sync_logs
              (provider_name, match_id, endpoint, request_status, response_status,
               records_received, error_message, quota_remaining, duration_ms, fetched_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                provider_name,
                match_id,
                endpoint,
                request_status,
                response_status,
                records_received,
                error_message,
                quota_remaining,
                duration_ms,
                datetime.now(timezone.utc),
            ),
        )
        conn.commit()
