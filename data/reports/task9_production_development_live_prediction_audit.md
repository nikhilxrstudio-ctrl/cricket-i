# TASK 9 — PRODUCTION vs DEVELOPMENT PREDICTION AUDIT, LIVE MATCH WIN PROBABILITY INVESTIGATION & MODEL ACCURACY REPORT

**Generated:** `2026-12-20T18:23:00Z`  
**Match Audited:** International League T20 — Final (T20 34 of 34) — **Abu Dhabi Knight Riders vs Gulf Giants** (`match_id = 23695`, `2026-12-20`)  
**Production Status:** **Untouched / Protected** (no commits pushed, no Render/Neon mutations made).

---

## 1. Executive Summary
1. **Why Production (`54.7%`) ≠ Development (`48.1%`) (6.6 pp gap):**
   - **Production (`https://cricket-i.onrender.com`)** is still running the older **`v16.1-ml-logit`** model (`logistic_regression`, **20 features**, `0.6394` accuracy, `0.6334` log-loss) because Tasks 1–8 (`v18.0-elo-player-ml`) have **not yet been committed/pushed to `origin/main` or synced to Neon PROD**.
   - **Development (`http://localhost:3001`)** is running **`v18.0-elo-player-ml`** (`xgboost`, **47 features**, `0.6763` accuracy, `0.5888` log-loss).
2. **Why BOTH `54.7%` and `48.1%` ≠ Live Screenshot (`99%`) & Google (`~90%`):**
   - **Both `v16.1-ml-logit` (`54.7%`) and `v18.0-elo-player-ml` (`48.1%`) are strictly PRE-MATCH models.** Neither receives the live chasing score (`GG 144/4 (20)` vs `ADKR 111/0 (13.3)`, `34` needed in `39` balls, `10` wickets remaining, `RRR 5.23`).
   - In PostgreSQL (`match_id = 23695`), `match_innings` is **empty (`[]`)**, `lifecycle_status = 'SCHEDULED'`, `is_live = false`, and `target_runs = NULL`.
3. **New Historical Live-State Chasing Replay Proof (`run_t20_live_winprob_backtest.py`):**
   - Trained a dedicated chronological T20 2nd-innings live chasing `XGBClassifier` on `41,552` historical match states (`< 2024-04-25`) and evaluated on `19,722` out-of-sample states (`>= 2024-04-25`): **`84.55%` accuracy**, **`0.3375` log-loss**, **`0.1079` Brier**, **`0.0103` ECE**.
   - For the exact screenshot state (`111/0` at `13.3 ov = 81 legal balls`, target `145`, need `34` in `39` balls, `10` wickets left): our calibrated live model outputs **`97.7%` ADKR / `2.3%` GG**, matching empirical Cricsheet chases (`balls_rem 36..42, runs_req <= 40, wkts_rem >= 8`: **`1,363 / 1,394 = 97.78%`**).

---

## 2. Exact Match Investigation
- **Internal Match ID:** `23695` (`external_match_id = '2654285'`, source: TheSportsDB)
- **Teams:** Team 1 = `Abu Dhabi Knight Riders`, Team 2 = `Gulf Giants`
- **Match Date:** `2026-12-20` (`format = T20`)
- **DB Status (LOCAL):** `lifecycle_status = 'SCHEDULED'`, `is_live = false`, `winner_id = NULL`, `target_runs = NULL`, `match_innings = []`
- **Screenshot State (Google Sports Live Widget, Final T20 34 of 34):**
  - Gulf Giants: `144/4 (20.0 overs)`
  - Abu Dhabi Knight Riders: `111/0 (13.3 overs = 81 legal balls)`
  - Target: `145` | Runs Required: `34` | Balls Remaining: `39` | Wickets Remaining: `10`
  - CRR: `8.22` | RRR: `5.23`
  - Active Batters: `A. Fletcher 54* (41)`, `F. Allen 52* (40)`
  - Active Bowlers: `A. Hosein 0/26 (4.0)`, `A. Joseph 0/17 (2.3)`
- **Bonus Duplicate Finding:** On `2026-12-16`, ADKR vs GG is stored twice in LOCAL DB: `id=2589` (Cricsheet `1557473`) and `id=23641` (TheSportsDB `2649735`), both `FINALIZED` with `winner_id = 560`.

