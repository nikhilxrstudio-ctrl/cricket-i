# LIVE MATCH INTELLIGENCE AGENT ARCHITECTURE

`CricketLiveIntelligenceAgent` (`data-pipeline/live_agent/`) operates inside the existing Python + PostgreSQL + NestJS + React stack:

1. **Match Start-Time Monitor (`match_start_monitor.py`)**: Queries `matches` in `[-10d, +14d]` and classifies each into adaptive monitoring tiers (`ACTIVE_LIVE`, `FINALIZATION_PENDING`, `STALE_PAST_START`, `START_WINDOW_ACTIVE`, `PRE_MATCH_IMMINENT`, `PRE_MATCH_APPROACHING`, `PRE_MATCH_FAR`).
2. **Permitted Google/Web Source Discovery (`google_search_research.py`)**: Queries Google News RSS (`https://news.google.com/rss/search`) and evaluates `robots.txt` compliance (`RESTRICTED_DOMAINS` blocks `crex.live` and `static.cricinfo.com`). Persists discovered domains to `data/reports/discovered_sources_registry.json`.
3. **Multi-Source Fallback Manager (`provider_fallback_manager.py`)**: Priority order: (1) Cricsheet 7d JSON, (2) CricketData.org (if `CRICKETDATA_API_KEY` set), (3) TheSportsDB (`lookupevent.php`), (4) Corroborated Google News RSS headlines.
4. **Validation & Idempotent Persistence (`live_data_validator.py`)**: Enforces `SCHEDULED -> LIVE -> COMPLETED_PENDING_DETAILS -> FINALIZING -> FINALIZED` without overwriting `FINALIZED` records.
5. **Orchestrator (`cricket_live_intelligence_agent.py`)**: Logs runs to `python_job_runs`, writes `data/reports/live_agent_state.json`, and is scheduled every 120s in `data-pipeline/live/run_lifecycle_scheduler.py`.
