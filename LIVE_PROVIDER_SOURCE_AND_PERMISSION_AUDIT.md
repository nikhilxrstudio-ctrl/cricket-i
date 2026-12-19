# LIVE PROVIDER SOURCE AND PERMISSION AUDIT

| Source | Status in Env | Live Status | Live Score | Ball-by-Ball | Storage / Compliance |
|---|---|---|---|---|---|
| **Cricsheet** | Active (`23,627+` matches) | Post-match (24–48h lag) | Final only | Yes (full JSON) | ODC-BY 1.0 (permitted) |
| **TheSportsDB** | Active (free v1) | Unreliable (`NS`/blank) | Often `None` | No | Free v1 API (permitted) |
| **Google News RSS** | Active | Yes (`<= 4h` corroborated) | Innings snapshots when stated | No (never fabricated) | Permitted RSS syndication |
| **CricketData.org** | `CRICKETDATA_API_KEY` EMPTY | Yes (when configured) | Yes | Partial/plan-dependent | Key required |
| **OpenCricket / CDB / Sportmonks / SportStats** | Keys EMPTY | Paid / limited | Paid / limited | Paid / limited | Keys required |
| **CREX / `static.cricinfo.com`** | Blocked | — | — | — | Restricted (`robots.txt` / audit) |
