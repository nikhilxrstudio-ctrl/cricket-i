# AI MODEL TRAINING & BACKTESTING ACCURACY REPORT (Task 15 — Full 2001–2026 Dataset)

**Date:** 2026-12-18  
**Module:** `data-pipeline/predictions/train_and_backtest.py`  
**Chronological Split:** `15,304` train (`2002-06-27` to `2024-04-24`) / `6,559` out-of-sample test (`2024-04-24` to `2026-12-16`) — `21,863` decided matches total.

## 1. Out-of-Sample Model Comparison (`6,559` Test Matches)

| Model | Accuracy | Log Loss | Brier Score | Calibration (ECE) |
|---|---:|---:|---:|---:|
| `historical_baseline` | `60.18%` | `0.6714` | `0.2380` | `0.0619` |
| **`logistic_regression` (Best)** | **`63.93%`** | **`0.6334`** | **`0.2218`** | **`0.0235`** |
| `gradient_boosting` | `63.71%` | `0.6483` | `0.2281` | `0.0549` |
| `ensemble_lr_gb` | `63.94%` | `0.6377` | `0.2233` | `0.0420` |

## 2. Format-Wise Out-of-Sample Accuracy (`logistic_regression`)
- **T20 (`4,900`):** Accuracy `65.76%`, Log Loss `0.6210`, Brier `0.2161`
- **ODI (`1,201`):** Accuracy `60.62%`, Log Loss `0.6635`, Brier `0.2354`
- **TEST (`458`):** Accuracy `53.06%`, Log Loss `0.6871`, Brier `0.2468`

## 3. Historical Window Comparison (`6,559` Test Matches)
- `last_1_year` (`1,947` train): Accuracy `63.49%`, Log Loss `0.6352`, ECE `0.0116`
- **`last_3_years` (`5,490` train):** Accuracy **`64.52%`**, Log Loss **`0.6301`**, Brier `0.2203`, ECE `0.0182`
- `full_multi_year` (`15,304` train): Accuracy `63.96%`, Log Loss `0.6333`, ECE `0.0240`

## 4. First-Innings Score Regression (`RidgeScoreRegressor`)
- **MAE:** `38.18` runs | **RMSE:** `53.20` runs (`6,559` test matches)
