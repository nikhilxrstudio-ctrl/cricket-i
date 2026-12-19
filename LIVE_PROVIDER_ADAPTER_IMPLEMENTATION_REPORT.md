# LIVE PROVIDER ADAPTER IMPLEMENTATION REPORT

- **Priority 1 — Cricsheet (`sync_recent_cricsheet.py`):** Post-match full ball-by-ball JSON (ODC-BY 1.0).
- **Priority 2 — CricketData.org (`cricketdata_client.py`):** Real-time live scores & deliveries (currently `CRICKETDATA_API_KEY` is `EMPTY` in `backend/.env`).
- **Priority 3 — TheSportsDB (`thesportsdb_client.py`):** Fixture discovery & naive UTC `start_datetime` storage (`31` fixtures synced across `-3..+60` days).
- **Priority 4 — Google News RSS (`google_search_research.py`):** Newest-first (`pub_dt`) corroborated live & post-match extraction supporting parenthesized scores like `IND (251/1 in 37.5 ovs)` and `279/1 (42 ov)` / `286/1 (43.5 ov)`.
