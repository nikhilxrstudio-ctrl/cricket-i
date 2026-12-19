# LIVE PROVIDER FALLBACK AND FRESHNESS REPORT

- **Priority Chain:** (1) Cricsheet 7d JSON (post-match full deliveries), (2) CricketData.org (`CRICKETDATA_API_KEY` unconfigured), (3) TheSportsDB (`eventsday.php` / `lookupevent.php`), (4) Google Live Search discovery (`google_search_research.py`).
- **Capability Transparency:** `DataSourcesPage.tsx` explicitly displays `Ball-by-Ball: Snapshot Only (CricketData key unconfigured)` and `Last Discovery` timestamp.
