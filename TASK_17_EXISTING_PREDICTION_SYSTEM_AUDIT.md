# TASK 17 — EXISTING PREDICTION SYSTEM AUDIT

**Audit Date:** 2026-12-19

## 1. Root Cause of Inconsistent Predictions Across Screens
1. **Match Details Main/Overview Page (`frontend/src/pages/MatchDetailsPage.tsx` line 63):**
   - Called `GET /api/ai/matches/${matchId}/preview` (`AiIntelligenceService`), which ran a separate deterministic preview engine and even returned `Match Outcome Probability: NOT_TRAINED (minimumRequiredMatches: 5000)` despite Task 16 training on `21,863` decided matches.
2. **Match Details → AI Prediction Subtab (`frontend/src/components/MatchPredictionWorkspace.tsx`):**
   - Called `GET /api/predictions/matches/${matchId}` (`PredictionsService`), which read/generated `MatchPrediction` rows in PostgreSQL.
3. **Left Sidebar (`PredictionAccuracyPage.tsx` & `AiAssistantPage.tsx`):**
   - `PredictionAccuracyPage` showed Task 16 ML backtests (`logistic_regression v16.1`, `63.94%`), while `AiAssistantPage` did not display the unified upcoming `MatchPrediction` records.

## 2. Unification Decision
- Make **`PredictionsService.getMatchPrediction(matchId)`** (`MatchPrediction` table + `PredictionModelVersion` + `CricketNewsMatchLink`) the **single source of truth** across Match Details Overview, Match Details → AI Prediction tab, Left Sidebar AI section, and Prediction Accuracy.
