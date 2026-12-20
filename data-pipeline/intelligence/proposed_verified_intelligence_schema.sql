-- TASK 12 — Proposed Safe PostgreSQL Persistence Schema for Verified Cricket Intelligence
-- Status: PROPOSAL ONLY (not applied to Neon PROD or local DB without explicit approval).
-- Guarantees:
--   1. Raw extracted Gemini/external evidence is stored SEPARATELY from trusted matches/players tables.
--   2. Deduplication enforced via SHA-256 content_hash.
--   3. Verification state explicitly separates 'pending_review', 'verified', 'rejected', 'conflicted'.
--   4. Never modifies v18.0-elo-player-ml or live-t20-chase-v1 features directly.

CREATE TABLE IF NOT EXISTS ai_raw_evidence (
  id                BIGSERIAL PRIMARY KEY,
  content_hash      CHAR(64) NOT NULL UNIQUE,
  source_name       VARCHAR(120) NOT NULL,
  source_url        TEXT,
  source_license    VARCHAR(120),
  provider_model    VARCHAR(100) NOT NULL,
  entity_type       VARCHAR(40) NOT NULL, -- 'match' | 'player' | 'team' | 'venue' | 'pitch' | 'weather' | 'news'
  entity_id         INTEGER,
  raw_payload_json  JSONB NOT NULL,
  collected_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at        TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS ai_verified_facts (
  id                  BIGSERIAL PRIMARY KEY,
  raw_evidence_id     BIGINT REFERENCES ai_raw_evidence(id) ON DELETE SET NULL,
  fact_key            VARCHAR(160) NOT NULL,
  entity_type         VARCHAR(40) NOT NULL,
  entity_id           INTEGER,
  fact_value_json     JSONB NOT NULL,
  verification_status VARCHAR(32) NOT NULL DEFAULT 'pending_review',
    -- allowed: 'pending_review' | 'verified' | 'rejected' | 'conflicted'
  confidence_score    DOUBLE PRECISION CHECK (confidence_score >= 0.0 AND confidence_score <= 1.0),
  verified_by         VARCHAR(120),
  verified_at         TIMESTAMPTZ,
  point_in_time_at    TIMESTAMPTZ NOT NULL, -- strict anti-leakage cutoff for ML candidate experiments
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_type, entity_id, fact_key, point_in_time_at)
);

CREATE INDEX IF NOT EXISTS idx_ai_raw_evidence_entity ON ai_raw_evidence(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_ai_verified_facts_status ON ai_verified_facts(verification_status, entity_type);
CREATE INDEX IF NOT EXISTS idx_ai_verified_facts_pit ON ai_verified_facts(point_in_time_at);
