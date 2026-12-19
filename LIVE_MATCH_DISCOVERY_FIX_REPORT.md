# LIVE MATCH DISCOVERY FIX REPORT (Task 14)

**Date:** 2026-12-18

## 1. Root Cause Diagnosis (Phase 1)
1. **Unconfigured Provider Keys:** In `backend/.env`, `CRICKETDATA_API_KEY`, `OPENCRICKET_API_KEY`, `SPORTSTATS_API_KEY`, `SPORTMONKS_API_TOKEN`, and `CDB_API_KEY` are `EMPTY` (copied from `.env.example`), so provider calls return `UNCONFIGURED`.
2. **Viewer-Dependent Polling Only:** `LiveMatchesService.onModuleInit()` only polled when `hasRecentViewer` was true, meaning no background discovery ran when no user was on `/live`.
3. **No Completed-Match Scorecard Fetching:** `CricketDataProvider` filtered out `matchEnded` matches and never called `/v1/match_scorecard`, leaving finished matches without final scorecards.

## 2. What Was Fixed
- Built `data-pipeline/live/discover_live_matches.py` + `data-pipeline/common/match_mapper.py` to discover all provider-returned live matches without restricting to pre-seeded DB rows, matching by `(source_id, external_match_id)` first and strict `(format, teams, ±1 day)` second, flagging uncertain matches with `pending_review = true`.
- Built `data-pipeline/live/sync_final_scorecards.py`, `detect_completed_matches.py`, `retry_pending_finalizations.py`, and `reconcile_completed_matches.py`.
- Connected NestJS endpoints (`GET /api/live-matches/discovery/status`, `POST /api/live-matches/discovery/run`, etc.) and `DataSourcesPage.tsx` (`/sources`).

## 3. Verification Status
- **Verified with Test Fixtures & Local DB:** `python data-pipeline/live/test_lifecycle_e2e.py` (`3/3` passed), `POST /api/live-matches/discovery/run` (`201`, logged `discover_live_matches` in `python_job_runs`), and `/sources` browser check (`0` console/HTTP errors).
- **Pending Live Provider Key:** Real-time live match discovery against CricketData.org awaits a valid `CRICKETDATA_API_KEY` in `backend/.env`.
