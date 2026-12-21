# TASK 23 — Automated Multi-Source Player Research at Scale, Complete Matchup Coverage & Prediction Feature Validation

**Environment:** LOCAL DEVELOPMENT ONLY (`postgresql://localhost:5432/cricket_intelligence`)  
**Production Safety:** Neon PROD, Render, Vercel, and GitHub remote were **NOT** touched or deployed.  
**Date:** 2026-12-21  

---

## 1. Protected Champion Models & AI Provider (Unchanged)

| Component | Artifact / File | SHA-256 Before & After | Status |
|---|---|---|---|
| Pre-match Champion | `data/models/match_winner_model.pkl` (`v18.0-elo-player-ml`) | `D09CDD7967E752B89EE3F168EDBF86C32F327CF938E454D29713EC051DD3610A` | UNCHANGED |
| Live T20 Champion | `data/models/live_t20_chase_model.pkl` (`live-t20-chase-v1`) | `6B0044275C907F7D22638ABBA696C1F4F0DE29E07545BA43994AE90062DDA488` | UNCHANGED |
| Gemini Provider | `backend/src/modules/ai-intelligence/ai-provider.service.ts` | Unmodified | REUSED |
| Prediction APIs | `backend/src/modules/predictions/*` | Unmodified | UNCHANGED |

---

## 2. Task 22 Honest Audit Findings (Caught & Fixed)

1. **Matchup reconciliation gap**: Task 22's `300/300` reconciliation only covered the top `150` T20 + `150` ODI pairs. Actual eligible `>= 24`-ball population in `match_deliveries` was **`20,451` T20 + `30,537` ODI = `50,988` pairs**. **Fixed in Task 23:** all `50,988` pairs (`159,545` `ALL + POWERPLAY + MIDDLE + DEATH` rows) are now persisted and reconciled (`50,988 / 50,988`, `0` mismatches).
2. **Wikipedia fact classification**: Task 22 labelled Wikipedia facts `OFFICIAL_VERIFIED`. Wikipedia is a secondary source, not an official cricket board. **Fixed in Task 23:** reclassified `28` single-source Wikipedia facts to `SOURCE_REPORTED`, `5` cross-corroborated Wikipedia+Wikidata facts to `INDEPENDENTLY_CORROBORATED`, and left `OFFICIAL_VERIFIED = 0` until an authoritative board source is ingested.
3. **Wikipedia `HTTP 429` throttling**: Fixed via batched MediaWiki `titles=A|B|...` (20 titles/request, `redirects=1`), polite `1.8s` inter-batch interval, and exponential backoff. Batch 20 hit a single `HTTP 429`, slept `2.0s`, retried, and completed all `25 / 25` batches (`500` players in `25` HTTP requests, `rate_limit_stopped: false`).
4. **Bowler point-in-time feature coverage**: Task 22 only checked batters in T20. **Fixed in Task 23:** measured both **batters AND bowlers** across **T20 AND ODI** with strict `prev_m.match_date < rm.match_date` leakage checks.

---

## 3. Before vs After Task 23 — Real Local SQL Coverage

| Metric | Task 22 Baseline | After Task 23 | Delta |
|---|---:|---:|---:|
| `ci_sources` registered | 9 | **10** | +1 (`cricsheet_people_registry`) |
| `provider_entity_maps` (player IDs) | 14,117 (cricinfo only) | **21,288** (8 platforms) | **+7,171** |
| `playersResearchedViaWikipedia` | 11 | **511** | **+500** |
| `players.batting_style` | 5 | **101** | **+96** |
| `players.bowling_style` | 14 | **105** | **+91** |
| `players.role` | 7 | **100** | **+93** |
| `players.date_of_birth` | 304 | **391** | **+87** |
| `players.country` | 143 | **237** | **+94** |
| `OFFICIAL_VERIFIED` facts | 33 (mislabeled) | **0** (honest) | Reclassified |
| `INDEPENDENTLY_CORROBORATED` facts | 0 | **5** | +5 |
| `SOURCE_REPORTED` facts | 0 | **897** | +897 |
| `STATISTICALLY_DERIVED` facts | 538 (275 players) | **820** | **+282** |
| `AI_SUGGESTED` / `CONFLICT` facts | 0 / 0 | 0 / 0 | Separated |
| Total `ci_player_profile_facts` rows | 571 | **1,722** (511 distinct players) | **+1,151** |
| `ci_batter_bowler_matchups` rows | 1,126 | **159,545** | **+158,419 (141×)** |
| Eligible matchup reconciliation (`>= 24` balls) | 300 / 300 subset | **50,988 / 50,988 (0 mismatches)** | **100% full population** |
| `match_deliveries` exact vs `reltuples` | 11,894,730 / 11,093,168 | 11,894,730 / 11,093,168 | Clearly separated |

