# CRON JOB CONFIGURATION & AUTOMATED CRON JOBS REPORT (Task 14)

**Date:** 2026-12-18  
**Scheduling Owner:** Python (`data-pipeline/live/run_lifecycle_scheduler.py`) — single owner per job to prevent duplicate executions alongside NestJS.

| Job Script | Env Interval Variable | Default Interval | Purpose |
|---|---|---|---|
| `discover_live_matches.py` | `CRON_DISCOVER_SECONDS` | `600s` (10 min) | Discover all provider-reported live matches |
| `sync_live_scores.py` | `CRON_LIVE_SYNC_SECONDS` | `120s` (2 min) | Update live scores & insert `live_match_snapshots` |
| `detect_completed_matches.py` | `CRON_DETECT_COMPLETED_SECONDS` | `300s` (5 min) | Transition finished/abandoned/NR matches |
| `sync_final_scorecards.py` | `CRON_FINAL_SCORECARD_SECONDS` | `300s` (5 min) | Fetch & upsert final innings + batting/bowling scorecards |
| `retry_pending_finalizations.py` | `CRON_RETRY_SECONDS` | `600s` (10 min) | Retry delayed scorecards up to 5 attempts |
| `reconcile_completed_matches.py` | `CRON_RECONCILE_SECONDS` | `86400s` (daily) | Queue completed provider matches missing scorecards |

**Safety Features:**
- PID lock file (`data-pipeline/live/.scheduler.lock`) prevents overlapping scheduler instances.
- `common/quota_manager.py` checks daily `live_match_sync_logs` count against `daily_limit` (100) and reserves the final 5 hits for manual admin triggers.
- Graceful `SIGINT`/`SIGTERM` shutdown removes the lock file.
- Local script execution verified; long-running production cron execution awaits deployment/API key activation.
