# LIVE BALL-BY-BALL IMPLEMENTATION REPORT

- **Python Pipeline (`data-pipeline/live_agent/`):** `CricketLiveIntelligenceAgent` monitors `[-10d, +14d]` matches, detects `LIVE` state via corroborated recent sources, upserts `match_innings`, records `live_match_snapshots` on score changes, and notifies NestJS SSE (`POST /api/live-matches/notify`).
- **Real-Time Delivery Integrity:** Individual delivery-level feeds (`match_deliveries`) are populated when `CRICKETDATA_API_KEY` is configured or when `Cricsheet` publishes the post-match JSON archive; score snapshots never fabricate fake deliveries.
