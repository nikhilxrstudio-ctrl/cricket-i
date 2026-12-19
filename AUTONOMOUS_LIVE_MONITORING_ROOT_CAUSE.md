# AUTONOMOUS LIVE MONITORING ROOT CAUSE REPORT

**Date:** 2026-12-19  
**Audit Scope:** `run_lifecycle_scheduler.py`, `cricket_live_intelligence_agent.py`, `LiveMatchesService`, `LiveMatchesGateway`, `useMatchWebSocket.ts`, Firebase check, and startup lifecycle.

## 1. Confirmed Root Causes

1. **No Backend Auto-Startup for Python Monitoring Agent:**
   - `LiveMatchesService.onModuleInit()` only started its internal `CricketData` timer when `CRICKETDATA_API_KEY` was configured and did **not** start `run_lifecycle_scheduler.py`, requiring manual terminal execution.
2. **No Dedicated `GoogleLiveCricketSearchAgent` Separated from News Intelligence:**
   - Live match discovery and news/headline discovery shared `google_search_research.py` instead of having a dedicated `GoogleLiveCricketSearchAgent` focused solely on live match discovery, permitted score sources, and continuous monitoring state.
3. **Snapshot & Delivery Outbox Not Watched Directly by WebSocket Publisher:**
   - `LiveMatchesService` only watched `matches.providerUpdatedAt` every 5s (and only after an SSE client connected via `getLiveStream()`), rather than watching `live_match_snapshots` and `match_deliveries` commits directly whenever Socket.IO WebSocket clients are connected.
4. **Firebase Status:**
   - Firebase is **not configured** anywhere in `backend/`, `frontend/`, or `.env`, and the user explicitly confirmed **WebSocket events only (no Firebase)**.
5. **External Live Provider Credentials:**
   - `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `CDB_API_KEY`, `SPORTMONKS_API_TOKEN`, and `SPORTSTATS_API_KEY` remain `EMPTY` in `backend/.env`; `TheSportsDB` free v1 returned `status=None, score=None-None` for today's fixtures (`2647294`, `2620637`).
