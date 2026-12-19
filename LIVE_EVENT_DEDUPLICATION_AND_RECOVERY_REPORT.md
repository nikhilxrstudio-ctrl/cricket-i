# LIVE EVENT DEDUPLICATION AND RECOVERY REPORT

- **Backend Ring Buffer (`LiveMatchesGateway`):** Stores the last 100 `MatchWsEnvelope` events per `matchId`. On `subscribe_match({ matchId, lastSequenceId })`, replays all events with `sequenceId > lastSequenceId`.
- **Frontend Deduplication (`useMatchWebSocket` & `MatchDetailsPage.tsx`):** Rejects events with `sequenceId <= lastSeqRef.current` or already in `seenSeqsRef`, and tracks `lastScoreKeyRef` / `lastDeliveryKeyRef` so `LiveEventBanner` animations never replay on reconnect or page refresh.
