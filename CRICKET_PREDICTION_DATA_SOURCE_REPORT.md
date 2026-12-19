# CRICKET PREDICTION DATA SOURCE REPORT (Task 15)

**Date:** 2026-12-18

## 1. Selected Best-of-Breed Free Data Stack
1. **Historical Matches, Ball-by-Ball & Scorecards:** Cricsheet JSON (`ODC-BY 1.0`) — zero double-importing of TIGZIG or GitHub Cricsheet derivatives.
2. **Upcoming Fixtures:** TheSportsDB (`15` scheduled fixtures) + CricketData.org when `CRICKETDATA_API_KEY` is configured.
3. **Weather:** Open-Meteo (`2,622` historical/forecast rows stored in `match_weather`) + NASA POWER (`HTTP 200` verified fallback for historical daily temperature/solar/humidity).
4. **Player Metadata:** Wikidata SPARQL (`HTTP 200` verified, CC0 1.0) & Wikimedia Commons (CC BY-SA).
5. **Pitch Intelligence:** Strictly verified cricket-specific reports (`pitch_reports` table, currently `0` rows -> honestly displayed as `"Pitch report unavailable"` rather than invented from weather).
