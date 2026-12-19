# PLAYER PERFORMANCE HISTORICAL UPDATE REPORT

- **Database Coverage:** `23,677` matches, `11,887,326` deliveries (`2001-12-19` to `2027-02-07`).
- **Prediction Feature Integration:** Completed & finalized matches immediately feed `PredictionsService` (`v16.1-ml-logit`, `computeTeamForm`, `computeSquadForm`, `computeHeadToHead`) and `train_and_backtest.py` (`21,874` decided matches, chronological 70/30 split, `65.76%` T20 out-of-sample accuracy) without future-data leakage.
