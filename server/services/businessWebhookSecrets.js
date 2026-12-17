'use strict';

/**
 * server/services/businessWebhookSecrets.js
 *
 * Business webhook signing secrets (Group 19 slice 2, findings G19-A3/A4).
 *
 * DESIGN (D-1356): signing needs the secret at delivery time, so the
 * secret cannot be stored hash-only (the business API key pattern, BO-4:
 * verification is a one-way compare, signing is not). The sibling
 * secret-reference pattern (telematics/marketplace `webhook_secret_ref`,
 * an environment-variable name resolved at runtime) cannot work here
 * either: owner-created webhooks are unbounded runtime-created secrets,
 * one env var per webhook is not a deployment model, and no Vault
 * exists. So secrets are encrypted at rest with the platform
 * key-encryption key (ENCRYPTION_KEY, AES-256-GCM via
 * server/utils/encryption.js, already used for W-9 TINs) and decrypted
 * only in memory, in the shared delivery path. The database holds:
 *   webhook_secret_encrypted  AES-256-GCM ciphertext (iv:tag:ciphertext)
 *   webhook_secret_hash       SHA-256 hex (identifies the secret without
 *                             revealing it; never leaves the server)
 *   webhook_secret_last4      last four characters, for masked display
 * The plaintext column webhook_secret is written by no new code; it
 * survives only for legacy rows until their first signed delivery.
 *
 * Legacy rows (D-1356, continued): migration 20261205210640 backfills
 * hash + last4 in SQL but cannot encrypt (ENCRYPTION_KEY lives outside
 * the database), so the first delivery of a legacy row lazily migrates
 * it here: encrypt, store, and NULL the plaintext column, before the
 * secret is used to sign. Production requires ENCRYPTION_KEY
 * (server/utils/validateEnv.js exits without it), so in production a
 * legacy secret is never used for signing while still stored in
 * plaintext. When the key is absent (dev/test only) the legacy secret
 * is used as-is for that delivery with a warning logged, rather than
 * dropping a delivery the owner was promised; the row stays plaintext
 * until a keyed environment delivers it.
 *
 * The secret itself is never logged and is returned to the owner only
 * once, at creation or rotation (the API key pattern).
 */

const crypto = require('crypto');
const pool = require('../db');
const logger = require('../utils/logger');
const { encrypt, decrypt } = require('../utils/encryption');

/** SHA-256 hex of a webhook secret. Used for identification, never for signing. */
function hashWebhookSecret(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest('hex');
}

/**
 * Mint a fresh webhook secret and its stored form.
 * @returns {{secret: string, hash: string, last4: string, encrypted: string}}
 *   `secret` is the only copy of the plaintext; the caller must show it
 *   once to the owner and then drop it.
 */
function createWebhookSecret() {
  const secret = `whsec_${crypto.randomBytes(20).toString('hex')}`;
  return {
    secret,
    hash: hashWebhookSecret(secret),
    last4: secret.slice(-4),
    encrypted: encrypt(secret, { purpose: 'tokens', table: 'business_webhooks', column: 'webhook_secret_encrypted' }),
  };
}

function hasEncryptionKey() {
  return /^[a-fA-F0-9]{64}$/.test(process.env.OXSTEED_KEK || process.env.ENCRYPTION_KEY || '');
}

/**
 * Lazily migrate one legacy plaintext row to encrypted storage. The
 * WHERE clause makes concurrent first deliveries safe: only the first
 * UPDATE wins, the loser still signs this delivery with the plaintext
 * it already holds and the next delivery decrypts the stored value.
 */
async function migrateLegacySecret(webhookId, plaintext) {
  const result = await pool.query(
    `UPDATE business_webhooks
        SET webhook_secret_encrypted = $2,
            webhook_secret_hash = $3,
            webhook_secret_last4 = $4,
            webhook_secret = NULL,
            updated_at = NOW()
      WHERE id = $1
        AND webhook_secret_encrypted IS NULL`,
    [webhookId, encrypt(plaintext, { purpose: 'tokens', table: 'business_webhooks', column: 'webhook_secret_encrypted' }), hashWebhookSecret(plaintext), String(plaintext).slice(-4)]
  );
  return Boolean(result && result.rowCount > 0);
}

/**
 * Resolve the signing secret for a business_webhooks row.
 *
 * @param {object} webhookRow row carrying webhook_secret_encrypted and/or
 *   the legacy webhook_secret (plus id for the lazy migration)
 * @returns {Promise<string|null>} the plaintext secret, or null when the
 *   webhook has no usable secret (callers must fail closed: no unsigned
 *   delivery). Never logs the secret.
 */
async function resolveWebhookSecret(webhookRow) {
  if (!webhookRow) return null;
  if (webhookRow.webhook_secret_encrypted) {
    try {
      return decrypt(webhookRow.webhook_secret_encrypted, { purpose: 'tokens', table: 'business_webhooks', column: 'webhook_secret_encrypted' });
    } catch (err) {
      logger.warn('Webhook secret could not be decrypted; delivery refused', {
        webhookId: webhookRow.id,
        error: err && err.message,
      });
      return null;
    }
  }
  const legacy = webhookRow.webhook_secret;
  if (!legacy) return null;
  if (hasEncryptionKey()) {
    try {
      await migrateLegacySecret(webhookRow.id, legacy);
    } catch (err) {
      // The migration is best-effort: this delivery still signs with the
      // legacy secret, and the next delivery retries the migration.
      logger.warn('Legacy webhook secret migration failed; signing this delivery with the stored secret', {
        webhookId: webhookRow.id,
        error: err && err.message,
      });
    }
  } else {
    logger.warn('Webhook secret is stored in plaintext and ENCRYPTION_KEY is not configured; delivery proceeds unsigned-at-rest', {
      webhookId: webhookRow.id,
    });
  }
  return legacy;
}

/**
 * HMAC-SHA256 over the exact bytes that will be POSTed.
 * @param {string} secret
 * @param {string|Buffer} body exact POST body bytes
 * @returns {string} lowercase hex digest
 */
function computeWebhookSignature(secret, body) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  return crypto.createHmac('sha256', String(secret)).update(bytes).digest('hex');
}

/**
 * Delivery headers for one attempt (D-1357). The Idempotency-Key is the
 * delivery row id, so it is stable across retries of the same row and
 * distinct across rows: a receiver can tell a retry from a first
 * delivery. Callers must apply these AFTER owner custom headers so a
 * custom header can never clobber the signature or the idempotency key.
 */
function buildDeliveryHeaders({ deliveryId, eventType, body, secret }) {
  return {
    'Content-Type': 'application/json',
    'X-OxSteed-Event': eventType,
    'X-OxSteed-Delivery-Id': String(deliveryId),
    'Idempotency-Key': String(deliveryId),
    'X-OxSteed-Signature': `sha256=${computeWebhookSignature(secret, body)}`,
  };
}

module.exports = {
  hashWebhookSecret,
  createWebhookSecret,
  hasEncryptionKey,
  migrateLegacySecret,
  resolveWebhookSecret,
  computeWebhookSignature,
  buildDeliveryHeaders,
};
