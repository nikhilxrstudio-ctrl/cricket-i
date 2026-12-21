# TASK 28 (Report B) — V18 Ensemble Candidate & Real Prediction Ledger Reconciliation

**Environment:** LOCAL DEVELOPMENT ONLY (`postgresql://localhost:5432/cricket_intelligence`)  
**Date:** 2026-12-21  

## 1. Prediction Ledger Discrepancy Resolved (`102` vs `83`)
- `hasWinnerAndEvalRow`: **`83`** (backtest/post-match rows in `prediction_evaluations`: `48/83` = `57.83%`)
- `hasWinnerMissingEvalRow`: **`19`** (prospective pre-match resolved rows not yet evaluated in `prediction_evaluations`: `v1.0-calibrated-logit=5`, `v16.1=6`, `v17.0=4`, `v18.0=4` → `9/19` = `47.37%`, tiny sample!)
- `83 + 19 = 102` (`0` duplicates, `0` unexplained discrepancies).
- Pending unresolved: **`262`**.

## 2. Model-Family Diversity Experiment (`4` Non-Overlapping Windows, `n = 10,927`)

| Model | Pooled Acc | Log-Loss | Brier | ECE |
|---|---:|---:|---:|---:|
| **XGBoost (V18 47 feat)** | 67.10% | 0.59422 | 0.20535 | 0.01233 |
| LightGBM (47 feat) | 66.92% | 0.59469 | 0.20561 | **0.01045** |
| LogisticRegression (47 feat) | 66.22% | 0.60481 | 0.20937 | 0.01296 |
| **Ensemble (`0.50 XGB + 0.35 LGBM + 0.15 LR`)** | **67.27%** | **0.59334** | **0.20486** | 0.01716 |

- **Ensemble vs XGBoost**: `accDelta = +0.17 pp` (95% CI `[-0.16%, +0.48%]`, `p = 0.328`), **`logLossDelta = -0.00088` (95% CI `[-0.00158, -0.00019]` — statistically significant!)**.
- **W4_2025_2026** (`n=4,895`): `XGB=67.48%` | `LGBM=67.58%` | **`Ensemble=67.82% (+0.34 pp)`**.
- **Candidate Artifact**: `data/models/candidates/cand_task28_ensemble_v18.pkl`.
- **Decision**: **`RETAIN_V18_CHAMPION`** (ensemble kept separately as our strongest candidate to date for future prospective shadow testing).
