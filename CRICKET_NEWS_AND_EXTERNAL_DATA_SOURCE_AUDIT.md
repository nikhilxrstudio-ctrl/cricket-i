# CRICKET NEWS AND EXTERNAL DATA SOURCE AUDIT

- **Active Historical & Fixture Sources:** Cricsheet (`23,627+` `FINALIZED` matches, ODC-BY), TheSportsDB (free v1 upcoming fixtures), Open-Meteo (forecast & historical weather), Google News RSS (5-day pre-match news & live completion discovery).
- **Unconfigured / Inactive Providers:** `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `CDB_API_KEY`, `SPORTMONKS_API_TOKEN`, `SPORTSTATS_API_KEY` are `EMPTY` in `backend/.env`.
- **Compliance:** `crex.live` and `static.cricinfo.com` (`Disallow: /`) remain excluded. Missing pitch/XI/weather fields are explicitly reported in `missingData` rather than fabricated.
