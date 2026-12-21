# Cricket Dashboard — Production Deployment Report

**Generated:** 2026-12-21  
**Branch / Commit Deployed:** `main` → **`bfd7f07`** (`91fbf37..bfd7f07`)  
**Backend Render URL:** https://cricket-i.onrender.com  
**Frontend Vercel:** Connected to `origin/main` (SPA rewrites verified via `frontend/vercel.json`)

---

## 1. Deployment Status Summary

| Item | Status | Evidence |
| --- | --- | --- |
| **Git commit & push (`origin/main`)** | **SUCCESS** | `bfd7f07` (`50` verified files, `+8,407 / -529`) |
| **Secret & `.env` protection** | **SUCCESS** | `backend/.env` gitignored; `0` matches in secret scan (`AIza`, `sk-`, `npg_`, `postgres://`) |
| **Hardcoded localhost check (`frontend/src/`)** | **SUCCESS** | `0` hardcoded `localhost:3001` or `127.0.0.1` URLs |
| **Backend build (`nest build`)** | **SUCCESS** | Exit `0` |
| **Frontend build (`tsc && vite build`)** | **SUCCESS** | Exit `0`, `684` modules |
| **Render backend deployment & Neon DB sync** | **SUCCESS** | All 4 probed endpoints returned **`HTTP 200 OK`** |
| **V18 Champion SHA-256** | **SUCCESS** | `match_winner_model.pkl` **UNCHANGED** (`d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a`) |
| **Live T20 Champion SHA-256** | **SUCCESS** | `live_t20_chase_model.pkl` **UNCHANGED** (`6b0044275c907f7d22638abba696c1f4f0de29e07545ba43994ae90062dda488`) |
| **Vercel frontend live browser smoke check** | **PARTIAL** | Triggered by `origin/main` push; live Vercel URL not manually opened in browser here |
| **Gemini key on Render Production** | **NOT CONFIGURED** | Deliberately kept out of Git; add `AI_PROVIDER=gemini`, `GEMINI_MODEL=gemini-3-flash-preview`, `GEMINI_API_KEY` in Render Dashboard when desired |

---

## 2. Live Render Production Endpoint Verification

| Endpoint | HTTP | Latency | Key Response Detail |
| --- | ---: | ---: | --- |
| `GET /api/health` | **200** | `1,261ms` | `{"status":"ok","database":"connected"}` |
| `GET /api/ai/status` | **200** | `1,121ms` | `mode: "deterministic"`, `geminiConfigured: false`, hardened `AiProviderService` active |
| `GET /api/predictions/gpt-intelligence/status` | **200** | `509ms` | `mode: "disabled_by_flag"` (no OpenAI key exposed) |
| `GET /api/ai/intelligence-summary` | **200** | `987ms` | Additive `ai_raw_evidence`, `ai_verified_facts`, `ai_intelligence_audit_logs` tables verified live on Neon PROD |

---

## 3. Excluded from Deployment (Safety)
- `backend/.env` (local secrets)
- `data/models/candidates/` (experimental development-only candidate models)
- `data-pipeline/live/.scheduler.lock` (local runtime lockfile)
- `data/raw/cricsheet/` (large raw JSON/CSV archives)
- `data/reports/live_agent_state.json` (local daemon state)

---

## 4. Development-to-Production Data Synchronization Workflow
Use the existing duplicate-free sync script:
```bash
NEON_DATABASE_URL="postgresql://..." NEON_HOSTADDR="3.147.219.177" python data-pipeline/scripts/sync_local_to_prod.py
```
- Processes tables in topological FK order with idempotent CSV copy.
- Never syncs model-training experiments or unverified records.
- Always run against a reviewed Neon branch/backup before promoting bulk data.

---

## 5. Rollback Procedure
- Revert commit on Render/Vercel via dashboard rollback to previous commit **`91fbf37`** (or `git revert bfd7f07 && git push origin main`).
- All Prisma schema changes in `bfd7f07` are strictly **additive** (`+74` lines, `0` deletions), so rolling back application code leaves existing Production data intact.
