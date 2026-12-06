-- Group 19 slice 2 (G19-A3/A4): webhook secrets must not sit in plaintext.
--
-- business_webhooks.webhook_secret holds owner webhook signing secrets in
-- plaintext (written by createWebhook since the table was created in
-- migration 227). Delivery signing (slice 2) needs the secret at send time,
-- so a hash-only store (the business API key pattern, BO-4) cannot work
-- here: signing requires the value, hashing destroys it. The established
-- sibling pattern (telematics/marketplace webhook_secret_ref, an env-var
-- name resolved at runtime) cannot work either: owner-created webhooks are
-- unbounded runtime-created secrets, one env var per webhook is not a
-- deployment model and no Vault exists. So secrets are encrypted at rest
-- with the platform key-encryption key (ENCRYPTION_KEY, AES-256-GCM via
-- server/utils/encryption.js, already used for W-9 TINs) and decrypted
-- only in memory in the shared delivery path:
--   webhook_secret_encrypted  AES-256-GCM ciphertext (iv:tag:ciphertext)
--   webhook_secret_hash       SHA-256 hex of the secret (identifies which
--                             secret a signature used; never leaves the
--                             server; same precedent as the BO-4 API key
--                             hash migration 20261203120000)
--   webhook_secret_last4      last four characters, for masked display
-- New rows write only these three columns; webhook_secret stays NULL.
--
-- Legacy rows cannot be encrypted by SQL (encryption needs ENCRYPTION_KEY,
-- which lives outside the database), so the migration backfills only what
-- SQL can compute (hash + last4, same encode(sha256(...)) precedent as
-- BO-4) and leaves webhook_secret populated. The delivery path lazily
-- migrates each legacy row on its first signed delivery: encrypt, store,
-- and NULL the plaintext column (server/services/businessWebhookSecrets.js).
-- A legacy secret is therefore never used for signing while still stored
-- in plaintext once the key is present; production requires ENCRYPTION_KEY
-- (server/utils/validateEnv.js exits without it).
--
-- Additive and idempotent only; no existing column or constraint changes.

ALTER TABLE IF EXISTS business_webhooks
  ADD COLUMN IF NOT EXISTS webhook_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS webhook_secret_hash VARCHAR(64),
  ADD COLUMN IF NOT EXISTS webhook_secret_last4 VARCHAR(4);

UPDATE business_webhooks
   SET webhook_secret_hash = encode(sha256(convert_to(webhook_secret, 'UTF8')), 'hex'),
       webhook_secret_last4 = right(webhook_secret, 4)
 WHERE webhook_secret IS NOT NULL
   AND NULLIF(webhook_secret, '') IS NOT NULL
   AND webhook_secret_hash IS NULL;

CREATE INDEX IF NOT EXISTS idx_business_webhooks_secret_hash
  ON business_webhooks (webhook_secret_hash);
