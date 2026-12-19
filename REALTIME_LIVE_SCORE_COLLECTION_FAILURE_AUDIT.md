# REALTIME LIVE SCORE COLLECTION FAILURE AUDIT

**Date:** 2026-12-19T20:58 IST  
**Regression Case:** Match `2778` (`India vs Sri Lanka`, 3rd ODI, 2026-12-19)

## 1. Exact Root Causes Observed

1. **Score Regex Missed `IND (251/1 in 37.5 ovs)`:**
   - External RSS (`India Today | Sat, 19 Dec 2026 15:22:01 GMT`) published: `India vs Sri Lanka 3rd ODI Live Score: IND (251/1 in 37.5 ovs), Gill, Kohli puts India in control of 312 chase`.
   - `google_search_research.py` `_extract_live_from_headlines` used `r"\b([A-Za-z]{2,15})\s+(\d{1,3})/(\d{1,2})(?:\s*,\s*(\d{1,2}(?:\.\d)?)\s*ov)?"`, which failed on parenthesized scores `(251/1 in 37.5 ovs)` and fell back to an older `13:32 GMT` `VAVEL.com` headline (`83/1, 12 ov`).
2. **RSS Items Were Not Sorted Newest-First:**
   - `items` were iterated in RSS feed order rather than sorted descending by `pub_dt`, allowing older score headlines to win.
3. **Single-Innings Chasing Headline Overwrote Innings 1 Risk:**
   - When a newer headline only mentions the chasing team (`IND (251/1 in 37.5 ovs)` + `312 chase`), it must map to `inningsNumber = 2` and preserve `inningsNumber = 1` (`Sri Lanka 311/5 (50.0 ov)`).
4. **Slow 242s–355s Sequential Cycle in `run_lifecycle_scheduler.py`:**
   - `python_job_runs` (`#48`: `355s`, `#50`: `157s`, `#57`: `242s`) showed `cricket_live_intelligence_agent` spending 3–6 minutes polling non-live matches (`STALE_PAST_START`, etc.) in the same sequential loop as `ACTIVE_LIVE` matches.
