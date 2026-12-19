# LIVE MATCH CENTRE AUDIT REPORT (Task 13 — Phase 1)

**Generated:** 2026-12-18  
**Project:** Cricket Intelligence & Analytics Platform  
**Scope:** Complete read-only audit of existing Live Match Centre backend, database schema, provider adapters, polling, and frontend UI.

---

## 1. Executive Summary

The platform already has a solid **Live Match Centre foundation** (`LiveMatchesModule`, `ProvidersModule`, `LiveFixtureState`, `ProviderEntityMap`, `LiveMatchCentrePage.tsx`), with quota-aware demand-driven polling and SSE streaming. However, **live scores are currently unavailable** in the local environment because **no live cricket data provider API key is configured** (`CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `SPORTSTATS_API_KEY`, `SPORTMONKS_API_TOKEN`, and `CDB_API_KEY` are all empty strings `""` in `backend/.env`), and several Task 13 capabilities (persistent sync logging, match-state snapshots, partnerships, live analytics/insights, live win-probability gating, provider health/usage endpoints, and the 10-section UI) are incomplete or missing.

---

## 2. Environment & Provider Configuration Audit

| Configuration Key | Presence in `backend/.env` | Runtime Status (`/api/live-matches/diagnostics` & `/api/providers/capabilities`) |
|---|---|---|
| `CRICKET_DATA_PROVIDER` | Present (`cricketdata`) | Active provider selector resolves to `cricketdata` |
| `CRICKETDATA_API_KEY` | Key present, value empty (`""`) | `configured: false`, `authStatus: "NOT_CONFIGURED"` |
| `OPENCRICKET_API_KEY` | Key present, value empty (`""`) | `configured: false` |
| `SPORTSTATS_API_KEY` | Key present, value empty (`""`) | `configured: false`, `authStatus: "NOT_CONFIGURED"` |
| `SPORTMONKS_API_TOKEN` | Key present, value empty (`""`) | `configured: false`, `authStatus: "NOT_CONFIGURED"` |
| `CDB_API_KEY` | Key present, value empty (`""`) | Not wired into active `LiveMatchesService` |
| `LIVE_POLL_INTERVAL_SECONDS` | Present (`30`) | Used for frontend polling & backend config |
| `LIVE_STALE_AFTER_SECONDS` | Present (`120`) | Used to compute `isStale` |

**Exact Reason Live Data Is Not Currently Available:**
`backend/.env` was initialized from `backend/.env.example` with empty API key values. Calling `GET /api/live-matches/diagnostics` returns `isSyncing: false`, `lastSuccessfulUpdateAt: null`, `recentSyncs: []`, and `CRICKETDATA_API_KEY is not configured in backend/.env`.

---

## 3. Existing Backend Implementation

### 3.1 Existing Controllers & Endpoints (`backend/src/modules/live-matches/live-matches.controller.ts`)
- `GET /api/live-matches` — Returns active provider status, available providers, poll/stale config, and `isLive: true` matches with CRR, RRR, and `isStale`.
- `GET /api/live-matches/diagnostics` — Returns active provider status, `isSyncing`, `lastSuccessfulUpdateAt`, and in-memory `recentSyncs`.
- `SSE /api/live-matches/stream` — Server-Sent Events stream (`liveUpdates$`) tracking `activeSseClients`.
- `POST /api/live-matches/sync` — Triggers `syncFromProvider()` with cooldown protection (`minSyncCooldownSeconds`) and in-flight deduplication (`inFlightSync`).
- `GET /api/live-matches/:id` — Returns full match detail, innings, `liveState`, CRR, and RRR.
- `GET /api/live-matches/:id/scorecard` — Returns batting & bowling scorecards from PostgreSQL.
- `GET /api/live-matches/:id/overs` — Returns over-by-over summaries from `MatchDelivery`.
- `GET /api/live-matches/:id/deliveries` — Returns paginated ball-by-ball deliveries from `MatchDelivery`.

### 3.2 Existing Providers (`backend/src/modules/live-matches/providers/`)
- `CricketDataProvider` (`cricketdata.provider.ts`): Calls `https://api.cricapi.com/v1/currentMatches`, tracks `lastRemainingRequests` & `hitsLimit: 100`, maps `AUTH_FAILED` / `RATE_LIMITED` / `HTTP_ERROR` / `NETWORK_ERROR`, and declares `capabilities: { liveScores: true, scorecards: false, ballByBall: false }` on `/currentMatches`.
- `SportStatsProvider`: Normalized adapter for `SPORTSTATS_API_KEY`.
- `SportmonksAdapter`: Commercial adapter for `SPORTMONKS_API_TOKEN`.
- `ProvidersModule` (`/api/providers/capabilities`): Exposes metadata for `cricsheet`, `open-meteo`, `thesportsdb`, `opencricket`, `cricketdata`, `sportstats`, `sportmonks`.

### 3.3 Existing Database Schema (`backend/prisma/schema.prisma`)
- `Match` (`isLive`, `currentInningsNumber`, `targetRuns`, `oversLimit`, `ballsPerOver`, `providerUpdatedAt`, `status`, `matchState`, `sourceId`, `externalMatchId`)
- `MatchInnings` (`inningsNumber`, `totalRuns`, `totalWickets`, `totalOvers`, `legalBalls`, `extrasTotal`, `wides`, `noballs`, `byes`, `legbyes`, `penaltyRuns`)
- `MatchDelivery` (Cricsheet & live ball-by-ball deliveries)
- `BattingScorecard` & `BowlingScorecard`
- `LiveFixtureState` (`matchId`, `sourceCode`, `strikerId`, `nonStrikerId`, `activeBowlerId`, `staleAfterSeconds`, `lastSuccessfulSyncAt`, `lastAttemptedSyncAt`, `lastError`, `rawProviderPayload`, `updatedAt`)
- `ProviderEntityMap` (`sourceCode`, `entityType`, `externalId`, `internalId`)

---

## 4. Gaps & Incomplete Functionality Identified

1. **No Persistent Sync Logs or Snapshots:** `recentSyncs` is stored only in memory (`LiveMatchesService`), so sync history, quota usage, and HTTP error logs are lost on server restart. No `LiveMatchSyncLog` or `LiveMatchSnapshot` tables exist yet.
2. **Missing Task 13 Endpoints:**
   - `GET /api/live-matches/active` (grouped Live / Innings Break / Upcoming / Completed)
   - `GET /api/live-matches/:matchId/innings`
   - `GET /api/live-matches/:matchId/partnerships`
   - `GET /api/live-matches/:matchId/analytics` (phase breakdown, boundary %, dot %, recent overs, insights)
   - `GET /api/live-matches/:matchId/prediction` (gated live win probability + pre-match baseline)
   - `GET /api/live-matches/providers`, `GET /api/live-matches/providers/usage`, `GET /api/live-matches/providers/health`
   - `POST /api/live-matches/:matchId/refresh`, `POST /api/live-matches/providers/test`
3. **Freshness Classification & Conflict Tracking:** Only a boolean `isStale` exists; no `FRESH` / `DELAYED` / `STALE` / `UNAVAILABLE` tiering or source-conflict logging.
4. **Match Identity Mapping:** Needs stronger multi-field matching (provider ID + format + teams + date/venue) with a pending-review flag when ambiguous rather than merging wrong matches.
5. **Frontend `LiveMatchCentrePage.tsx`:** Currently shows only `isLive` matches and basic provider status; lacks Live / Innings Break / Upcoming / Recent Completed grouping, 10-section live match detail tabs (Summary, Commentary/Balls, Batting, Bowling, Overs, Partnerships, Analytics, Insights, Win Prob, Provider Health), and Admin provider test/refresh controls.

---

## 5. Recommended Implementation Plan

1. Reuse `LiveMatchesModule`, `LiveFixtureState`, `ProviderEntityMap`, `Match`, `MatchInnings`, `MatchDelivery`, `BattingScorecard`, and `BowlingScorecard` without duplicating modules.
2. Add `LiveMatchSyncLog` and `LiveMatchSnapshot` models (plus freshness/conflict metadata) to `backend/prisma/schema.prisma`.
3. Implement missing endpoints in `LiveMatchesController` (placed above `:id` so static paths are never shadowed by `ParseIntPipe`).
4. Implement strict cricket math (legal overs `17.3` = `17*6 + 3`, RRR, partnerships, FOW, phase splits, honest gated live win-probability).
5. Upgrade `LiveMatchCentrePage.tsx` to expose all 10 sections cleanly, with honest unconfigured/unavailable states when no live key or live match exists.
6. Verify with automated edge-case unit tests (isolated fixtures) and live browser inspection.
