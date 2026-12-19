# LIVE MATCH DATABASE SYNCHRONIZATION REPORT

- **Primary Store:** PostgreSQL (`cricket_intelligence` on `localhost:5432`).
- **Idempotency:** `apply_validated_outcome` updates `matches` inside a transaction (`lifecycle_status`, `is_live`, `winner_id`, `result_type`, `win_margin_runs`, `win_margin_wickets`, `match_status`, `source_url`, `data_completeness`, `finalization_status`, `provider_updated_at`, `live_note`) with `CASE WHEN lifecycle_status = 'FINALIZED' THEN 'FINALIZED' ...`.
- **Job Audit Trail:** Every agent execution is logged to `python_job_runs` (`cricket_live_intelligence_agent`).
