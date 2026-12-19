# AUTOMATIC DATABASE SCORE UPDATE REPORT

- **Idempotency & Stale Guard (`live_data_validator.py`):** Updates `matches` and `match_innings` inside a transaction only when `new_runs >= existing_runs` (or newer `legal_balls`), and appends deduplicated `live_match_snapshots`.
- **Observed Automatic DB Progression (`match_id = 2778`):** `83/1 (12.0 ov)` -> `279/1 (42.0 ov)` -> `286/1 (43.5 ov)`, preserving Innings 1 (`Sri Lanka 311/5 (50.0 ov)`).
