# TASK 14 — Source Licence, Commercial Permission & Coverage Audit

**Generated:** 2026-12-21  
**Policy:** Respect Terms of Service, `robots.txt`, licensing, and attribution rules. Never bypass paywalls or access controls. Never count Cricsheet-derived copies as independent sources.

---

## 1. Source Registry & Commercial Classification

| Source | Official URL | Collection Method | Data Categories | Licence / Terms | Classification | Attribution Required | Coverage / Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Cricsheet** | https://cricsheet.org/ | Bulk ZIP / JSON recent 7d feed | Historical ball-by-ball, matches, players, scorecards, venues | ODC-By v1.0 | **FREE COMMERCIAL USE** | Yes (cite Cricsheet) | `23,627+` matches (2001–2026). **Primary authoritative source.** |
| **Wikidata SPARQL** | https://query.wikidata.org/ | SPARQL JSON API | Player metadata (DOB, country, role, bowling style) | CC0 1.0 Public Domain | **FREE COMMERCIAL USE** | Optional (good practice) | `303` players enriched; WDQS had upstream `429`/`503` limits. |
| **TheSportsDB Free v1** | https://www.thesportsdb.com/ | REST API v1 | Upcoming fixtures, logos, basic schedules | Free tier non-commercial | **FREE NON-COMMERCIAL ONLY** | Yes | `119+` fixtures; **do not use commercially without paid Patreon/commercial key.** |
| **Open-Meteo Free** | https://open-meteo.com/ | REST Forecast & Archive API | Weather (temp, humidity, wind, precip probability) | CC BY 4.0 non-commercial API | **FREE NON-COMMERCIAL ONLY** | Yes | `2,622` matches with weather; **requires paid plan for commercial use.** |
| **Google Gemini API** | https://ai.google.dev/ | REST `generateContent` (`x-goog-api-key`) | Reasoning, structured extraction from permitted inputs | Google AI Studio / Gemini API terms | **FREE TIER (quota-limited) / PAID** | Internal provenance | Active (`gemini-3-flash-preview`, `HTTP 200`). **Not an authoritative fact source.** |
| **Cricket News RSS Metadata** | Public RSS feeds | RSS XML parser | Headlines, URLs, publish timestamps, short summaries | Publisher copyright (metadata/link only) | **PERMISSION REQUIRED (full articles)** | Yes + link back | `31` RSS metadata items; never scrape full copyrighted articles. |
| **TIGZIG Cricket DB** | https://www.tigzig.com/downloads/ | Download / MCP | Historical match dataset | Derived from Cricsheet | **DERIVATIVE (NOT INDEPENDENT)** | Yes | **Must NOT be counted as an independent corroborating source.** |
| **Sportmonks Cricket** | https://www.sportmonks.com/cricket-api/ | Paid REST API | Live scores, fixtures, lineups, scorecards | Commercial licence | **PAID** | Per contract | Not configured (€29–€75+/mo). |
| **EntitySport** | https://www.entitysport.com/ | Paid REST API | Live ball-by-ball, squads, lineups, odds | Commercial licence | **PAID** | Per contract | Not configured ($150–$450/mo). |
| **Roanuz Cricket** | https://www.cricketapi.com/ | Paid REST API | Live scores, squads, ball-by-ball | Commercial licence | **PAID** | Per contract | Not configured (€80–€190+/mo). |
| **ESPNcricinfo / ICC** | https://www.espncricinfo.com/ | Web (blocked/WAF) | Live scores, pitch reports, player profiles | Proprietary / anti-bot | **RESTRICTED / NOT USABLE** | N/A | **Do not scrape or bypass WAF/robots restrictions.** |

---

## 2. Key Compliance & Verification Rules

1. **Single-source vs Independent corroboration:**
   - A single API call returning `HTTP 200` (e.g., Open-Meteo weather) is classified as **`SINGLE_SOURCE`**, NOT `INDEPENDENTLY_CORROBORATED`.
   - Two websites repeating the same RSS wire or Cricsheet JSON are **NOT** independent sources.
2. **Weather Timestamp Separation:**
   - Archive/reanalysis records lack original pre-match forecast issue times → marked `point_in_time_verified = false`.
   - Only pre-match `forecast` records with captured retrieval timestamps prior to match start are eligible for prospective experiments.
3. **Commercial Deployment Gate:**
   - Before any commercial launch, replace **TheSportsDB Free v1** and **Open-Meteo Free** with commercial-licensed plans or commercial-permitted alternatives.
