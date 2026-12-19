# LIVE CRICKET DATA SOURCE COMPARISON (Task 13 — Phase 2)

**Generated:** 2026-12-18  
**Policy:** Only documented plan terms, observed code adapters, and verified capabilities are reported. No paid APIs are purchased and no restricted websites (Cricbuzz, ESPNcricinfo, ICC, BCCI, IPL) are scraped.

---

## 1. Source Comparison Matrix

| Provider | Free Access | Live Score | Ball-by-Ball | Published / Observed Limit | Production Permission / Terms | Integration Status |
|---|---|---|---|---|---|---|
| **CricketData.org (CricAPI)** | Free tier with API key (`CRICKETDATA_API_KEY`) | Yes (`/v1/currentMatches`, near-live; shorter delay with registered key) | Not on `/currentMatches` (`ballByBall: false` in adapter; scorecards/bbb require separate endpoints/plans) | **100 API hits/day** on free plan (`hitsLimit: 100`) | Subject to [CricketData Terms of Use](https://cricketdata.org/terms-of-use/) | **Primary adapter implemented** (`NOT_CONFIGURED` in local `.env`) |
| **OpenCricket API** | Free Starter plan (`OPENCRICKET_API_KEY`) | **No** on Free Starter (listed under paid Developer plan) | **No** on Free Starter (paid Developer plan) | 1,000 requests/month (Free Starter) | Attribution & commercial redistribution per [OpenCricket Pricing](https://opencricketapi.com/pricing) | Metadata in `ProvidersService`; not used for live scores |
| **Cricket Database API** | Free plan (`CDB_API_KEY`) | Limited / today's full live feed listed under paid plan | Limited free historical access | **50 calls/day** (Free plan) | Subject to [Cricket Database Terms](https://cricketdatabase.com/pricing) | Key placeholder in `.env`; not active |
| **Cricsheet** | 100% Free open historical JSON/CSV | **No** (historical archive only) | Yes (historical completed matches) | Download-based (no per-call API limit) | Open license with attribution ([Cricsheet Licensing](https://cricsheet.org/licensing/)) | **Active** (`2,774` historical matches imported) |
| **Sportradar** | Commercial only (no permanent free tier) | Yes (subject to contract) | Yes (subject to contract) | Contract-based | Commercial contract required | **Not approved** |
| **EntitySport** | Trial only | Yes (subject to plan) | Yes (subject to plan) | Trial-limited | Commercial license required | **Not approved** |
| **Sportmonks Cricket API** | 14-day trial; commercial afterwards | Yes (`liveScores: true`) | Yes (`ballByBall: true`) | Plan-based | Commercial subscription required | Adapter present (`NOT_CONFIGURED`) |

---

## 2. Key Architectural Decisions

1. **Primary Live Provider:** Keep **CricketData.org** (`cricketdata`) as the primary configured free-tier live score provider, with strict **100 hits/day** quota protection (demand-aware polling, minimum sync cooldown, and reserving the final 5 daily hits for manual admin/user syncs).
2. **Never Fabricate Live Data:** When `CRICKETDATA_API_KEY` is missing or quota is exhausted, the platform displays an honest **"Live Provider Not Configured / Unavailable"** state rather than falling back to Cricsheet historical records or synthetic scores.
3. **Restricted Sources Excluded:** Cricbuzz, ESPNcricinfo, ICC, BCCI, and IPL websites are strictly excluded from scraping or private-API reverse engineering.
4. **Cricsheet Role:** Used exclusively for historical match/player/venue context, pre-match baselines, and validating live cricket calculation logic.
