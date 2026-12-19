# MULTI-SOURCE LIVE DATA MAPPING REPORT

Canonical mapping priority in `provider_fallback_manager.py`:
1. **Priority 1 — Cricsheet 7d JSON:** Full deliveries, toss, innings, scorecards, winner (`FINALIZED` / `FULL`).
2. **Priority 2 — CricketData.org:** Live status, innings, scorecards (requires `CRICKETDATA_API_KEY`).
3. **Priority 3 — TheSportsDB (`lookupevent.php`):** Fixture discovery & `FT` scores when updated.
4. **Priority 4 — Google News RSS (`google_search_research.py`):** Corroborated completion & winner detection (`COMPLETED_PENDING_DETAILS` / `PARTIAL`).

`apply_validated_outcome` never overwrites `FINALIZED` records with lower-priority sources.
