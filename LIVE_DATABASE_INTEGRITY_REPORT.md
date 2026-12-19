# LIVE DATABASE INTEGRITY REPORT

- **PostgreSQL Tables:** `matches`, `match_innings` (`ON CONFLICT (match_id, innings_number) DO UPDATE`), `live_match_snapshots`, `match_deliveries`, `python_job_runs`.
- **Guards:** `discover_upcoming_matches.py` guards `LIVE`, `COMPLETED_PENDING_DETAILS`, `FINALIZING`, and `FINALIZED` from being reset to `SCHEDULED`, and `thesportsdb_client.py` stores naive UTC `start_datetime`.
