# TASK 14 — Cross-Source Duplicate Match Merge Proposal & Pending Finalization Audit

**Generated:** 2026-12-21  
**Mode:** **READ-ONLY PROPOSAL** — Zero deletions, zero merges executed in Task 14.  
**Data source:** [task11_duplicate_and_pending_audit.json](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task11_duplicate_and_pending_audit.json)

---

## 1. Nine Verified Cross-Source Duplicate Pairs

Cricsheet (`source_id=1`) is the **canonical historical ball-by-ball source** in all 9 pairs (`210`–`591` deliveries each). TheSportsDB (`source_id=3`) holds `0` deliveries in all 9 pairs and holds **13 historical prediction rows** (`2778`: `3`, `2777`: `5`, `2776`: `1`, `23645`: `4`) that **MUST be re-pointed before any deprecation**.

| Canonical ID (`cricsheet`) | Deliveries | Duplicate ID (`thesportsdb`) | Date | Format | Teams | Predictions on Dup | Proposed Action |
| ---: | ---: | ---: | --- | --- | --- | ---: | --- |
| `23748` | 591 | `2778` | 2026-12-19 | ODI | Sri Lanka vs India | **3** | Repoint `match_predictions` / `prediction_history` to `23748`; mark `2778` `MERGED_DUPLICATE` (soft-hide, keep row). |
| `23752` | 210 | `2777` | 2026-12-19 | T20 | Sydney Thunder vs Sydney Sixers | **5** | Repoint predictions to `23752`; soft-hide `2777`. |
| `23751` | 245 | `2776` | 2026-12-18 | T20 | Adelaide Strikers vs Melbourne Stars | **1** | Repoint predictions to `23751`; soft-hide `2776`. |
| `23754` | 232 | `23645` | 2026-12-18 | T20 | Gulf Giants vs Dubai Capitals | **4** | Repoint predictions to `23754`; soft-hide `23645`. |
| `23646` | 245 | `23642` | 2026-12-17 | T20 | Hobart Hurricanes vs Brisbane Heat | 0 | Soft-hide `23642`. |
| `1333` | 550 | `23640` | 2026-12-16 | ODI | India vs Sri Lanka | 0 | Soft-hide `23640` (keep `1333`, already has `1` pred). |
| `2065` | 254 | `23639` | 2026-12-16 | T20 | Adelaide Strikers vs Sydney Thunder | 0 | Soft-hide `23639`. |
| `2589` | 248 | `23641` | 2026-12-16 | T20 | Abu Dhabi Knight Riders vs Gulf Giants | 0 | Soft-hide `23641`. |
| `2064` | 246 | `23638` | 2026-12-15 | T20 | Sydney Sixers vs Brisbane Heat | 0 | Soft-hide `23638`. |

---

## 2. Foreign Keys Affected (Must Verify Before Execution)

- `match_predictions.match_id`
- `prediction_history.match_id`
- `prediction_evaluations.match_id`
- `match_weather.match_id`
- `cricket_news_match_links.match_id`
- `ai_raw_evidence.entity_id` / `ai_verified_facts.entity_id` (where `entity_type = 'match'`)
- `live_fixture_states.match_id`, `live_match_snapshots.match_id`, `live_match_sync_logs.match_id`

**Rollback Strategy:** Perform inside a single PostgreSQL transaction after `pg_dump` backup; use soft-deprecation (`lifecycle_status = 'MERGED_DUPLICATE'` + mapping row in `provider_entity_maps`) instead of `DELETE`. Zero irreversible data loss.

---

## 3. Root Cause: 20 Pending Matches & Zero Finalization Retries

- **17 `COMPLETED_PENDING_DETAILS`** (`15` WBBL matches `23652..23666` + `23645` + `23644`) + **3 `FINAL_SCORECARD_PENDING`** (`2778`, `2790`, `2776`).
- **Root cause:** All `20` originate from **`thesportsdb` (`source_id=3`)**, which does not provide ball-by-ball deliveries on its free v1 API. `4` of these (`2778`, `2776`, `23645`, and `2777` scheduled) already have complete Cricsheet twins above.
- **Why `finalization_retries = 0`:** The retry worker increments `finalization_retries` only when an eligible scorecard fetch actually executes against a provider returning structured scorecard data; matches without a mapped Cricsheet/scorecard provider ID stay at `0`.
