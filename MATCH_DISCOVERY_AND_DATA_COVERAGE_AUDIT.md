# MATCH DISCOVERY & DATA COVERAGE AUDIT

**Audit Date:** 2026-12-19

## 1. Confirmed Root Causes
1. **Narrow 10-Day Fixture Window:** `UpcomingFixturesService.syncFromTheSportsDB(daysAhead = 10)` only queried `eventsday.php` for 10 days ahead, missing fixtures scheduled 11–30+ days out.
2. **Unconfigured Live / Scorecard Provider:** `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `SPORTSTATS_API_KEY`, `SPORTMONKS_API_TOKEN`, and `CDB_API_KEY` are all `EMPTY` in `backend/.env`.
3. **Completed TheSportsDB Fixtures Not Updated:** `UpcomingFixturesService` only queried forward dates (`0..10`), never re-checking yesterday's/today's fixtures (`-2..0`) or Cricsheet's `recently_played_7_json.zip` (`HTTP 200`) to finalize recently completed matches with full scorecards and deliveries.
4. **No Multi-Source Python Discovery Collector:** TheSportsDB discovery lived inside NestJS instead of our unified Python data pipeline (`data-pipeline/providers/` + `data-pipeline/live/`).

## 2. Current PostgreSQL Coverage Baseline
- **Historical Cricsheet (`2001–2026`):** `23,621` matches (`11,882,699` deliveries, `FINALIZED`, `FULL` completeness).
- **Upcoming TheSportsDB:** `15` fixtures (`SCHEDULED`).
- **Live Matches:** `0` (`CRICKETDATA_API_KEY` not configured).
