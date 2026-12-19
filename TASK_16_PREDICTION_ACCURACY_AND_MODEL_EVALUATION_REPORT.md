# TASK 16 — PREDICTION ACCURACY, MODEL EVALUATION & ENSEMBLE REPORT

**Date:** 2026-12-18  
**Dataset:** `21,863` decided matches (`15,304` train `2002-06-27..2024-04-24` / `6,559` out-of-sample test `2024-04-24..2026-12-16`)

## 1. Feature Ablation (`6,559` Held-Out Matches)
| Experiment | Features | Accuracy | Log Loss | Brier Score | ECE |
|---|---:|---:|---:|---:|---:|
| Exp A: Win Rate Baseline | 3 | 60.34% | 0.6604 | 0.2341 | 0.0291 |
| Exp B: + Recent Form & Scoring | 10 | 61.88% | 0.6554 | 0.2317 | 0.0336 |
| Exp C: + Head-to-Head & Format | 15 | 63.84% | 0.6383 | 0.2237 | 0.0337 |
| **Exp D: All Validated Features (+ Venue)** | **20** | **63.94%** | **0.6334** | **0.2217** | **0.0240** |

## 2. 6-Window Historical Comparison (`6,559` Held-Out Matches)
| Window | Train N | Accuracy | Log Loss | Brier | ECE |
|---|---:|---:|---:|---:|---:|
| Last 1 Year | 1,947 | 63.52% | 0.6352 | 0.2226 | 0.0116 |
| **Last 3 Years (Best)** | **5,490** | **64.55%** | **0.6301** | **0.2203** | **0.0189** |
| Last 5 Years | 7,506 | 64.54% | 0.6302 | 0.2204 | 0.0170 |
| Last 10 Years | 12,555 | 64.16% | 0.6322 | 0.2212 | 0.0226 |
| 2015–2026 | 11,986 | 64.26% | 0.6318 | 0.2211 | 0.0234 |
| 2001–2026 (Full) | 15,304 | 63.94% | 0.6334 | 0.2217 | 0.0240 |

## 3. Format-Specific Models & Confidence Calibration
- **T20** (`10,227` train / `4,383` test): `65.78%` acc, `0.6153` logLoss
- **ODI** (`3,578` train / `1,534` test): `60.17%` acc, `0.6675` logLoss
- **TEST** (`1,498` train / `643` test): `57.08%` acc, `0.6731` logLoss
- **Confidence Bands:** `50–60%` (`3,281` matches -> `56.29%` obs), `60–70%` (`2,126` -> `66.75%` obs), `70%+` (`1,152` -> `80.56%` obs).
- **Learned Ensemble:** Validation fold selected `w_LR = 1.0, w_GB = 0.0`, confirming `logistic_regression` (`0.6334` logLoss) outperformed `gradient_boosting` (`0.6483` logLoss).
