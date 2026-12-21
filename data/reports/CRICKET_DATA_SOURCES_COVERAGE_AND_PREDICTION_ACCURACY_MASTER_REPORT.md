# Cricket Intelligence Platform — Master Report: Data Sources, Coverage & Prediction Accuracy

**Environment:** LOCAL DEVELOPMENT ONLY (`postgresql://localhost:5432/cricket_intelligence`)  
**Last Updated:** 2026-12-21 (Task 28)  
**Production Status:** PROTECTED & UNTOUCHED  

---

## 1. Task-by-Task Coverage & Growth History

| Task | `matches` | `players` | `batting_style` | `bowling_style` | `role` | `ci_player_profile_facts` | `distinct players` | `ci_batter_bowler_matchups` | `provider_entity_maps` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Task 20 | 23,765 | 14,138 | 0 | 9 | 2 | 45 | 25 | 0 | 14,117 |
| Task 21 | 23,765 | 14,138 | 0 | 9 | 2 | 343 | 175 | 200 | 14,117 |
| Task 22 | 23,765 | 14,138 | 5 | 14 | 7 | 571 | 275 | 1,126 | 14,117 |
| Task 23 | 23,765 | 14,138 | 101 | 105 | 100 | 1,722 | 511 | 159,545 | 21,288 |
| Task 24 | 23,765 | 14,138 | 104+ | 108+ | 103+ | 1,984 | 551 | 159,545 | 21,288 |
| Task 25 | 23,765 | 14,138 | 112 | 115 | 111 | 2,105 | 575 | 159,545 | 21,288 |
| Task 27 | 23,768 | 14,138 | 115 | 118 | 114 | 2,230 | 575+ | 159,545 | 21,288 |
| **Task 28** | **23,768** | **14,138** | **126** | **128** | **125** | **2,493** | **725** | **159,545** | **21,288** |

- Exact `match_deliveries`: **`11,894,730`** (`pg_class.reltuples`: `11,093,168`).
- Full-population matchup reconciliation: **`50,988 / 50,988` exact match (`0` mismatches)**.

---

## 2. Registered Data Sources (`ci_sources`, 10 Total)

| Code | License | Commercial Use | Independence | Status | Contribution |
|---|---|---|---|---|---|
| `cricsheet` | ODC-By v1.0 | PERMITTED | Primary | ACTIVE | `23,768` matches, `11.89M` deliveries, `159,545` matchups |
| `cricsheet_people_registry` | ODC-By v1.0 | PERMITTED | Same as Cricsheet | ACTIVE | `21,288` cross-platform IDs (8 platforms) |
| `wikipedia_cricket_api` | CC BY-SA 4.0 | PERMITTED (attribution) | Secondary | ACTIVE (auto-scheduled) | `SOURCE_REPORTED` player styles/roles/DOB/country |
| `wikidata_entity_api` | CC0 1.0 | PERMITTED | Independent of Wikipedia | ACTIVE | `INDEPENDENTLY_CORROBORATED` DOB/Cricinfo ID checks |
| `wikidata_sparql` | CC0 1.0 | PERMITTED | Same as Wikidata API | PARTIAL | Heavy `429`/`503` throttling |
| `bbc_sport_cricket_rss` | Publisher Copyright | PERMISSION_REQUIRED | Independent news | ACTIVE | Metadata/links only |
| `open_meteo_free` | CC BY 4.0 NC | NON_COMMERCIAL | Independent weather | ACTIVE | Weather observations/forecasts |
| `thesportsdb_free` | Free Tier NC | NON_COMMERCIAL | Independent | BLOCKED | `HTTP 403 Forbidden` |
| `sportmonks_cricket` | Commercial | PAID | Independent | BLOCKED | Paid API key required |
| `espncricinfo_restricted` | Proprietary | RESTRICTED | — | BLOCKED | Permanently disabled |

---

## 3. Model History (Protected Champion vs Candidates)

