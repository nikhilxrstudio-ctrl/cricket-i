# TASK 16 — FEATURE ENGINEERING & DATA DICTIONARY

**Date:** 2026-12-18  
**Module:** `data-pipeline/predictions/feature_engineering.py`

## 1. Pre-Toss Feature Dictionary (`FEATURE_COLUMNS_PRE_TOSS`, 20 Features)
- `t1_win_rate_5`, `t2_win_rate_5`: Format-specific win rate over last 5 prior matches (default `0.5` when 0 prior matches).
- `t1_win_rate_10`, `t2_win_rate_10`, `win_rate_diff_10`: Format-specific win rate over last 10 prior matches and differential.
- `t1_avg_runs_10`, `t2_avg_runs_10`, `avg_runs_diff_10`: Mean runs scored in last 10 prior innings (default format par `160`/`255`/`320` when 0 prior).
- `t1_avg_conceded_10`, `t2_avg_conceded_10`: Mean runs conceded in last 10 prior innings.
- `h2h_t1_rate_shrunk`, `h2h_samples`: Laplace-smoothed `(wins + 1) / (total + 2)` format-specific prior H2H rate and sample count.
- `venue_bat_first_win_rate`, `venue_avg_first_inn`, `venue_samples`: Prior venue batting-first win rate, rolling 25-match 1st-innings average, and sample size.
- `t1_recent_matches`, `t2_recent_matches`: Prior sample counts.
- `is_t20`, `is_odi`, `is_test`: Format indicators.

**Leakage Guarantee:** Verified via `test_predictions_pipeline.py` (`2/2` passed). All rolling states update strictly *after* emitting the feature vector for match `i`.
