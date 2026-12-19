# GOOGLE MATCH DISCOVERY AND SOURCE RESEARCH

- **Permitted Discovery Method:** `google_search_research.py` queries Google News RSS (`https://news.google.com/rss/search`) with `pub_dt` descending sort and `robots.txt` domain checks (`crex.live` and `static.cricinfo.com` blocked).
- **Discovered Active Sources:** `India Today`, `The Times of India`, `NDTV Sports`, `Rediff.com`, `VAVEL.com` for Match `2778` (`India vs Sri Lanka`, 3rd ODI), plus `TheSportsDB` (`2647294`) and `Cricsheet` (`recently_played_7_json.zip`).
- **Capability Separation:** Google News RSS provides team-level innings snapshots (`279/1 (42 ov)` -> `286/1 (43.5 ov)`), never fabricated ball-by-ball deliveries.
