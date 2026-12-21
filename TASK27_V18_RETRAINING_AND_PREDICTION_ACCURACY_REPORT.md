# TASK 27 (Report B) — V18 Retraining & Actual Prediction Accuracy Report

**Environment:** LOCAL DEVELOPMENT ONLY (`postgresql://localhost:5432/cricket_intelligence`)  
**Date:** 2026-12-21  

---

## 1. Separate V18 Candidate Retraining (Protected Champion Untouched)

Executed `data-pipeline/intelligence/task27_retrain_v18_candidate.py`:
- **Dataset**: `21,901` decided matches (`2002-06-27` → `2026-12-20`)
- **Chronological 70/30 Split**:
  - Train: `n = 15,330` (`2002-06-27` → `2024-04-27`)
  - Test: `n = 6,571` (`2024-04-27` → `2026-12-20`)
- **Feature Manifest**: Exact `47` `FEATURE_COLUMNS_V2` features.
- **Protected Champion SHA-256 (unchanged)**: `d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a`
- **New Separate Candidate Artifact**: `data/models/candidates/v18_task27_multisource_candidate.pkl`
  - **SHA-256**: `65f64d98472b307c4ca5a21fc7892acddb70c7d9f2aca93b860c4fd1961dd5a7`

### Holdout Evaluation (`n = 6,571`)

| Model | Accuracy | Log-Loss | Brier | ECE |
|---|---:|---:|---:|---:|
| **Protected Champion `v18.0-elo-player-ml` (read-only)** | **67.55%** | 0.58925 | 0.20341 | 0.01915 |
| Retrained Baseline V18 (`47` feat) | 67.40% | **0.58816** | **0.20305** | 0.01873 |
| Task 27 Regularized Candidate (`n=320, lr=0.03, λ=2.0`) | 67.33% | 0.58837 | 0.20316 | **0.01612** |

**Decision**: **`RETAIN_V18_CHAMPION`** — candidate saved separately (`NOT PROMOTED`).

---

## 2. Real Prediction-vs-Actual-Result Accuracy Tracking (`match_predictions`)

Executed `data-pipeline/intelligence/task27_prediction_accuracy.py` against **all `364` real issued predictions** in `localhost:5432`:

### Overall Totals
- **Total Issued Predictions**: `364` (`281` pre-match eligible, `83` backtest/post-match)
- **Completed & Resolved**: **`102`** (`57` correct, `45` incorrect)
- **Pending (upcoming / no result yet)**: **`262`**
- **Overall Resolved Accuracy**: **`55.88%`** (`logLoss = 0.67053`, `brier = 0.23746`)

### Breakdown by Model Version

| Model Version | Issued | Completed | Correct | Incorrect | Accuracy | Log-Loss | Brier |
|---|---:|---:|---:|---:|---:|---:|---:|
| `v1.0-backtest-pre-match` | 80 | 80 | 47 | 33 | **58.75%** | 0.63156 | 0.22016 |
| `v16.1-ml-logit` | 28 | 6 | 4 | 2 | **66.67%** | 0.67961 | 0.24288 |
| `v1.0-calibrated-logit` | 30 | 8 | 3 | 5 | 37.50% | 0.71301 | 0.25931 |
| `v17.0-elo-squad-ml` | 94 | 4 | 2 | 2 | 50.00% | 1.03274 | 0.39001 |
| `v18.0-elo-player-ml` | 132 | 4 | 1 | 3 | **25.00%** *(n=4, tiny sample!)* | 0.98907 | 0.37913 |

> [!NOTE]
> Live issued sample sizes for `v18.0-elo-player-ml` (`n=4` completed so far, `128` still pending) and `v17.0` (`n=4`) are far too small to judge true accuracy — historical out-of-sample performance on `n=6,571` remains `67.55%`.

### Breakdown by Format (All Resolved Issued Predictions)

| Format | Issued | Completed | Correct | Incorrect | Accuracy |
|---|---:|---:|---:|---:|---:|
| **T20** | 234 | 67 | 40 | 27 | **59.70%** |
| **ODI** | 41 | 30 | 15 | 15 | **50.00%** |
| **Test** | 29 | 5 | 2 | 3 | 40.00% |
| **Other** | 60 | 0 | 0 | 0 | — (pending) |

---

## 3. Honest Limitations & Next Steps
- **Sample-size gap**: `262 / 364` issued predictions are still pending match completion; prospective accuracy should be re-evaluated automatically once `>= 100` `v18.0-elo-player-ml` predictions resolve.
- **No fabricated metrics**: Post-match/backtest tags (`v1.0-backtest-pre-match`) are explicitly separated from pre-match eligible predictions.
- **Protected champions unchanged**: `match_winner_model.pkl` & `live_t20_chase_model.pkl` untouched.
