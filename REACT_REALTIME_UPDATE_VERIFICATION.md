# REACT REALTIME UPDATE VERIFICATION

- **Hook:** `frontend/src/hooks/useMatchWebSocket.ts` connects via `socket.io-client` to `/live`, subscribes to `match:${matchId}`, auto-reconnects, and tracks `lastSequenceId` + `seenSeqsRef`.
- **Browser Verification (`http://localhost:5173/matches/2778`):**
  - **Overview:** Displays `India 83/1 (12)` vs `Sri Lanka 311/5 (50)` and `Target: 312`.
  - **Scorecard:** `4 discrepancies` banner is gone; displays `SNAPSHOT_ONLY` status banner and clean innings cards without empty tables.
  - **Playing XI:** Separates `Active Live Players (From Live Delivery Feed)` from `Official Announced Playing XI (NOT_ANNOUNCED)`.
  - **Errors:** `0` console errors and `0` HTTP `>= 400` or aborted requests.
