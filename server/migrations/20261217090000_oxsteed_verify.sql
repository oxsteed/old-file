-- OxSteed Verify identity rail and verification service (approved spec
-- 2026-12-15, section 17 decisions). Additive only.
--
-- Privacy shape is structural, not policy text:
--   * No table stores a face image, a document image, or a fingerprint.
--     There is no column that could hold one.
--   * Face embeddings live only as AES-256-GCM ciphertext with a
--     per-tenant derived key; revocation wipes the ciphertext and
--     leaves a deletion receipt.
--   * The admin review queue carries verdicts and scores only. There
--     is no gallery to browse and no candidate list to show staff.
--   * External tenants buy verification events (verdict plus tier),
--     never biometric data. verify_events records the verdict, the
--     price, and the consent receipt it relied on, nothing else.
--   * OxSteed ID is a durable network identifier with a check digit.
--     It is plainly not government identification; the credential
--     proves current tier, the number proves continuity.

CREATE TABLE IF NOT EXISTS verify_config (
  key         VARCHAR(80) PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Kill switches ship ON per standing order, with the consequence named
-- in the spec: enrollment, deduplication, and the external API are
-- live surfaces the moment this deploys, bounded by consent, age, and
-- fail-closed key checks in the service layer.
INSERT INTO verify_config (key, value) VALUES
  ('enrollment_enabled', 'true'::jsonb),
  ('dedup_enabled', 'true'::jsonb),
  ('external_api_enabled', 'true'::jsonb),
  ('credential_issuance_enabled', 'true'::jsonb),
  ('dedup_match_threshold', '0.62'::jsonb),
  ('dedup_review_threshold', '0.50'::jsonb),
  ('face_match_threshold', '0.55'::jsonb),
  ('credential_ttl_days', '90'::jsonb),
  ('printed_card_first_free', 'true'::jsonb),
  ('printed_card_price_minor', '0'::jsonb),
  ('embedding_retention', '"account_life_plus_legal_minimum"'::jsonb),
  ('didit_retention', '"shortest_delete_with_session"'::jsonb),
  ('tier0_monthly_ceiling_htg_minor', '1500000'::jsonb),
  ('pricing', '{"document_check":{"USD":33,"HTG":4500},"liveness_face_match":{"USD":25,"HTG":3400},"dedup_check":{"USD":20,"HTG":2700},"tier_attestation":{"USD":10,"HTG":1400},"assisted_enrollment":{"USD":150,"HTG":20000}}'::jsonb),
  ('policy_version', '"2026-12-15"'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS verify_identities (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  oxsteed_id      VARCHAR(24) NOT NULL UNIQUE,
  entity_type     VARCHAR(20) NOT NULL DEFAULT 'person'
                  CHECK (entity_type IN ('person','business','restaurant','helper','station','circle')),
  tier            SMALLINT NOT NULL DEFAULT 0 CHECK (tier BETWEEN 0 AND 3),
  status          VARCHAR(20) NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active','suspended','revoked')),
  display_name    VARCHAR(160),
  birth_year      SMALLINT CHECK (birth_year BETWEEN 1900 AND 2100),
  age_attested_at TIMESTAMPTZ,
  country_code    CHAR(2),
  enrolled_via    VARCHAR(20) NOT NULL DEFAULT 'self'
                  CHECK (enrolled_via IN ('self','assisted','diaspora_sponsor')),
  station_id      UUID REFERENCES credit_stations(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verify_identities_tier
  ON verify_identities(tier, status);

CREATE TABLE IF NOT EXISTS verify_consent_receipts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id    UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  purpose        VARCHAR(60) NOT NULL
                 CHECK (purpose IN ('face_dedup','face_match','document_check','tier_attestation','assisted_enrollment')),
  locale         VARCHAR(10) NOT NULL DEFAULT 'en',
  policy_version VARCHAR(40) NOT NULL,
  evidence       JSONB NOT NULL DEFAULT '{}'::jsonb,
  granted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_verify_consent_identity
  ON verify_consent_receipts(identity_id, purpose, revoked_at);

CREATE TABLE IF NOT EXISTS verify_tenants (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           VARCHAR(160) NOT NULL,
  status         VARCHAR(20) NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','suspended')),
  pricing        JSONB NOT NULL DEFAULT '{}'::jsonb,
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 0 AND 3650),
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Encrypted embedding store. Ciphertext, IV, and auth tag only; the
-- plaintext vector exists in memory during a check and nowhere else.
-- tenant_id NULL is the OxSteed purpose scope; a tenant scope can
-- never read another tenant scope, so deduplication answers do not
-- leak across customers.
CREATE TABLE IF NOT EXISTS verify_embeddings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id  UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  tenant_id    UUID REFERENCES verify_tenants(id) ON DELETE CASCADE,
  purpose      VARCHAR(60) NOT NULL DEFAULT 'face_dedup',
  model_id     VARCHAR(120) NOT NULL,
  dimensions   INTEGER NOT NULL CHECK (dimensions BETWEEN 8 AND 4096),
  ciphertext   TEXT,
  iv           TEXT,
  auth_tag     TEXT,
  key_version  INTEGER NOT NULL DEFAULT 1,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,
  CHECK ((deleted_at IS NULL AND ciphertext IS NOT NULL AND iv IS NOT NULL AND auth_tag IS NOT NULL)
      OR (deleted_at IS NOT NULL AND ciphertext IS NULL AND iv IS NULL AND auth_tag IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_verify_embedding_active
  ON verify_embeddings(identity_id, purpose, COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_verify_embeddings_scope
  ON verify_embeddings(purpose, tenant_id) WHERE deleted_at IS NULL;

-- Every tier change is a signed event: hash-chained to the previous
-- event for the identity, with evidence references and actor.
CREATE TABLE IF NOT EXISTS verify_tier_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id   UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  from_tier     SMALLINT NOT NULL CHECK (from_tier BETWEEN 0 AND 3),
  to_tier       SMALLINT NOT NULL CHECK (to_tier BETWEEN 0 AND 3),
  evidence      JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  prev_hash     VARCHAR(64),
  event_hash    VARCHAR(64) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verify_tier_events_identity
  ON verify_tier_events(identity_id, created_at);

-- User-held credentials: QR, wallet pass, printed card. Claims carry
-- tier and name only, never document numbers or biometric data.
CREATE TABLE IF NOT EXISTS verify_credentials (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id   UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  kind          VARCHAR(20) NOT NULL
                CHECK (kind IN ('qr','wallet_apple','wallet_google','printed_card')),
  claims        JSONB NOT NULL DEFAULT '{}'::jsonb,
  issued_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ,
  revoke_reason VARCHAR(120),
  printed_free  BOOLEAN NOT NULL DEFAULT FALSE,
  station_id    UUID REFERENCES credit_stations(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_verify_credentials_identity
  ON verify_credentials(identity_id, revoked_at);

-- Review queue: verdicts and scores only. Staff decide borderline
-- cases without ever seeing a face, an embedding, or a candidate.
CREATE TABLE IF NOT EXISTS verify_review_queue (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id   UUID REFERENCES verify_identities(id) ON DELETE SET NULL,
  kind          VARCHAR(30) NOT NULL
                CHECK (kind IN ('dedup_borderline','document','liveness','recovery','tier3')),
  verdict       VARCHAR(30) NOT NULL,
  score         NUMERIC(6,4),
  status        VARCHAR(20) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected')),
  decided_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at    TIMESTAMPTZ,
  decision_note VARCHAR(500),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verify_review_pending
  ON verify_review_queue(status, created_at);

CREATE TABLE IF NOT EXISTS verify_tenant_keys (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES verify_tenants(id) ON DELETE CASCADE,
  key_prefix   VARCHAR(16) NOT NULL,
  key_hash     VARCHAR(64) NOT NULL UNIQUE,
  scopes       TEXT[] NOT NULL DEFAULT '{}',
  revoked_at   TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verify_tenant_keys_tenant
  ON verify_tenant_keys(tenant_id, revoked_at);

-- Verification events: what tenants buy. Verdict, tier answer, price,
-- and the consent receipt relied on. No biometric payload column.
CREATE TABLE IF NOT EXISTS verify_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID REFERENCES verify_tenants(id) ON DELETE SET NULL,
  identity_id        UUID REFERENCES verify_identities(id) ON DELETE SET NULL,
  product            VARCHAR(40) NOT NULL
                     CHECK (product IN ('document_check','liveness_face_match','dedup_check','tier_attestation','assisted_enrollment')),
  verdict            VARCHAR(30) NOT NULL,
  score              NUMERIC(6,4),
  tier_answer        SMALLINT CHECK (tier_answer BETWEEN 0 AND 3),
  price_minor        BIGINT NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency_code      CHAR(3) NOT NULL DEFAULT 'USD',
  consent_receipt_id UUID REFERENCES verify_consent_receipts(id) ON DELETE SET NULL,
  idempotency_key    VARCHAR(200),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_verify_events_idem
  ON verify_events(tenant_id, idempotency_key)
  WHERE tenant_id IS NOT NULL AND idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_verify_events_tenant
  ON verify_events(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS verify_deletion_receipts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id   UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  scope         VARCHAR(60) NOT NULL,
  deleted_count INTEGER NOT NULL DEFAULT 0,
  receipt_hash  VARCHAR(64) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS verify_trusted_persons (
  identity_id     UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  trusted_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (identity_id, trusted_user_id)
);

CREATE TABLE IF NOT EXISTS verify_recovery_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id     UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  method          VARCHAR(30) NOT NULL
                  CHECK (method IN ('face_pin','trusted_person','station_procedure')),
  status          VARCHAR(20) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','approved','rejected','expired')),
  trusted_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_verify_recovery_identity
  ON verify_recovery_requests(identity_id, status);

CREATE TABLE IF NOT EXISTS verify_enrollment_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id     UUID REFERENCES verify_identities(id) ON DELETE SET NULL,
  kind            VARCHAR(20) NOT NULL
                  CHECK (kind IN ('self','assisted','diaspora_sponsor')),
  station_id      UUID REFERENCES credit_stations(id) ON DELETE SET NULL,
  sponsor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  tenant_id       UUID REFERENCES verify_tenants(id) ON DELETE SET NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'started'
                  CHECK (status IN ('started','completed','expired')),
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ
);

-- Access log: every embedding read, credential issue, tenant check,
-- and admin decision lands here. Embedding export is prohibited by
-- tooling: no endpoint returns ciphertext or plaintext vectors.
CREATE TABLE IF NOT EXISTS verify_audit_log (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  identity_id   UUID REFERENCES verify_identities(id) ON DELETE SET NULL,
  tenant_id     UUID REFERENCES verify_tenants(id) ON DELETE SET NULL,
  action        VARCHAR(60) NOT NULL,
  detail        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verify_audit_identity
  ON verify_audit_log(identity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_verify_audit_action
  ON verify_audit_log(action, created_at);
