# TOSS AND LIVE MATCH DETAILS REPORT

- **Toss Sources:** `Cricsheet` JSON provides verified `toss.winner` and `toss.decision` upon publication; `CricketData.org` provides live toss when `CRICKETDATA_API_KEY` is configured; `google_search_research.py` extracts toss when explicitly stated in corroborated reports.
- **Unavailable Toss Rule:** When no permitted source confirms toss (e.g., Match `23645` before Cricsheet publication), `toss_winner_id` and `toss_decision` remain `NULL` rather than guessed.
- **Match Details Screen (`/matches/23645`):** Displays `COMPLETED_PENDING_DETAILS`, `Gulf Giants won`, and the pending finalization notice accurately.
