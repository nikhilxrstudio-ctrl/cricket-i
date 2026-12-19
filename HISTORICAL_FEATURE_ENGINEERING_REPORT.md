# HISTORICAL FEATURE ENGINEERING REPORT

- **Verified Database Coverage:** `23,677` matches (`2001-12-19` to `2027-02-07`), `11,887,326` ball-by-ball deliveries.
- **Leakage-Safe Feature Vector (`FEATURE_COLUMNS_PRE_TOSS`, 20 features):**
  - Team form: `t1_win_rate_5`, `t1_win_rate_10`, `t2_win_rate_5`, `t2_win_rate_10`, `win_rate_diff_10`, `t1_recent_matches`, `t2_recent_matches`
  - Scoring & concession: `t1_avg_runs_10`, `t2_avg_runs_10`, `avg_runs_diff_10`, `t1_avg_conceded_10`, `t2_avg_conceded_10`
  - Head-to-head: `h2h_t1_rate_shrunk`, `h2h_samples`
  - Venue & format: `venue_bat_first_win_rate`, `venue_avg_first_inn`, `venue_samples`, `is_t20`, `is_odi`, `is_test`
- **Leakage Guarantee:** All rolling features are computed strictly prior to each match's `match_date` (`train_and_backtest.py` chronological 70/30 split).
