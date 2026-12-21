# TASK 16 — Home & Venue Geographic Mapping Audit

- **Raw JSON:** [task16_home_venue_mapping_coverage.json](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task16_home_venue_mapping_coverage.json)
- **Script:** [enrich_home_venue_geography.py](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data-pipeline/intelligence/enrich_home_venue_geography.py) (idempotent, `localhost:5432` only, `WHERE country IS NULL`)

| Metric | Before Task 16 | After Task 16 |
| --- | ---: | ---: |
| `venues.country` populated | `23 / 725` (`3.2%`) | **`391 / 725` (`53.9%`)** (`+368`) |
| `teams.country` populated | `0 / 547` (`0.0%`) | **`107 / 547` (`19.6%`)** (`+107`) |
| Decided matches with home/away/neutral coverage | `1 / 21,897` (`0.0%`) | **`9,180 / 21,897` (`41.92%`)** |
| `t1_is_home` std | `0.0000` | **`0.4388`** |
| `t2_is_home` std | `0.0000` | **`0.3840`** |

- Unknown or ambiguous venues/teams remain `NULL` (never guessed).
- Breakdown: `t1_home_matches=5,699`, `t2_home_matches=3,936`, `neutral_matches=1,562`.
