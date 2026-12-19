# LIVE MATCH AGENT END-TO-END AUDIT

**Date:** 2026-12-19  
**Pipeline:** `External Sources -> CricketLiveIntelligenceAgent -> PostgreSQL -> NestJS -> React Dashboard`

1. **Scheduler & Agent:** `data-pipeline/live/run_lifecycle_scheduler.py` orchestrates `cricket_live_intelligence_agent.py` (120s), `discover_upcoming_matches.py` (1800s), `sync_recent_cricsheet.py` (3600s), and `reconcile_completed_matches.py` (86400s).
2. **Backend APIs:** `AnalyticsService.getDashboardOverview()`, `LiveMatchesService.getLiveMatches()`, `UpcomingFixturesService`, and `ProvidersService.getCapabilitiesSummary()` (optimized from `>15s` timeout to `34.8ms`).
3. **Frontend Screens:** `OverviewPage.tsx` (`Live Now` + `Upcoming Matches`, 60s auto-refresh), `LiveMatchCentrePage.tsx`, `MatchDetailsPage.tsx`, `DataSourcesPage.tsx`.