### Cross-Platform Canonical IDs (`Cricsheet people.csv`, ODC-By v1.0)
Matched **`14,138 / 14,138` (100%)** canonical players:
- `cricinfo`: `14,117`
- `cricketarchive`: **`2,381`**
- `pulse`: **`1,907`**
- `bcci`: **`1,312`**
- `nvplay`: **`1,139`**
- `bigbash`: **`296`**
- `cricbuzz`: **`69`**
- `opta`: **`67`**

### Full-Population Persisted Matchups (`ci_batter_bowler_matchups`)
- **T20 (`20,451` eligible pairs)**: `ALL=20,451` (`3,565` `STRONG_SAMPLE`), `POWERPLAY=16,630`, `MIDDLE=19,158`, `DEATH=13,825` → **`20,451 / 20,451` reconciled (`0` mismatches)**
- **ODI (`30,537` eligible pairs)**: `ALL=30,537` (`7,834` `STRONG_SAMPLE`), `POWERPLAY=16,260`, `MIDDLE=29,138`, `DEATH=13,546` → **`30,537 / 30,537` reconciled (`0` mismatches)**

---

## 4. Point-in-Time-Safe Feature Coverage (Batters & Bowlers, T20 & ODI)

Strict leakage guarantee: **`prev_m.match_date < rm.match_date`** (`data-pipeline/intelligence/task23_feature_coverage_full.py`, read-only):

| Format | Role | Matches Sampled | Appearances | Strictly Prior History | Recent 180-Day Form |
|---|---|---:|---:|---:|---:|
| **T20** | Batters | 490 | 7,930 | **7,499 (94.56%)** | **6,806 (85.83%)** |
| **T20** | Bowlers | 490 | 5,896 | **5,584 (94.71%)** | **5,118 (86.80%)** |
| **ODI** | Batters | 498 | 9,178 | **9,053 (98.64%)** | **8,650 (94.25%)** |
| **ODI** | Bowlers | 498 | 6,200 | **6,104 (98.45%)** | **5,804 (93.61%)** |

---

## 5. Sources Summary & Licensing

| Source Code | License | Commercial Use | Status | Contribution |
|---|---|---|---|---|
| `cricsheet` | ODC-By v1.0 | PERMITTED | **IMPLEMENTED AND VERIFIED** | `11.89M` deliveries, `159,545` matchups, `820` derived facts |
| `cricsheet_people_registry` | ODC-By v1.0 | PERMITTED | **IMPLEMENTED AND VERIFIED** | **NEW.** `21,288` cross-platform IDs across 8 platforms |
| `wikipedia_cricket_api` | CC BY-SA 4.0 | PERMITTED (attribution) | **IMPLEMENTED AND VERIFIED** | `511` players researched, `897` `SOURCE_REPORTED` facts, `96` master updates this batch |
| `wikidata_entity_api` | CC0 1.0 | PERMITTED | **IMPLEMENTED AND VERIFIED** | `5` `INDEPENDENTLY_CORROBORATED` facts |
| `wikidata_sparql` | CC0 1.0 | PERMITTED | **PARTIAL** | Heavy `429`/`503` throttling; superseded by `wikidata_entity_api` |
| `bbc_sport_cricket_rss` | Publisher Copyright | PERMISSION_REQUIRED | **IMPLEMENTED AND VERIFIED** | Metadata/links only |
| `open_meteo_free` | CC BY 4.0 NC | NON_COMMERCIAL | **IMPLEMENTED AND VERIFIED** | Weather integration |
| `thesportsdb_free` | Free Tier NC | NON_COMMERCIAL | **BLOCKED** | `HTTP 403 Forbidden` |
| `sportmonks_cricket` | Commercial | PAID | **BLOCKED** | No paid key |
| `espncricinfo_restricted` | Proprietary | RESTRICTED | **BLOCKED** | Permanently disabled |