---

## 3. Production vs Development Prediction Comparison

| Component | Production (`cricket-i.onrender.com`) | Development (`localhost:3001`) | External References |
|---|---|---|---|
| **Prediction ID** | `#139` | `#235` (prior `#141` v17.0 = `54.3%`) | N/A |
| **Model Version** | `v16.1-ml-logit` (`logistic_regression`) | `v18.0-elo-player-ml` (`xgboost`) | Google Sports live widget |
| **Feature Count** | `20` pre-match features | `47` pre-match features | Live in-play state |
| **OOS Accuracy / LogLoss** | `63.94%` / `0.6334` | `67.63%` / `0.5888` | Unverified external |
| **Stage** | `early` (pre-match) | `updated` (pre-match) | **Live in-play** (`13.3 ov`) |
| **Live Score Used?** | **No** | **No** (`match_innings = []`) | **Yes** (`111/0`, `34` in `39` balls) |
| **Generated Timestamp** | `2026-12-20T10:33:06.742Z` | `2026-12-19T19:42:28.651Z` | Live screenshot |
| **ADKR Win Probability** | **`54.7%`** | **`48.1%`** *(6.6 pp diff)* | **`99%`** *(screenshot)* / **`~90%`** *(reported)* |
| **Gulf Giants Win Prob** | **`45.3%`** | **`51.9%`** | **`1%`** *(screenshot)* |

---

## 4. Root Cause Analysis
1. **PROD vs DEV Gap (`54.7%` vs `48.1%`):** Deployment drift — `origin/main` / Render PROD / Neon PROD are still on `v16.1-ml-logit` (20-feature LR), while LOCAL runs `v18.0-elo-player-ml` (47-feature XGBoost).
2. **Pre-Match vs Live Discrepancy (`48.1%/54.7%` vs `99%`):** Our platform has **no production live in-play chasing win-probability model wired into `PredictionsService`**, and `match_id = 23695` had no live innings/deliveries synced (`match_innings = []`).
3. **15-Match Count Discrepancy (`23,765` vs `23,750`):**
   - Exact disjoint PostgreSQL breakdown:
     - `completed_decided` (`winner_id IS NOT NULL, is_live = false`): **`21,897`**
     - `upcoming_scheduled` (`lifecycle_status = 'SCHEDULED', winner_id IS NULL`): **`94`**
     - `live_matches` (`is_live = true`): **`0`**
     - `draw_tie_nr_abandoned`: **`1,759`**
     - `other` (**ALL 15 are `COMPLETED_PENDING_DETAILS` T20 fixtures from `2026-10-29` to `2026-11-08`, IDs `23652..23666`**): **`15`**
     - **Total:** `21,897 + 94 + 0 + 1,759 + 15 = 23,765`.
4. **Cricsheet / TheSportsDB Duplicate on `2026-12-16`:** Match `2589` (Cricsheet) and `23641` (TheSportsDB) represent the same fixture.

---

## 5. Live Prediction Evaluation (`run_t20_live_winprob_backtest.py`)
- **Dataset:** `61,274` real historical T20 2nd-innings chasing states (`41,552` train `< 2024-04-25`, `19,722` out-of-sample test `>= 2024-04-25`).
- **Features:** `runs_required`, `balls_remaining`, `wickets_remaining`, `crr`, `rrr`, `target`.

| Live Stage (Out-of-Sample) | Samples | Accuracy | Log Loss | Brier | ECE |
|---|---:|---:|---:|---:|---:|
| `Overall` | 19,722 | **84.55%** | **0.3375** | **0.1079** | **0.0103** |
| `6.0 ov` (Powerplay) | 4,537 | 78.86% | 0.4358 | 0.1425 | 0.0184 |
| `10.0 ov` (Middle) | 4,403 | 82.99% | 0.3709 | 0.1192 | 0.0172 |
| `13.3 ov` (`ADKR` checkpoint) | 4,036 | **86.17%** | 0.3106 | 0.0979 | 0.0152 |
| `15.0 ov` (Pre-death) | 3,716 | 87.67% | 0.2908 | 0.0906 | 0.0178 |
| `17.0 ov` (Death) | 3,030 | **89.34%** | 0.2348 | 0.0742 | 0.0134 |

