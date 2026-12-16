-- OxSteed Verify hardening (PR #1048 review, HIGH 1-8). Additive.
--
--   * Trusted face adapter: single-use attestation nonces, so a
--     captured attestation cannot be replayed to re-enroll or match.
--   * Pending templates: a borderline or duplicate enrollment is
--     stored as purpose face_dedup_pending, never as the active
--     template. Review approval promotes it; rejection deletes only
--     the pending row and cannot wipe an established template or
--     downgrade a documented tier.
--   * Tenant dedup population: tenant-scoped templates keyed by a
--     hashed tenant subject reference (identity_id NULL), so the
--     tenant dedup check scans a real scope instead of always
--     answering clear against an empty one.
--   * Consent per use: tier-attestation receipts carry an expiry and
--     a consumed_at stamp; one grant answers one attestation.
--   * Idempotency fingerprint: verify_events.request_hash binds a
--     key to one exact request; replay returns the stored verdict.
--   * Recovery evidence: requests carry the requester, a hashed
--     target identifier (rows exist whether or not the OxSteed ID
--     is real, so recovery is not an existence oracle), and the
--     evidence verdicts approval is allowed to rely on. The
--     recovery PIN lives only as a scrypt hash on the identity.
--   * Review evidence: tier-3 and dedup decisions carry the evidence
--     they were decided on; tenant review items name their tenant
--     and hashed subject, never a face or a candidate.

CREATE TABLE IF NOT EXISTS verify_adapter_nonces (
  nonce_hash VARCHAR(64) PRIMARY KEY,
  purpose    VARCHAR(60) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verify_adapter_nonces_expiry
  ON verify_adapter_nonces(expires_at);

ALTER TABLE verify_embeddings
  ALTER COLUMN identity_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS subject_ref_hash VARCHAR(64),
  ADD COLUMN IF NOT EXISTS consent_ref_hash VARCHAR(64);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'verify_embeddings'::regclass AND conname = 'verify_embeddings_subject_check') THEN
    ALTER TABLE verify_embeddings ADD CONSTRAINT verify_embeddings_subject_check
      CHECK (identity_id IS NOT NULL OR subject_ref_hash IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'verify_embeddings'::regclass AND conname = 'verify_embeddings_purpose_check') THEN
    ALTER TABLE verify_embeddings ADD CONSTRAINT verify_embeddings_purpose_check
      CHECK (purpose IN ('face_dedup', 'face_dedup_pending'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_verify_embedding_tenant_subject
  ON verify_embeddings(tenant_id, subject_ref_hash, purpose)
  WHERE subject_ref_hash IS NOT NULL AND deleted_at IS NULL;

ALTER TABLE verify_consent_receipts
  ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE verify_events
  ADD COLUMN IF NOT EXISTS request_hash VARCHAR(64);
DO $$
DECLARE cname TEXT;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'verify_events'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%product%';
  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE verify_events DROP CONSTRAINT %I', cname);
  END IF;
  ALTER TABLE verify_events ADD CONSTRAINT verify_events_product_check
    CHECK (product IN ('document_check','liveness_face_match','dedup_check',
                       'dedup_enroll','tier_attestation','assisted_enrollment'));
END $$;

ALTER TABLE verify_review_queue
  ADD COLUMN IF NOT EXISTS evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES verify_tenants(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS subject_ref_hash VARCHAR(64);
DO $$
DECLARE cname TEXT;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'verify_review_queue'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%kind%';
  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE verify_review_queue DROP CONSTRAINT %I', cname);
  END IF;
  ALTER TABLE verify_review_queue ADD CONSTRAINT verify_review_queue_kind_check
    CHECK (kind IN ('dedup_borderline','dedup_duplicate','document',
                    'liveness','recovery','tier3'));
END $$;

ALTER TABLE verify_recovery_requests
  ALTER COLUMN identity_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS requester_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_id_hash VARCHAR(64),
  ADD COLUMN IF NOT EXISTS evidence JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS idx_verify_recovery_target
  ON verify_recovery_requests(target_id_hash, status);
CREATE INDEX IF NOT EXISTS idx_verify_recovery_requester
  ON verify_recovery_requests(requester_user_id, status);

ALTER TABLE verify_identities
  ADD COLUMN IF NOT EXISTS recovery_pin_hash TEXT,
  ADD COLUMN IF NOT EXISTS recovery_pin_set_at TIMESTAMPTZ;

ALTER TABLE verify_enrollment_sessions
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

INSERT INTO verify_config (key, value) VALUES
  ('consent_ttl_days', '30'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Tenant dedup enrollment is a priced product like the check it
-- populates; add its price to an existing pricing table without
-- touching operator-set prices.
UPDATE verify_config
   SET value = jsonb_set(value, '{dedup_enroll}',
                         '{"USD":20,"HTG":2700}'::jsonb, true)
 WHERE key = 'pricing' AND NOT (value ? 'dedup_enroll');
