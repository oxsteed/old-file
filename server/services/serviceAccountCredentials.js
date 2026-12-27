'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const applicantContact=[{alias:'u',prefix:'owner',fields:{email:'applicant_email'},deleted:'null'}];


/**
 * Service-account credential inventory (Group 19 slice 4, items 961 /
 * G19-A8, G19-A2, G19-A15; D-1371..D-1377).
 *
 * One row per live machine credential, from two origins that share the
 * revoke and last-used machinery:
 *   - provisioning-issued credentials: created from the issuance report
 *     (reportIssuance), because the system mints nothing and the owning
 *     team reports a free-text reference out of band;
 *   - business API keys (oxs_live_...): created at (re)generation time,
 *     so a key has an inventory row to revoke and a last-used stamp.
 *
 * Nothing secret is stored here: a provisioning row holds the SHA-256
 * fingerprint of the reported reference (never the credential itself,
 * which the system never sees); an API-key row holds the key hash (the
 * same SHA-256 digest business_integrations already stores) plus the
 * last four characters. API responses carry only a fingerprint prefix.
 *
 * Revoke is enforced at the use point, not just on the row: revoking
 * the current business_api_key also clears the live and grace hashes
 * from business_integrations and revokes every grace inventory row in
 * the same transaction (G19R2-B2), so the API-key middleware 401s
 * those keys immediately; revoking a grace key alone leaves the
 * current key working. Provisioning-issued credentials
 * have no auth path that presents them yet (D-1373), so their revoke is
 * recorded and audit-logged now and enforced by the first auth path
 * that consults the inventory.
 */

const crypto = require('crypto');
const pool = require('../db');
const logger = require('../utils/logger');
const triage = require('./access/triage');
const reviewService = require('./access/reviewService');

const CREDENTIAL_TYPES = Object.freeze([
  'service_account', 'device', 'partner', 'staff_account', 'business_api_key',
]);

const API_KEY_SCOPE = 'read-only';

// The request kind is the scope as far as the system knows: the issuing
// team reports a reference, never a granted scope, so the kind (not an
// invented permission list) is what the row records (D-1371).
function credentialTypeForKind(kind) {
  switch (kind) {
    case 'service_account': return 'service_account';
    case 'device': return 'device';
    case 'partner_application': return 'partner';
    case 'staff_reviewer':
    case 'staff_support':
    case 'staff_operations': return 'staff_account';
    default: return 'service_account';
  }
}

function fingerprintForReference(reference) {
  return crypto.createHash('sha256').update(String(reference).trim()).digest('hex');
}

function fingerprintPrefix(fingerprint) {
  return fingerprint ? String(fingerprint).slice(0, 12) : null;
}

function err(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  error.code = code;
  return error;
}

/** Public shape: fingerprint prefix only, never the full digest. */
function serialize(row) {
  if (!row) return null;
  if(contactRead.encrypted && Object.hasOwn(row,'__uc_owner_id'))row=contactRead.hydrateJoined(row,applicantContact);
  return {
    id: String(row.id),
    credentialType: row.credential_type,
    scope: row.scope,
    businessId: row.business_id != null ? Number(row.business_id) : null,
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    applicantName: row.applicant_name || null,
    applicantEmail: row.applicant_email || null,
    provisioningRequestId: row.provisioning_request_id
      ? String(row.provisioning_request_id) : null,
    requestKind: row.request_kind || null,
    fingerprintPrefix: fingerprintPrefix(row.reference_fingerprint),
    keyLast4: row.key_last4 || null,
    status: row.status,
    expiresAt: row.expires_at || null,
    expiryUnknown: row.expires_at == null,
    lastUsedAt: row.last_used_at || null,
    issuedAt: row.issued_at || null,
    issuedBy: row.issued_by ? String(row.issued_by) : null,
    revokedAt: row.revoked_at || null,
    revokedBy: row.revoked_by ? String(row.revoked_by) : null,
    revokeReason: row.revoke_reason || null,
    createdAt: row.created_at || null,
  };
}

