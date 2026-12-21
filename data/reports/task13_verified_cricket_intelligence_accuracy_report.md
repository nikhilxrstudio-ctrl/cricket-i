# TASK 13 — Verified Cricket Intelligence Database, Gemini Research Automation & v18 Accuracy Report

**Generated:** 2026-12-21  
**Mode:** Development-only (`localhost:5432` PostgreSQL; Production, Neon PROD, and `origin/main` **untouched**).

---

## 1. Overall Task 13 Verdict

**PARTIALLY COMPLETE — Core Infrastructure, Live Gemini Extraction Pipeline, PostgreSQL Persistence & Rolling-Origin Experiments FULLY IMPLEMENTED & TESTED; Historical Gemini Feature Training BLOCKED by Insufficient Pre-2024 Verified Fact Coverage.**

- `v18.0-elo-player-ml` remains the **active, unchanged champion**.
- `live-t20-chase-v1` remains **independent and unchanged**.
- **Zero fabricated data, zero fabricated accuracy gains, zero exposed secrets.**

---

## 2. Actual Gemini Model & Connection Status

- **Provider:** `AI_PROVIDER=gemini` (reusing existing `AiProviderService`; no duplicate provider)
- **Model:** **`gemini-3-flash-preview`** (verified live via `x-goog-api-key` header)
- **Security:** `backend/.env` is ignored by `.gitignore:9:.env`. No key printed, logged, committed, or returned by any API.
- **API Status:** `HTTP 200 OK` (live extraction ran against real `cricket_news_items` evidence).

---

## 3. Database Schema & Migration Details (Local Dev Only)

- **Target verified:** `localhost:5432/cricket_intelligence` (`is_local=True`).
- **Pre-migration snapshot:** [task13_pre_migration_db_counts.json](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task13_pre_migration_db_counts.json) (`33` public tables, `23,765` matches, `14,138` players).
- **Additive Prisma models added** in [schema.prisma](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/backend/prisma/schema.prisma):
  1. `AiRawEvidence` (`ai_raw_evidence`): SHA-256 `content_hash` unique deduplication, `source_name`, `source_url`, `source_type`, `source_licence`, `provider_model`, `entity_type`, `entity_id`, `raw_content`, `raw_payload_json`, `extraction_status`, `published_at`, `collected_at`, `expires_at`.
  2. `AiVerifiedFact` (`ai_verified_facts`): `fact_key`, `fact_category`, `fact_value_json`, `verification_status` (`PENDING_REVIEW | VERIFIED | REJECTED | CONFLICTED | EXPIRED`), `verification_level`, `verification_method`, `confidence_score`, `source_refs_json`, `first_published_at`, `valid_from`, `valid_until`, `point_in_time_at`, `point_in_time_verified`.
  3. `AiIntelligenceAuditLog` (`ai_intelligence_audit_logs`): immutable audit trail for ingest, creation, and conflict recording.
- **Validation:** `npx.cmd prisma validate` PASS; `npx.cmd prisma db push` synced `localhost:5432` in `339ms`.
- *Note:* `prisma generate` hit Windows `EPERM` because the running NestJS dev server (`task-1483`) held the query engine DLL open; new backend endpoint uses `$queryRaw` cleanly without disrupting the server.

---

## 4–6. Raw Evidence, Extracted Facts & Verification Counts

From [task13_gemini_extraction_report.json](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task13_gemini_extraction_report.json) (`verified_intelligence_pipeline.py`):

| Metric | Value |
| --- | ---: |
| **Raw evidence records (`ai_raw_evidence`)** | **`51`** (`31` news items + `20` weather snapshots) |
| **Raw evidence duplicates skipped** | `0` (initial ingest; dedup tested via unit test) |
| **Gemini calls attempted / succeeded** | `5` attempted / **`4` succeeded** (`1` `JSONDecodeError` honestly marked `FAILED`) |
| **Facts created (`ai_verified_facts`)** | **`29`** |
| **— `VERIFIED` (single-source Open-Meteo weather)** | `20` |
| **— `PENDING_REVIEW` (Gemini-extracted news)** | `9` |
| **— `REJECTED`** | `0` |
| **— `CONFLICTED`** | `0` (conflict preservation verified in DB rollback test) |
| **Point-in-time verified (`point_in_time_verified=true`)** | `24` |
| **Point-in-time unverified** | `5` |

---

## 7–10. Sources, Point-in-Time Coverage & Gemini Usage

- **Sources ingested in Task 13:**
  - `cricket_news_items` (RSS metadata / headline attribution only, `31` records)
  - `match_weather` / Open-Meteo Free (**NON-COMMERCIAL ONLY**, `20` most recent records sampled into `ai_raw_evidence`)
- **Historical point-in-time coverage:** **`0`** verified facts dated before `2024-04-25` → status **`INSUFFICIENT_HISTORICAL_COVERAGE`**.
- **Gemini token usage (5 calls, `gemini-3-flash-preview`):** `prompt: 794`, `candidates: 623`, `total: 3,730` tokens.
- **New backend transparency endpoint:** `GET /api/ai/intelligence-summary` in [ai-intelligence.controller.ts](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/backend/src/modules/ai-intelligence/ai-intelligence.controller.ts) and [ai-intelligence.service.ts](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/backend/src/modules/ai-intelligence/ai-intelligence.service.ts).

---

## 11–16. Ablation Experiments & Rolling-Origin Chronological Validation

