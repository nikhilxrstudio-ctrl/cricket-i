# AUTOMATIC LIVE MATCH DISCOVERY IMPLEMENTATION

- `thesportsdb_client.py`: Converts `strTime` to naive UTC (`astimezone(timezone.utc).replace(tzinfo=None)`) so `start_datetime` matches actual UTC kickoff.
- `discover_upcoming_matches.py`: Guards `lifecycle_status` & `is_live` so scheduled syncs never overwrite `LIVE` or `COMPLETED_PENDING_DETAILS`.
- `match_start_monitor.py`: Monitors `[-10d, +14d]` fixtures across adaptive tiers (`PRE_MATCH_IMMINENT`, `START_WINDOW_ACTIVE`, `STALE_PAST_START`, `ACTIVE_LIVE`, `FINALIZATION_PENDING`).
- `google_search_research.py` + `provider_fallback_manager.py`: Prioritizes recent (`<= 4h`) corroborated live RSS detection over older series reports, and enforces `pub_dt >= start_datetime` on completion detection.
