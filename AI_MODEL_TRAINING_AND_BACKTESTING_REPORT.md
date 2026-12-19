# AI MODEL TRAINING AND BACKTESTING REPORT

- **Dataset:** `21,874` decided matches (`2002-06-27` to `2026-12-17`) — `15,311` train (`2002-06-27` to `2024-04-25`), `6,563` chronological out-of-sample test (`2024-04-25` to `2026-12-17`).
- **Out-of-Sample Model Comparison (`6,563` test matches):**
  - `historical_baseline`: Acc `60.17%`, LogLoss `0.6716`, Brier `0.2380`, ECE `0.0617`
  - `logistic_regression` (`v16.1-ml-logit`, **Selected**): Acc `63.93%`, LogLoss `0.6336`, Brier `0.2218`, ECE `0.0239`
  - `gradient_boosting`: Acc `63.71%`, LogLoss `0.6484`, Brier `0.2281`, ECE `0.0548`
  - `ensemble_lr_gb`: Acc `63.92%`, LogLoss `0.6378`, Brier `0.2234`, ECE `0.0418`
- **Format Breakdown (`logistic_regression`):** T20 (`4,903` matches): Acc `65.76%`, LogLoss `0.6213`; ODI (`1,200` matches): Acc `60.58%`, LogLoss `0.6640`; TEST (`460` matches): Acc `53.26%`, LogLoss `0.6862`.
