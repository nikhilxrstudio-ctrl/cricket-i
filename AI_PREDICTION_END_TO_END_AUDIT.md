# AI PREDICTION END-TO-END AUDIT

**Date:** 2026-12-19  
**Verified Database Scope:** `23,677` matches (`2001-12-19` to `2027-02-07`), `11,887,326` ball-by-ball deliveries.

## 1. Confirmed Root Cause of Prediction Inconsistency

Screenshot evidence (`Matches -> Upcoming` showing `Perth Scorchers 58.6% vs Hobart Hurricanes 41.4%` for Match `2779`, while `Match Details /matches/2779` showed `64.4% vs 35.6%`) was traced end-to-end across PostgreSQL, NestJS, and React:

1. **Stale Version Check in `PredictionsService.getUpcomingPredictions()` (`backend/src/modules/predictions/predictions.service.ts`):**
   - `getMatchPrediction(matchId)` (used by `MatchDetailsPage.tsx`, `MatchPredictionWorkspace.tsx`, and `T20Service`) checked `if (!latest || (mlWeights && latest.modelVersion !== mlWeights.modelVersion))` and automatically upgraded `v1.0-calibrated-logit` predictions to `v16.1-ml-logit`.
   - `getUpcomingPredictions()` (used by `MatchesPage.tsx` Upcoming Match Cards and `AiAssistantPage.tsx` Prediction Centre) ONLY checked `if (!pred)` and returned stale `v1.0-calibrated-logit` rows whenever a match had not yet been opened in `Match Details`.
   - Database audit confirmed `18` of `25` upcoming `SCHEDULED` matches were still on `v1.0-calibrated-logit` (`#86`–`#95`, `#99`–`#109`) while `7` opened matches were on `v16.1-ml-logit` (`#113`–`#120`), including Match `2779` (`#85` = `58.6%` vs `#120` = `64.4%`).
2. **Query Filter Mismatch in `getUpcomingPredictions()`:**
   - Filtered by `matchStatus: 'SCHEDULED'` (`take: 25`) instead of `lifecycleStatus: 'SCHEDULED'`, `winnerId: null`, `resultType: null` (`take: 50`).
3. **Missing Prediction Version Metadata on Upcoming Match Cards (`MatchesPage.tsx`):**
   - `MatchesPage.tsx` did not display `predictionId` or `modelVersion` on upcoming cards, hiding version differences from users.

## 2. Inventory of All Prediction Screens & Endpoints

| Screen | Frontend File | API Endpoint | Underlying Service | Status |
|---|---|---|---|---|
| Matches -> Upcoming Cards | `MatchesPage.tsx` | `GET /api/predictions/upcoming` | `PredictionsService.getUpcomingPredictions()` | **Had stale `v1.0` bug** |
| Match Details Overview | `MatchDetailsPage.tsx` | `GET /api/predictions/matches/:id` | `PredictionsService.getMatchPrediction()` | Uses `v16.1-ml-logit` |
| Match Details -> AI Prediction Tab | `MatchPredictionWorkspace.tsx` | `GET /api/predictions/matches/:id` | `PredictionsService.getMatchPrediction()` | Uses `v16.1-ml-logit` |
| Prediction History | `MatchPredictionWorkspace.tsx` | `GET /api/predictions/matches/:id/history` | `PredictionsService.getMatchHistory()` | Immutable `PredictionHistory` |
| AI Prediction Centre | `AiAssistantPage.tsx` | `GET /api/predictions/upcoming` | `PredictionsService.getUpcomingPredictions()` | **Had stale `v1.0` bug** |
| T20 Match Centre | `T20LiveCenterPage.tsx` | `GET /api/t20/matches/:id/center` | `T20Service` -> `PredictionsService` | Uses `v16.1-ml-logit` |
| Live Match Centre | `LiveMatchCentrePage.tsx` | `GET /api/live-matches/:id/prediction` | `LiveMatchesService` -> `MatchPrediction` | Missing `predictionId`/`modelVersion` in response |
