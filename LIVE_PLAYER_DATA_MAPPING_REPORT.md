# LIVE PLAYER DATA MAPPING REPORT

- **Separation Implemented (`MatchDetailsPage.tsx` -> Playing XI tab):**
  1. **Active Live Players (From Live Delivery Feed):** Shows `WebSocket Connected` / `Snapshot Mode` status and explains that live striker, non-striker, and bowler require a delivery-level live provider (`CRICKETDATA_API_KEY`).
  2. **Official Announced Playing XI:** Shows `NOT_ANNOUNCED` independently when official pre-match lineups are not yet published.
- **Live Match Centre (`LiveMatchCentrePage.tsx`):** Displays `striker`, `nonStriker`, and `activeBowler` when populated from `match_deliveries` or `CricketData.org`, and `Unavailable` otherwise.
