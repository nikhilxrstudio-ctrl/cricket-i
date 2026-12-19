# AI PREDICTION INCONSISTENCY ROOT CAUSE REPORT

- **Observed Symptom:** `Matches -> Upcoming` showed `Perth Scorchers 58.6% vs Hobart Hurricanes 41.4%` (Match `2779`), while `Match Details (/matches/2779)` showed `64.4% vs 35.6%`.
- **Root Cause:** `PredictionsService.getUpcomingPredictions()` checked `if (!pred)` and returned stale `v1.0-calibrated-logit` rows (`#85`), whereas `getMatchPrediction(matchId)` checked `pred.modelVersion !== mlWeights.modelVersion` and upgraded to `v16.1-ml-logit` (`#120`).
- **Secondary Causes:** `getUpcomingPredictions()` filtered `matchStatus: 'SCHEDULED'` (`take: 25`) instead of `lifecycleStatus: 'SCHEDULED'`, `winnerId: null`, `resultType: null` (`take: 50`), and `MatchesPage.tsx` omitted `predictionId` and `modelVersion` on cards.
- **Fix:** Unified upgrade logic in `getUpcomingPredictions()`, added `predictionId`/`modelVersion` to `MatchesPage.tsx` and `LiveMatchesService`, and verified `0` mismatches across `12/12` upcoming matches.
