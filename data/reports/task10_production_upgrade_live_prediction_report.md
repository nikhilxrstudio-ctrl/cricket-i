# TASK 10 — PRODUCTION MODEL UPGRADE, LIVE WIN PROBABILITY ENGINE & PARITY REPORT

**Generated:** `2026-12-20T18:33:30Z`  
**Production Status:** **Protected / Untouched** (no commits pushed to `origin/main`, no Render/Neon mutations made).

---

## 1. Executive Summary
1. **Fair `v16.1` vs `v18.0` Head-to-Head Proven:** On the identical `6,587` out-of-sample matches (`>= 2024-04-25`, trained strictly on `15,310` matches `< 2024-04-25`), **`v18.0-elo-player-ml` (`xgboost`, 47 features)** beats **`v16.1-ml-logit` (`logistic_regression`, 20 features)** by **`+3.59%` accuracy** (`95% CI: [+2.34%, +4.80%]`, `p = 1.000`) and **`-0.0438` log-loss** (`95% CI: [-0.0503, -0.0373]`, `p = 1.000`).
2. **Dedicated Live T20 Chasing Engine Built & Integrated:** Trained **`live-t20-chase-v1`** (`data/models/live_t20_chase_model.pkl`, SHA-256 `6b0044275c907f7d22638abba696c1f4f0de29e07545ba43994ae90062dda488`) on **`103,174` states** across **`13,749` unique T20 matches** (`84.98%` OOS accuracy, `0.3251` log-loss, `0.1039` Brier, `0.0089` ECE) and wired it into **`GET /api/predictions/matches/:matchId/live-win-probability`** — strictly separated from pre-match predictions.
3. **Cross-Source Duplicates Identified:** Found **`9` duplicate match pairs** between Cricsheet (`source_id=1`) and TheSportsDB (`source_id=3`) from `2026-12-15` to `2026-12-19` (documented below; zero historical records deleted).

---

## 2. Fair Model Comparison (`v16.1` vs `v18.0` on Identical Split)
Saved in [task10_v16_vs_v18_comparison.json](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task10_v16_vs_v18_comparison.json) (`train: 15,310 < 2024-04-25`, `test: 6,587 >= 2024-04-25`):

| Model | Format | Accuracy | Log Loss | Brier | ECE | Samples |
|---|---|---:|---:|---:|---:|---:|
| `v16.1-ml-logit` (20-feat LR) | ALL | 63.85% | 0.6339 | 0.2220 | 0.0222 | 6,587 |
| **`v18.0-elo-player-ml` (47-feat XGB)** | **ALL** | **67.44%** *(+3.59%)* | **0.5900** *(-0.0438)* | **0.2037** | **0.0145** | 6,587 |
| `v16.1` / **`v18.0`** | T20 | 65.60% → **69.16%** | 0.6216 → **0.5707** | 0.2163 → **0.1956** | 0.0361 → **0.0243** | 4,919 |
| `v16.1` / **`v18.0`** | ODI | 60.61% → **62.60%** | 0.6635 → **0.6407** | 0.2354 → **0.2249** | 0.0475 → **0.0422** | 1,206 |
| `v16.1` / **`v18.0`** | TEST | 53.68% → **61.69%** | 0.6872 → **0.6624** | 0.2468 → **0.2349** | 0.0829 → **0.0506** | 462 |

- **Paired Bootstrap (`1,000` resamples):** `accDiffMean = +0.0359` (`95% CI: [+0.0234, +0.0480]`, `p = 1.000`), `logLossDiffMean = -0.0438` (`95% CI: [-0.0503, -0.0373]`, `p = 1.000`).

---

## 3. Production Deployment Plan (Awaiting User Approval)
- **Current Production (`cricket-i.onrender.com`):** Running `v16.1-ml-logit` (20-feat LR) with `prediction_model_versions` row `1` active.
- **Required to Upgrade PROD to `v18.0-elo-player-ml` + `live-t20-chase-v1`:**
  1. Commit & push Tasks 1–10 code + `data/models/match_winner_model.pkl`, `match_winner_weights.json`, `team_elos.json`, and `live_t20_chase_model.pkl` to `origin/main`.
  2. Ensure Render runtime has Python + `xgboost`, `lightgbm`, `scikit-learn`, `numpy` (or keep Render on Docker image with both Node.js & Python, since `predict_match_v2.py` / `predict_live_t20.py` execute via `spawn('python', ...)` and fail honestly with `503` if Python is unavailable!).
  3. Sync `prediction_model_versions` (`v18.0-elo-player-ml` active) and `match_predictions` via `sync_local_to_prod.py` (never deleting historical predictions!).
  4. **Rollback:** Reactivate `prediction_model_versions` row `1` (`v16.1`) and revert Render commit if needed.

---

