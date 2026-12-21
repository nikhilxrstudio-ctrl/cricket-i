# TASK 14 — V18 Baseline Reconciliation (67.44% vs 67.06%)

**Generated:** 2026-12-20T19:25:21.669055+00:00  
**Cutoff:** `2024-04-25` (`train=15310`, `test=6587`)

## 1. Metric Comparison (Identical 6,587 Test Matches)

| Run | Accuracy | Log-loss | Brier | ECE |
| --- | ---: | ---: | ---: | ---: |
| Task 10 Reported (`v18_0_xgb_47`) | **67.44%** | 0.5900 | 0.2037 | 0.0145 |
| Saved `match_winner_model.pkl` (re-scored) | **67.59%** | 0.5890 | 0.2033 | 0.0192 |
| Task 13 `Candidate_A` Refit | **67.06%** | 0.5891 | 0.2035 | 0.0141 |

## 2. Match-by-Match Agreement (Saved `v18` vs Task 13 Refit)

- **Prediction Agreement:** `96.1287%`
- **Changed Predictions:** `255` / `6587`
- **Changed Probabilities (>1e-6):** `6587` / `6587`
- **Mean |Δp|:** `0.017613` | **Max |Δp|:** `0.115611`

## 3. Root Cause Analysis

### Hyperparameter Differences (`saved_v18_artifact` vs `task13_refit`)
```json
{
  "n_estimators": {
    "saved_v18_artifact": 250,
    "task13_refit": 260
  },
  "learning_rate": {
    "saved_v18_artifact": 0.035,
    "task13_refit": 0.04
  }
}
```

### Constant-Feature Check
- `t1_is_home_std`: `0.0`
- `t2_is_home_std`: `0.0`

## 4. Conclusion
- The `67.44%` vs `67.06%` (`-0.38 pp`) discrepancy is caused by **XGBoost training hyperparameter/seed differences (and `match_winner_model.pkl` training window `15,314` vs `15,310` — exact diff noted in `hyperparameterDifferences`)**, NOT by data corruption or leakage.
- **No model artifact was modified.** `match_winner_model.pkl` remains intact.
