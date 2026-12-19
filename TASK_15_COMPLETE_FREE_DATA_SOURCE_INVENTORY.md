# TASK 15 — COMPLETE FREE DATA SOURCE INVENTORY

**Date:** 2026-12-18  
**Classification Legend:** Open downloadable dataset | Free with no API key | Free with registration | Free with request limits | Free trial only | Paid | Public reference only | Not suitable for integration

## 1. Master Free Cricket & Environmental Data Source Inventory

| Source | Data Category | Historical Coverage | Live Data | Scorecards | Ball-by-Ball | Player Stats | Weather | Free Access | Licence | Tested |
|---|---|---|---|---|---|---|---|---|---|---|
| **Cricsheet** (`cricsheet.org`) | Cricket Archive | `2001–2026` (`23,621` JSON files on disk) | No | Derived | Yes (full JSON) | Derived | No | Open downloadable dataset (no API key) | ODC-BY 1.0 (commercial allowed with attribution) | **Yes — Integrated** (`2,774` -> expanding multi-year) |
| **TIGZIG Cricket DB** (`db-mcp.tigzig.com`) | Cricsheet Mirror/SQL | Cricsheet-derived | No | Derived | Derived | Derived | No | Free with no API key (read-only SQL/OpenAPI) | ODC-BY 1.0 (derived from Cricsheet; do not double-count) | **Yes — HTTP 200** (`openapi.json` 38,868 bytes) |
| **CricketData.org (CricAPI)** (`cricketdata.org`) | Live & Recent | Recent / series | Yes (`/v1/currentMatches`) | Yes (`/v1/match_scorecard`) | Plan-dependent | Basic | No | Free with request limits (**100 hits/day**) | Provider Terms | **Yes — Adapter built** (`CRICKETDATA_API_KEY` empty) |
| **OpenCricket API** (`opencricketapi.com`) | Cricket API | Limited | Paid Developer plan | Paid Developer plan | Paid Developer plan | Limited | No | Free with request limits (1,000 req/mo Free Starter; no live) | Provider Terms | Documented; not used for live |
| **Cricket Database API** (`cricketdatabase.com`) | Cricket API | Recent historical | Paid plan | Paid plan | Paid plan | Limited | No | Free with request limits (**50 calls/day**) | Provider Terms | Documented; key empty |
| **TheSportsDB** (`thesportsdb.com`) | Fixtures | Upcoming fixtures | No | No | No | No | No | Free with no API key (test key) | TheSportsDB Terms | **Yes — Integrated** (`15` upcoming fixtures) |
| **Wikidata SPARQL** (`query.wikidata.org`) | Player Metadata | Biographical | No | No | No | No | No | Free with no API key | CC0 1.0 | **Yes — HTTP 200** (203 bytes) |
| **Wikimedia Commons** (`commons.wikimedia.org`) | Player Images | Media | No | No | No | No | No | Free with no API key | CC BY-SA / Public Domain | Integrated via image attribution |
| **Open-Meteo** (`open-meteo.com`) | Weather (Forecast & Archive) | 1940–present reanalysis; archived forecasts | Forecast | N/A | N/A | N/A | Yes | Free with no API key (non-commercial) | CC BY 4.0 | **Yes — 2,622 rows in DB** (probe hit `ConnectionResetError` 10054) |
| **NASA POWER** (`power.larc.nasa.gov`) | Weather / Solar / Agro-Met | 1981–present daily/hourly | Near-real-time | N/A | N/A | N/A | Yes | Free with no API key | Public Domain (NASA) | **Yes — HTTP 200** (480 bytes) |
| **Meteostat** (`meteostat.net`) | Weather Stations | Station archive | No | N/A | N/A | N/A | Yes | Free with no API key | CC BY 4.0 | Documented candidate |
| **GitHub Community Datasets** (`Ari-Adaikalam`, `hmnshudhmn24`, `robjhyndman/cricketdata`) | Historical / R pkg | Cricsheet / ESPNcricinfo derivatives | No | Varies | Varies | Varies | No | Open downloadable dataset | Varies (mostly Cricsheet-derived) | Inspected; excluded as Cricsheet duplicates |
| **Sportradar / EntitySport / Sportmonks** | Commercial Cricket | Full | Yes | Yes | Yes | Yes | No | Free trial only / Paid | Commercial contract | **Not approved** (no paid subscriptions) |
| **Cricbuzz / ESPNcricinfo / ICC / BCCI** | Restricted Web | N/A | Web only | Web only | Web only | Web only | No | Not suitable for integration | Scraping prohibited | **Strictly excluded** |
