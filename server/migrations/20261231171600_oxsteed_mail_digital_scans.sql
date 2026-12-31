-- Recipient-consented digital copies of Station-custodied Mail. No plaintext
-- content, filename, receipt number or bearer object URL in these records.
CREATE TABLE oxsteed_mail_digital_scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL UNIQUE REFERENCES logistics_shipments(id) ON DELETE RESTRICT,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  state TEXT NOT NULL DEFAULT 'consented' CHECK (state IN ('consented','ready','revoked')),
  capability_revision INTEGER NOT NULL CHECK (capability_revision > 0),
  quote_minor BIGINT NOT NULL DEFAULT 0 CHECK (quote_minor = 0),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  consent_version TEXT NOT NULL CHECK (consent_version = 'mail-digital-v1'),
  consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  consent_expires_at TIMESTAMPTZ NOT NULL,
  uploaded_at TIMESTAMPTZ,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  encrypted_storage_key TEXT UNIQUE CHECK (encrypted_storage_key IS NULL OR encrypted_storage_key ~ '^private/encrypted-mail-scans/[a-f0-9]{64}\.enc$'),
  mime_type TEXT CHECK (mime_type IN ('application/pdf','image/jpeg','image/png')),
  size_bytes INTEGER CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  retain_until TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  review_state TEXT NOT NULL DEFAULT 'pending' CHECK (review_state IN ('pending','reviewed','held')),
  reviewed_at TIMESTAMPTZ,
  CHECK (consent_expires_at > consent_at),
  CHECK ((encrypted_storage_key IS NULL AND uploaded_at IS NULL AND mime_type IS NULL AND size_bytes IS NULL AND retain_until IS NULL)
    OR (encrypted_storage_key IS NOT NULL AND uploaded_at IS NOT NULL AND mime_type IS NOT NULL AND size_bytes IS NOT NULL AND retain_until > uploaded_at)),
  CHECK (state <> 'ready' OR encrypted_storage_key IS NOT NULL),
  CHECK ((state = 'revoked') = (revoked_at IS NOT NULL))
);
CREATE INDEX idx_mail_digital_recipient ON oxsteed_mail_digital_scans(recipient_user_id,consent_at DESC);
CREATE INDEX idx_mail_digital_station ON oxsteed_mail_digital_scans(station_id,state,consent_expires_at);
CREATE INDEX idx_mail_digital_retention ON oxsteed_mail_digital_scans(retain_until) WHERE state='ready';

CREATE TABLE oxsteed_mail_digital_tickets (
  token_hash CHAR(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  scan_id UUID NOT NULL REFERENCES oxsteed_mail_digital_scans(id) ON DELETE RESTRICT,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK (expires_at > issued_at AND expires_at <= issued_at + INTERVAL '60 seconds')
);
CREATE INDEX idx_mail_digital_ticket_scan ON oxsteed_mail_digital_tickets(scan_id,expires_at);

CREATE TABLE oxsteed_mail_digital_events (
  id BIGSERIAL PRIMARY KEY,
  scan_id UUID NOT NULL REFERENCES oxsteed_mail_digital_scans(id) ON DELETE RESTRICT,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('consented','uploaded','ticket_issued','download_started','downloaded','revoked','reviewed','held')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_mail_digital_event_scan ON oxsteed_mail_digital_events(scan_id,id DESC);
