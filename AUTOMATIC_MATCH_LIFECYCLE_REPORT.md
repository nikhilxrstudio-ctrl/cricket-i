# AUTOMATIC MATCH LIFECYCLE REPORT (Task 14)

**Date:** 2026-12-18

## 1. Lifecycle State Machine (`matches.lifecycle_status`)
Implemented in `backend/prisma/schema.prisma` (`lifecycleStatus`, `finalizationStatus`, `finalizedAt`, `finalizationRetries`, `dataCompleteness`) and `data-pipeline/providers/cricketdata_client.py` (`map_lifecycle_status`):

- `SCHEDULED` -> `TOSS_COMPLETED` -> `LIVE` <-> `INNINGS_BREAK` -> `COMPLETED_PENDING_DETAILS` -> `FINAL_SCORECARD_PENDING` -> `FINALIZED`
- Terminal/Exceptional states: `ABANDONED`, `NO_RESULT`, `POSTPONED`, `CANCELLED`, `FINALIZATION_FAILED`

## 2. Database Backfill & Counts
Backfilled existing Cricsheet historical matches and verified via `GET /api/live-matches/finalization/status`:
- `FINALIZED`: `2,774`
- `SCHEDULED`: `15`

## 3. Idempotency & Duplicate Prevention
- `matches` enforces `@@unique([sourceId, externalMatchId])`.
- `match_innings` enforces `@@unique([matchId, inningsNumber])`.
- `batting_scorecards` & `bowling_scorecards` enforce `@@unique([inningsId, playerId])`.
- `provider_entity_maps` enforces `@@unique([sourceCode, entityType, externalId])`.
