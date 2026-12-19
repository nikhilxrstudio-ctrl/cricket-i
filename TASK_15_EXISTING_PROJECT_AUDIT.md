# TASK 15 — EXISTING PROJECT AUDIT (Tasks 1–14 Reuse Inventory)

**Date:** 2026-12-18

## 1. Existing Modules & Infrastructure Reused
- **Database & Schema (`backend/prisma/schema.prisma`):** Reuses `Match`, `MatchInnings`, `MatchDelivery`, `BattingScorecard`, `BowlingScorecard`, `Player`, `Team`, `Venue`, `Competition`, `MatchWeather`, `PitchReport`, `MatchPrediction`, `PredictionHistory`, `PredictionEvaluation`, `PlayerMatchStatistics`, `TeamMatchStatistics`, `LiveFixtureState`, `PythonJobRun`.
- **Python Data Pipeline (`data-pipeline/`):** Reuses `scripts/import_cricsheet.py` (with `--days-back 9500 --skip-weather` to safely expand 2001–2026 Cricsheet archive without duplicating the 2,774 existing matches), `common/database.py`, and Task 14 `live/` lifecycle scripts.
- **NestJS Backend (`backend/src/modules/predictions/`):** Reuses `PredictionsController` and `PredictionsService` (`/api/predictions/upcoming`, `/matches/:matchId`, `/accuracy/overview`, `/backtest`).
- **React Frontend:** Reuses `PredictionAccuracyPage.tsx`, `MatchPredictionWorkspace.tsx`, `MatchDetailsPage.tsx`, and `DataSourcesPage.tsx`.
