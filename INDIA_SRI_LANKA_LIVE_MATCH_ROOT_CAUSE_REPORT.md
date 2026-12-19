# INDIA VS SRI LANKA LIVE MATCH ROOT CAUSE REPORT

- **Identity Verification:** Google Live Score (`Sri Lanka vs India`, ODI 3 of 3, `2026-12-19`, Ahmedabad) and Dashboard Match `2778` (`India vs Sri Lanka`, TheSportsDB `2647294`) are the **exact same fixture**.
- **Root Causes Fixed:**
  1. `+05:30` timezone double-shift in `thesportsdb_client.py` stored `2026-12-19 14:00:00` (`19:30 IST`) instead of naive UTC `08:30:00` (`14:00 IST`).
  2. Empty `CRICKETDATA_API_KEY` and stale TheSportsDB (`strStatus=None`).
  3. `google_search_research.py` previously did not detect active `LIVE` status from recent (`<= 4h`) corroborated RSS feeds, and had a `pubDate` / toss-headline regex issue (fixed).
- **Verified Outcome:** Match `2778` transitioned from `SCHEDULED` to **`LIVE`** (`Sri Lanka 311/5 (50.0 ov) vs India 72/1 (9.4 ov)`), moved out of `Upcoming Matches` into `Live Now`, and appears on `/overview`, `/matches/2778`, and `/live`.