## 4. Dedicated Live T20 Win Probability Engine (`live-t20-chase-v1`)
- **Artifacts:** `data/models/live_t20_chase_model.pkl` (`6b0044275c907f7d22638abba696c1f4f0de29e07545ba43994ae90062dda488`) + [predict_live_t20.py](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/predictions/predict_live_t20.py) + `GET /api/predictions/matches/:matchId/live-win-probability`.
- **Features:** `runs_required`, `balls_remaining`, `wickets_remaining`, `crr`, `rrr`, `target_f`.
- **Validation (`13,749` unique T20 matches, `70,108` train `< 2024-04-25`, `33,066` test `>= 2024-04-25`, `0` match-ID overlap):**
  - **Overall:** **`84.98%`** acc, **`0.3251`** log-loss, **`0.1039`** Brier, **`0.0089`** ECE.
  - **Stage Breakdown:** `6.0 ov`: `78.86%` | `8.0 ov`: `80.48%` | `10.0 ov`: `82.94%` | `12.0 ov`: `84.83%` | **`13.3 ov` (`81` balls): `86.22%`** | `15.0 ov`: `87.62%` | `17.0 ov`: `89.44%` | `18.0 ov`: `90.66%` | `19.0 ov`: `92.16%`.
  - **ADKR vs GG Screenshot Replay (`111/0` at `13.3 ov`, target `145`, `34` in `39` balls, `10` wkts left):** **`ADKR 98.1%` / `Gulf Giants 1.9%`** (vs Google `99%`, empirical Cricsheet `97.78%`).

---

## 5. Match Data Quality & Duplicates
- **9 Cross-Source Duplicate Pairs Found (`source_id=1` Cricsheet vs `source_id=3` TheSportsDB, `2026-12-15..2026-12-19`):**
  - `(2778 / 23748)` Ind vs SL ODI `2026-12-19`
  - `(2777 / 23752)` Sydney Thunder vs Sydney Sixers T20 `2026-12-19`
  - `(2776 / 23751)` Melbourne Stars vs Adelaide Strikers T20 `2026-12-18`
  - `(23645 / 23754)` Dubai Capitals vs Gulf Giants T20 `2026-12-18`
  - `(23642 / 23646)` Hobart Hurricanes vs Brisbane Heat T20 `2026-12-17`
  - `(1333 / 23640)` Ind vs SL ODI `2026-12-16`
  - `(2065 / 23639)` Adelaide Strikers vs Sydney Thunder T20 `2026-12-16`
  - `(2589 / 23641)` Abu Dhabi Knight Riders vs Gulf Giants T20 `2026-12-16`
  - `(2064 / 23638)` Sydney Sixers vs Brisbane Heat T20 `2026-12-15`
- **15 `COMPLETED_PENDING_DETAILS` T20 matches (`2026-10-29..2026-11-08`, IDs `23652..23666`)** remain without winners/scorecards.

---

## 6. Verification, Builds & Tests
- **Backend Build:** `nest build` → exited `0`.
- **Frontend Build:** `tsc && vite build` → exited `0` (`✓ 684 modules transformed`).
- **Python Test Suites (`13/13` passed):**
  - [test_live_t20_engine.py](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/predictions/test_live_t20_engine.py): `3/3` passed (`OK`)
  - [test_quality_control.py](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/predictions/test_quality_control.py): `6/6` passed (`OK`)
  - `test_predictions_pipeline.py`: `2/2` passed (`OK`)
  - `test_news_engine.py`: `2/2` passed (`OK`)
- **Live NestJS Endpoint Tests (`http://localhost:3001`):**
  - `GET /api/predictions/matches/23695/live-win-probability` → `{"status":"LIVE_DATA_UNAVAILABLE","isLiveModel":false,"reason":"No live innings records stored for this match yet."}`
  - `GET /api/predictions/matches/2589/live-win-probability` → `{"predictionType":"LIVE_IN_PLAY","status":"COMPLETED_DEFEND_WON","chaseWinProb":0,"defendWinProb":100,"isLiveModel":true}`

---

## 7. Files Created & Modified
- [train_live_t20_model.py](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/predictions/train_live_t20_model.py) *(new)*
- [predict_live_t20.py](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/predictions/predict_live_t20.py) *(new)*
- [test_live_t20_engine.py](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/predictions/test_live_t20_engine.py) *(new)*
- [predictions.service.ts](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/backend/src/modules/predictions/predictions.service.ts) *(modified — added `getLiveMatchWinProbability`)*
- [predictions.controller.ts](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/backend/src/modules/predictions/predictions.controller.ts) *(modified — exposed `GET /api/predictions/matches/:matchId/live-win-probability`)*
- [task10_v16_vs_v18_comparison.json](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task10_v16_vs_v18_comparison.json) *(new)*
- [task10_live_t20_validation.json](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task10_live_t20_validation.json) *(new)*
- [task10_production_upgrade_live_prediction_report.md](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task10_production_upgrade_live_prediction_report.md) *(this report)*

---

## 8. Deployment Recommendation
- **`v18.0-elo-player-ml` (pre-match):** **READY for Production** (statistically proven `+3.59%` accuracy and `-0.0438` log-loss over `v16.1`, `p = 1.000`), provided Render is configured with Python + `xgboost`/`scikit-learn` runtime so `predict_match_v2.py` runs natively.
- **`live-t20-chase-v1` (live in-play):** **READY for Production API** as a separate live-only endpoint; returns `LIVE_DATA_UNAVAILABLE` honestly until live innings scores are populated.
