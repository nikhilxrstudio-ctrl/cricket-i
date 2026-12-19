# BALL-BY-BALL PROVIDER CAPABILITY REPORT

- **Current Environment:** `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `CDB_API_KEY`, `SPORTMONKS_API_TOKEN`, and `SPORTSTATS_API_KEY` are `EMPTY` in `backend/.env`.
- **Snapshot vs Delivery Separation:** Active live updates from `Google News RSS` (`279/1 (42 ov)` -> `286/1 (43.5 ov)`) are stored strictly as innings score snapshots (`match_innings` + `live_match_snapshots`), `dataState: "SNAPSHOT_ONLY"`, with `0` fabricated deliveries in `match_deliveries`.
- **Post-Match Ball-by-Ball:** `Cricsheet` (`sync_recent_cricsheet.py`) supplies complete delivery-by-delivery JSONs within 24–48h of match completion.
