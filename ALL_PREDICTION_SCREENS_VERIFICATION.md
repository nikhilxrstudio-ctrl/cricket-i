# ALL PREDICTION SCREENS VERIFICATION

Verified in live browser (`http://localhost:5173`) with `0` console errors and `0` HTTP `>= 400` responses:

1. **Matches -> Upcoming (`/matches`):** `Perth Scorchers vs Hobart Hurricanes` shows `#120 (v16.1-ml-logit)`, `64.4% vs 35.6%`.
2. **Match Details Overview (`/matches/2779`):** `Prediction #120 • Model: v16.1-ml-logit • updated`, `64.4% vs 35.6%`.
3. **AI Prediction Subtab (`/matches/2779`):** `Prediction #120 • Stage: updated • Model: v16.1-ml-logit`, `64.4% vs 35.6%`, plus `Prediction Version History` (`58.6%/41.4%` -> `64.4%/35.6%`).
4. **AI Assistant (`/ai`):** `Perth Scorchers vs Hobart Hurricanes` shows `Prediction #120 • v16.1-ml-logit • updated`, `64.4% vs 35.6%`.
5. **Prediction Accuracy (`/predictions`):** Displays `80` evaluated predictions, `21,874` ML backtest matches, and `ACTIVE` `logistic_regression` registry model.
