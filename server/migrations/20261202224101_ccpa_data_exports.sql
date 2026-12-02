-- Migration 20261202224101: CCPA access exports (Dec 2 audit batch, A11/D-1104).
--
-- Access-request data must never travel as raw JSON in an email body (the
-- dump sits in the recipient's mailbox, forwards, backups, and provider
-- logs). The compiled export is stored server-side here and delivered
-- through a short-lived, authenticated download: the email carries only a
-- notice plus a link. The download token is stored as a SHA-256 hash (the
-- raw token exists only in the emailed link); each download is logged.
-- Content is TEXT (the exact compiled bytes) so the stored SHA-256 matches
-- the downloaded file byte for byte.
CREATE TABLE IF NOT EXISTS ccpa_data_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id BIGINT NOT NULL REFERENCES ccpa_data_requests(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  content TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  downloaded_at TIMESTAMPTZ,
  download_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ccpa_data_exports_request ON ccpa_data_exports(request_id);
CREATE INDEX IF NOT EXISTS idx_ccpa_data_exports_token_hash ON ccpa_data_exports(token_hash);