---

## 6. Files Created & Modified

### Created
- `data-pipeline/intelligence/task23_reclassify_and_people_registry.py`
- `data-pipeline/intelligence/task23_feature_coverage_full.py`
- `data-pipeline/scripts/task23_verify_final.py`

### Modified
- `data-pipeline/intelligence/multi_source_player_research.py` (batched `titles=`, `1.8s` delay, exponential backoff, `SOURCE_REPORTED` classification)
- `data-pipeline/intelligence/persist_phase_matchups.py` (set-based full-population `ALL + PP + MID + DEATH` persistence & reconciliation)
- `backend/src/modules/cricket-intelligence/source-registry.service.ts` (added `cricsheet_people_registry`)
- `backend/src/modules/cricket-intelligence/player-intelligence.service.ts` (updated `factsByOrigin` with `INDEPENDENTLY_CORROBORATED` and `SOURCE_REPORTED`)
- `frontend/src/components/PlayerIntelligencePanel.tsx` (Multi-Source Monitor now displays honest `INDEPENDENTLY_CORROBORATED` / `SOURCE_REPORTED` / `OFFICIAL_VERIFIED` counts)

---

## 7. Build & Live Endpoint Verification

- **Backend build**: `npm.cmd run build` (`nest build`) → **PASS (exit 0)**
- **Frontend build**: `npm.cmd run build` (`tsc && vite build`) → **PASS (686 modules, 5.63s)**
- **Live endpoints (`data-pipeline/scripts/task23_verify_final.py`)**:
  - `GET /players/research-monitor` → **HTTP 200**: `sources=10`, `playersResearchedViaWikipedia=511`, `factsByOrigin={'OFFICIAL_VERIFIED': 0, 'INDEPENDENTLY_CORROBORATED': 5, 'SOURCE_REPORTED': 897, 'STATISTICALLY_DERIVED': 820, 'AI_SUGGESTED': 0}`, `matchupReconciliation=50988/50988 (mismatched=0, reconciled=True)`
  - `GET /players/overview` → **HTTP 200**: `exact_deliv=11894730`, `reltuples=11093168`, `derivedFacts=1722 (distinct=511)`, `storedMatchups=159545`

---

## 8. Honest Classification & Remaining Limitations

| Item | Classification | Notes |
|---|---|---|
| Honest fact reclassification (`SOURCE_REPORTED` / `INDEPENDENTLY_CORROBORATED`) | **IMPLEMENTED AND VERIFIED** | `OFFICIAL_VERIFIED=0` (honest) |
| Cricsheet `people.csv` cross-platform ID ingestion | **IMPLEMENTED AND VERIFIED** | `21,288` player IDs across 8 platforms |
| Batched Wikipedia research with `429` backoff (>500 players) | **IMPLEMENTED AND VERIFIED** | `511` players researched, `101` `batting_style`, `105` `bowling_style`, `100` `role` |
| Full-population T20 & ODI phase matchup persistence & reconciliation | **IMPLEMENTED AND VERIFIED** | `159,545` rows, `50,988/50,988` exact match (`0` mismatches) |
| Batter & bowler point-in-time feature coverage (T20 & ODI) | **IMPLEMENTED AND VERIFIED** | T20: 94.56% / 94.71%; ODI: 98.64% / 98.45% |
| Multi-Source Monitor UI + live APIs + builds | **IMPLEMENTED AND VERIFIED** | Both builds PASS, live HTTP 200 |
| Automatic in-process NestJS scheduler running Wikipedia batch | **PARTIAL** | Derived player enrichment & matchup sync run automatically inside `IntelligenceSchedulerService`; batched Wikipedia script runs cleanly via CLI checkpoint (not yet wired as a NestJS child process to avoid overlapping HTTP 429 bursts) |
| Prediction candidate model experiment using new player style features | **PARTIAL** | Readiness verified (94.5%+ point-in-time coverage); candidate experiment deferred until `batting_style`/`bowling_style` covers a larger fraction of active players beyond `101`/`105` |
| `thesportsdb_free` / `sportmonks_cricket` | **BLOCKED** | `HTTP 403` / paid key required |
