# POSTGRESQL AUTOMATIC SCORE UPDATE REPORT

- **Canonical Store:** PostgreSQL (`matches`, `match_innings`, `live_match_snapshots`, `python_job_runs`).
- **Transaction Safety:** `apply_validated_outcome` updates `matches` and `match_innings` atomically with `ON CONFLICT (match_id, innings_number) DO UPDATE` and a stale-snapshot guard (`new_runs >= ex_runs`).
