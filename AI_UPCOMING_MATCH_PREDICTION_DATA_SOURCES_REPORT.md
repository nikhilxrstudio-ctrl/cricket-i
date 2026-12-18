# AI Upcoming Match Prediction — Data Sources Report

## 1. Connected Sources & Licenses

| Domain | Source | License / Terms | Usage in Prediction Engine |
|---|---|---|---|
| Historical Matches, Teams, Players, Innings | Cricsheet JSON (`all_json.zip`) in PostgreSQL | ODC-By | `2,774` completed matches (`2025-12-17` to `2026-12-16`), `5,386` batters, `3,868` bowlers |
| Upcoming Fixtures | TheSportsDB Free Public v1 API | TheSportsDB Free Public v1 API | `15` upcoming scheduled matches (`2026-12-18` to `2026-12-26`) |
| Previous 2–3 Days' Weather | Open-Meteo Archive / Recent Modelled Analysis | CC BY 4.0 | Daily temperature, humidity, precipitation, wind, cloud cover for `[matchDate-3d .. matchDate-1d]` |
| Match-Day Forecast | Open-Meteo Forecast API | CC BY 4.0 | Hourly & daily forecasts for `15 / 15` upcoming fixtures within the 16-day horizon |
| Venue Coordinates | Open-Meteo Geocoding & OpenStreetMap Nominatim | ODbL / Open-Meteo | `252 / 258` venues with verified coordinates (`6` remaining venues require manual admin entry) |
| Pitch Reports | Admin / Official Source URLs (`pitch_reports`) | Requires `sourceUrl` for verification | Kept strictly separate from weather; never inferred from weather data |

## 2. Data Integrity & Guardrails
- Pre-match strict temporal filtering (`matchDate < asOfDate`) prevents future data leakage during both live predictions and historical backtesting.
- Unconfirmed playing XIs are explicitly labeled `Provisional Squad (Recent Players)` rather than `Confirmed XI`.
- Pending tosses do not bias team probabilities.
- Missing data is surfaced in `missingData[]` and reduces `confidenceLevel`.
