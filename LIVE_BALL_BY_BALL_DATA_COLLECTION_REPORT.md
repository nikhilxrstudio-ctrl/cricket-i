# LIVE BALL-BY-BALL DATA COLLECTION REPORT

- **Primary Ball-by-Ball Source:** Cricsheet (`https://cricsheet.org/downloads/recently_played_7_json.zip`, ODC-BY) supplies complete delivery-by-delivery JSONs (~24–48h post-match lag; currently covers through `2026-12-17`, e.g., `1557474.json` `Dubai Capitals vs MI Emirates`).
- **Real-Time Delivery Feeds:** `CricketData.org` (`CRICKETDATA_API_KEY`) is currently unconfigured (`EMPTY` in `backend/.env`), and `static.cricinfo.com/robots.txt` (`Disallow: /`) and `crex.live` are restricted.
- **Policy Compliance:** Fake deliveries are never fabricated; matches await Cricsheet reconciliation in `COMPLETED_PENDING_DETAILS` (`data_completeness='PARTIAL'`) until verified deliveries arrive (`FINALIZED`, `FULL`).
