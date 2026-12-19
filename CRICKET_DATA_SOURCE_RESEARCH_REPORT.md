# CRICKET DATA SOURCE RESEARCH REPORT (Task 14)

**Date:** 2026-12-18  
**Scope:** Verified endpoint probes, documented free/paid tier limits, storage permissions, and source priority rules.

---

## 1. Source Comparison Table

| Source | Historical | Live | Scorecard | Ball-by-ball | Free Limits | Storage Permission | Tested |
|---|---|---|---|---|---|---|---|
| **CricketData.org (CricAPI)** | Recent/series only | Yes (`/v1/currentMatches`) | Yes (`/v1/match_scorecard` / `/v1/match_info`, plan-dependent) | Limited / higher-tier endpoints | **100 API hits/day** (Free plan) | Subject to [CricketData Terms](https://cricketdata.org/terms-of-use/); caching/internal storage subject to attribution & terms | Probed `https://api.cricapi.com/v1/currentMatches` -> `HTTP 200` (47 bytes; requires `CRICKETDATA_API_KEY` in `.env`, currently `EMPTY`) |
| **Cricsheet** | Yes (2,774+ matches imported) | No (historical archive only) | Derived from deliveries | Yes (full JSON deliveries) | Download-based (`recently_played_2_json.zip`, `all_json.zip`) | Open Data Commons Attribution (ODC-BY 1.0) | Probed `HEAD https://cricsheet.org/downloads/recently_played_2_json.zip` -> `HTTP 200` |
| **TIGZIG Cricket DB** | Derived from Cricsheet | No | Derived | Derived from Cricsheet | Free read-only SQL/OpenAPI (`https://db-mcp.tigzig.com/openapi.json`) | Derived from Cricsheet (ODC-BY 1.0); never double-import alongside Cricsheet | Probed `https://db-mcp.tigzig.com/openapi.json` -> `HTTP 200` (38,868 bytes) |
| **OpenCricket API** | Limited | Paid Developer plan | Paid Developer plan | Paid Developer plan | 1,000 req/month (Free Starter — no live scores) | Commercial redistribution restricted on free tier | `OPENCRICKET_API_KEY` is `EMPTY` in `.env` |
| **Cricket Database API** | Recent historical | Paid plan | Paid plan | Paid plan | 50 calls/day (Free plan) | Subject to Cricket Database Terms | `CDB_API_KEY` is `EMPTY` in `.env` |
| **SportStatsAPI** | Limited | Yes (up to 15-min delay) | Limited | No | 100 req/day until 31 Dec 2026 | Subject to SportStatsAPI Terms | `SPORTSTATS_API_KEY` is `EMPTY` in `.env` |
| **ICC / Cricbuzz / ESPNcricinfo** | Restricted | Restricted | Restricted | Restricted | N/A | **Prohibited** (scraping/reverse-engineering disallowed by ToS) | **Not scraped** |

---

## 2. Source Priority & Conflict Handling Strategy

1. **Historical Ball-by-Ball Truth:** Cricsheet JSON (`ODC-BY 1.0`) is the authoritative historical source. TIGZIG is used strictly for manifest/validation, never imported as a second match copy.
2. **Live & Newly Completed Matches:** Configured live provider (`CricketData.org` when `CRICKETDATA_API_KEY` is set; `SportStatsAPI` when `SPORTSTATS_API_KEY` is set).
3. **Conflict Resolution:** Historical Cricsheet records are never silently overwritten by live provider payloads. Uncertain match mappings are flagged `pendingReview = true` in `LiveFixtureState` for admin review.
