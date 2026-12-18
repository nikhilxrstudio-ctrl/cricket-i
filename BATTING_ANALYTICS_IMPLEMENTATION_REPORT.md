# Batting Analytics Implementation Report

## 1. Phase 1 Audit Findings

### What Already Existed
- `batting_scorecards` table in PostgreSQL (`50,997` rows across `5,386` batters, `970,353` runs, `1,124,872` balls faced).
- `backend/src/modules/players/players.service.ts`: Computed player-level batting totals, `battingFirstVsChasing`, and phase batting inside `/api/players/:id/statistics`.
- `frontend/src/pages/MatchDetailsPage.tsx`: Rendered the Batting Scorecard (`Player`, `Runs`, `Balls`, `4s`, `6s`, `SR`, `Dismissal`), Extras breakdown, Totals, and Fall of Wickets.
- `backend/src/modules/ai-intelligence/ai-intelligence.service.ts`: Supported `top_runs_overall` and player comparisons.

### Bugs & Gaps Found During Audit
1. **`retired hurt` / `retired not out` Dismissal Bug (`data-pipeline/scripts/import_cricsheet.py`):**
   - `import_cricsheet.py` marked every `wickets[]` entry with `is_out = True`, including `retired hurt` (`68` rows) and `retired not out` (`2` rows). Under cricket rules, neither is a dismissal for batting average.
   - **Fix:** Updated `import_cricsheet.py` to set `is_out = kind_lower not in {"retired hurt", "retired not out"}` and updated the `70` affected rows in PostgreSQL (`UPDATE 70`).
2. **Match Details Scorecard Display (`MatchDetailsPage.tsx`):**
   - Updated the dismissal column so `is_out = false` with a `dismissalKind` displays `<dismissalKind> (not out)` (e.g. `retired hurt (not out)`) rather than just `not out`.
3. **Missing Dedicated Batting Analytics Module & Left Sidebar Tab:**
   - No `/api/batting/*` endpoints, no `Batting Analytics` left sidebar item, and no dedicated `/batting` page existed.

---

## 2. Files Created & Modified

### Backend
- **Created:** `backend/src/modules/batting/dto/query-batting.dto.ts` — Validated query DTOs (`QueryBattingDto`, `QueryBattingCompareDto`).
- **Created:** `backend/src/modules/batting/batting.utils.ts` — Shared pure helpers reusing `classifyPhase`, `computePercentage`, `computeStdDev` from `bowling.utils.ts`, plus `computeBattingAverage`, `computeBattingStrikeRate`, `computeBallsPerBoundary`, `formatHighestScore`, and `classifyFormatBucket` (separating `IPL`, `T20I`, `T20 (Domestic/Franchise)`, `ODI`, `Test`).
- **Created:** `backend/src/modules/batting/batting.service.ts` — Aggregated PostgreSQL/Prisma service with zero N+1 queries.
- **Created:** `backend/src/modules/batting/batting.controller.ts` — 14 REST endpoints under `/api/batting`.
- **Created:** `backend/src/modules/batting/batting.module.ts` — NestJS module exporting `BattingService`.
- **Modified:** `backend/src/app.module.ts` — Registered `BattingModule`.
- **Modified:** `backend/src/modules/ai-intelligence/ai-intelligence.module.ts` & `ai-intelligence.service.ts` — Connected `BattingService` (`batting_most_runs`, `batting_best_average`, `batting_best_strike_rate`, `batting_best_death`, `batting_recent_form`, `batting_top_venues`).

### Data Pipeline & Database
- **Modified:** `data-pipeline/scripts/import_cricsheet.py` — Fixed `is_out` handling for `retired hurt` and `retired not out`.
- **Database Correction:** Updated `70` rows in `batting_scorecards` in PostgreSQL (`is_out = false`).

### Frontend
- **Modified:** `frontend/src/App.tsx` — Added `'batting'` to `TabKey`, added `{ key: 'batting', label: 'Batting Analytics' }` to `NAV_ITEMS` directly after `Bowling Analytics`, and wired `<BattingPage onOpenMatch={openMatch} />`.
- **Created:** `frontend/src/pages/BattingPage.tsx` — Complete 6-tab Batting Analytics page (Overview & Leaderboard, Batter Profile, Rankings, Compare Batters, Phase Analytics, AI Batting Intelligence).
- **Modified:** `frontend/src/pages/MatchDetailsPage.tsx` — Updated dismissal display for `retired hurt` / `retired not out`.

---

## 3. Data Sources, Coverage & Licensing

| Source | Purpose | License | Commercial Allowed | Coverage in PostgreSQL |
|---|---|---|---|---|
| Cricsheet (`all_json.zip`) | Primary ball-by-ball historical source | ODC-By | Yes | `2,774` completed matches (`2025-12-17` to `2026-12-16`), `1,152,695` deliveries, `5,386` batters, `50,997` batting innings |
| TIGZIG Cricket Database | Reference/validation only (derived from Cricsheet) | Public SQL / Downloads | N/A | Not imported separately (prevents duplicate matches/deliveries) |
| Wikidata / Wikimedia Commons | Optional verified metadata/images only | CC0 / CC-BY-SA | Yes | Existing verified `image_url` on `players` only; missing images are never fabricated |

