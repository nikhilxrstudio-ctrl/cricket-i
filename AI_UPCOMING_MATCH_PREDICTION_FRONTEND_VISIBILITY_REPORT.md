# AI Upcoming Match Prediction — Frontend Visibility Report

## 1. Mandatory Screen Visibility Table

| Screen | New Data Shown | Status |
|---|---|---|
| Upcoming Matches (`/matches` → Upcoming) | Team win probabilities (`India: 61%` vs `Sri Lanka: 39%`), split bar, confidence (`Moderate`), weather & pitch status (`Forecast OK • No pitch`) | Verified |
| Match Details (`/matches/2778` → AI Prediction) | Complete prediction, factor table, missing data banner, prediction version history, refresh button | Verified |
| Team Form (`/matches/2778` → Team Form) | Last 5, Last 10, Last 12m, bat-first vs chasing splits, avg runs scored/conceded, chronological results | Verified |
| Player Analysis (`/matches/2778` → Player Analysis) | Key batters & bowlers with `Provisional Squad (Recent Players)` lineup status | Verified |
| Head-to-Head (`/matches/2778` → Head-to-Head) | Total meetings (`5`), India wins (`3`), Sri Lanka wins (`1`), same format (`1-1`), encounter table | Verified |
| Venue & Pitch (`/matches/2778` → Venue & Pitch) | Pitch report status (`No verified pitch report available`) and historical venue scoring pattern | Verified |
| Weather (`/matches/2778` → Weather (3-Day + Match Day)) | Previous 3 days (`2026-12-16..18`) daily weather table + Match-Day Forecast (`22.89°C`, `0%` rain prob) | Verified |
| Accuracy Dashboard (`/predictions`) | `80` evaluated matches, Model vs Baseline accuracy (`58.75%`), Log Loss (`0.6316` vs `0.6651`), Brier (`0.2202` vs `0.2363`), format chart, backtest table | Verified |

## 2. Example Match Verified: India vs Sri Lanka (Match `2778`, `2026-12-19`, ODI, Narendra Modi Stadium, Ahmedabad)
- **Navigation Path:** Left Sidebar → **Matches** → **Upcoming** tab → Click **India vs Sri Lanka** (`/matches/2778`) → **AI Prediction** tab.
- **Prediction:** `India 61%` vs `Sri Lanka 39%` | **Confidence:** `Moderate` | **Stage:** `early`.
- **Previous 3 Days' Weather:** `2026-12-16` (`22.4°C`, `0 mm`), `2026-12-17` (`22.8°C`, `0 mm`), `2026-12-18` (`22.4°C`, `0 mm`).
- **Match-Day Forecast:** `22.89°C`, `0%` rain prob, `0 mm` precip, `36.25%` humidity, `7.88 km/h` wind (`Open-Meteo Forecast`).

## 3. Screenshots Captured
- **Upcoming Matches:** `C:\Users\SHREE RAJ\.gemini\antigravity\brain\9e3daa12-b819-462a-b428-907e634392f6\browser_sandbox\screenshots\step_19_shot_1.png`
- **AI Prediction (`2778`):** `C:\Users\SHREE RAJ\.gemini\antigravity\brain\9e3daa12-b819-462a-b428-907e634392f6\browser_sandbox\screenshots\step_8_shot_1.png`
- **Team Form (`2778`):** `C:\Users\SHREE RAJ\.gemini\antigravity\brain\9e3daa12-b819-462a-b428-907e634392f6\browser_sandbox\screenshots\step_15_shot_1.png`
- **Head-to-Head (`2778`):** `C:\Users\SHREE RAJ\.gemini\antigravity\brain\9e3daa12-b819-462a-b428-907e634392f6\browser_sandbox\screenshots\step_15_shot_2.png`
- **Weather 3-Day + Match Day (`2778`):** `C:\Users\SHREE RAJ\.gemini\antigravity\brain\9e3daa12-b819-462a-b428-907e634392f6\browser_sandbox\screenshots\step_15_shot_3.png`
- **Prediction Accuracy Dashboard:** `C:\Users\SHREE RAJ\.gemini\antigravity\brain\9e3daa12-b819-462a-b428-907e634392f6\browser_sandbox\screenshots\step_17_shot_1.png`