- **Screenshot State Replay (`GG 144/4 (20)` vs `ADKR 111/0 (13.3)`):**
  - Live XGBoost Probability: **`ADKR 97.7%` vs `GG 2.3%`**
  - Empirical Cricsheet Chases (`balls_rem 36..42, runs_req <= 40, wkts_rem >= 8`): **`1,363 / 1,394 = 97.78%`**.
  - External Google Sports Screenshot (`99%`): unverified third-party live model; closely aligns with empirical reality (`97.78%`).

---

## 6. Task 8 Reassessment (Multi-Metric View)
| Experiment | Features | Accuracy | Log Loss | Brier | ECE | Note |
|---|---:|---:|---:|---:|---:|---|
| **`Exp_A_v18_baseline_47`** | 47 | **67.15%** | 0.5972 | 0.2067 | 0.0318 | Active production model |
| `Exp_C_v18_plus_player_form_53` | 53 | 66.28% | **0.5949** | **0.2058** | 0.0323 | Better log-loss (`-0.0023`) & Brier (`-0.0009`), lower acc (`-0.87%`) |
| `Exp_D_v18_plus_pvp_48` | 48 | 65.77% | 0.5973 | 0.2070 | **0.0268** | Sparse PvP |
| `Exp_E_v18_plus_opp_venue_51` | 51 | 66.57% | 0.5992 | 0.2077 | 0.0294 | Rejected |
| `Exp_F_combined_58` | 58 | 66.93% | 0.5958 | 0.2064 | 0.0386 | Lower acc |

- **Verdict:** **Keep `v18.0-elo-player-ml` active.** `Exp_C` improved log-loss by only `0.0023` while losing `0.87%` accuracy; worth re-evaluating alongside Platt calibration on a larger future holdout.

---

## 7. Remaining Data Issues
- **Player Metadata:** `14,138/14,138` mapped to Cricsheet `people.csv` (`full_name` populated, `14,117` `key_cricinfo` in `provider_entity_maps`). `batting_style` (`0`), `bowling_style` (`9`), and `country` (`138`) await Wikidata WDQS recovery (currently `HTTP 429 / 503`).
- **15 Uncategorized Matches:** All `15` are `COMPLETED_PENDING_DETAILS` T20 fixtures from `2026-10-29..2026-11-08` (`23652..23666`).
- **Prospective Validation:** `96` total locked (`93` pending, `3` resolved, `2` correct / `1` incorrect = `66.67%`).

---

## 8. Files Created
- [run_t20_live_winprob_backtest.py](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/predictions/run_t20_live_winprob_backtest.py)
- [task9_t20_live_winprob_backtest.json](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task9_t20_live_winprob_backtest.json)
- [task9_production_development_live_prediction_audit.md](file:///E:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task9_production_development_live_prediction_audit.md) *(this report)*

---

## 9. Testing & Verification
- No production code or model artifacts were modified (read-only audit + new backtest script).
- `run_t20_live_winprob_backtest.py` exited `0` (`61,274` states verified).
- Live PROD (`https://cricket-i.onrender.com`) and DEV (`http://localhost:3001`) APIs queried directly and recorded verbatim above.

---

## 10. Final Recommendations
1. **Awaiting Approval (PROD Alignment):** Commit & push Tasks 1–8 (`v18.0-elo-player-ml` + `predict_match_v2.py` + `team_elos.json`) to `origin/main` and sync `prediction_model_versions` / `match_predictions` to Neon PROD so Production stops serving `v16.1-ml-logit` (`54.7%`).
2. **Next Recommended Task:** Promote the validated **T20 Live In-Play Chasing Model (`84.55%` OOS, `86.17%` at `13.3 ov`, `97.7%` on ADKR state)** into a separate `live-win-probability` endpoint whenever `match_innings` has a live score — clearly separated from pre-match predictions!
3. **Active Model Decision:** Keep **`v18.0-elo-player-ml` (`xgboost`, 47 features)** active for pre-match predictions.