| Model / Experiment | Evaluation Scope | Accuracy | Log-Loss | Brier | ECE | Decision |
|---|---|---:|---:|---:|---:|---|
| **Protected Champion `v18.0-elo-player-ml`** | 70/30 holdout (`n=6,571`) | **67.55%** | 0.58925 | 0.20341 | 0.01915 | **ACTIVE CHAMPION** |
| Task 24 Leaked Draft *(invalid)* | 70/30 holdout (`n=6,571`) | ~~79.24%~~ | ~~0.44058~~ | — | — | **REJECTED (batting_scorecards leak)** |
| Task 24 Leak-Free `Cand B` (58 feat) | 70/30 holdout (`n=6,571`) | 67.65% | 0.58598 | 0.20220 | 0.01830 | NOT PROMOTED (`p=0.504`) |
| Task 25 Raw Last-5 Combined (58 feat) | 4 windows (`n=10,927`) | 66.62% | 0.59328 | 0.20510 | 0.01431 | REJECTED (`-0.48 pp`, `p=0.068`) |
| Task 26 Context-Aware Shrunk (57 feat) | 4 windows (`n=10,927`) | 66.81% | 0.59232 | 0.20473 | 0.01271 | NOT PROMOTED (`-0.29 pp`, `p=0.270`) |
| Task 27 Regularized V18 (47 feat) | 70/30 holdout (`n=6,571`) | 67.33% | 0.58837 | 0.20316 | **0.01612** | NOT PROMOTED |
| **Task 28 Ensemble (0.50 XGB + 0.35 LGBM + 0.15 LR)** | 4 windows (`n=10,927`) | **67.27%** *(vs XGB 67.10%)* | **0.59334** *(vs 0.59422)* | **0.20486** | 0.01716 | **BEST CANDIDATE — significant Log-Loss gain `[-0.00158, -0.00019]`; retained separately** |

Protected SHA-256 Checksums:
- `data/models/match_winner_model.pkl`: `d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a`
- `data/models/live_t20_chase_model.pkl`: `6b0044275c907f7d22638abba696c1f4f0de29e07545ba43994ae90062dda488`

---

## 4. Prediction Ledger Reconciliation (Task 28 Exact Audit)

- Total `match_predictions`: **`364`** (`0` duplicates)
- **`hasWinnerAndEvalRow`**: **`83`** (exact `prediction_evaluations` backtest/post-match rows: `48` correct / `35` incorrect = **`57.83%`**)
- **`hasWinnerMissingEvalRow`**: **`19`** (prospective pre-match resolved predictions missing an evaluation row: `v1.0-calibrated-logit=5`, `v16.1=6`, `v17.0=4`, `v18.0=4` → `9` correct / `10` incorrect = **`47.37%`**, tiny sample `n=19`)
- **Pending unresolved**: **`262`**
- **`83 + 19 = 102` resolved (100% reconciled)**

---

## 5. Next Priorities
1. Accumulate `>= 100` resolved prospective `v18.0-elo-player-ml` predictions before judging live accuracy.
2. Continue automatic checkpointed Wikipedia/Wikidata research to grow `batting_style` / `bowling_style` / `role` coverage beyond `126/128/125`.
3. Enrich remaining `teams.country` (`107/547`) & `venues.country` (`391/725`) gaps for stronger home-advantage coverage.
4. Keep evaluating `cand_task28_ensemble_v18.pkl` (XGB+LGBM+LR) against V18 on future unseen matches.

---

## 6. Task 29 Snapshot (2026-12-21)
- **Prediction Ledger Repaired**: `prediction_evaluations` `83 →` **`102`** (`inserted=19`, `still_missing=0`, `duplicates=0`, `pending=262`).
- **V18 Historical Last 5 Completed Matches Audit** (`TASK29_V18_LAST_5_HISTORICAL_MATCH_PREDICTION_AUDIT.md`):
  - **5 / 5** `GENUINE_OUT_OF_SAMPLE` (post-`2024-04-27` cutoff)
  - **V18 Champion**: **`3 / 5 = 60.00%`** (avg prob to actual winner: `58.00%`)
  - **Shadow Task 28 Ensemble**: **`3 / 5 = 60.00%`**
  - Live endpoint: `GET /api/cricket-intelligence/players/v18-last5-audit` + UI card in `PlayerIntelligencePanel.tsx`.
- **Protected Champion Checksums (UNCHANGED)**:
  - `match_winner_model.pkl`: `d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a`
  - `live_t20_chase_model.pkl`: `6b0044275c907f7d22638abba696c1f4f0de29e07545ba43994ae90062dda488`
