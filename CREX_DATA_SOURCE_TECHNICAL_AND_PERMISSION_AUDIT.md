# CREX DATA SOURCE TECHNICAL & PERMISSION AUDIT

**Audit Date:** 2026-12-19  
**Target:** `https://crex.com/`

## 1. Technical & Legal Findings (Observed Directly)
1. **`https://crex.com/robots.txt` (`HTTP 200`, `507` bytes):**
   - Explicitly declares **`Disallow : /api/*`** and `Disallow: /fixtures/series/series-details/`.
2. **`https://crex.com/terms-and-conditions` (`HTTP 200`, `124,318` bytes):**
   - Grants users a limited right *"solely for personal, non-commercial purposes."*
   - Explicitly prohibits copying, distributing, republishing, transmitting, or creating derivative works from Materials without *"prior written permission of Parthtech."*
   - Prohibits scraping/extracting data and using automated bots/scripts.

## 2. Integration Decision & Answers
- **Official Public API:** None documented.
- **Automated Collection / Database Storage Permitted?** **No** under public Terms of Use and `robots.txt` (`Disallow : /api/*`).
- **Action Taken:** CREX is **not scraped** and its disallowed `/api/*` endpoints are **not called**. To obtain equivalent league-wise upcoming/live/completed coverage legally, we expand:
  1. **TheSportsDB Free Public API** (`30`-day multi-day discovery + past `-3..0` day completion checks).
  2. **Cricsheet `recently_played_7_json.zip`** (`HTTP 200`, `ODC-BY 1.0`) for automated completed match finalization with full ball-by-ball deliveries.
  3. **CricketData.org** adapter (`CRICKETDATA_API_KEY`, `100` hits/day free) ready for immediate activation once the user supplies a free API key.
- **To Integrate CREX in Future:** Written commercial/API licensing permission from Parthtech (CREX) is required.
