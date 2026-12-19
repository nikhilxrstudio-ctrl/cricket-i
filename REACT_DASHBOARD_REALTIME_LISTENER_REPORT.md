# REACT DASHBOARD REALTIME LISTENER REPORT

- **Hooks & Subscriptions:** `useMatchWebSocket` (`frontend/src/hooks/useMatchWebSocket.ts`) on `MatchDetailsPage.tsx` and `LiveMatchCentrePage.tsx`, plus `live:global_update` listener on `OverviewPage.tsx`.
- **Recovery & Deduplication:** Tracks `lastSequenceId` and `seenSeqsRef` to replay missed events on reconnect without replaying old `LiveEventBanner` animations.
