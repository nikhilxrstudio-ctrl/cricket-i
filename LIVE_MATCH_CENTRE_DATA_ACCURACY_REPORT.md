# LIVE MATCH CENTRE DATA ACCURACY REPORT (Task 13)

**Date:** 2026-12-18

---

## 1. Automated Edge-Case Verification (`node --test`)

Executed `node --test src/modules/live-matches/live-cricket.utils.test.mjs` against compiled `dist/modules/live-matches/live-cricket.utils.js`:
- **Total Tests:** `8`
- **Passed:** `8` (`0` failed, `0` skipped)

Verified edge cases:
1. Cricket over notation (`17.3` -> `105` legal balls, `19.5` -> `119`, `formatLegalBallsToOvers(105, 6)` -> `"17.3"`).
2. Current Run Rate (`156` runs / `105` balls -> `8.91`; `0` legal balls -> `null`).
3. Required Run Rate (`180` target, `156` runs, `105` balls, `20` overs -> `24` needed off `15` balls, `RRR 9.6`).
4. Target reached (`RRR = 0`) and `0` balls remaining (`RRR = null`).
5. Freshness tiers (`FRESH`, `DELAYED`, `STALE`, `UNAVAILABLE`).
6. Partnerships & Fall of Wickets with wides excluded from `legalBalls`.
7. Format-aware Powerplay / Middle / Death phase splits (T20 & ODI) + dot % / boundary %.
8. Gated live win probability: suppressed when `isLive: false`, active only during live 2nd-innings chase with valid target & overs limit.

---

## 2. Real PostgreSQL API Verification (Match `1949` — India Women vs South Africa Women ODI)

Verified against live NestJS backend (`http://localhost:3001/api`):
- `GET /api/live-matches/1949/innings`: `286/10` (`48.2` ov, CRR `5.92`) and `206/10` (`44.5` ov, CRR `4.59`).
- `GET /api/live-matches/1949/partnerships`: Computed 10 partnerships and 10 Fall of Wickets records directly from `MatchDelivery` (`0.1`, `11.5`, `14.1`, ..., `48.2`).
- `GET /api/live-matches/1949/analytics`: ODI Powerplay (`10.0` ov, `48/1`, RR `4.8`), Middle (`30.0` ov, `142/7`, RR `4.73`), Death (`4.5` ov, `16/2`, RR `3.31`), `dotBallPct: 61.7`, `boundaryPct: 56.3`, plus evidence-based insights.
- `GET /api/live-matches/1949/prediction`: Returned `liveWinProbability.available: false` (`Suppressed — Match Not Live`) alongside `preMatchBaseline` (`48.5%` vs `51.5%`, `Moderate`).

---

## 3. Data Integrity & Honesty Guarantees

- **Zero Mock Live Data:** No fake live scores, synthetic balls, or hardcoded player names are returned in production endpoints or UI.
- **No Secret Leakage:** API keys are read only server-side via `ConfigService` and never returned in diagnostics, logs, or UI payloads.
- **Typechecks:** `npx.cmd tsc --noEmit` exited with code `0` in both `backend/` and `frontend/`.
