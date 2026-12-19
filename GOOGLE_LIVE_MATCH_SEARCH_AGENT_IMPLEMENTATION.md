# GOOGLE LIVE MATCH SEARCH AGENT IMPLEMENTATION

- **Module:** `data-pipeline/live_agent/google_live_cricket_search_agent.py` (`GoogleLiveCricketSearchAgent` class + `run()`).
- **Scheduler Integration:** Registered in `data-pipeline/live/run_lifecycle_scheduler.py` (`CRON_GOOGLE_LIVE_SEARCH_SECONDS=60`).
- **State Artifact:** `data/reports/google_live_search_agent_state.json`, exposed via `GET /api/data-sources/live-agent` (`searchAgentState`) and rendered in `DataSourcesPage.tsx`.
