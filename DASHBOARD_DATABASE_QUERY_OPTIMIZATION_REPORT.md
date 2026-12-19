# DASHBOARD DATABASE, INDEX & CACHE OPTIMIZATION REPORT

**Date:** 2026-12-18

## 1. Indexes Added (`backend/prisma/schema.prisma`)
- `MatchInnings`: `@@index([totalRuns])` (for `highestTeamScores` `ORDER BY total_runs DESC LIMIT 5`)
- `BattingScorecard`: `@@index([runs])` (for `highestIndividualScores` `ORDER BY runs DESC LIMIT 5`)
- Added `DashboardSummarySnapshot` (`dashboard_summary_snapshots`) for precomputed heavy 2001–2026 aggregates (`totals.deliveries`, `topRunScorers`, `topWicketTakers`, `topVenuesByMatches`, `highestScoringVenuesByFormat`, `pvpHighlights`).

## 2. Summary Refresh & Freshness
- `data-pipeline/scripts/refresh_dashboard_summary.py` computes a single-pass PvP CTE + batting/bowling/venue summaries in `dashboard_summary_snapshots` and is hooked into `import_cricsheet.py`.
- `AnalyticsService.getDashboardOverview()` checks `snapshot.totalMatches === totalMatches`; if stale after a new import, it triggers a non-blocking background refresh (`refreshOverviewHeavySnapshot()`) while returning in `< 120ms`.
- `POST /api/dashboard/overview/refresh` allows manual reconciliation.

## 3. Pagination Verified Across Large Lists
- `/api/matches` (`page`, `limit`, `meta: { total, page, limit, totalPages }`)
- `/api/matches/:id/deliveries` (`page`, `limit`, `meta`)
- `/api/players`, `/api/teams`, `/api/batting`, `/api/bowling`, `/api/live-matches/:id/deliveries` (all server-paginated).
- Overview summary cards continue to display 100% accurate full-database totals (`23,636` matches, `11,882,699` deliveries).
