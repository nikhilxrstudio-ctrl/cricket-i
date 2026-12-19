# GOOGLE MATCH DISCOVERY IMPLEMENTATION

- **Agent:** `data-pipeline/live_agent/google_live_cricket_search_agent.py` (`GoogleLiveCricketSearchAgent`).
- **Scope:** Discovers live & imminent matches across `ODI`, `T20`, `T20I`, `TEST`, `IPL`, `BBL`, `ILT20`, `WOMEN` (`monitoredQueueCount: 3` — `23644 South Africa vs England`, `2777 Sydney Thunder vs Sydney Sixers`, `2778 India vs Sri Lanka`).
- **Compliance:** Enforces `robots.txt` (`crex.live` and `static.cricinfo.com` blocked) and separates live score/match discovery from News Intelligence.