---

## 4. Batting Calculation Rules
- **Runs:** `SUM(runs_batter)` (excludes wides, byes, leg-byes, no-ball extras, and penalty runs).
- **Balls Faced:** `COUNT(*)` where `wide_runs = 0` (no-balls count as balls faced; wides do not).
- **Dismissals & Not Outs:** `is_out = true` excludes `retired hurt` and `retired not out` (which count as not out); `retired out` counts as out.
- **Batting Average:** `runs / dismissals` (`null` when `dismissals == 0`).
- **Strike Rate:** `(runs / balls_faced) * 100` (`null` when `balls_faced == 0`).
- **Boundaries:** `fours = COUNT(runs_batter == 4)`, `sixes = COUNT(runs_batter == 6)`, `boundaryRuns = fours * 4 + sixes * 6`, `boundaryPct = (boundaryRuns / runs) * 100`.
- **Milestones:** `30s` (`30–49`), `50s` (`50–99`), `100s` (`>= 100`), plus cumulative `30+`, `50+`, `100+`, `150+`, `200+`, and `ducks` (`runs == 0 AND is_out == true`).
- **Phase Definitions:** T20 (`1-6`, `7-15`, `16+`), ODI (`1-10`, `11-40`, `41+`), Test (`1-20`, `21-60`, `61+` labeled as configured analytical ranges).

---

## 5. APIs Implemented (`/api/batting`)

| Endpoint | Description |
|---|---|
| `GET /api/batting` | Filterable, paginated batting leaderboard (`search`, `format`, `competitionId`, `seasonId`, `startDate`, `endDate`, `teamId`, `opponentId`, `venueId`, `phase`, `minBalls`, `minInnings`, `sortBy`, `sortOrder`) |
| `GET /api/batting/overview` | Dataset totals, aggregate strike rate, top run scorers, highest qualified averages, highest qualified strike rates, recent 30+ performances |
| `GET /api/batting/top-performers` | Top batters by metric with qualification thresholds |
| `GET /api/batting/rankings` | 11 ranking categories with explicit qualification criteria & sample size |
| `GET /api/batting/compare` | Side-by-side comparison for 2–6 batters |
| `GET /api/batting/:playerId` | Full batter profile (identity, career basic/advanced/milestones, chasing vs batting first, formats/seasons/teams, recent innings) |
| `GET /api/batting/:playerId/statistics` | Detailed basic, advanced, milestone, and chasing splits |
| `GET /api/batting/:playerId/matches` | Match-by-match batting scorecards |
| `GET /api/batting/:playerId/innings` | Innings-by-innings batting scorecards |
| `GET /api/batting/:playerId/format-analysis` | Format-wise (separating Test, ODI, T20I, IPL, T20 Domestic), season, competition, and team splits |
| `GET /api/batting/:playerId/phase-analysis` | Format-specific Powerplay / Middle / Death analysis |
| `GET /api/batting/:playerId/opponents` | Opponent-wise batting aggregates |
| `GET /api/batting/:playerId/venues` | Venue-wise batting aggregates |
| `GET /api/batting/:playerId/recent-form` | Recent innings form summary and innings list |

### Example API Response (`GET /api/batting/overview`)
```json
{
  "totalBatters": 5386,
  "totalInnings": 5971,
  "totalMatches": 2774,
  "totalRuns": 970353,
  "totalBallsFaced": 1124872,
  "totalHundreds": 830,
  "totalFifties": 4391,
  "totalFours": 95682,
  "totalSixes": 25375,
  "averageStrikeRate": 86.26
}
```

---

## 6. Raw-Delivery Validation & Tests Executed
- **TypeScript Checks:**
  - `backend/`: `npx.cmd tsc --noEmit` → `0` errors.
  - `frontend/`: `npx.cmd tsc --noEmit` → `0` errors.
- **Raw Delivery Validation (`validate_batting.py`):**
  - **Batters tested:** `25` (including `retired hurt` / `retired not out` edge cases)
  - **Matches covered:** `815`
  - **Innings covered:** `1,145`
  - **Formats covered:** `ODI`, `T20`, `Test`
  - **Edge cases verified:** `149` not outs, `1,226` dismissals, `74` ducks, `277` fifties, `85` hundreds, `3,507` deliveries with extras
  - **Discrepancies vs raw `match_deliveries`:** **`0` mismatches** across `innings`, `runs`, `ballsFaced`, `fours`, `sixes`, `dismissals`, `notOuts`, `average`, and `strikeRate`.

---

## 7. Known Limitations
- Dataset covers imported Cricsheet matches (`2025-12-17` to `2026-12-16`, `2,774` matches), not complete all-time careers.
- Test match sessions are not in Cricsheet JSON; Test phase analytics use configured analytical over ranges (`1-20`, `21-60`, `61+`).
- Missing player images or batting hands are left blank/labeled unavailable rather than fabricated.
