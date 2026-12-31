-- Assistance is a consent record, not a user login, identity credential,
-- parcel release authorization or substitute for a recipient pickup PIN.
CREATE TABLE oxsteed_mail_assisted_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE CASCADE,
  operator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  shipment_id UUID REFERENCES logistics_shipments(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('enrollment','pickup')),
  claim_hash BYTEA UNIQUE CHECK (claim_hash IS NULL OR octet_length(claim_hash)=32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '15 minutes',
  claimed_at TIMESTAMPTZ,
  accepted_policy SMALLINT CHECK (accepted_policy=1),
  completed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((purpose='pickup') = (shipment_id IS NOT NULL)),
  CHECK ((recipient_user_id IS NOT NULL) = (claimed_at IS NOT NULL)),
  CHECK ((claimed_at IS NOT NULL) = (accepted_policy IS NOT NULL)),
  CHECK (recipient_user_id IS DISTINCT FROM operator_user_id),
  CHECK (claim_hash IS NULL OR (claimed_at IS NULL AND revoked_at IS NULL)),
  CHECK (completed_at IS NULL OR (purpose='enrollment' AND claimed_at IS NOT NULL))
);
CREATE INDEX idx_mail_assisted_operator ON oxsteed_mail_assisted_sessions(operator_user_id,created_at DESC);
CREATE INDEX idx_mail_assisted_recipient ON oxsteed_mail_assisted_sessions(recipient_user_id,created_at DESC);
