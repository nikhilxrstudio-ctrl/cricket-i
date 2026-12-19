# LIVE MATCH LIFECYCLE ROOT CAUSE REPORT

**Date:** 2026-12-19  
**Database:** PostgreSQL (`cricket_intelligence` on `localhost:5432`)

## 1. Confirmed Stale & Missing-Status Matches in PostgreSQL

Direct query of `matches` on 2026-12-19 confirmed the following affected records:

| Match ID | Date / Start Time | Match | Venue / Competition | Stored Status | Actual Real-World State |
|---|---|---|---|---|---|
| `23645` | `2026-12-18 20:00` | Dubai Capitals vs Gulf Giants | Sharjah Cricket Stadium / International League T20 | `SCHEDULED` (`is_live=false`, `winner_id=NULL`) | Finished on `2026-12-18` (Gulf Giants won by 50 runs) |
| `2776` & `2790` | `2026-12-18` (`13:45` / `08:15`) | Melbourne Stars vs Adelaide Strikers | Australian Big Bash League | `SCHEDULED` (duplicate fixture) | Finished on `2026-12-18` (Melbourne Stars won by 5 wickets) |
| `23643` | `2026-12-17 06:00` | Australia vs New Zealand | ICC World Test Championship | `SCHEDULED` | Live / in progress on `2026-12-19` |
| `23644` | `2026-12-17 13:30` | South Africa vs England | ICC World Test Championship | `SCHEDULED` | Live / in progress on `2026-12-19` |
| `2777` | `2026-12-19 13:45` | Sydney Thunder vs Sydney Sixers | Australian Big Bash League | `SCHEDULED` | Scheduled / starting today (`2026-12-19`) |
| `2778` | `2026-12-19 14:00` | India vs Sri Lanka | One Day International Series | `SCHEDULED` | Scheduled / starting today (`2026-12-19`) |
| `23641` & `2589` | `2026-12-16` | Abu Dhabi Knight Riders vs Gulf Giants | Sheikh Zayed Stadium / ILT20 | `FINALIZED` (duplicate pair, `winner_id=560`) | Completed |

## 2. Root Causes Identified (15-Point Audit)

1. **Missing Start-Time Monitoring Engine:** `data-pipeline/live/run_lifecycle_scheduler.py` had no job monitoring `SCHEDULED` matches approaching or past `start_datetime`.
2. **Single-Provider Deadlock:** `discover_live_matches.py`, `sync_live_scores.py`, and `sync_final_scorecards.py` only called `CricketDataClient` (`CRICKETDATA_API_KEY`). Because `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `CDB_API_KEY`, `SPORTMONKS_API_TOKEN`, and `SPORTSTATS_API_KEY` are all empty in `backend/.env`, those jobs immediately returned `UNCONFIGURED`.
3. **TheSportsDB Free v1 Staleness:** `TheSportsDB` `eventsday.php` / `lookupevent.php` returned `2653567` (`Dubai Capitals vs Gulf Giants`) with `strStatus='NS'`, `intHomeScore=None`, `intAwayScore=None`, and `2620636` / `2623115` / `2623116` with blank/`None` status and scores.
4. **Cricsheet 24–48h Lag:** Cricsheet `recently_played_7_json.zip` contains 56 matches up to `2026-12-17` (`1557474.json`: `Dubai Capitals vs MI Emirates`), so `2026-12-18` matches are not yet published in Cricsheet.
5. **No Permitted Public Source Discovery or Multi-Source Fallback:** No Google News RSS / official board discovery (`ilt20.ae` allows `/`, `cricket.com.au` allows `/`, `bcci.tv` allows `/`; whereas `static.cricinfo.com/robots.txt` has `Disallow: /` and CREX remains restricted).
6. **Duplicate Fixture Creation:** Slight venue/time differences created duplicate rows (`23641`/`2589`, `2776`/`2790`) instead of normalizing and merging into one canonical match.
7. **Missing Lifecycle Intermediate States:** Matches past `start_datetime` stayed `SCHEDULED` instead of transitioning cleanly through `LIVE -> COMPLETED_PENDING_DATA -> FINALIZING -> FINALIZED`.

## 3. Remediation Plan

Build `data-pipeline/live_agent/` (`CricketLiveIntelligenceAgent`) integrated directly into `run_lifecycle_scheduler.py`, `PostgreSQL`, `NestJS`, and the existing `React` dashboard (`Data Sources` / `Live Match Centre` / `Match Details`).
