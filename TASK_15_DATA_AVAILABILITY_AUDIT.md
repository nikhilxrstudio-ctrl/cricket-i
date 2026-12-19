# TASK 15 — DATA AVAILABILITY AUDIT & MATRIX

**Audit Date:** 2026-12-18 (Pre-Expansion Baseline)

## 1. Baseline PostgreSQL Data Availability Matrix

| Category | Records (Baseline) | Date Range | Formats / Competitions | Missing Fields | Source | Legal Training Use | Pre-Match Suitable | In-Play Suitable | Expansion Action |
|---|---|---|---|---|---|---|---|---|---|
| **Matches** | `2,789` (`2,774` Cricsheet + `15` TheSportsDB) | `2025-12-17` to `2026-12-26` | T20 (`2,067`), ODI (`449`), Test (`271`), Other (`2`); `218` competitions | Future lineups/toss for unplayed fixtures | Cricsheet (ODC-BY 1.0) & TheSportsDB | Yes (with ODC-BY attribution) | Yes | Context only | Import multi-year Cricsheet archive (2001–2026, `23,621` JSON files on disk) |
| **Deliveries** | `1,152,695` | `2025-12-17` to `2026-12-19` | T20, ODI, Test | Bowling pace/spin type (not in Cricsheet JSON) | Cricsheet | Yes | Yes (for historical form/matchups) | Historical context | Expands automatically with multi-year Cricsheet import |
| **Innings & Scorecards** | `5,972` innings; `50,997` batting; `35,704` bowling | `2025-12-17` to `2026-12-19` | T20, ODI, Test | Upcoming fixtures (`0` innings) | Cricsheet | Yes | Yes | Historical context | Expands automatically |
| **Players / Teams / Venues** | `5,771` players; `404` teams; `258` venues | `2025-12-17` to `2026-12-26` | International & franchise | Some players lack DOB/role; some venues lack coordinates | Cricsheet, Wikidata, OpenStreetMap | Yes | Yes | Yes | Enrich via multi-year Cricsheet import |
| **Weather** | `2,622` rows (`match_weather`) | `2025-12-17` to `2026-12-26` | Multi-format | Archived pre-match forecasts vs reanalysis distinction for older matches | Open-Meteo | Yes | Forecast only (no future leakage) | Current match-day | Never use future observed weather for historical pre-match training |
| **Pitch Reports** | `0` rows (`pitch_reports`) | N/A | None | All pitch fields unavailable | Manual/verified reports | N/A | Unavailable (`"Pitch report unavailable"`) | Unavailable | Never fabricate from weather/venue stats |
| **Predictions & Evaluations** | `95` predictions; `80` evaluations | Current | T20, ODI, Test | ML-calibrated model comparison & chronological multi-year backtest | Internal deterministic engine | Yes | Yes | Separate in-play model needed | Build Python ML pipeline (`LogisticRegression`, `RandomForest`, `GradientBoosting`) |
