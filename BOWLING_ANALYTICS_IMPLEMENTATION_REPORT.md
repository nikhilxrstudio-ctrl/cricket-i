# Bowling Analytics Implementation Report

## 1. Phase 1 Audit Findings

### What Already Existed
- `backend/src/modules/analytics/analytics.controller.ts` & `analytics.service.ts`: Only a single basic endpoint `GET /api/analytics/bowling?bowlerId=&format=` existed, returning basic scorecard totals and 15 recent spells.
- `backend/src/modules/players/players.service.ts`: Computed player-level bowling aggregates (`legalBalls`, `overs`, `maidens`, `runsConceded`, `wickets`, `wides`, `noballs`, `dotBallPct`, `bestBowling`, `fourWicketHauls`, `fiveWicketHauls`) from `bowling_scorecards`.
- `frontend/src/pages/BowlingPage.tsx`: Contained a single-bowler selector, 8 stat cards, 1 bar chart, and a recent spells table.
- `frontend/src/pages/MatchDetailsPage.tsx`: Rendered the Bowling Scorecard table inside Match Details (`Overs`, `Maidens`, `Runs`, `Wickets`, `Economy`, `Wides`, `No-balls`).
- `backend/src/modules/ai-intelligence/ai-intelligence.service.ts`: Handled `best_death_economy`, player comparisons, and general top-bowler overview.

### Bugs & Gaps Found During Audit
1. **Maiden over bug in incomplete overs (`data-pipeline/scripts/import_cricsheet.py`):** Line 465 counted `maidens` as any over with `over_runs == 0` without checking `legal_balls >= balls_per_over`. In PostgreSQL, **721** incomplete zero-run overs were incorrectly counted as maidens.
   - **Fix:** Updated `import_cricsheet.py` to require `over_legal_balls[ov] >= parsed.balls_per_over` and ran a verified SQL update across `bowling_scorecards` (`UPDATE 721`).
2. **Hardcoded 6-ball overs in `analytics.service.ts` & `players.service.ts`:** Our dataset includes **67** T20 matches with `balls_per_over = 5`. The new `BowlingService` uses `m.balls_per_over` in all SQL and TypeScript over/economy calculations.
3. **Missing dedicated Bowling APIs & UI screens:** No `/api/bowling/*` endpoints existed for overview, filterable leaderboard, multi-category rankings with qualification thresholds, multi-bowler comparison, phase analytics (T20/ODI/Test), opponent-wise, venue-wise, format/season/competition breakdowns, or batter matchups.
4. **Over-by-Over Page bug (`OverAnalysisPage.tsx`):** Was fetching `/matches` instead of `/matches/past`, causing scheduled upcoming matches (e.g. `2789`) to be auto-selected and return 404. Fixed to fetch `/matches/past` with `innings.length > 0`.

---

## 2. Files Created & Modified

### Backend
- **Created:** `backend/src/modules/bowling/dto/query-bowling.dto.ts` — Validated query DTOs (`QueryBowlingDto`, `QueryBowlingCompareDto`).
- **Created:** `backend/src/modules/bowling/bowling.utils.ts` — Shared pure helpers for dismissal classification (`NON_BOWLER_WICKET_KINDS`), `balls_per_over`-aware over formatting, `O - M - R - W` bowling figures, economy/average/strike rate (null on zero denominator), standard deviation, and format-aware phase classification (`T20`, `ODI`, `Test` configured ranges).
- **Created:** `backend/src/modules/bowling/bowling.service.ts` — Aggregated PostgreSQL/Prisma service with zero N+1 queries.
- **Created:** `backend/src/modules/bowling/bowling.controller.ts` — 15 REST endpoints under `/api/bowling`.
- **Created:** `backend/src/modules/bowling/bowling.module.ts` — NestJS module exporting `BowlingService`.
- **Modified:** `backend/src/app.module.ts` — Registered `BowlingModule`.
- **Modified:** `backend/src/modules/ai-intelligence/ai-intelligence.module.ts` & `ai-intelligence.service.ts` — Connected `BowlingService` for AI Bowling Intelligence (`bowling_top_wickets`, `bowling_best_economy`, `bowling_best_powerplay_economy`, `bowling_best_middle_economy`, `bowling_recent_form`, `bowling_opponent_record`, and updated `best_death_economy` non-bowler dismissal list).

