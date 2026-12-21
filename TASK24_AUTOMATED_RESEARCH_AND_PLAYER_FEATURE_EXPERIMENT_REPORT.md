# TASK 24 — Automated Player Research Orchestration, Multi-Source Data Expansion & Player-Intelligence Prediction Experiment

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

## 2. Automatic Scheduler Integration (`PLAYER_RESEARCH`) — Verified Live

Integrated the existing `data-pipeline/intelligence/multi_source_player_research.py` directly into the **existing** `IntelligenceSchedulerService` (NO duplicate scheduler!):

- **Single-flight mutex (`researchBusy`)**: prevents overlapping Wikipedia/Wikidata batches.
- **Controlled child-process runner**: `spawn('python', [..., '--limit', '20', '--batch-size', '20', '--delay', '2.0'])`, **90s hard timeout**, exit-status tracking, and JSON summary parsing.
- **Persistent checkpointing**: `NOT EXISTS` query against `ci_player_profile_facts` guarantees every restart and cycle advances to **new** unresearched players without repeating the completed 511.
- **Removed redundant full-table matchup scan from startup cycle** (all `159,545` rows are already persisted and reconciled).

### Actual Automatic Execution Evidence (`ci_research_jobs`)

| Job ID | `job_type` | `target_query` | `status` | Players Selected | Facts Upserted | Duration |
|---:|---|---|---|---:|---:|---:|
| #25 | `PLAYER_RESEARCH` | `AUTOMATIC_STARTUP:batch=20` | **COMPLETED** | 20 | **44** | 4,820 ms |
| #28 | `PLAYER_RESEARCH` | `AUTOMATIC_STARTUP:batch=20` | **COMPLETED** | 20 | **32** | 5,195 ms |

- **Wikipedia players researched grew automatically**: `511 →` **`551`** (+40 new players across 2 consecutive restarts with zero manual scripts!).
- **Wikipedia facts grew automatically**: `899 →` **`975`** (+76 new facts!).
- **Live `/api/cricket-intelligence/overview`** confirmed: `lastPlayerResearchRunAt: 2026-12-21T13:34:29.989Z`, `researchBusy: false`, `requests_sent: 1`, `rate_limit_stopped: false`.

---

## 3. Controlled V18 Candidate Prediction Experiment (with Leakage Catch & Fix!)

Executed `data-pipeline/intelligence/task24_player_intel_experiment.py` against `localhost:5432` (strict chronological **70% train / 30% untouched holdout split**):
- **Train**: `n = 15,330` (`2002-06-27` → `2024-04-27`)
- **Test**: `n = 6,571` (`2024-04-27` → `2026-12-20`)
- **Test Prior-Form Coverage**: `t1FormCovMeanPct = 99.33%`, `t2FormCovMeanPct = 99.28%`, `matchesWithBothSquadsPriorFormPct = 98.92%`

### Critical Leakage Caught & Eliminated
- **Initial run (REJECTED)**: averaging rolling prior runs over `batting_scorecards` (who *actually batted*) leaked the match outcome (winning teams send fewer batters → higher top-order average), producing an **inflated, fake `79.24%` (+11.84 pp)**.
- **Fixed run (STRICTLY LEAK-FREE)**: switched strictly to each team's **previous match XI** (`last_team_bat_xi` / `last_team_bowl_xi`) — zero dependence on the current match's wickets lost, batting order, or result.

### Honest Leak-Free Out-of-Sample Results (`n = 6,571`)

| Model | Features | Accuracy | Log-Loss | Brier | ECE | Paired Δ vs V18 | Decision |
|---|---:|---:|---:|---:|---:|---|---|
| **Baseline V18 XGBoost** | 47 | **67.40%** | 0.58816 | 0.20305 | 0.01873 | — | Champion |
| Candidate A (`+Recent-5 Form`) | 53 | 67.17% | 0.58663 | 0.20241 | 0.01914 | `-0.23 pp` (`p=0.526`) | Reject |
| **Candidate B (`+Form + SR + Cov`)** | 58 | **67.65%** | **0.58598** | **0.20220** | **0.01830** | **`+0.24 pp` (95% CI `[-0.41%, +0.94%]`, `p=0.504`)** | **Review / Retain V18** |

