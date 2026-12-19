# LIVE MATCH SCHEDULER AND RECOVERY REPORT

- **Scheduler Status:** `run_lifecycle_scheduler.py` is running cleanly (`PID 20736`, `.scheduler.lock` verified via Windows `kernel32.OpenProcess`).
- **Intervals:** `cricket_live_intelligence_agent` (120s), `discover_upcoming_matches` (1800s), `sync_recent_cricsheet` (3600s), `reconcile_completed_matches` (86400s).
- **Recovery:** All match states, innings snapshots, and `python_job_runs` persist in PostgreSQL across restarts.
