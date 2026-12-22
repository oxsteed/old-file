-- Verify products build (D-2513..D-2518, spec 2026-12-15 section 16/17).
-- Additive only.
--
--   * Provider sessions: external document/liveness checks run as
--     hosted provider sessions and assisted enrollment as a station
--     referral. Only hashed subject/consent references, the quoted
--     price, and the terminal verdict persist. The provider decision
--     payload (document data, face data) is never stored; there is
--     no column that could hold it.
--   * Tenant webhooks: URL plus an encrypted signing secret (shown
--     once), deliveries as a retryable outbox carrying verdicts only.
--   * Print jobs: every printed QR card is a fulfillment job. A paid
--     reissue stays payment-due at its station and its token is
--     withheld by the service until the operator marks it printed.

CREATE TABLE IF NOT EXISTS verify_provider_sessions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES verify_tenants(id) ON DELETE CASCADE,
  product               VARCHAR(40) NOT NULL
                        CHECK (product IN ('document_check','liveness_face_match','assisted_enrollment')),
  status                VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','pass','fail','review','expired','cancelled')),
  subject_ref_hash      VARCHAR(64) NOT NULL,
  consent_ref_hash      VARCHAR(64) NOT NULL,
  currency_code         CHAR(3) NOT NULL DEFAULT 'USD'
                        CHECK (currency_code IN ('USD','HTG')),
  price_minor           BIGINT NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  idempotency_key       VARCHAR(200),
  request_hash          VARCHAR(64) NOT NULL,
  provider              VARCHAR(30) NOT NULL DEFAULT 'didit'
                        CHECK (provider IN ('didit','station')),
  provider_session_id   VARCHAR(200),
  hosted_url_ciphertext TEXT,
  station_id            UUID REFERENCES credit_stations(id) ON DELETE SET NULL,
  referral_code_hash    VARCHAR(64),
  identity_id           UUID REFERENCES verify_identities(id) ON DELETE SET NULL,
  event_id              UUID REFERENCES verify_events(id) ON DELETE SET NULL,
  expires_at            TIMESTAMPTZ NOT NULL,
  completed_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_verify_provider_sessions_idem
  ON verify_provider_sessions(tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_verify_provider_sessions_provider
  ON verify_provider_sessions(provider, provider_session_id)
  WHERE provider_session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_verify_provider_sessions_tenant
  ON verify_provider_sessions(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verify_provider_sessions_station
  ON verify_provider_sessions(station_id, status)
  WHERE station_id IS NOT NULL;

ALTER TABLE verify_tenants
  ADD COLUMN IF NOT EXISTS webhook_url TEXT,
  ADD COLUMN IF NOT EXISTS webhook_secret_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS webhook_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS verify_webhook_deliveries (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES verify_tenants(id) ON DELETE CASCADE,
  event_id         UUID REFERENCES verify_events(id) ON DELETE SET NULL,
  session_id       UUID REFERENCES verify_provider_sessions(id) ON DELETE SET NULL,
  product          VARCHAR(40) NOT NULL,
  verdict          VARCHAR(30) NOT NULL,
  status           VARCHAR(20) NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','delivered','failed')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_status_code INTEGER,
  last_error_code  VARCHAR(60),
  delivered_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verify_webhook_deliveries_due
  ON verify_webhook_deliveries(status, next_attempt_at)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_verify_webhook_deliveries_tenant
  ON verify_webhook_deliveries(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS verify_print_jobs (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credential_id             UUID NOT NULL REFERENCES verify_credentials(id) ON DELETE CASCADE,
  identity_id               UUID NOT NULL REFERENCES verify_identities(id) ON DELETE CASCADE,
  station_id                UUID REFERENCES credit_stations(id) ON DELETE SET NULL,
  status                    VARCHAR(20) NOT NULL DEFAULT 'queued'
                            CHECK (status IN ('queued','printed','cancelled')),
  payment_status            VARCHAR(20) NOT NULL DEFAULT 'free'
                            CHECK (payment_status IN ('free','due','paid_at_station','waived')),
  price_minor               BIGINT NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency_code             CHAR(3) NOT NULL DEFAULT 'USD'
                            CHECK (currency_code IN ('USD','HTG')),
  reissue_of_credential_id  UUID REFERENCES verify_credentials(id) ON DELETE SET NULL,
  requested_by              UUID REFERENCES users(id) ON DELETE SET NULL,
  printed_by                UUID REFERENCES users(id) ON DELETE SET NULL,
  printed_at                TIMESTAMPTZ,
  cancelled_at              TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_verify_print_jobs_credential
  ON verify_print_jobs(credential_id);
CREATE INDEX IF NOT EXISTS idx_verify_print_jobs_station
  ON verify_print_jobs(station_id, status, created_at)
  WHERE station_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_verify_print_jobs_identity
  ON verify_print_jobs(identity_id, created_at DESC);

INSERT INTO verify_config (key, value) VALUES
  ('wallet_pass_enabled', 'true'::jsonb),
  ('provider_sessions_enabled', 'true'::jsonb),
  ('tenant_webhooks_enabled', 'true'::jsonb),
  ('printed_card_currency', '"USD"'::jsonb)
ON CONFLICT (key) DO NOTHING;