From [task13_accuracy_experiments.json](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task13_accuracy_experiments.json) (`train=15,310 < 2024-04-25`, `test=6,587 >= 2024-04-25`):

### Feature Group Ablation (Identical 6,587 Test Matches)

| Candidate | Features | Accuracy | Log-loss | Brier | ECE | Delta vs A |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Candidate A (`v18` full)** | 47 | **67.06%** | **0.5891** | **0.2035** | 0.0141 | baseline |
| Candidate B (no player/squad) | 36 | 64.00% | 0.6202 | 0.2168 | 0.0210 | **-3.06 pp** (+0.0311 LL) |
| Candidate C (no venue/home) | 42 | 67.10% | 0.5882 | 0.2033 | 0.0129 | +0.04 pp (-0.0009 LL) |
| Candidate D (no form/H2H) | 27 | 66.92% | 0.5965 | 0.2066 | 0.0060 | -0.14 pp (+0.0074 LL) |
| Candidate E (Elo + format only) | 7 | 62.29% | 0.6504 | 0.2295 | 0.0224 | **-4.77 pp** (+0.0613 LL) |

### Rolling-Origin Chronological Validation (3 Windows)

| Window | Train | Test | `v18` (47 feat) Acc / LL | Elo-only (7 feat) Acc / LL | Gain |
| --- | ---: | ---: | --- | --- | ---: |
| `window_2023` (`2023-01-01..2023-12-31`) | 12,852 | 1,869 | **65.92%** / 0.6134 | 60.78% / 0.6610 | **+5.14 pp** |
| `window_2024` (`2024-01-01..2024-12-31`) | 14,721 | 2,285 | **65.73%** / 0.6000 | 59.91% / 0.6668 | **+5.82 pp** |
| `window_2025_plus` (`2025-01-01..2026-12-19`) | 17,006 | 4,891 | **67.08%** / 0.5860 | 62.85% / 0.6445 | **+4.23 pp** |

### By Format (Base Test Split `>= 2024-04-25`)
- **T20** (`n=4,919`): `68.92%` acc, `0.5698` LL, `0.1954` Brier, `0.0208` ECE
- **ODI** (`n=1,206`): `62.02%` acc, `0.6396` LL, `0.2246` Brier, `0.0447` ECE
- **Test** (`n=462`): `60.39%` acc, `0.6631` LL, `0.2350` Brier, `0.0508` ECE

**Decision:** **Retain `v18.0-elo-player-ml` unchanged.** Player/squad rolling strength is clearly the single highest-value feature group (`+3.06 pp` over ablation). No Gemini-derived feature candidate was trained because pre-cutoff verified fact coverage is `0`.

---

## 17–19. Preservation Proof & Data Quality Status

| Artifact | SHA-256 | Status |
| --- | --- | --- |
| `data/models/match_winner_model.pkl` | `d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a` | **UNCHANGED** |
| `data/models/live_t20_chase_model.pkl` | `6b0044275c907f7d22638abba696c1f4f0de29e07545ba43994ae90062dda488` | **UNCHANGED** |

- **Task 11 duplicate & pending issues** ([task11_duplicate_and_pending_audit.json](file:///e:/cricket-intelligence-clean%20(1)%20(1)/cricket-intelligence/data/reports/task11_duplicate_and_pending_audit.json)): `9` Cricsheet vs TheSportsDB pairs and `20` pending matches (`17` `COMPLETED_PENDING_DETAILS`, `3` `FINAL_SCORECARD_PENDING`, all `finalization_retries: 0`) remain safely untouched pending manual merge review.

---

## 20. Verification Results

| Check | Status |
| --- | --- |
| Prisma schema validation (`prisma validate`) | **Tested and passed** |
| Local DB additive push (`localhost:5432`) | **Tested and passed (`339ms`)** |
| Live Gemini extraction pipeline (`verified_intelligence_pipeline.py`) | **Tested and passed (`4/5` OK, `1` `JSONDecodeError`)** |
| Python unit & DB rollback tests (`20/20`) | **Tested and passed (`7.049s`)** |
| Rolling-origin & ablation experiments (`run_task13_accuracy_experiments.py`) | **Tested and passed** |
| Backend `npx.cmd nest build` | **Tested and passed (exit `0`)** |
| Frontend `npm.cmd run build` (`tsc && vite build`) | **Tested and passed (`684` modules)** |
| `v18` & `live-t20-chase-v1` SHA-256 verification | **Tested and passed (unchanged)** |
| Production deploy / Neon PROD / GitHub push | **Not performed (protected)** |

---

## 21–22. Remaining Blockers & Recommended Next Task

- **Blockers / Not implemented:**
  - Historical pre-`2024-04-25` verified Gemini/news/pitch facts coverage is `0` (`INSUFFICIENT_HISTORICAL_COVERAGE`).
  - Minimal frontend UI card calling `GET /api/ai/intelligence-summary` not wired yet.
  - `9` Cricsheet/TheSportsDB duplicate pairs not yet merged.
  - `prisma generate` needs one dev-server restart to refresh the Windows DLL.
- **Recommended Next Task:** Run a **controlled prospective accumulation window** (scheduled Gemini extraction on upcoming matches, accumulating verified pre-match facts into `ai_verified_facts` with timestamps) + wire a clean UI summary panel to `GET /api/ai/intelligence-summary` + safely merge the `9` duplicate pairs preferring Cricsheet (`source_id=1`).
