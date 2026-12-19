from datetime import datetime, timezone


def check_quota_available(conn, provider_name: str, daily_limit: int = 100, reserve: int = 5) -> tuple[bool, int]:
    """Check today's logged provider requests against daily_limit, reserving final hits for manual runs."""
    today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT COUNT(*) AS cnt
            FROM live_match_sync_logs
            WHERE provider_name = %s AND fetched_at >= %s
            """,
            (provider_name, today_start),
        )
        row = cur.fetchone()
        used = int(row["cnt"]) if row else 0

    remaining_budget = max(0, daily_limit - reserve - used)
    return remaining_budget > 0, max(0, daily_limit - used)
