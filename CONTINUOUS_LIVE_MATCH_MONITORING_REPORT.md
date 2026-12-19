# CONTINUOUS LIVE MATCH MONITORING REPORT

- **Auto-Startup:** `LiveMatchesService.onModuleInit()` (`ensurePythonSchedulerRunning()`) automatically launches `run_lifecycle_scheduler.py` if `.scheduler.lock` is inactive (`DISABLE_PYTHON_SCHEDULER_AUTOSTART !== 'true'`).
- **Continuous Loops:** `ActiveLiveFastLoop` (`15s` thread) + `google_live_cricket_search_agent` (`60s`) + `cricket_live_intelligence_agent` (`120s`).
- **Observed Queue:** `monitoredQueueCount: 3`, `confirmedLiveCount: 1`, `errors: []`.
