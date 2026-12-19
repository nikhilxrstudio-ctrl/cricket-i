# GOOGLE AND WEB SOURCE DISCOVERY REPORT

- **Mechanism:** `google_search_research.py` queries Google News RSS (`https://news.google.com/rss/search`) for `STALE_PAST_START` / `START_WINDOW_ACTIVE` matches and checks `robots.txt` per domain.
- **Observed Results:** Discovered **47 domains** in `data/reports/discovered_sources_registry.json`, including permitted official sites (`ilt20.ae`, `cricket.com.au`, `bcci.tv`) and news outlets (`crictracker.com`, `aninews.in`, `hindustantimes.com`, `livemint.com`, `cricketworld.com`).
- **Restricted Sources Respected:** `crex.live` and `static.cricinfo.com` (`Disallow: /`) are explicitly blocked from automated scraping.
