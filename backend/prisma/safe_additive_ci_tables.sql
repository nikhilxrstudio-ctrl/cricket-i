-- SAFE, STRICTLY ADDITIVE, ZERO-DATA-LOSS DDL FOR NEON PRODUCTION
-- Only creates NEW `ci_*` tables and indexes if they do NOT already exist.
-- Contains ZERO DROP, DELETE, TRUNCATE, ALTER, or UPDATE statements.

CREATE TABLE IF NOT EXISTS "ci_sources" (
  "id" SERIAL PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "base_url" TEXT NOT NULL,
  "access_method" TEXT NOT NULL,
  "license_name" TEXT NOT NULL,
  "commercial_permission" TEXT NOT NULL,
  "attribution_required" BOOLEAN NOT NULL DEFAULT true,
  "rate_limit_note" TEXT,
  "reliability_status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "last_success_at" TIMESTAMP(3),
  "last_error_at" TIMESTAMP(3),
  "last_error_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ci_sources_category_enabled_idx" ON "ci_sources" ("category", "enabled");

CREATE TABLE IF NOT EXISTS "ci_research_jobs" (
  "id" SERIAL PRIMARY KEY,
  "source_id" INTEGER REFERENCES "ci_sources"("id") ON DELETE SET NULL,
  "job_type" TEXT NOT NULL,
  "target_query" TEXT,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "records_collected" INTEGER NOT NULL DEFAULT 0,
  "records_validated" INTEGER NOT NULL DEFAULT 0,
  "duplicates_prevented" INTEGER NOT NULL DEFAULT 0,
  "conflicts_detected" INTEGER NOT NULL DEFAULT 0,
  "retry_count" INTEGER NOT NULL DEFAULT 0,
  "duration_ms" INTEGER,
  "error_message" TEXT,
  "started_at" TIMESTAMP(3),
  "finished_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ci_research_jobs_status_created_at_idx" ON "ci_research_jobs" ("status", "created_at");

CREATE TABLE IF NOT EXISTS "ci_extracted_records" (
  "id" SERIAL PRIMARY KEY,
  "source_id" INTEGER NOT NULL REFERENCES "ci_sources"("id") ON DELETE CASCADE,
  "content_hash" TEXT NOT NULL UNIQUE,
  "canonical_key" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "external_id" TEXT,
  "source_url" TEXT,
  "event_date" DATE,
  "published_at" TIMESTAMP(3),
  "collected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "payload_json" JSONB NOT NULL,
  "validation_status" TEXT NOT NULL DEFAULT 'PENDING_VALIDATION',
  "confidence_score" DOUBLE PRECISION,
  "ai_assisted" BOOLEAN NOT NULL DEFAULT false,
  "ai_provider_used" TEXT,
  "promoted_batch_id" INTEGER,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ci_extracted_records_canonical_key_idx" ON "ci_extracted_records" ("canonical_key");
CREATE INDEX IF NOT EXISTS "ci_extracted_records_entity_type_validation_status_idx" ON "ci_extracted_records" ("entity_type", "validation_status");
CREATE INDEX IF NOT EXISTS "ci_extracted_records_collected_at_idx" ON "ci_extracted_records" ("collected_at");

CREATE TABLE IF NOT EXISTS "ci_conflict_records" (
  "id" SERIAL PRIMARY KEY,
  "record_id" INTEGER NOT NULL REFERENCES "ci_extracted_records"("id") ON DELETE CASCADE,
  "canonical_key" TEXT NOT NULL,
  "existing_value_json" JSONB NOT NULL,
  "incoming_value_json" JSONB NOT NULL,
  "conflict_reason" TEXT NOT NULL,
  "resolution_status" TEXT NOT NULL DEFAULT 'OPEN',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ci_conflict_records_resolution_status_created_at_idx" ON "ci_conflict_records" ("resolution_status", "created_at");

CREATE TABLE IF NOT EXISTS "ci_promotion_batches" (
  "id" SERIAL PRIMARY KEY,
  "batch_key" TEXT NOT NULL UNIQUE,
  "schema_version" TEXT NOT NULL DEFAULT '1.0',
  "mode" TEXT NOT NULL DEFAULT 'DRY_RUN',
  "total_inspected" INTEGER NOT NULL DEFAULT 0,
  "eligible_to_insert" INTEGER NOT NULL DEFAULT 0,
  "duplicates_prevented" INTEGER NOT NULL DEFAULT 0,
  "conflicts_found" INTEGER NOT NULL DEFAULT 0,
  "rejected_count" INTEGER NOT NULL DEFAULT 0,
  "payload_checksum" TEXT NOT NULL,
  "summary_json" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ci_promotion_batches_created_at_idx" ON "ci_promotion_batches" ("created_at");

CREATE TABLE IF NOT EXISTS "ci_player_profile_facts" (
  "id" SERIAL PRIMARY KEY,
  "player_id" INTEGER NOT NULL,
  "fact_key" TEXT NOT NULL,
  "fact_value" TEXT NOT NULL,
  "fact_origin" TEXT NOT NULL,
  "source_code" TEXT NOT NULL,
  "source_ref" TEXT,
  "evidence_json" JSONB,
  "sample_size" INTEGER NOT NULL DEFAULT 0,
  "verification_status" TEXT NOT NULL DEFAULT 'PARTIAL',
  "confidence_score" DOUBLE PRECISION,
  "collected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("player_id", "fact_key", "source_code")
);
CREATE INDEX IF NOT EXISTS "ci_player_profile_facts_player_id_fact_origin_idx" ON "ci_player_profile_facts" ("player_id", "fact_origin");
CREATE INDEX IF NOT EXISTS "ci_player_profile_facts_fact_key_verification_status_idx" ON "ci_player_profile_facts" ("fact_key", "verification_status");

CREATE TABLE IF NOT EXISTS "ci_batter_bowler_matchups" (
  "id" SERIAL PRIMARY KEY,
  "batter_id" INTEGER NOT NULL,
  "bowler_id" INTEGER NOT NULL,
  "format" TEXT NOT NULL,
  "phase" TEXT NOT NULL,
  "matches" INTEGER NOT NULL DEFAULT 0,
  "balls" INTEGER NOT NULL DEFAULT 0,
  "runs" INTEGER NOT NULL DEFAULT 0,
  "dismissals" INTEGER NOT NULL DEFAULT 0,
  "dots" INTEGER NOT NULL DEFAULT 0,
  "fours" INTEGER NOT NULL DEFAULT 0,
  "sixes" INTEGER NOT NULL DEFAULT 0,
  "strike_rate" DOUBLE PRECISION,
  "average" DOUBLE PRECISION,
  "dot_ball_pct" DOUBLE PRECISION,
  "boundary_pct" DOUBLE PRECISION,
  "reliability" TEXT NOT NULL DEFAULT 'LOW_SAMPLE',
  "source_code" TEXT NOT NULL DEFAULT 'cricsheet_stats_engine',
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("batter_id", "bowler_id", "format", "phase")
);
CREATE INDEX IF NOT EXISTS "ci_batter_bowler_matchups_batter_id_format_idx" ON "ci_batter_bowler_matchups" ("batter_id", "format");
CREATE INDEX IF NOT EXISTS "ci_batter_bowler_matchups_bowler_id_format_idx" ON "ci_batter_bowler_matchups" ("bowler_id", "format");
CREATE INDEX IF NOT EXISTS "ci_batter_bowler_matchups_format_phase_balls_idx" ON "ci_batter_bowler_matchups" ("format", "phase", "balls");
