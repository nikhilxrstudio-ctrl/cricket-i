# LIVE MATCH INTELLIGENCE FINAL REPORT

1. **Why did some matches remain `SCHEDULED` after starting?** `CRICKETDATA_API_KEY` (and other live provider keys) were empty in `backend/.env`, `TheSportsDB` free v1 left `strStatus='NS'`/blank with `None` scores, `Cricsheet` has a 24–48h lag, and there was no start-time monitor or permitted web fallback.
2. **Why did completed matches not appear in Recent Completed Matches?** They remained `SCHEDULED` with `winner_id=NULL` and `result_type=NULL`.
3. **Which live providers are connected?** `Cricsheet` (7d zip, ODC-BY), `TheSportsDB` (free v1), and `Google News RSS` (`google_search_research.py` + `robots.txt` compliance).
4. **Which providers require API keys?** `CricketData.org` (`CRICKETDATA_API_KEY`), `OpenCricket` (`OPENCRICKET_API_KEY`), `Cricket Database` (`CDB_API_KEY`), `Sportmonks` (`SPORTMONKS_API_TOKEN`), `SportStats` (`SPORTSTATS_API_KEY`) — all currently `EMPTY` in `backend/.env`.
5. **Which sources supply ball-by-ball, toss, and final scorecards?** `Cricsheet` (`recently_played_7_json.zip`, currently through `2026-12-17`) and `CricketData.org` (when `CRICKETDATA_API_KEY` is configured).
6. **How often are live scores updated?** `CricketLiveIntelligenceAgent` runs every `120s` in `run_lifecycle_scheduler.py` (adaptive per-match tiers from `60s` to `1800s`); `sync_recent_cricsheet.py` runs hourly.
7. **Does the agent monitor existing upcoming matches & map external data?** Yes (`get_monitored_matches` monitors `18` matches in `[-10d, +14d]`; `apply_validated_outcome` updates PostgreSQL idempotently).
8. **Which Dubai/Gulf cases now pass?** Match `23645` (`Dubai Capitals vs Gulf Giants`, `2026-12-18`) and Match `2776` (`Melbourne Stars vs Adelaide Strikers`, `2026-12-18`) automatically transitioned to `COMPLETED_PENDING_DETAILS` with verified winners (`559` Gulf Giants, `168` Melbourne Stars) and appear in `Past / Completed` and `Match Details`.
9. **What data remains unavailable and why?** Live ball-by-ball deliveries for `2026-12-18` and `2026-12-19` in-progress matches await either a configured `CRICKETDATA_API_KEY` or `Cricsheet` JSON publication (expected within 24–48h of completion).
