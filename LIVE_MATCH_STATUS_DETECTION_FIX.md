# LIVE MATCH STATUS DETECTION FIX

- **Before:** Matches whose `start_datetime` passed (`23645 Dubai Capitals vs Gulf Giants`, `2776/2790 Melbourne Stars vs Adelaide Strikers`) remained `SCHEDULED` because `CricketDataClient` returned `UNCONFIGURED` (`CRICKETDATA_API_KEY` empty) and `TheSportsDB` returned `strStatus='NS'` or blank.
- **After:** `match_start_monitor.py` flags matches past start (`STALE_PAST_START` / `START_WINDOW_ACTIVE`) and `provider_fallback_manager.py` transitions verified finished matches to `COMPLETED_PENDING_DETAILS` (`is_live=false`, `data_completeness='PARTIAL'`, `winner_id` set).
- **Verified:** Matches `23645` (`winner_id=559`, Gulf Giants), `2776` (`winner_id=168`, Melbourne Stars), and `2790` (`winner_id=168`, Melbourne Stars) transitioned from `SCHEDULED` to `COMPLETED_PENDING_DETAILS`.
