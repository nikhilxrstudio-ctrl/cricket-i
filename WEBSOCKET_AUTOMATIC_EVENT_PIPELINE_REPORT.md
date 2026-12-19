# WEBSOCKET AUTOMATIC EVENT PIPELINE REPORT

- **NestJS Gateway (`LiveMatchesGateway`):** `/live` Socket.IO namespace with `subscribe_match`, `unsubscribe_match`, `live:global_update`, and match-specific events (`match:score_updated`, `match:boundary`, `match:wicket`, `match:completed`, etc.) backed by a 100-event ring buffer for `lastSequenceId` missed-event recovery.
- **Python -> NestJS Trigger:** After PostgreSQL commit, `cricket_live_intelligence_agent.py` calls `POST /api/live-matches/notify`, broadcasting to `OverviewPage.tsx`, `MatchDetailsPage.tsx`, and `LiveMatchCentrePage.tsx`.