### Data Pipeline & Database
- **Modified:** `data-pipeline/scripts/import_cricsheet.py` — Fixed maiden over calculation to require `legal_balls >= balls_per_over`.
- **Database Correction:** Updated `721` rows in `bowling_scorecards` in PostgreSQL to remove incomplete zero-run overs from `maidens`.

### Frontend
- **Modified:** `frontend/src/pages/BowlingPage.tsx` — Rebuilt into 6 sub-tabs: Overview & Leaderboard, Bowler Profile, Rankings, Compare Bowlers, Phase Analytics, and AI Bowling Intelligence.
- **Modified:** `frontend/src/pages/MatchDetailsPage.tsx` — Added `Figures (O-M-R-W)` and `Dots` columns to the Bowling Scorecard table.
- **Modified:** `frontend/src/pages/OverAnalysisPage.tsx` — Fixed match dropdown to load `/matches/past` with innings.
- **Modified:** `frontend/src/App.tsx` — Connected `onOpenMatch` and `onOpenPvp` callbacks to `BowlingPage`.

---

## 3. Data Sources, Coverage & Licensing

| Source | Purpose | License | Commercial Allowed | Coverage in PostgreSQL |
|---|---|---|---|---|
| Cricsheet (`all_json.zip`) | Primary ball-by-ball historical source | ODC-By | Yes | `2,774` completed matches (`2025-12-17` to `2026-12-16`), `1,152,695` deliveries, `3,868` bowlers, `5,971` bowling innings |
| TheSportsDB Free Public v1 API | Upcoming fixture schedule (`POST /api/matches/upcoming/sync`) | TheSportsDB Free Public v1 API | No | `14` upcoming scheduled fixtures |
| TIGZIG Cricket Database | Reference/validation only (derived from Cricsheet) | Public SQL / Downloads | N/A | Not imported separately (prevents duplicate matches/deliveries) |

### Format & Gender Breakdown (Completed Matches)
- `T20` male (`6` balls/over): `1,359` matches; `T20` female (`6` balls/over): `631` matches
- `T20` male (`5` balls/over): `34` matches; `T20` female (`5` balls/over): `33` matches
- `ODI` male (`6` balls/over): `322` matches; `ODI` female (`6` balls/over): `126` matches
- `Test` male (`6` balls/over): `266` matches; `Test` female (`6` balls/over): `3` matches

---

## 4. Bowling Calculation Rules
- **Legal Balls:** `is_legal_delivery = true` (excludes wides and no-balls).
- **Overs:** Derived from `legal_balls` and `matches.balls_per_over` (supports both 6-ball and 5-ball formats).
- **Runs Conceded:** `runs_batter + wide_runs + noball_runs` (excludes byes, leg-byes, and penalty runs).
- **Credited Wickets:** `is_wicket = true AND player_out_id IS NOT NULL` and `LOWER(wicket_kind)` not in `{'run out', 'retired hurt', 'retired out', 'retired not out', 'obstructing the field', 'handled the ball', 'timed out'}`.
- **Maidens:** Overs with `bowler_runs == 0` AND `legal_balls >= balls_per_over`.
- **Null Handling:** `average` and `strikeRate` return `null` when `wickets == 0`; `economy` returns `null` when `legalBalls == 0`.
- **Phase Definitions:**
  - **T20 / IT20:** Powerplay (overs 1–6), Middle (7–15), Death (16+).
  - **ODI:** Powerplay (1–10), Middle (11–40), Death (41+).
  - **Test / MDM:** Configured analytical over ranges (1–20, 21–60, 61+), explicitly labeled as configured ranges rather than official Test sessions.

