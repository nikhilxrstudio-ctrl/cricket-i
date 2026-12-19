# TASK 16 — EXISTING DATABASE & DATA QUALITY AUDIT

**Date:** 2026-12-18

## 1. PostgreSQL Record Counts & Completeness (`2001–2026`)
- **Total Matches:** `23,636` (`23,621` Cricsheet `2001-12-19..2026-12-19` + `15` TheSportsDB `2026-12-19..2026-12-26`)
- **Decided Matches Suitable for Binary Win/Loss ML:** `21,863` (`92.50%`)
- **Undecided / Ties / No-Result / Scheduled:** `1,773` (`7.50%` — excluded from binary winner training)
- **Matches with Ball-by-Ball Deliveries:** `23,621` (`99.94%`, `11,882,699` total deliveries)
- **Matches with Venues:** `23,636` (`100.0%`, `0` missing venues)
- **Matches Missing Toss:** `15` (all `15` are upcoming scheduled matches)
- **Matches with Weather (`match_weather`):** `2,622` (`11.09%`)
- **Pitch Reports (`pitch_reports`):** `0` (`0.0%` — unavailable)
- **Duplicate `(source_id, external_match_id)`:** `0`
- **Shared Player Names (`LOWER(name)`):** `171` (distinct Cricsheet registry IDs sharing common names)

## 2. Data Unsuitable for Pre-Match Training
- `15` upcoming scheduled matches (`winner_id IS NULL`)
- `1,758` historical ties / no-result / abandoned matches (excluded from binary win/loss target; preserved in DB)
- Post-match innings/weather observations (strictly excluded from pre-match feature vectors)
