# AI Upcoming Match Prediction — Accuracy & Backtesting Report

## 1. Backtesting Methodology
- **Endpoint Executed:** `POST /api/predictions/backtest?limit=80`
- **Temporal Guard:** Every historical prediction for match `M` was generated using **only** matches with `match_date < M.match_date` (zero future leakage).
- **Baseline Model:** Simple 12-month win-rate logistic model (`baseLogit = formDiff * 1.4`).
- **Combined Multi-Factor Model:** Combines 12-month team form, squad batting & bowling strength, and historical head-to-head.

## 2. Overall Results (`80` Historical Matches Evaluated)

| Metric | Combined Model | Baseline Model | Comparison |
|---|---:|---:|---|
| Matches Evaluated | `80` | `80` | — |
| Overall Accuracy | `58.75%` | `58.75%` | Tied on binary accuracy |
| Average Log Loss | `0.6316` | `0.6651` | **Combined model better (`-0.0335`)** |
| Average Brier Score | `0.2202` | `0.2363` | **Combined model better (`-0.0161`)** |

## 3. Format-Wise Breakdown

| Format | Matches Evaluated | Model Accuracy | Baseline Accuracy | Model Log Loss | Model Brier Score |
|---|---:|---:|---:|---:|---:|
| T20 | `50` | `66.00%` | `62.00%` | `0.6059` | `0.2078` |
| ODI | `27` | `44.44%` | `51.85%` | `0.6748` | `0.2411` |
| Test | `3` | `66.67%` | `66.67%` | `0.6698` | `0.2383` |

## 4. Honest Assessment & Limitations
- Adding squad batting/bowling strength and head-to-head improved probability calibration overall (lower Log Loss and Brier Score) and improved T20 accuracy (`66%` vs `62%` baseline).
- In the smaller ODI sample (`27` matches), the combined model underperformed the win-rate baseline (`44.44%` vs `51.85%`), showing that ODI weights can benefit from further format-specific tuning as more ODI data is accumulated.
- Backtesting used pre-match cricket features only; historical weather reanalysis was not treated as a pre-match forecast.
