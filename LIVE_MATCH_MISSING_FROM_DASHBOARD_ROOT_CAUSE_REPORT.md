# LIVE MATCH MISSING FROM DASHBOARD ROOT CAUSE REPORT

**Date:** 2026-12-19  
**Regression Case:** India vs Sri Lanka (3rd ODI, `2026-12-19`, Match ID `2778`, TheSportsDB ID `2647294`)

## 1. Identity Verification: Are Both Screenshots the Same Fixture?

- **Screenshot 1 (Google Live Score at 18:21 IST, 2026-12-19):** Sri Lanka vs India, ODI 3 of 3 (`SL 311/5 (50 ov)`, `IND 0/0 (0.3 ov)`, `IND need 312 runs in 49.3 overs`).
- **Screenshot 2 (Dashboard Upcoming Matches at 18:21 IST, 2026-12-19):** `India vs Sri Lanka` (`19 Dec 2026, 7:30 pm IST • ODI • One Day International Series • Narendra Modi Stadium, Ahmedabad`, Match ID `2778`).
- **TheSportsDB (`lookupevent.php?id=2647294`):** `India Cricket vs Sri Lanka Cricket | date=2026-12-19 | time=08:30:00 | ts=2026-12-19T08:30:00 | venue=Narendra Modi Stadium, Ahmedabad`.
- **Verdict:** **Yes — both refer to the exact same 3rd ODI on 2026-12-19 in Ahmedabad.**

## 2. Confirmed Root Causes

1. **+05:30 Timezone Double-Shift on `start_datetime` Storage:**
   - `thesportsdb_client.py` parsed `2026-12-19T08:30:00Z` as a timezone-aware UTC `datetime`.
   - `matches.start_datetime` in PostgreSQL is `timestamp without time zone`. When `psycopg2` inserted `08:30+00:00` on a Windows PostgreSQL server running in `Asia/Calcutta (+05:30)`, PostgreSQL converted it to `2026-12-19 14:00:00` local time and stripped the offset.
   - Prisma read `14:00:00` as `14:00:00Z`, and React rendered `14:00Z` in IST as **`7:30 pm IST` (`19:30 IST`)** — 5.5 hours after the actual `14:00 IST` (`08:30 UTC`) start!
   - As a result, `match_start_monitor.py` saw `minutes_from_start = -427.6` (`PRE_MATCH_APPROACHING`) instead of `+235` (`START_WINDOW_ACTIVE`).
2. **Empty Live Provider Credentials + Stale TheSportsDB:**
   - `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `CDB_API_KEY`, `SPORTMONKS_API_TOKEN`, and `SPORTSTATS_API_KEY` are all `EMPTY` in `backend/.env`.
   - `TheSportsDB` (`2647294`) returned `strStatus=None, intHomeScore=None, intAwayScore=None`.
3. **Agent Only Extracted Completed Results, Not Active Live Matches:**
   - `google_search_research.py` only extracted post-match `"won by ..."` patterns and did not detect active `LIVE` signals from recent (`<= 3h`) corroborated news RSS feeds.
4. **`discover_upcoming_matches.py` Overwrite Risk:**
   - `discover_upcoming_matches.py` line 89 overwrote `lifecycle_status` for any non-`FINALIZED` match back to `SCHEDULED`, which would clobber `LIVE` or `COMPLETED_PENDING_DETAILS` if not guarded.