### By Format (Leak-Free Holdout)

| Format | n | Baseline V18 | Candidate A | Candidate B | Log-Loss (V18 → Cand B) |
|---|---:|---:|---:|---:|---|
| **T20** | 4,903 | 69.04% | 68.69% | **69.18%** | `0.57047 → 0.56818` |
| **ODI** | 1,206 | 63.60% | **64.10%** | 63.85% | `0.63038 → 0.62960` |
| **Test** | 462 | 59.96% | 59.09% | **61.26%** | `0.66570 → 0.66098` |

- **Candidate artifact saved separately**: `data/models/candidates/cand_task24_v18_player_intel.pkl` (SHA-256: `01dce29efea5e28fcb7f01214a76f3fbe70e3e9c2cf9e6a00f1e48867d00239e`).
- **Recommendation**: **`RETAIN_V18_CHAMPION`** — Candidate B shows consistent directional improvement across all three formats and better log-loss (`-0.00218`), Brier, and ECE, but the paired accuracy delta (`+0.24 pp`, `p = 0.504`) is **not statistically significant**.

---

## 4. Files Created & Modified

### Created
- `data-pipeline/intelligence/task24_player_intel_experiment.py`
- `data/models/candidates/cand_task24_v18_player_intel.pkl`
- `data/reports/task24_experiment_results.json`

### Modified
- `backend/src/modules/cricket-intelligence/intelligence-scheduler.service.ts` — integrated automatic `PLAYER_RESEARCH` child-process execution with single-flight mutex, 90s timeout, `ci_research_jobs` logging, and checkpointed resume.
- `backend/src/modules/cricket-intelligence/cricket-intelligence.controller.ts` — added `GET /api/cricket-intelligence/players/experiment-status`.
- `frontend/src/components/PlayerIntelligencePanel.tsx` — Multi-Source Monitor now displays live Task 24 candidate-vs-V18 experiment table pulled directly from the backend API.

---

## 5. Build & Live Endpoint Verification

- **Backend build**: `npm.cmd run build` (`nest build`) → **PASS (exit 0)**
- **Frontend build**: `npm.cmd run build` (`tsc && vite build`) → **PASS (686 modules, 5.09s)**
- **Live endpoints**:
  - `GET /api/cricket-intelligence/overview` → **HTTP 200** (`lastPlayerResearchRunAt` populated, `researchBusy: false`)
  - `GET /api/cricket-intelligence/players/experiment-status` → **HTTP 200** (`status: AVAILABLE`, `recommendation: RETAIN_V18_CHAMPION`)
- **Protected champions**: exact SHA-256 match (unchanged).

---

## 6. Honest Status Classification

| Item | Classification | Notes |
|---|---|---|
| Automatic `PLAYER_RESEARCH` inside existing `IntelligenceSchedulerService` | **IMPLEMENTED AND VERIFIED** | 2 real consecutive auto-runs (`#25`, `#28`) logged, `511 → 551` players |
| Single-flight concurrency, timeout & checkpoint resume | **IMPLEMENTED AND VERIFIED** | Zero overlapping runs, zero repeated players |
| Full-population matchup persistence & reconciliation (`159,545` rows / `50,988` pairs) | **IMPLEMENTED AND VERIFIED** | Preserved intact from Task 23 |
| Controlled V18 candidate experiment & leakage elimination | **IMPLEMENTED AND VERIFIED** | Caught & fixed `batting_scorecards` leak (`79.24% → 67.65%`), saved separately |
| Live experiment metrics exposed in API & `PlayerIntelligencePanel.tsx` | **IMPLEMENTED AND VERIFIED** | Both builds PASS, live HTTP 200 |
| New external official cricket board source | **BLOCKED** | No free/open official board player-profile API beyond Cricsheet, Wikipedia (`CC BY-SA 4.0`), and Wikidata (`CC0 1.0`); `thesportsdb_free` returns `HTTP 403`, `sportmonks_cricket` is paid |
| Promoting candidate over V18 champion | **PARTIAL / DEFERRED** | Not promoted because `+0.24 pp` (`p=0.504`) is not statistically significant |
