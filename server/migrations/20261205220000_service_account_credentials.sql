BEGIN;

-- Group 19 slice 4 (961/G19-A8 inventory, G19-A2 API-key auth, G19-A15
-- grace period; D-1371..D-1377).
--
-- The system mints no service-account credential itself: issuance is
-- reported out of band by the owning team (reportIssuance takes a
-- free-text reference). This table is the inventory of what was reported
-- issued, plus the business API keys minted by regenerateApiKey, so every
-- live machine credential has one row with an owner, a scope, a
-- fingerprint, an expiry, and a last-used stamp, and can be revoked.
--
-- Fingerprint: SHA-256 hex of the normalized (trimmed) reported
-- reference for provisioning-issued rows; the key hash itself for
-- business_api_key rows (the hash is already a SHA-256 digest, and the
-- full key is never stored). Only a fingerprint prefix ever leaves the
-- server in API responses, never the full fingerprint.
--
-- Expiry: NULL means the issuing system reported no expiry (unknown),
-- never an invented date. A NULL expiry never expires on its own; only
-- an explicit revoke (or, for a superseded API key, the grace expiry)
-- ends the credential.
--
-- last_used_at is written only where a credential is actually presented
-- and verified (the API-key middleware). Provisioning-issued credentials
-- have no auth path that presents them yet, so their rows stay NULL
-- until one exists (logged gap, D-1373).
CREATE TABLE IF NOT EXISTS service_account_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provisioning_request_id UUID REFERENCES signup_provisioning_requests(id) ON DELETE SET NULL,
  business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_type TEXT NOT NULL CHECK (credential_type IN (
    'service_account', 'device', 'partner', 'staff_account', 'business_api_key'
  )),
  scope TEXT NOT NULL,
  reference TEXT CHECK (reference IS NULL OR char_length(reference) BETWEEN 1 AND 200),
  reference_fingerprint TEXT NOT NULL,
  key_hash TEXT,
  key_last4 TEXT CHECK (key_last4 IS NULL OR char_length(key_last4) = 4),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  revoke_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Every row is anchored to exactly one origin: the provisioning
  -- request it was reported for, or the business whose API key it is.
  CONSTRAINT service_account_credentials_anchor_check CHECK (
    provisioning_request_id IS NOT NULL OR business_id IS NOT NULL
  ),
  -- Exactly one identity: a reported reference (provisioning rows) or
  -- a key hash (business API-key rows), never both, never neither.
  CONSTRAINT service_account_credentials_identity_check CHECK (
    (reference IS NOT NULL AND key_hash IS NULL)
    OR (reference IS NULL AND key_hash IS NOT NULL)
  )
);

-- One inventory row per provisioning request: reportIssuance runs once
-- per request (issuance_status pending -> issued), so a second row for
-- the same request is a bug, not a second credential.
CREATE UNIQUE INDEX IF NOT EXISTS service_account_credentials_request_uidx
  ON service_account_credentials (provisioning_request_id)
  WHERE provisioning_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS service_account_credentials_owner_idx
  ON service_account_credentials (owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS service_account_credentials_business_idx
  ON service_account_credentials (business_id, created_at DESC)
  WHERE business_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS service_account_credentials_key_hash_idx
  ON service_account_credentials (key_hash)
  WHERE key_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS service_account_credentials_status_idx
  ON service_account_credentials (status, created_at DESC);

-- Receipt linkage (part of 961): the provisioning request carries the
-- inventory row id once issuance is recorded, so the applicant receipt
-- joins to the inventory row without a second lookup.
ALTER TABLE signup_provisioning_requests
  ADD COLUMN IF NOT EXISTS service_account_credential_id UUID
    REFERENCES service_account_credentials(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS signup_provisioning_requests_credential_idx
  ON signup_provisioning_requests (service_account_credential_id)
  WHERE service_account_credential_id IS NOT NULL;

COMMIT;
