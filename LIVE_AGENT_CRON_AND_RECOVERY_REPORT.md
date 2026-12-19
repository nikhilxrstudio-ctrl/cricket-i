# LIVE AGENT CRON AND RECOVERY REPORT

- **Scheduler:** `data-pipeline/live/run_lifecycle_scheduler.py` includes `cricket_live_intelligence_agent` (`CRON_LIVE_AGENT_SECONDS=120`), `upcoming_match_discovery` (`1800s`), `ball_by_ball_reconciliation` (`3600s`), `reconcile_completed_matches` (`86400s`).
- **Single-Owner Safety:** `.scheduler.lock` with Windows `kernel32.OpenProcess` PID verification prevents overlapping runs and cleans stale locks on restart.
- **Crash Recovery:** All state is persisted in PostgreSQL (`matches`, `python_job_runs`) and `data/reports/live_agent_state.json`.
