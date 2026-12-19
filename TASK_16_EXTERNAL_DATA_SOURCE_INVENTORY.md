# TASK 16 — EXTERNAL DATA SOURCE INVENTORY & LICENCE REPORT

**Date:** 2026-12-18

| Source | Category | Access | Cost | Registration | Limits | Licence | Commercial Use | Coverage | Data Quality | Decision |
|---|---|---|---|---|---|---|---|---|---|---|
| **Cricsheet** | Historical | Download JSON | Free | Not required | Download-based | ODC-BY 1.0 | Allowed w/ attribution | `2001–2026` (`23,621` matches) | High (ball-by-ball) | **Integrated** |
| **BBC Sport Cricket RSS** | News | Public RSS XML | Free | Not required | Standard RSS polling | BBC RSS Terms (headlines/links/summaries only) | Metadata/links only (no full-article scraping) | Live cricket headlines | Verified (`HTTP 200`, 23,932B) | **Integrate (Headlines/Links)** |
| **The Guardian Open Platform** | News | REST API | Limited free | Required | Developer key limits | Guardian Open Platform Terms | Non-commercial free key | Multi-year archive | `401` without key | **Optional (if key added)** |
| **GNews / NewsAPI** | News | REST API | Limited free | Required | 100 req/day | Provider Terms | Restricted on free tier | Recent news | Key not configured | **Optional** |
| **Open-Meteo** | Weather | REST API | Free (non-comm.) | Not required | Fair-use rate limit | CC BY 4.0 | Non-commercial free | `1940–present` + forecast | `2,622` DB rows | **Integrated** |
| **NASA POWER** | Weather | REST API | Free | Not required | Fair-use | Public Domain | Allowed | `1981–present` | Verified (`HTTP 200`) | **Integrated fallback** |
| **CricketData.org** | Live/Fixtures | REST API | Limited free | Required | `100` hits/day | Provider Terms | Subject to terms | Current/recent | Adapter ready (key empty) | **Optional (when key set)** |
| **TIGZIG / GitHub Cricsheet** | Historical | SQL/CSV | Free | Not required | Fair-use | ODC-BY 1.0 | Derived from Cricsheet | Mirrors Cricsheet | Would duplicate Cricsheet | **Reject duplicate import** |
| **Cricbuzz / ESPNcricinfo** | Web | Scraping | N/A | N/A | Prohibited | Copyright / ToS | Prohibited | N/A | N/A | **Rejected (ToS)** |
