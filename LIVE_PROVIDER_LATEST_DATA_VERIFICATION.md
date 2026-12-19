# LIVE PROVIDER LATEST DATA VERIFICATION

- **Active Permitted Sources:** Cricsheet (post-match 24–48h JSON), TheSportsDB (fixtures), Google News RSS (`VAVEL.com`, `NDTV Sports`, `The Times of India`, `Rediff.com` — updated Match `2778` to `SL 311/5 (50.0 ov); IND 83/1 (12 ov)`).
- **Unconfigured Key-Gated Providers:** `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `CDB_API_KEY`, `SPORTMONKS_API_TOKEN`, `SPORTSTATS_API_KEY` are `EMPTY` in `backend/.env`.
- **Honest Capability Boundary:** Google News RSS provides team-level innings snapshots every ~10–20 minutes, not ball-by-ball player deliveries.
