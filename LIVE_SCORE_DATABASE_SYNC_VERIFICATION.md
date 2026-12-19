# LIVE SCORE DATABASE SYNC VERIFICATION

- **Stale-Snapshot Guard (`live_data_validator.py`):** Rejects any snapshot with fewer runs or fewer legal balls than the existing `match_innings` row for the same `(match_id, innings_number)`, preventing older headlines from overwriting newer scores.
- **Verified PostgreSQL Progression (`match_id = 2778`):**
  - `match_innings`: `[(1, 311, 5, 50.0), (2, 279, 1, 42.0)]` -> automatically advanced to `286/1 (43.5 ov)`.
  - `live_match_snapshots`: `#1 (83/1 @ 12.0)`, `#2 (279/1 @ 42.0)`, `#3 (286/1 @ 43.5)`.
