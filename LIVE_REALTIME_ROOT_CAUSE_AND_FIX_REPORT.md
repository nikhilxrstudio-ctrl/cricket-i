# LIVE REALTIME ROOT CAUSE AND FIX REPORT

- **Fixes Implemented:**
  - Restarted `run_lifecycle_scheduler.py` (`task-2118`) so `CricketLiveIntelligenceAgent` runs continuously every `120s`.
  - Fixed `MatchesService.getMatchValidation()` (`SNAPSHOT_ONLY` state -> `discrepanciesCount: 0`).
  - Implemented NestJS Socket.IO `@WebSocketGateway({ namespace: '/live' })` (`LiveMatchesGateway`) and React `useMatchWebSocket` hook with auto-reconnect and `lastSequenceId` missed-event recovery.
  - Updated `MatchDetailsPage.tsx` Scorecard & Playing XI tabs to render clean empty-table states and separate Active Live Players from `Official Announced Playing XI (NOT_ANNOUNCED)`.