const LIST_SELECT = `
  SELECT c.*,
         u.first_name || ' ' || u.last_name AS applicant_name,
         ${contactRead.projectJoined(applicantContact)},
         r.kind AS request_kind
    FROM service_account_credentials c
    LEFT JOIN users u ON u.id = c.owner_user_id
    LEFT JOIN signup_provisioning_requests r ON r.id = c.provisioning_request_id
`;

/**
 * Create the inventory row for an issued provisioning report. Runs on
 * the caller's transaction client, in the same transaction as the
 * issuance report, so a row and its report can never disagree. The
 * reference is required (D-1292) and already validated by reportIssuance.
 * Expiry is NULL: the issuing system reports no expiry, and none is
 * invented (D-1371).
 */
async function createFromIssuance(client, { request, reference, reviewerId }) {
  const cleanReference = String(reference).trim();
  const { rows } = await client.query(
    `INSERT INTO service_account_credentials
       (provisioning_request_id, owner_user_id, credential_type, scope,
        reference, reference_fingerprint, issued_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      request.id,
      request.user_id,
      credentialTypeForKind(request.kind),
      request.kind,
      cleanReference,
      fingerprintForReference(cleanReference),
      reviewerId || null,
    ],
  );
  return rows[0];
}

/**
 * Record a freshly minted business API key as an inventory row, and
 * retire the row of the key it supersedes: the old row's expiry becomes
 * the grace deadline, so the old key's inventory state matches what the
 * middleware enforces (D-1375). Runs on the caller's transaction
 * client, in the same transaction as the config upsert.
 */
async function recordBusinessApiKey(client, {
  businessId, ownerUserId, keyHash, keyLast4, actorId,
  previousKeyHash = null, graceUntil = null,
}) {
  if (previousKeyHash && graceUntil) {
    await client.query(
      `UPDATE service_account_credentials
          SET expires_at = $2, updated_at = NOW()
        WHERE business_id = $1 AND credential_type = 'business_api_key'
          AND key_hash = $3 AND status = 'active' AND expires_at IS NULL`,
      [businessId, graceUntil, previousKeyHash],
    );
  }
  const { rows } = await client.query(
    `INSERT INTO service_account_credentials
       (business_id, owner_user_id, credential_type, scope,
        reference_fingerprint, key_hash, key_last4, issued_by)
     VALUES ($1, $2, 'business_api_key', $3, $4, $4, $5, $6)
     RETURNING *`,
    [businessId, ownerUserId, API_KEY_SCOPE, keyHash, keyLast4, actorId || null],
  );
  return rows[0];
}

/** Find the inventory row for one key hash, if the key was inventoried. */
async function findByKeyHash(keyHash, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM service_account_credentials WHERE key_hash = $1',
    [keyHash],
  );
  return rows[0] || null;
}

async function findById(id, db = pool) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
  const { rows } = await db.query(
    `${LIST_SELECT} WHERE c.id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** Stamp last_used_at after a credential was presented and verified. */
async function touchLastUsed(id, db = pool) {
  await db.query(
    `UPDATE service_account_credentials
        SET last_used_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [id],
  );
}

/**
 * Admin inventory list, scoped to the reviewer's provisioning kinds
 * (D-1372): a super_admin sees every row; a platform reviewer sees
 * rows for requests of kinds they may review, plus business_api_key
 * rows (platform credentials, visible to any provisioning reviewer);
 * anyone else sees nothing and gets a 403, never an empty list that
 * looks like "no credentials exist".
 */
async function listForAdmin({ reviewer, status = null, credentialType = null, businessId = null }) {
  if (!reviewer || !reviewer.id) throw err(403, 'decision_not_permitted', 'You cannot review service-account credentials.');
  const scope = await reviewService.loadReviewer(reviewer);
  const visible = triage.visibleProvisioningKinds(scope);
  if (!visible.length) throw err(403, 'decision_not_permitted', 'You cannot review service-account credentials.');
  const where = [];
  const params = [];
  if (!scope.isSuper) {
    where.push(`(r.kind = ANY($${params.length + 1}::text[]) OR c.credential_type = 'business_api_key')`);
    params.push(visible);
  }
  if (status) {
    if (!['active', 'revoked'].includes(status)) throw err(400, 'validation_failed', 'Unknown credential status.');
    where.push(`c.status = $${params.length + 1}`);
    params.push(status);
  }
  if (credentialType) {
    if (!CREDENTIAL_TYPES.includes(credentialType)) throw err(400, 'validation_failed', 'Unknown credential type.');
    where.push(`c.credential_type = $${params.length + 1}`);
    params.push(credentialType);
  }
  if (businessId != null) {
    const id = Number(businessId);
    if (!Number.isInteger(id)) throw err(400, 'validation_failed', 'Unknown business.');
    where.push(`c.business_id = $${params.length + 1}`);
    params.push(id);
  }
  const { rows } = await pool.query(
    `${LIST_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY c.created_at DESC, c.id DESC LIMIT 200`,
    params,
  );
  return { credentials: rows.map(serialize) };
}

/** The applicant/owner's own credentials: owner-scoped, never another party's. */
async function listForOwner({ userId }) {
  if (!userId) throw err(401, 'unauthorized', 'Sign in to view your credentials.');
  const { rows } = await pool.query(
    `${LIST_SELECT} WHERE c.owner_user_id = $1 ORDER BY c.created_at DESC, c.id DESC LIMIT 200`,
    [userId],
  );
  return { credentials: rows.map(serialize) };
}

/**
 * Revoke a credential. The row is marked revoked with who/when/why, a
 * history row records it on the provisioning request (or a business
 * audit row for a business API key), and for a business API key the
 * live and grace hashes are cleared from business_integrations in the
 * same transaction, so the middleware refuses the key from that moment
 * (D-1372). A second revoke 409s.
 */
async function revoke({ reviewerId, id, reason = null, db = pool }) {
  if (!reviewerId) throw err(403, 'decision_not_permitted', 'You cannot revoke service-account credentials.');
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Credential not found.');
  if (reason != null && (typeof reason !== 'string' || reason.length > 500)) {
    throw err(400, 'validation_failed', 'Reason too long.');
  }
  const scope = await reviewService.loadReviewer({ id: reviewerId });
  const visible = triage.visibleProvisioningKinds(scope);
  if (!visible.length) throw err(403, 'decision_not_permitted', 'You cannot revoke service-account credentials.');

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM service_account_credentials WHERE id = $1 FOR UPDATE',
      [id],
    );
    const row = rows[0];
    if (!row) throw err(404, 'not_found', 'Credential not found.');
    if (!scope.isSuper) {
      const kindRow = row.provisioning_request_id
        ? (await client.query('SELECT kind FROM signup_provisioning_requests WHERE id = $1', [row.provisioning_request_id])).rows[0]
        : null;
      const kindVisible = kindRow ? visible.includes(kindRow.kind) : row.credential_type === 'business_api_key';
      if (!kindVisible) throw err(403, 'decision_not_permitted', 'You cannot revoke this credential.');
    }
    if (row.status === 'revoked') {
      const error = err(409, 'invalid_transition', 'This credential has already been revoked.');
      error.current = serialize(row);
      throw error;
    }
    const cleanReason = reason ? String(reason).trim().slice(0, 500) || null : null;
    const { rows: updated } = await client.query(
      `UPDATE service_account_credentials
          SET status = 'revoked', revoked_at = NOW(), revoked_by = $2,
              revoke_reason = $3, updated_at = NOW()
        WHERE id = $1 AND status = 'active'
        RETURNING *`,
      [id, reviewerId, cleanReason],
    );
    if (!updated.length) throw err(409, 'invalid_transition', 'This credential has already been revoked.');
    const revoked = updated[0];
    if (revoked.provisioning_request_id) {
      // D-1052's pattern: the history row rides the row version AFTER
      // the mutation, so the request version is bumped under its lock
      // first; reusing the current version would collide with the
      // history row of the mutation that set it.
      const { rows: locked } = await client.query(
        'SELECT version, status FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE',
        [revoked.provisioning_request_id],
      );
      if (locked.length) {
        const { rows: bumped } = await client.query(
          `UPDATE signup_provisioning_requests
              SET version = version + 1, updated_at = NOW()
            WHERE id = $1 RETURNING version`,
          [revoked.provisioning_request_id],
        );
        await client.query(
          `INSERT INTO signup_provisioning_decisions
             (request_id, action, from_status, to_status, request_version, actor_id, actor_type, decision_note)
           VALUES ($1, 'credential_revoked', $2, $2, $3, $4, 'reviewer', $5)`,
          [revoked.provisioning_request_id, locked[0].status, Number(bumped[0].version), reviewerId, cleanReason],
        );
      }
    }
    if (revoked.credential_type === 'business_api_key' && revoked.business_id != null) {
      // Group 19 slice 5 (D-1386/D-1383): the live key lives on the
      // PRODUCTION row only, and stripping it is a config change, so it
      // versions.
      // G19R2-B2: grace keys authenticate through their inventory
      // rows, so revoking the CURRENT key must also revoke every
      // grace row (the old single-slot clear killed the grace key
      // with it; that contract is preserved, and a later regeneration
      // cannot revive a pre-revoke grace key). Revoking a grace key
      // alone leaves the current key working: only its own inventory
      // row (already revoked above) and, when it is the mirrored
      // previous slot, that slot are cleared.
      const { rows: configRows } = await client.query(
        `SELECT config_json FROM business_integrations
          WHERE business_id = $1 AND integration_type = 'api_access'
            AND environment = 'production'
          FOR UPDATE`,
        [revoked.business_id],
      );
      const liveConfig = (configRows[0] && configRows[0].config_json) || {};
      const revokingCurrent = liveConfig.api_key_hash === revoked.key_hash;
      const revokingPreviousSlot = liveConfig.previous_api_key_hash === revoked.key_hash;
      let clearedRows = [];
      if (revokingCurrent || revokingPreviousSlot) {
        const strip = revokingCurrent
          ? `- 'api_key_hash' - 'api_key_last4'
                - 'previous_api_key_hash' - 'previous_api_key_last4' - 'previous_api_key_expires_at'`
          : `- 'previous_api_key_hash' - 'previous_api_key_last4' - 'previous_api_key_expires_at'`;
        ({ rows: clearedRows } = await client.query(
          `UPDATE business_integrations
              SET config_json = config_json ${strip},
                  updated_at = NOW()
            WHERE business_id = $1 AND integration_type = 'api_access' AND environment = 'production'
            RETURNING id, config_json`,
          [revoked.business_id],
        ));
      }
      if (revokingCurrent) {
        await client.query(
          `UPDATE service_account_credentials
              SET status = 'revoked', revoked_at = NOW(), revoked_by = $2,
                  revoke_reason = COALESCE($3, 'current_key_revoked'), updated_at = NOW()
            WHERE business_id = $1 AND credential_type = 'business_api_key'
              AND status = 'active' AND expires_at IS NOT NULL AND id <> $4`,
          [revoked.business_id, reviewerId, cleanReason, revoked.id],
        );
      }
      if (clearedRows[0]) {
        const { recordConfigVersion } = require('./businessIntegrationConfigVersions');
        await recordConfigVersion(client, {
          integrationId: clearedRows[0].id,
          config: clearedRows[0].config_json || {},
          createdById: reviewerId,
        });
      }
      await client.query(
        `INSERT INTO business_audit_log
           (business_id, actor_user_id, action, target_type, target_id, after_state)
         VALUES ($1, $2, 'business.integration.api_key_revoked', 'service_account_credential', $3, $4::jsonb)`,
        [revoked.business_id, reviewerId, String(revoked.id), JSON.stringify({ key_last4: revoked.key_last4, reason: cleanReason })],
      );
    }
    await client.query('COMMIT');
    return { credential: serialize((await findById(id, pool)) || revoked) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

module.exports = {
  CREDENTIAL_TYPES,
  API_KEY_SCOPE,
  credentialTypeForKind,
  fingerprintForReference,
  fingerprintPrefix,
  serialize,
  createFromIssuance,
  recordBusinessApiKey,
  findByKeyHash,
  findById,
  touchLastUsed,
  listForAdmin,
  listForOwner,
  revoke,
};
