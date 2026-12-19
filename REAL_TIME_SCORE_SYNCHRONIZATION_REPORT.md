# REAL-TIME SCORE SYNCHRONIZATION REPORT

- **NestJS SSE (`backend/src/modules/live-matches/`):**
  - Added `POST /api/live-matches/notify` (`notifyExternalUpdate`) so Python agent updates immediately push to `liveUpdates$` (`GET /api/live-matches/stream`).
  - Added a 5s DB watcher when `activeSseClients > 0` checking `MAX(provider_updated_at)` for `isLive: true` matches.
- **React Auto-Sync (`MatchDetailsPage.tsx`, `LiveMatchCentrePage.tsx`, `OverviewPage.tsx`):** Subscribes to `/api/live-matches/stream` + `/api/scoring/stream/:matchId` with 30s/60s polling fallback — zero manual refresh required.
