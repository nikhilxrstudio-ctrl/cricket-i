# TASK 27 (Report A) — Source Coverage & Data Quality Report

**Environment:** LOCAL DEVELOPMENT ONLY (`postgresql://localhost:5432/cricket_intelligence`)  
**Date:** 2026-12-21  

---

## 1. Registered Data Sources (`ci_sources`, 10 Total)

| Source Code | Category | License | Commercial Use | Independent? | Status | Verified Contribution |
|---|---|---|---|---|---|---|
| `cricsheet` | STATS | ODC-By v1.0 | PERMITTED (attribution) | Primary | **ACTIVE** | `23,768` matches (`21,901` decided), `448,269` batting cards, `309,262` bowling cards, `11,894,730` exact deliveries (`11,093,168` `reltuples`), `159,545` persisted matchups |
| `cricsheet_people_registry` | STATS | ODC-By v1.0 | PERMITTED (attribution) | Same origin as Cricsheet | **ACTIVE** | `21,288` cross-platform player IDs across 8 platforms (`14,138/14,138` matched) |
| `wikipedia_cricket_api` | STATS | CC BY-SA 4.0 | PERMITTED (attribution + share-alike) | Secondary | **ACTIVE (auto-scheduled)** | `571+` players researched, `1,001+` `SOURCE_REPORTED` facts (`batting_style=115`, `bowling_style=118`, `role=114`, `dob=402`, `country=247`) |
| `wikidata_entity_api` | STATS | CC0 1.0 Public Domain | PERMITTED | Independent of Wikipedia infoboxes | **ACTIVE** | `5` `INDEPENDENTLY_CORROBORATED` player DOB/ID facts |
| `wikidata_sparql` | STATS | CC0 1.0 Public Domain | PERMITTED | Same as Wikidata Entity API | **PARTIAL** | Heavy `429`/`503` throttling; superseded by `wikidata_entity_api` |
| `bbc_sport_cricket_rss` | NEWS_RSS | Publisher Copyright (metadata/links only) | PERMISSION_REQUIRED | Independent news | **ACTIVE** | News metadata/links only (no full article scraping) |
| `open_meteo_free` | WEATHER | CC BY 4.0 Non-Commercial | NON_COMMERCIAL | Independent weather | **ACTIVE** | Historical/forecast weather integration |
| `thesportsdb_free` | OFFICIAL | Free Tier Non-Commercial | NON_COMMERCIAL | Independent | **BLOCKED** | `HTTP 403 Forbidden` on free v1 player search |
| `sportmonks_cricket` | OFFICIAL | Commercial Subscription | PAID | Independent | **BLOCKED** | Paid API key required |
| `espncricinfo_restricted` | NEWS_RSS | Proprietary / Anti-bot WAF | RESTRICTED | — | **BLOCKED** | Permanently disabled per policy |

---

## 2. Exact Local Database Coverage Snapshot

| Entity | Count | Completeness / Notes |
|---|---:|---|
| `matches` (total) | **23,768** | T20: `15,155` · ODI: `5,386` · Test: `3,205` · Other: `22` |
| `matches` (decided / upcoming) | **21,901 / 93** | Chronological span `2002-06-27` → `2026-12-20` |
| `teams` | **547** | `country` populated: `107` (`19.6%`) |
| `venues` | **725** | `country` populated: `391` (`53.9%`) |
| `players` (canonical) | **14,138** | `full_name=14,138`, `dob=402`, `country=247`, `batting_style=115`, `bowling_style=118`, `role=114` |
| `batting_scorecards` | **448,269** | Real Cricsheet historical scorecards |
| `bowling_scorecards` | **309,262** | Real Cricsheet historical scorecards |
| `match_deliveries` | **11,894,730** exact | `pg_class.reltuples` estimate: `11,093,168` |
| `ci_player_profile_facts` | **2,230** | Auto-growing via `IntelligenceSchedulerService` (`PLAYER_RESEARCH`) |
| `ci_batter_bowler_matchups` | **159,545** | `50,988 / 50,988` eligible `>= 24`-ball pairs reconciled (`0` mismatches) |
| `provider_entity_maps` | **21,288** | 8 platforms (`cricinfo=14,117`, `cricketarchive=2,381`, `pulse=1,907`, `bcci=1,312`, `nvplay=1,139`, `bigbash=296`, `cricbuzz=69`, `opta=67`) |
| `match_predictions` | **364** | Real issued records across 5 model versions |
| `prediction_evaluations` | **83** | Existing evaluated predictions |

---

## 3. Data Quality & Independence Rules Enforced

- `OFFICIAL_VERIFIED = 0` (honest — Wikipedia is `SOURCE_REPORTED`, never official board data).
- Cricsheet `people.csv` and Cricsheet ball-by-ball are **not** counted as independent corroboration of each other.
- `players.batting_style`, `bowling_style`, and `role` remain `NULL/UNKNOWN` where no reliable source evidence exists.
- Production Neon DB was **not** accessed or modified.