---

## 5. APIs Implemented (`/api/bowling`)

| Endpoint | Description |
|---|---|
| `GET /api/bowling` | Filterable, paginated bowling leaderboard (`search`, `format`, `competitionId`, `seasonId`, `startDate`, `endDate`, `teamId`, `opponentId`, `venueId`, `phase`, `minBalls`, `minInnings`, `sortBy`, `sortOrder`) |
| `GET /api/bowling/overview` | Dataset totals, top wicket-takers, best economy (qualified), best figures (`O-M-R-W`), best phase performers |
| `GET /api/bowling/top-performers` | Top bowlers by metric with qualification thresholds |
| `GET /api/bowling/rankings` | 9 ranking categories with sample-size qualification criteria |
| `GET /api/bowling/compare` | Side-by-side comparison for 2–6 bowlers (`playerIds`, `format`) |
| `GET /api/bowling/:playerId` | Full bowler profile summary (identity, career basic/advanced, formats, seasons, competitions, recent matches) |
| `GET /api/bowling/:playerId/statistics` | Detailed basic and advanced delivery-derived statistics |
| `GET /api/bowling/:playerId/matches` | Match-by-match bowling scorecards with `O - M - R - W` figures |
| `GET /api/bowling/:playerId/innings` | Innings-by-innings bowling scorecards |
| `GET /api/bowling/:playerId/overs` | Over-by-over & ball-by-ball breakdown |
| `GET /api/bowling/:playerId/phase-analysis` | Format-specific Powerplay / Middle / Death analysis |
| `GET /api/bowling/:playerId/opponents` | Opponent-wise bowling aggregates |
| `GET /api/bowling/:playerId/venues` | Venue-wise bowling aggregates |
| `GET /api/bowling/:playerId/formats` | Format-wise, season-wise, and competition-wise splits |
| `GET /api/bowling/:playerId/matchups` | Batter matchups following PvP delivery rules |

### Example API Response (`GET /api/bowling/overview`)
```json
{
  "totalBowlers": 3868,
  "totalInnings": 5971,
  "totalMatches": 2774,
  "legalBalls": 1119099,
  "totalOvers": 186941.7,
  "oversDisplay": "186516.3",
  "runsConceded": 1010608,
  "totalWickets": 38766,
  "totalMaidens": 15373,
  "averageEconomy": 5.41
}
```

---

## 6. Raw-Data Validation & Tests Executed

- **TypeScript Checks:**
  - `backend/`: `npx.cmd tsc --noEmit` → `0` errors.
  - `frontend/`: `npx.cmd tsc --noEmit` → `0` errors.
- **Raw Delivery Validation (`validate_bowling.py`):**
  - **Bowlers tested:** `25`
  - **Matches covered:** `610`
  - **Innings covered:** `873`
  - **Formats covered:** `ODI`, `T20`, `Test`
  - **Edge cases verified:** `707` innings with extras, `273` innings with 0 wickets, `130` innings with incomplete overs, `382` Test innings
  - **Discrepancies vs raw `match_deliveries`:** **`0` mismatches** across `legalBalls`, `runsConceded`, `wickets`, `maidens`, `wides`, `noballs`, `economy`, `average`, and `strikeRate`.

---

## 7. Known Limitations
- Dataset covers imported Cricsheet matches (`2025-12-17` to `2026-12-16`, `2,774` matches), not complete all-time international/domestic careers.
- Test match sessions are not present in Cricsheet JSON; Test phase analytics use configured analytical over ranges (`1-20`, `21-60`, `61+`) and are labeled accordingly.
- Delivery-level biomechanical attributes (bowling speeds, swing, seam, yorkers, slower balls) are not present in Cricsheet and are not invented.
