# CRICKET PROVIDER RESEARCH & COMPARISON

**Date:** 2026-12-19

| Provider | Upcoming | Live | Scorecard | Ball-by-Ball | Free Quota / Access | Storage Allowed | Status |
|---|---|---|---|---|---|---|---|
| **Cricsheet (`all_json` & `recently_played_7_json`)** | No | No | Derived | Yes (full JSON) | Open download (`HTTP 200`) | Yes (ODC-BY 1.0) | **Active** (`23,621` matches) |
| **TheSportsDB (`v1/json/123`)** | Yes (`eventsday.php`) | Status only | No | No | Free public v1 API (`HTTP 200`) | Yes (cache/schedule) | **Active** (expanding to 30d + `-3..0d`) |
| **CricketData.org (CricAPI)** | Yes (`/v1/matches`) | Yes (`/v1/currentMatches`) | Yes (`/v1/match_scorecard`) | Plan-dependent | 100 hits/day free key | Per Terms | **Adapter ready** (key empty) |
| **OpenCricket API** | Paid Developer | Paid Developer | Paid Developer | Paid Developer | 1,000 req/mo Free Starter | Restricted | **Not active** |
| **Cricket Database API** | Paid | Paid | Paid | Paid | 50 req/day free | Per Terms | **Not active** |
| **CREX (`crex.com`)** | Web only | Web only | Web only | Web only | `robots.txt` disallows `/api/*`; personal non-commercial ToS | **No** (without Parthtech permission) | **Rejected per ToS** |
