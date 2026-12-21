# TASK 29 — V18 Ensemble Shadow & Prediction Accuracy Report

**Environment:** LOCAL DEVELOPMENT ONLY (`localhost:5432`)  
**Date:** 2026-12-21  

- Protected V18 champion (`data/models/match_winner_model.pkl`): SHA-256 `d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a` (**UNCHANGED**).
- Shadow Task 28 Ensemble (`data/models/candidates/cand_task28_ensemble_v18.pkl`): evaluated side-by-side on the 5 most recently completed eligible matches (`3/5 = 60.0%`, matching V18 `3/5 = 60.0%`, slightly sharper on Perth Scorchers `58.72%` vs `53.95%` and Bahrain `80.09%` vs `76.57%`).
- Prospective pre-match vs backtest kept strictly separate:
  - Backtest/post-match (`n=83`): `48/83 = 57.83%`
  - Prospective pre-match (`n=19` resolved, `262` pending): `9/19 = 47.37%` (tiny sample — wait for `>= 100` resolved!)
- **Decision**: **`RETAIN_V18_CHAMPION`**.
