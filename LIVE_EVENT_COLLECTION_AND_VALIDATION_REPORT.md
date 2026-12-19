# LIVE EVENT COLLECTION AND VALIDATION REPORT

- **Validation (`data-pipeline/live_agent/models.py` & `live_data_validator.py`):** Validates `confidence in [0,1]`, non-negative margins, valid wicket counts (`1..10`), and protects `FINALIZED` records from overwrites.
- **Snapshot Deduplication:** `live_match_snapshots` only inserts a new row when `(score, wickets, legal_balls)` differs from the previous snapshot.
- **Observed Live Event (Match `2778`, India vs Sri Lanka):** `Innings 1: Sri Lanka 311/5 (50.0 ov)`, `Innings 2: India 72/1 (9.4 ov)`, `Target: 312`.
