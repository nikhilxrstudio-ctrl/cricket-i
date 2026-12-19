# CENTRALIZED PREDICTION ENGINE IMPLEMENTATION

All prediction consumers (`Matches -> Upcoming`, `Match Details Overview`, `AI Prediction Subtab`, `Prediction History`, `AI Assistant`, `T20 Match Centre`, `Live Match Centre`) now read from one centralized source of truth: `PredictionsService` (`MatchPrediction` table).

- **Model Artifact:** `data/models/match_winner_weights.json` (`v16.1-ml-logit`, trained on `21,874` decided matches).
- **Automatic Version Upgrade:** Both `getMatchPrediction()` and `getUpcomingPredictions()` detect `pred.modelVersion !== mlWeights.modelVersion` and upgrade via `generatePrediction(matchId, false)`, recording an immutable `PredictionHistory` entry.
- **UI Provenance:** Every card and detail header displays `Prediction #ID`, `modelVersion`, `predictionStage`, and `confidenceLevel`.
