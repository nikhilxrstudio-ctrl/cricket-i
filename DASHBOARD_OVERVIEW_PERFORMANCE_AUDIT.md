# DASHBOARD OVERVIEW PERFORMANCE AUDIT

**Audit Date:** 2026-12-18  
**Target Endpoint:** `GET /api/dashboard/overview`  
**Database Scale:** `23,636` matches (`2001–2026`), `11,882,699` deliveries, `447,786` batting scorecards.

## 1. Measured Baseline Performance (Before Optimization)
- **HTTP Request (`Invoke-WebRequest http://localhost:3001/api/dashboard/overview`):** **Timed out at `60,620ms` (> 60s)**!
- **PostgreSQL `EXPLAIN ANALYZE` Bottlenecks:**
  1. `topPvpRuns` (`GROUP BY batter_id, bowler_id` on `11,882,699` rows): **`52,991ms` (53s)** — `HashAggregate` spilled `769 MB` to disk (`257` batches).
  2. `topPvpDismissals` (`GROUP BY batter_id, bowler_id` on `11,882,699` rows): **`~53,000ms`** (second full 11.88M-row scan in parallel).
  3. `SELECT COUNT(*) FROM match_deliveries`: **`2,280ms`** (`1.48M` heap fetches).
  4. `battingScorecard.groupBy(playerId)`: **`430ms`** (full scan of `447,786` rows).
- **Frontend Duplicate Requests:** `frontend/src/api/client.ts` lacked in-flight request deduplication, so React 18 `StrictMode` double-mount fired **2 concurrent `fetch()` requests** to `/api/dashboard/overview`, doubling the 11.88M-row PostgreSQL load.
