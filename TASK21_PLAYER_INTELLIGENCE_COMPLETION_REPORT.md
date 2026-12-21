# TASK 21 — Player Intelligence, Matchup Maps & Automated Enrichment Completion Report

**Environment:** LOCAL DEVELOPMENT ONLY (`postgresql://localhost:5432/cricket_intelligence`)  
**Production Safety:** Neon PROD, Render, Vercel, and GitHub remote were **NOT** touched or deployed.  
**Date:** 2026-12-21  

---

## 1. Protected Champion Models & AI Provider (Unchanged)

| Component | Artifact / File | Status | SHA-256 Verification |
|---|---|---|---|
| Pre-match Champion | `data/models/match_winner_model.pkl` (`v18.0-elo-player-ml`) | UNCHANGED | `D09CDD7967E752B89EE3F168EDBF86C32F327CF938E454D29713EC051DD3610A` (exact match before & after) |
| Live T20 Champion | `data/models/live_t20_chase_model.pkl` (`live-t20-chase-v1`) | UNCHANGED | `6B0044275C907F7D22638ABBA696C1F4F0DE29E07545BA43994AE90062DDA488` (exact match before & after) |
| Gemini Provider | `backend/src/modules/ai-intelligence/ai-provider.service.ts` | UNCHANGED | Reused as-is; zero duplicate AI providers |
| Prediction APIs | `backend/src/modules/predictions/*` | UNCHANGED | Zero modifications |

---

## 2. Database Audit — Before vs After Task 21 (Real Local SQL Counts)

| Metric | Before Task 21 | After Task 21 | Notes |
|---|---:|---:|---|
| `matches` | 23,765 | 23,765 | T20: 15,153 · ODI: 5,385 · Test: 3,205 · Other: 22 |
| `players` (canonical) | 14,138 | 14,138 | `full_name`: 14,138 · `dob`: 300 · `country`: 138 |
| `players.batting_style` | 0 | 0 | Kept `NULL/UNKNOWN` (never fabricated) |
| `players.bowling_style` | 9 | 9 | Kept `NULL/UNKNOWN` (never fabricated) |
| `players.role` | 2 | 2 | Kept `NULL/UNKNOWN` (never fabricated) |
| `batting_scorecards` | 448,269 | 448,269 | 13,261 distinct players |
| `bowling_scorecards` | 309,262 | 309,262 | 10,052 distinct players |
| `match_deliveries` (`reltuples` est.) | 11,093,168 | 11,093,168 | Stale planner estimate (~6.7% below exact) |
| `match_deliveries` (`COUNT(*)` exact) | 11,894,730 | 11,894,730 | Cached 10 min in `/overview` for fast responses |
| `ci_player_profile_facts` (rows) | 45 | **343** | Expanded automatically via checkpointed scheduler |
| `ci_player_profile_facts` (distinct players) | 25 | **175** | No longer stuck re-upserting the same top 25 |
| `ci_batter_bowler_matchups` (persisted rows) | 0 (new table) | **200** | Top 100 T20 + Top 100 ODI real matchups |

---

## 3. Bugs Caught & Fixed (Pre-Existing from Task 20)

1. **`column bs.dismissal_text does not exist`** in `PlayerIntelligenceService.getPlayerDossier` → Fixed to `bs.dismissal_kind` (actual Prisma/PostgreSQL column name).
2. **`column bw.dots does not exist`** in `PlayerIntelligenceService.getPlayerDossier` → Fixed to `bw.dot_balls`.
3. **Top-25 enrichment plateau**: Task 20 always ran `ORDER BY battingScorecards DESC LIMIT 25`, re-upserting the same 25 players every cycle. Replaced with a `NOT EXISTS` checkpointed query selecting unenriched active players (`>= 3` combined scorecards), automatically advancing coverage across the full player pool.
4. **Hardcoded T20 phase cutoffs for all formats**: Replaced `<6 / <15 / >=15` with `phaseSqlExpr(format)`:
   - **T20**: Powerplay (1–6), Middle (7–15), Death (16–20)
   - **ODI**: Powerplay (1–10), Middle (11–40), Death (41–50)
   - **Test / Other**: `INNINGS` (never mislabeled as T20 Powerplay/Death)
   - **ALL**: per-row `UPPER(m.format)` classification inside SQL

---

## 4. What Was Implemented

### Database (Additive Prisma Schema Only)
- Added `CiBatterBowlerMatchup` (`ci_batter_bowler_matchups`) with `@@unique([batterId, bowlerId, format, phase])` and indexes on `(batterId, format)`, `(bowlerId, format)`, and `(format, phase, balls)`.
- Verified with `npx.cmd prisma validate`, `prisma db push --skip-generate`, and `prisma generate` on `localhost:5432`.

### Backend (`backend/src/modules/cricket-intelligence/`)
- **`player-intelligence.service.ts`**: Upgraded in place (no duplicate service):
  - `getOverview()` now reports exact vs `reltuples` deliveries, `distinctPlayersWithDerivedFacts`, `storedMatchupsCount`, and last enrichment/matchup timestamps.
  - `getPlayerDossier()` uses format-aware phase splits and returns `phaseDefinition`.
  - `getBatterVsBowlerMatchup()` uses format-aware phase splits, `reliability` (`NO_DATA` / `LOW_SAMPLE` / `MODERATE_SAMPLE` / `STRONG_SAMPLE`), and `smallSampleWarning`.
  - `comparePlayers(p1, p2, mode, format)` for **Batter vs Batter** and **Bowler vs Bowler** side-by-side comparison with objective metric leaders.
  - `getMatchupLeaders(format, minBalls, limit)` reading fast from persisted `ci_batter_bowler_matchups`.
  - `runIncrementalDerivedEnrichment(limit)` checkpointed backfill advancing across all unenriched active players.
  - `syncTopMatchups(limitPerFormat)` idempotent upsert of real T20 and ODI matchups directly from `match_deliveries`.
