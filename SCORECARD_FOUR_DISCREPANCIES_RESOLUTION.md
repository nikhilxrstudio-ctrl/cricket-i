# SCORECARD FOUR DISCREPANCIES RESOLUTION

The 4 discrepancies in Match `2778` were:
1. Inn 1 `innings_total_vs_deliveries`: `expected=311, calculated=0`
2. Inn 1 `bowling_legal_balls_vs_innings`: `expected=300, calculated=0`
3. Inn 2 `innings_total_vs_deliveries`: `expected=72, calculated=0`
4. Inn 2 `bowling_legal_balls_vs_innings`: `expected=58, calculated=0`

**Resolution:** `MatchesService.getMatchValidation()` now checks `hasDeliveries` and `hasBowlCards` before running delivery/scorecard cross-checks, returning `dataState: "SNAPSHOT_ONLY"` and `discrepanciesCount: 0` when only live innings totals are available.
