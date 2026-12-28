'use strict';

/**
 * #41 (D-1575): the lender agreement is pinned on the server.
 *
 * The server owns the current version and the canonical text the member
 * sees (today: the existing English title and intro of the setup screen;
 * the full agreement text is supplied by OxSteed legal and replaces
 * DOCUMENT when it is ready, together with a new VERSION). Signing must
 * name both the current version and the SHA-256 of that text, and records
 * the signer's IP address and user agent as evidence. A stale client gets
 * 409 and re-reads the agreement instead of signing an old version.
 */

const crypto = require('crypto');
const pool = require('../../db');
const AppError = require('../../utils/appError');
const { withTransaction } = require('../../utils/transaction');
const { recordLenderAudit } = require('./audit');

const VERSION = 'lender-agreement-1';
const DOCUMENT = Object.freeze({
  title: 'Lender agreement',
  body: 'Sign the lender participation agreement to finish activation.',
});

function documentHash(version = VERSION, doc = DOCUMENT) {
  return crypto.createHash('sha256').update(`${version}\n${doc.title}\n${doc.body}`, 'utf8').digest('hex');
}

function currentAgreement() {
  return { version: VERSION, documentHash: documentHash() };
}

function clip(value, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, max) : null;
}

async function signAgreement({ userId, agreementVersion, documentHash: clientHash, ip, userAgent }) {
  const current = currentAgreement();
  if (String(agreementVersion || '') !== current.version || String(clientHash || '').toLowerCase() !== current.documentHash) {
    throw new AppError('The agreement was updated. Review it and sign again.', 409, 'lender_agreement_outdated', {
      currentVersion: current.version,
      documentHash: current.documentHash,
    });
  }
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE lender_profiles
          SET agreement_version = $2::varchar,
              agreement_signed_at = CASE WHEN agreement_version = $2::varchar AND agreement_document_hash = $3::bpchar
                                         THEN agreement_signed_at ELSE NOW() END,
              agreement_document_hash = $3::bpchar,
              agreement_ip = COALESCE(CASE WHEN agreement_version = $2::varchar AND agreement_document_hash = $3::bpchar THEN agreement_ip END, $4),
              agreement_user_agent = COALESCE(CASE WHEN agreement_version = $2::varchar AND agreement_document_hash = $3::bpchar THEN agreement_user_agent END, $5),
              status = CASE WHEN bank_account_linked_at IS NOT NULL THEN 'active' ELSE status END,
              updated_at = NOW()
        WHERE user_id = $1
        RETURNING *`,
      [userId, current.version, current.documentHash, clip(ip, 64), clip(userAgent, 512)],
    );
    if (!rows[0]) throw new AppError('Not found', 404, 'not_found');
    const { rows: existing } = await client.query(
      `SELECT id FROM lender_agreement_signatures
        WHERE user_id = $1 AND agreement_version = $2 AND document_hash = $3 LIMIT 1`,
      [userId, current.version, current.documentHash],
    );
    if (!existing[0]) {
      await client.query(
        `INSERT INTO lender_agreement_signatures (user_id, agreement_version, document_hash, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, current.version, current.documentHash, clip(ip, 64), clip(userAgent, 512)],
      );
      await recordLenderAudit(client, {
        eventType: 'lender_agreement_signed',
        entityType: 'lender_profile',
        entityId: userId,
        actorUserId: userId,
        payload: { agreementVersion: current.version, documentHash: current.documentHash },
      });
    }
    return { profile: rows[0], replayed: Boolean(existing[0]) };
  }, 'lender_agreement_sign');
}

module.exports = { VERSION, DOCUMENT, documentHash, currentAgreement, signAgreement };
