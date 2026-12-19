# DUBAI & GULF MATCH REGRESSION TEST REPORT

- **Regression Suite:** `data-pipeline/live_agent/test_live_agent_regression.py` (`5/5` tests passed in `0.095s`).
- **Cases Verified:**
  1. `Match 23645` (`Dubai Capitals vs Gulf Giants`, `2026-12-18`, Sharjah Cricket Stadium): `COMPLETED_PENDING_DETAILS`, `is_live=false`, `winner_id=559` (Gulf Giants), `data_completeness='PARTIAL'`.
  2. `Match 2776` (`Melbourne Stars vs Adelaide Strikers`, `2026-12-18`): `COMPLETED_PENDING_DETAILS`, `winner_id=168` (Melbourne Stars).
  3. `Match 23649` (`Dubai Capitals vs MI Emirates`, `2026-12-17`): `FINALIZED` protected from overwrite (`skipped_already_finalized`).
  4. `check_robots_allowed`: blocks `crex.live` and `static.cricinfo.com`.
  5. `_classify_tier`: validates all 7 adaptive monitoring tiers and invalid-margin rejections.
