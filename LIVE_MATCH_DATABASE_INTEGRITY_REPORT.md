# LIVE MATCH DATABASE INTEGRITY REPORT

- **Canonical Match Updates (`live_data_validator.py`):** Updates `matches` idempotently (`is_live`, `lifecycle_status`, `match_status`, `target_runs`, `current_innings_number`, `provider_updated_at`, `live_note`) and upserts `match_innings` via `ON CONFLICT (match_id, innings_number) DO UPDATE` only when `match_deliveries` count is `0`.
- **Protection of Finalized Data:** `FINALIZED` matches and `FINALIZED` completeness are never overwritten by lower-priority sources.
- **No Duplicate Matches:** `reconcile_duplicate_scheduled_matches` and `find_existing_match_id` prevent duplicate fixture creation.