- **`cricket-intelligence.controller.ts`**: Added `GET /players/matchup-leaders`, `GET /players/compare`, and `POST /players/sync-matchups`.
- **`intelligence-scheduler.service.ts`**: Automatically calls `runIncrementalDerivedEnrichment(50)` and `syncTopMatchups(100)` inside `runCycle()`.

### Frontend (`frontend/src/components/PlayerIntelligencePanel.tsx`)
- Added 3 sub-views inside the existing Player Intelligence tab:
  1. **Player Dossier** (with `ALL | T20 | ODI | Test` format filter, batting & bowling phase cards, official `UNKNOWN` vs `STATISTICALLY_DERIVED` provenance badges)
  2. **Batter vs Bowler Matchups** (phase-by-phase breakdown, reliability badge, `LOW_SAMPLE` warning, persisted Top Matchup Leaders table with one-click phase drilldown)
  3. **Player Comparison** (Batter vs Batter & Bowler vs Bowler side-by-side with objective metric leaders)
- Added exact vs `reltuples` delivery count, distinct players enriched, and persisted matchups KPI cards.

---

## 5. Build & Live Runtime Verification

- **Backend build**: `npm.cmd run build` (`nest build`) → **PASS (exit 0)**
- **Frontend build**: `npm.cmd run build` (`tsc && vite build`) → **PASS (686 modules, 6.22s)**
- **Live endpoint checks (`data-pipeline/scripts/task21_verify_endpoints.py`)** → **8 / 8 PASSED (HTTP 200)**:
  - `GET /players/overview`: `players=14138`, `exact_deliv=11894730`, `reltuples=11093168`, `facts=343 (distinct=175)`, `matchups=200`
  - `GET /players/matchup-leaders?format=T20&limit=3`: e.g., `HK Matthews vs M Kapp` (`243/236b`, `14 out`, `SR 102.97`, `STRONG_SAMPLE`), `F du Plessis vs TA Boult` (`284/207b`, `5 out`, `SR 137.2`, `STRONG_SAMPLE`)
  - `GET /players/matchup-leaders?format=ODI&limit=3`: e.g., `DPMD Jayawardene vs Shahid Afridi` (`239/317b`, `5 out`, `SR 75.39`), `SR Tendulkar vs B Lee` (`199/296b`, `7 out`, `SR 67.23`), `V Kohli vs A Zampa` (`302/295b`, `6 out`, `SR 102.37`)
  - `GET /players/717/dossier?format=T20`: `HK Matthews`, `POWERPLAY (1-6)`, `MIDDLE (7-15)`, `DEATH (16-20)`, `8073` runs (`333` inn)
  - `GET /players/717/dossier?format=ODI`: `POWERPLAY (1-10)`, `MIDDLE (11-40)`, `DEATH (41-50)`
  - `GET /players/matchup?batterId=717&bowlerId=126&format=T20`: `POWERPLAY: 192/213b (13 out)`, `MIDDLE: 16/15b (1 out)`, `DEATH: 35/8b (0 out)`
  - `GET /players/compare?p1=717&p2=287&mode=batter&format=T20`: `HK Matthews vs BL Mooney` (Runs, Avg, SR → `BL Mooney`; Sixes → `HK Matthews`)
  - `GET /players/compare?p1=126&p2=2730&mode=bowler&format=T20`: `M Kapp vs TA Boult` (Wickets → `TA Boult`; Economy, Avg, Dot% → `M Kapp`)

---

## 6. Honest Status Summary & Remaining Limitations

| Requirement | Status | Notes |
|---|---|---|
| Real Task 20 SQL audit + exact vs `reltuples` explanation | **IMPLEMENTED** | `11,894,730` exact vs `11,093,168` `reltuples` explained & surfaced |
| Format-aware phase splits (T20 / ODI / Test) | **IMPLEMENTED** | Verified live on T20 & ODI |
| Persisted batter-vs-bowler matchup table (`ci_batter_bowler_matchups`) | **IMPLEMENTED** | `200` real T20+ODI rows populated automatically |
| Batter-vs-Batter & Bowler-vs-Bowler comparison API + UI | **IMPLEMENTED** | Verified live on real players |
| Checkpointed automatic enrichment beyond top 25 players | **IMPLEMENTED** | Grew `25 → 175` distinct players automatically without manual scripts |
| Official `batting_style` / `bowling_style` / `role` backfill | **BLOCKED (external)** | Upstream Wikidata SPARQL throttling (`429`/`503`) and no `GOOGLE_SEARCH_API_KEY`; kept `UNKNOWN` rather than fabricating |
| Pre-existing `player_match_deliveries` phase columns inside `ci_batter_bowler_matchups` | **PARTIAL** | Persisted table currently stores `phase='ALL'` leaderboards; phase-level breakdowns are queried live from `match_deliveries` via `/matchup` |
