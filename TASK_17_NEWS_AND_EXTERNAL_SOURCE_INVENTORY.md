# TASK 17 — NEWS & EXTERNAL SOURCE INVENTORY, TEST RESULTS & LICENSING

**Date:** 2026-12-19

| Source | Category | Access | Free/Paid | API Limits | Historical Coverage | Pub Timestamps | Commercial Use | Tested Result | Decision |
|---|---|---|---|---|---|---|---|---|---|
| **BBC Sport Cricket RSS** | News | Public RSS XML | Free (no key) | Standard RSS polling | Current/recent (~30 items) | Yes (`pubDate`) | Headlines/links/summaries only | `HTTP 200` (30 items stored) | **Integrated** |
| **The Guardian Open Platform** | News | REST API | Limited free key | Developer key quota | Multi-year archive | Yes | Non-commercial free tier | `HTTP 401` without key | **Optional (if key added)** |
| **GNews / NewsAPI** | News | REST API | Limited free key | 100 req/day | Limited on free tier | Yes | Restricted on free tier | Keys not configured | **Optional** |
| **Cricbuzz / ESPNcricinfo / ICC / BCCI** | Web | Scraping | N/A | Prohibited | N/A | N/A | Prohibited | Not scraped | **Rejected (ToS)** |
| **Cricsheet** | Cricket | JSON Download | Free | Download-based | `2001–2026` (`23,621` matches) | Match dates | Allowed (ODC-BY 1.0) | Integrated | **Active** |
| **Open-Meteo + NASA POWER** | Weather | REST API | Free | Fair-use | `1940–present` | Yes | NASA Public Domain; OM non-comm | Integrated (`2,622` DB rows) | **Active** |
| **Wikidata + Wikimedia** | Player/Media | SPARQL / API | Free | Fair-use | Biographical | N/A | CC0 / CC BY-SA | `HTTP 200` verified | **Active** |

**Historical News Limitation:** No free, legally permitted historical pre-match news archive with verified pre-match timestamps is available for `2001–2025` matches. Therefore, historical news is **honestly marked unavailable** for historical model training (preventing future-news leakage), and live 5-day news intelligence is used as a verified research & explanation layer for upcoming fixtures.
