# PREDICTION FEATURE ENGINEERING REPORT (Task 15)

**Date:** 2026-12-18  
**Module:** `data-pipeline/predictions/feature_engineering.py`

## 1. Leakage-Free Chronological Pipeline
- Loads decided matches ordered strictly by `match_date ASC, id ASC` (`4,931` decided matches).
- Computes `20` pre-toss features (`FEATURE_COLUMNS_PRE_TOSS`) using **only strictly prior (`t < match_date`)** records:
  - Rolling format-specific win rates (`t1_win_rate_5`, `t1_win_rate_10`, `t2_win_rate_5`, `t2_win_rate_10`, `win_rate_diff_10`).
  - Rolling runs scored & conceded (`t1_avg_runs_10`, `t2_avg_runs_10`, `avg_runs_diff_10`, `t1_avg_conceded_10`, `t2_avg_conceded_10`).
  - Sample-shrunk format-specific head-to-head (`h2h_t1_rate_shrunk`, `h2h_samples`).
  - Venue batting-first win rate, average 1st-innings score, and sample count (`venue_bat_first_win_rate`, `venue_avg_first_inn`, `venue_samples`).
  - Format indicators (`is_t20`, `is_odi`, `is_test`) — never mixing formats.
- Verified with `test_predictions_pipeline.py` (`2/2` passed: zero future leakage & strict format separation).
