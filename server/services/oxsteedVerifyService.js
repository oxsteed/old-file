'use strict';
// OxSteed Verify service (approved spec 2026-12-15, section 17).
// Quality and long-term stability over speed. Identity fails closed:
// uncertain match means review or refusal with an explained path,
// never a guess. No function here returns an embedding, a face, a
// document image, or a candidate identity. Deduplication answers
// duplicate, review, or clear inside one named purpose scope; it
// cannot answer who a face is.
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const vc = require('./verifyCrypto');

function fail(msg, code, status = 400) { throw new AppError(msg, status, code); }

const CONFIG_DEFAULTS = {
  enrollment_enabled: true,
  dedup_enabled: true,
  external_api_enabled: true,
  credential_issuance_enabled: true,
  dedup_match_threshold: 0.62,
  dedup_review_threshold: 0.50,
  face_match_threshold: 0.55,
  credential_ttl_days: 90,
  printed_card_first_free: true,
  printed_card_price_minor: 0,
  embedding_retention: 'account_life_plus_legal_minimum',
  didit_retention: 'shortest_delete_with_session',
  tier0_monthly_ceiling_htg_minor: 1500000,
  dedup_scan_limit: 200000,
  pricing: {
    document_check: { USD: 33, HTG: 4500 },
    liveness_face_match: { USD: 25, HTG: 3400 },
    dedup_check: { USD: 20, HTG: 2700 },
    tier_attestation: { USD: 10, HTG: 1400 },
    assisted_enrollment: { USD: 150, HTG: 20000 },
  },
  policy_version: '2026-12-15',
};
const CONSENT_PURPOSES = ['face_dedup', 'face_match', 'document_check', 'tier_attestation', 'assisted_enrollment'];
const FACE_PURPOSES = ['face_dedup', 'face_match'];

async function getConfig(client = pool) {
  const { rows } = await client.query('SELECT key, value FROM verify_config');
  const cfg = { ...CONFIG_DEFAULTS };
  for (const r of rows) cfg[r.key] = r.value;
  return cfg;
}
async function setConfig({ key, value, actorUserId }) {
  if (!(key in CONFIG_DEFAULTS)) fail('Unknown verify config key', 'verify_config_key_invalid');
  const expected = typeof CONFIG_DEFAULTS[key];
  if (expected === 'boolean' && typeof value !== 'boolean') {
    fail(`${key} must be a boolean`, 'verify_config_value_invalid');
  }
  if (expected === 'number' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    fail(`${key} must be a non-negative number`, 'verify_config_value_invalid');
  }
  if (key.endsWith('_threshold') && value > 1) {
    fail(`${key} must be between 0 and 1`, 'verify_config_value_invalid');
  }
  await pool.query(
    `INSERT INTO verify_config(key, value, updated_by) VALUES ($1,$2::jsonb,$3)
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [key, JSON.stringify(value), actorUserId || null]);
  await audit(pool, { actorUserId, action: 'config_set', detail: { key } });
  return getConfig();
}
async function audit(client, { actorUserId = null, identityId = null, tenantId = null, action, detail = {} }) {
  await client.query(
    `INSERT INTO verify_audit_log(actor_user_id, identity_id, tenant_id, action, detail)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [actorUserId, identityId, tenantId, action, JSON.stringify(detail)]);
}
function publicIdentity(row) {
  if (!row) return null;
  return {
    id: row.id, oxsteedId: row.oxsteed_id, entityType: row.entity_type,
    tier: row.tier, status: row.status, displayName: row.display_name,
    countryCode: row.country_code, enrolledVia: row.enrolled_via,
    createdAt: row.created_at, updatedAt: row.updated_at,
    notGovernmentId: true,
  };
}
async function identityForUser(client, userId, lock = false) {
  const { rows } = await client.query(
    `SELECT * FROM verify_identities WHERE user_id=$1 ${lock ? 'FOR UPDATE' : ''}`, [userId]);
  return rows[0] || null;
}
async function requireIdentity(client, userId, lock = false) {
  const identity = await identityForUser(client, userId, lock);
  if (!identity) fail('No OxSteed Verify identity yet. Enroll first.', 'verify_identity_missing', 404);
  if (identity.status !== 'active') fail('This identity is not active', 'verify_identity_inactive', 403);
  return identity;
}
async function recordTierEvent(client, identity, toTier, evidence, actorUserId) {
  const { rows } = await client.query(
    `SELECT event_hash FROM verify_tier_events WHERE identity_id=$1
     ORDER BY created_at DESC, id DESC LIMIT 1`, [identity.id]);
  const prevHash = rows[0] ? rows[0].event_hash : null;
  const eventHash = vc.sha256(JSON.stringify({
    identityId: identity.id, from: identity.tier, to: toTier,
    evidence, actorUserId: actorUserId || null, prevHash,
    at: new Date().toISOString(),
  }));
  await client.query(
    `INSERT INTO verify_tier_events(identity_id, from_tier, to_tier, evidence, actor_user_id, prev_hash, event_hash)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)`,
    [identity.id, identity.tier, toTier, JSON.stringify(evidence || {}), actorUserId || null, prevHash, eventHash]);
  await client.query(
    'UPDATE verify_identities SET tier=$1, updated_at=now() WHERE id=$2', [toTier, identity.id]);
  identity.tier = toTier;
  return eventHash;
}

// ── Enrollment ──────────────────────────────────────────────────────
// Tier 0 provisional: account plus age attestation. The non-biometric
// path always exists; face raises limits, absence never locks a
// person out of basic cash-in.
async function enroll({ userId, dateOfBirth, displayName = null, countryCode = null,
  enrolledVia = 'self', stationId = null, entityType = 'person' }) {
  const cfg = await getConfig();
  if (!cfg.enrollment_enabled) fail('Verify enrollment is currently off', 'verify_enrollment_disabled', 503);
  const { birthYear } = vc.ageGate(dateOfBirth);
  if (!['self', 'assisted', 'diaspora_sponsor'].includes(enrolledVia)) {
    fail('enrolledVia is invalid', 'verify_enrolled_via_invalid');
  }
  if (entityType !== 'person') {
    fail('Business, station, and circle OxSteed IDs are issued through their own verification, not self-enrollment',
      'verify_entity_type_not_self_serve', 403);
  }
  const cc = countryCode ? String(countryCode).toUpperCase() : null;
  if (cc && !/^[A-Z]{2}$/.test(cc)) fail('countryCode must be two letters', 'verify_country_invalid');
  const existing = await identityForUser(pool, userId);
  if (existing) return { identity: publicIdentity(existing), alreadyEnrolled: true };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const identity = await withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO verify_identities
             (user_id, oxsteed_id, entity_type, display_name, birth_year,
              age_attested_at, country_code, enrolled_via, station_id)
           VALUES ($1,$2,$3,$4,$5,now(),$6,$7,$8) RETURNING *`,
          [userId, vc.generateOxsteedId(entityType), entityType,
            displayName ? String(displayName).slice(0, 160) : null,
            birthYear, cc, enrolledVia, stationId]);
        const row = rows[0];
        await recordTierEvent(client, { ...row, tier: 0 }, 0,
          { kind: 'enrollment', enrolledVia }, userId);
        await audit(client, { actorUserId: userId, identityId: row.id, action: 'enrolled', detail: { enrolledVia } });
        return row;
      }, 'verify_enroll');
      return { identity: publicIdentity(identity), alreadyEnrolled: false };
    } catch (err) {
      if (err && err.code === '23505') {
        const raced = await identityForUser(pool, userId);
        if (raced) return { identity: publicIdentity(raced), alreadyEnrolled: true };
        continue; // OxSteed ID collision: mint another.
      }
      throw err;
    }
  }
  fail('Could not assign an OxSteed ID. Try again.', 'verify_id_assign_failed', 503);
}

async function getMyIdentity(userId) {
  const identity = await identityForUser(pool, userId);
  const cfg = await getConfig();
  const capabilities = {
    embeddingConfigured: vc.embeddingKeyConfigured(),
    credentialConfigured: vc.credentialKeysConfigured(),
    diditConfigured: Boolean(process.env.DIDIT_API_KEY),
    enrollmentEnabled: Boolean(cfg.enrollment_enabled),
    dedupEnabled: Boolean(cfg.dedup_enabled),
    tier0MonthlyCeilingHtgMinor: cfg.tier0_monthly_ceiling_htg_minor,
    printedCardFirstFree: Boolean(cfg.printed_card_first_free),
    policyVersion: cfg.policy_version,
  };
  if (!identity) return { identity: null, capabilities };
  const [consents, credentials, tierEvents, trusted] = await Promise.all([
    pool.query(`SELECT id, purpose, locale, policy_version, granted_at, revoked_at, evidence
                FROM verify_consent_receipts WHERE identity_id=$1 ORDER BY granted_at DESC`, [identity.id]),
    pool.query(`SELECT id, kind, claims, issued_at, expires_at, revoked_at, printed_free
                FROM verify_credentials WHERE identity_id=$1 ORDER BY issued_at DESC LIMIT 50`, [identity.id]),
    pool.query(`SELECT from_tier, to_tier, evidence, event_hash, created_at
                FROM verify_tier_events WHERE identity_id=$1 ORDER BY created_at DESC LIMIT 50`, [identity.id]),
    pool.query(`SELECT trusted_user_id, created_at FROM verify_trusted_persons WHERE identity_id=$1`, [identity.id]),
  ]);
  return {
    identity: publicIdentity(identity), capabilities,
    consents: consents.rows, credentials: credentials.rows,
    tierEvents: tierEvents.rows, trustedPersons: trusted.rows,
  };
}

// ── Consent ─────────────────────────────────────────────────────────
async function activeConsent(client, identityId, purpose) {
  const { rows } = await client.query(
    `SELECT * FROM verify_consent_receipts
     WHERE identity_id=$1 AND purpose=$2 AND revoked_at IS NULL
     ORDER BY granted_at DESC LIMIT 1`, [identityId, purpose]);
  return rows[0] || null;
}
async function grantConsent({ userId, purpose, locale = 'en', evidence = {} }) {
  if (!CONSENT_PURPOSES.includes(purpose)) fail('Unknown consent purpose', 'verify_consent_purpose_invalid');
  const cfg = await getConfig();
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    const existing = await activeConsent(client, identity.id, purpose);
    if (existing && purpose !== 'tier_attestation') return { consent: existing, alreadyGranted: true };
    const { rows } = await client.query(
      `INSERT INTO verify_consent_receipts(identity_id, purpose, locale, policy_version, evidence)
       VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING *`,
      [identity.id, purpose, String(locale).slice(0, 10), cfg.policy_version,
        JSON.stringify(evidence || {})]);
    await audit(client, { actorUserId: userId, identityId: identity.id, action: 'consent_granted', detail: { purpose } });
    return { consent: rows[0], alreadyGranted: false };
  }, 'verify_consent_grant');
}
async function wipeEmbeddings(client, identity, scope, actorUserId) {
  const { rows } = await client.query(
    `UPDATE verify_embeddings SET ciphertext=NULL, iv=NULL, auth_tag=NULL, deleted_at=now()
     WHERE identity_id=$1 AND deleted_at IS NULL RETURNING id`, [identity.id]);
  const receiptHash = vc.sha256(JSON.stringify({
    identityId: identity.id, scope, count: rows.length, at: new Date().toISOString(),
  }));
  const { rows: receipt } = await client.query(
    `INSERT INTO verify_deletion_receipts(identity_id, scope, deleted_count, receipt_hash)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [identity.id, scope, rows.length, receiptHash]);
  // Face gone means the tier face earned goes with it, and every live
  // credential is revoked so a stale QR cannot keep proving tier.
  if (identity.tier >= 1) {
    await recordTierEvent(client, identity, 0, { kind: 'face_revoked', scope }, actorUserId);
  }
  await client.query(
    `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='face_revoked'
     WHERE identity_id=$1 AND revoked_at IS NULL`, [identity.id]);
  await audit(client, {
    actorUserId, identityId: identity.id, action: 'embeddings_deleted',
    detail: { scope, count: rows.length },
  });
  return receipt[0];
}
async function revokeConsent({ userId, purpose }) {
  if (!CONSENT_PURPOSES.includes(purpose)) fail('Unknown consent purpose', 'verify_consent_purpose_invalid');
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    const { rowCount } = await client.query(
      `UPDATE verify_consent_receipts SET revoked_at=now()
       WHERE identity_id=$1 AND purpose=$2 AND revoked_at IS NULL`, [identity.id, purpose]);
    let deletionReceipt = null;
    if (FACE_PURPOSES.includes(purpose)) {
      // Revoking either face purpose deletes the template. Keeping a
      // template for the other purpose after a face revocation would
      // break the promise the consent screen made.
      await client.query(
        `UPDATE verify_consent_receipts SET revoked_at=now()
         WHERE identity_id=$1 AND purpose = ANY($2) AND revoked_at IS NULL`,
        [identity.id, FACE_PURPOSES]);
      deletionReceipt = await wipeEmbeddings(client, identity, `consent_revoked:${purpose}`, userId);
    }
    await audit(client, { actorUserId: userId, identityId: identity.id, action: 'consent_revoked', detail: { purpose } });
    return { revoked: rowCount > 0, deletionReceipt, tier: identity.tier };
  }, 'verify_consent_revoke');
}
async function deleteMyEmbeddings({ userId }) {
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    await client.query(
      `UPDATE verify_consent_receipts SET revoked_at=now()
       WHERE identity_id=$1 AND purpose = ANY($2) AND revoked_at IS NULL`,
      [identity.id, FACE_PURPOSES]);
    const deletionReceipt = await wipeEmbeddings(client, identity, 'user_delete_request', userId);
    return { deletionReceipt, tier: identity.tier };
  }, 'verify_delete_embeddings');
}

// ── Deduplication and face enrollment ───────────────────────────────
function rejectRawImages(body) {
  for (const key of ['image', 'photo', 'selfie', 'faceImage', 'documentImage', 'fingerprint']) {
    if (body && body[key] !== undefined) {
      fail('Raw images and fingerprints are never accepted or stored. Send the model embedding only.',
        'verify_raw_biometric_rejected');
    }
  }
}
async function dedupScan(client, { vector, tenantId = null, excludeIdentityId = null, cfg }) {
  const { rows } = await client.query(
    `SELECT identity_id, ciphertext, iv, auth_tag, dimensions FROM verify_embeddings
     WHERE purpose='face_dedup' AND deleted_at IS NULL
       AND tenant_id IS NOT DISTINCT FROM $1
       AND ($2::uuid IS NULL OR identity_id <> $2)`,
    [tenantId, excludeIdentityId]);
  if (rows.length > (cfg.dedup_scan_limit || 200000)) {
    // Linear decrypt-and-compare is the honest v1. Past the cap the
    // check refuses rather than silently sampling; an ANN index over
    // encrypted-at-rest vectors is the named scale follow-up.
    fail('Deduplication scope is beyond the safe scan limit; manual review required',
      'verify_dedup_scope_too_large', 503);
  }
  let best = null;
  let mismatched = 0;
  for (const row of rows) {
    if (row.dimensions !== vector.length) { mismatched += 1; continue; }
    let stored;
    try {
      stored = vc.decryptEmbedding(row, tenantId);
    } catch (err) {
      if (err instanceof AppError) throw err;
      // Wrong or rotated key: refuse the check, never guess a verdict.
      fail('Stored face templates cannot be read with the configured key',
        'verify_embedding_unreadable', 503);
    }
    const score = vc.cosineSimilarity(vector, stored);
    if (score !== null && (best === null || score > best)) best = score;
  }
  return { bestScore: best, scanned: rows.length, mismatched };
}
async function enrollEmbedding({ userId, embedding, modelId, livenessVerdict }) {
  const cfg = await getConfig();
  if (!cfg.dedup_enabled) fail('Face deduplication is currently off', 'verify_dedup_disabled', 503);
  if (livenessVerdict !== 'pass') {
    fail('A passing liveness verdict is required before face enrollment', 'verify_liveness_required');
  }
  if (!modelId) fail('modelId is required', 'verify_model_required');
  const vector = vc.validateEmbedding(embedding);
  // Encrypt first: a missing key fails closed before any DB write.
  const encrypted = vc.encryptEmbedding(vector, null);
  const outcome = await withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    const consent = await activeConsent(client, identity.id, 'face_dedup');
    if (!consent) fail('Face consent is required before enrollment', 'verify_consent_required', 403);
    const { bestScore, scanned, mismatched } = await dedupScan(client, {
      vector, tenantId: null, excludeIdentityId: identity.id, cfg,
    });
    // Templates from another model version cannot be compared; that
    // uncertainty goes to review instead of reading as clear.
    const verdict = mismatched > 0 && bestScore === null ? 'review' : vc.dedupVerdict(bestScore, {
      matchThreshold: cfg.dedup_match_threshold, reviewThreshold: cfg.dedup_review_threshold,
    });
    await audit(client, {
      actorUserId: userId, identityId: identity.id, action: 'dedup_checked',
      detail: { verdict, scanned },
    });
    if (verdict === 'duplicate') {
      await client.query(
        `INSERT INTO verify_review_queue(identity_id, kind, verdict, score)
         VALUES ($1,'dedup_borderline','duplicate',$2)`, [identity.id, bestScore]);
      // Commit the queue entry and audit first, refuse after. A
      // throw inside the transaction would roll back the evidence.
      return { duplicate: true };
    }
    await client.query(
      `INSERT INTO verify_embeddings
         (identity_id, tenant_id, purpose, model_id, dimensions, ciphertext, iv, auth_tag, key_version)
       VALUES ($1,NULL,'face_dedup',$2,$3,$4,$5,$6,$7)
       ON CONFLICT (identity_id, purpose, (COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)))
         WHERE deleted_at IS NULL
       DO UPDATE SET model_id=EXCLUDED.model_id, dimensions=EXCLUDED.dimensions,
         ciphertext=EXCLUDED.ciphertext, iv=EXCLUDED.iv, auth_tag=EXCLUDED.auth_tag`,
      [identity.id, String(modelId).slice(0, 120), encrypted.dimensions,
        encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.keyVersion]);
    if (verdict === 'review') {
      const { rows } = await client.query(
        `INSERT INTO verify_review_queue(identity_id, kind, verdict, score)
         VALUES ($1,'dedup_borderline','review',$2) RETURNING id`, [identity.id, bestScore]);
      return { verdict, tier: identity.tier, reviewId: rows[0].id };
    }
    if (identity.tier < 1) {
      await recordTierEvent(client, identity, 1,
        { kind: 'face_dedup_clear', modelId: String(modelId).slice(0, 120) }, userId);
    }
    return { verdict, tier: identity.tier };
  }, 'verify_enroll_embedding');
  if (outcome.duplicate) {
    // Never reveal which enrollment matched, or that a specific
    // person exists. Explained path: recovery or station procedure.
    fail('This face appears to be enrolled already. Use account recovery or visit a station for help.',
      'verify_duplicate_face', 409);
  }
  return outcome;
}
async function faceMatch({ userId, embedding }) {
  const cfg = await getConfig();
  const vector = vc.validateEmbedding(embedding);
  const identity = await requireIdentity(pool, userId);
  const consent = await activeConsent(pool, identity.id, 'face_match')
    || await activeConsent(pool, identity.id, 'face_dedup');
  if (!consent) fail('Face consent is required', 'verify_consent_required', 403);
  const { rows } = await pool.query(
    `SELECT ciphertext, iv, auth_tag, dimensions FROM verify_embeddings
     WHERE identity_id=$1 AND purpose='face_dedup' AND tenant_id IS NULL AND deleted_at IS NULL`,
    [identity.id]);
  if (!rows[0]) fail('No enrolled face template for this identity', 'verify_embedding_missing', 404);
  // One-to-one against the caller's own template only. There is no
  // one-to-many identification path in this service.
  const score = rows[0].dimensions === vector.length
    ? vc.cosineSimilarity(vector, vc.decryptEmbedding(rows[0], null)) : null;
  const verdict = score !== null && score >= cfg.face_match_threshold ? 'match' : 'no_match';
  await audit(pool, {
    actorUserId: userId, identityId: identity.id, action: 'face_match_checked',
    detail: { verdict },
  });
  return { verdict, score: score === null ? null : Number(score.toFixed(4)) };
}

// ── Tier 2 via the Didit bridge ─────────────────────────────────────
// Didit stays the document-check bridge at shortest retention with
// template delete-with-session (operator console setting, named in
// config), replaced at Haitian document parity. Only the verdict is
// read here; no document data crosses into Verify tables.
async function documentTierUpgrade({ userId }) {
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    if (identity.tier < 1) {
      fail('Reach Tier 1 (unique person) before document verification', 'verify_tier_order');
    }
    if (identity.tier >= 2) return { tier: identity.tier, alreadyDocumented: true };
    const { rows } = await client.query(
      'SELECT didit_status, didit_verified_at, identity_verified, id_verified FROM users WHERE id=$1',
      [userId]);
    const u = rows[0] || {};
    const documented = Boolean(u.identity_verified || u.id_verified
      || (u.didit_verified_at && String(u.didit_status || '').toLowerCase() === 'approved'));
    if (!documented) {
      fail('No approved document check on file yet. Complete document verification first.',
        'verify_document_not_approved', 409);
    }
    await recordTierEvent(client, identity, 2,
      { kind: 'document_verified', provider: 'didit_bridge', retention: 'shortest_delete_with_session' },
      userId);
    return { tier: identity.tier, alreadyDocumented: false };
  }, 'verify_document_tier');
}

// ── Credentials ─────────────────────────────────────────────────────
async function issueCredential({ userId, kind = 'qr', stationId = null }) {
  const cfg = await getConfig();
  if (!cfg.credential_issuance_enabled) fail('Credential issuance is currently off', 'verify_credential_disabled', 503);
  if (!['qr', 'wallet_apple', 'wallet_google', 'printed_card'].includes(kind)) {
    fail('Unknown credential kind', 'verify_credential_kind_invalid');
  }
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    let printedFree = false;
    let priceMinor = 0;
    if (kind === 'printed_card') {
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS n FROM verify_credentials
         WHERE identity_id=$1 AND kind='printed_card'`, [identity.id]);
      printedFree = Boolean(cfg.printed_card_first_free) && rows[0].n === 0;
      priceMinor = printedFree ? 0 : Number(cfg.printed_card_price_minor || 0);
    }
    const ttlDays = Number(cfg.credential_ttl_days || 90);
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    const claims = {
      iss: 'oxsteed-verify', sub: identity.oxsteed_id,
      name: identity.tier >= 2 ? (identity.display_name || null) : null,
      tier: identity.tier,
      entity: identity.entity_type, kind, notGovernmentId: true,
      exp: expiresAt.toISOString(),
    };
    const { rows } = await client.query(
      `INSERT INTO verify_credentials(identity_id, kind, claims, expires_at, printed_free, station_id)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6) RETURNING *`,
      [identity.id, kind, JSON.stringify(claims), expiresAt, printedFree, stationId]);
    const credential = rows[0];
    // Sign after insert so the jti is real; a missing signing key
    // fails closed and rolls the row back with the transaction.
    const token = vc.signCredential({ ...claims, jti: credential.id });
    await audit(client, {
      actorUserId: userId, identityId: identity.id, action: 'credential_issued',
      detail: { kind, credentialId: credential.id },
    });
    return {
      credential: {
        id: credential.id, kind, claims, expiresAt: credential.expires_at,
        printedFree, priceMinor,
      },
      token,
      // Wallet pass payload: the signed QR token plus minimized
      // fields. Native Apple .pkpass and Google Wallet JWT signing
      // need operator pass certificates and are parked honestly;
      // nothing here pretends to be a finished wallet file.
      walletPass: kind.startsWith('wallet') ? {
        format: kind, oxsteedId: identity.oxsteed_id, tier: identity.tier,
        displayName: identity.display_name || null, qrToken: token,
        notGovernmentId: true, expiresAt: credential.expires_at,
        nativePassFile: 'pending_operator_pass_certificates',
      } : null,
      printedCard: kind === 'printed_card' ? {
        oxsteedId: identity.oxsteed_id, tier: identity.tier,
        displayName: identity.display_name || null, qrToken: token,
        notGovernmentId: true, printedFree, priceMinor,
      } : null,
    };
  }, 'verify_issue_credential');
}
async function verifyCredential({ token }) {
  const offline = vc.verifyCredentialToken(token);
  if (!offline.valid) return { valid: false, reason: offline.reason, offlineChecked: true };
  const { jti } = offline.payload;
  const { rows } = await pool.query(
    `SELECT c.revoked_at, c.expires_at, i.status, i.tier AS current_tier
     FROM verify_credentials c JOIN verify_identities i ON i.id=c.identity_id
     WHERE c.id=$1`, [jti]);
  if (!rows[0]) return { valid: false, reason: 'unknown_credential', offlineChecked: true };
  if (rows[0].revoked_at) return { valid: false, reason: 'revoked', offlineChecked: true, onlineChecked: true };
  if (rows[0].status !== 'active') return { valid: false, reason: 'identity_inactive', onlineChecked: true };
  return {
    valid: true, onlineChecked: true, offlineChecked: true,
    claims: offline.payload, currentTier: rows[0].current_tier,
  };
}
async function revokeCredential({ userId, credentialId, actorUserId = null }) {
  const { rowCount } = await pool.query(
    `UPDATE verify_credentials c SET revoked_at=now(), revoke_reason='revoked_by_holder'
     FROM verify_identities i
     WHERE c.id=$1 AND c.identity_id=i.id AND i.user_id=$2 AND c.revoked_at IS NULL`,
    [credentialId, userId]);
  if (!rowCount) fail('Credential not found or already revoked', 'verify_credential_not_found', 404);
  await audit(pool, { actorUserId: actorUserId || userId, action: 'credential_revoked', detail: { credentialId } });
  return { revoked: true };
}

// ── Trusted persons and recovery ────────────────────────────────────
async function addTrustedPerson({ userId, trustedOxsteedId }) {
  const parsed = vc.parseOxsteedId(trustedOxsteedId);
  if (!parsed) fail('That OxSteed ID is not valid. Check the digits and try again.', 'verify_id_invalid');
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    const { rows } = await client.query(
      'SELECT user_id FROM verify_identities WHERE oxsteed_id=$1 AND status=\'active\'',
      [parsed.oxsteedId]);
    if (!rows[0]) fail('No active identity with that OxSteed ID', 'verify_id_not_found', 404);
    if (rows[0].user_id === userId) fail('You cannot designate yourself', 'verify_trusted_self');
    await client.query(
      `INSERT INTO verify_trusted_persons(identity_id, trusted_user_id) VALUES ($1,$2)
       ON CONFLICT DO NOTHING`, [identity.id, rows[0].user_id]);
    return { added: true };
  }, 'verify_trusted_add');
}
async function requestRecovery({ requesterUserId, oxsteedId, method }) {
  const parsed = vc.parseOxsteedId(oxsteedId);
  if (!parsed) fail('That OxSteed ID is not valid. Check the digits and try again.', 'verify_id_invalid');
  if (!['face_pin', 'trusted_person', 'station_procedure'].includes(method)) {
    fail('Unknown recovery method', 'verify_recovery_method_invalid');
  }
  const { rows } = await pool.query(
    'SELECT * FROM verify_identities WHERE oxsteed_id=$1', [parsed.oxsteedId]);
  const identity = rows[0];
  // Same answer whether or not the ID exists, so recovery cannot be
  // used to probe which OxSteed IDs are real.
  if (!identity || identity.status !== 'active') {
    return { accepted: true, status: 'pending_review' };
  }
  let trustedUserId = null;
  if (method === 'trusted_person') {
    const { rows: trusted } = await pool.query(
      'SELECT trusted_user_id FROM verify_trusted_persons WHERE identity_id=$1 LIMIT 1',
      [identity.id]);
    if (!trusted[0]) {
      fail('No trusted person is designated for this identity. Use a station procedure.',
        'verify_recovery_no_trusted', 409);
    }
    trustedUserId = trusted[0].trusted_user_id;
  }
  const { rows: pending } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM verify_recovery_requests
     WHERE identity_id=$1 AND status='pending' AND expires_at > now()`, [identity.id]);
  if (pending[0].n >= 3) {
    return { accepted: true, status: 'pending_review' };
  }
  const { rows: created } = await pool.query(
    `INSERT INTO verify_recovery_requests(identity_id, method, trusted_user_id, expires_at)
     VALUES ($1,$2,$3, now() + INTERVAL '72 hours') RETURNING id, status, expires_at`,
    [identity.id, method, trustedUserId]);
  await audit(pool, {
    actorUserId: requesterUserId, identityId: identity.id,
    action: 'recovery_requested', detail: { method },
  });
  return { accepted: true, recovery: created[0] };
}
async function decideRecovery({ recoveryId, deciderUserId, approve, viaTrustedPerson = false }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM verify_recovery_requests WHERE id=$1 FOR UPDATE', [recoveryId]);
    const recovery = rows[0];
    if (!recovery) fail('Recovery request not found', 'verify_recovery_not_found', 404);
    if (recovery.status !== 'pending') fail('Recovery request already decided', 'verify_recovery_decided', 409);
    if (new Date(recovery.expires_at).getTime() <= Date.now()) {
      await client.query(
        "UPDATE verify_recovery_requests SET status='expired' WHERE id=$1", [recoveryId]);
      fail('Recovery request has expired', 'verify_recovery_expired', 409);
    }
    if (viaTrustedPerson && recovery.trusted_user_id !== deciderUserId) {
      fail('Only the designated trusted person can decide this recovery', 'verify_recovery_forbidden', 403);
    }
    await client.query(
      `UPDATE verify_recovery_requests
       SET status=$1, decided_by=$2, decided_at=now() WHERE id=$3`,
      [approve ? 'approved' : 'rejected', deciderUserId, recoveryId]);
    if (approve) {
      // Old credentials and passes die on reissue; the person proves
      // continuity again before anything new is signed.
      await client.query(
        `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='recovery_reissue'
         WHERE identity_id=$1 AND revoked_at IS NULL`, [recovery.identity_id]);
    }
    await audit(client, {
      actorUserId: deciderUserId, identityId: recovery.identity_id,
      action: approve ? 'recovery_approved' : 'recovery_rejected',
      detail: { recoveryId, viaTrustedPerson },
    });
    return { status: approve ? 'approved' : 'rejected' };
  }, 'verify_recovery_decide');
}
async function myRecoveryRequests(userId) {
  const identity = await identityForUser(pool, userId);
  const { rows } = await pool.query(
    `SELECT r.id, r.method, r.status, r.expires_at, r.created_at,
            (r.trusted_user_id = $1) AS awaiting_me
     FROM verify_recovery_requests r
     WHERE r.trusted_user_id=$1 OR ($2::uuid IS NOT NULL AND r.identity_id=$2)
     ORDER BY r.created_at DESC LIMIT 50`,
    [userId, identity ? identity.id : null]);
  return rows;
}

// ── Enrollment sessions (assisted and diaspora sponsor) ─────────────
async function startEnrollmentSession({ userId, kind, stationId = null, tenantId = null }) {
  if (!['self', 'assisted', 'diaspora_sponsor'].includes(kind)) {
    fail('Unknown enrollment session kind', 'verify_session_kind_invalid');
  }
  if (kind === 'assisted' && !stationId) {
    fail('Assisted enrollment needs a station', 'verify_session_station_required');
  }
  const { rows } = await pool.query(
    `INSERT INTO verify_enrollment_sessions(kind, station_id, sponsor_user_id, tenant_id, expires_at)
     VALUES ($1,$2,$3,$4, now() + INTERVAL '24 hours') RETURNING *`,
    [kind, stationId, kind === 'diaspora_sponsor' ? userId : null, tenantId]);
  return rows[0];
}
async function completeEnrollmentSession({ sessionId, userId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM verify_enrollment_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
    const session = rows[0];
    if (!session) fail('Enrollment session not found', 'verify_session_not_found', 404);
    if (session.status !== 'started') fail('Enrollment session already closed', 'verify_session_closed', 409);
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      await client.query(
        "UPDATE verify_enrollment_sessions SET status='expired' WHERE id=$1", [sessionId]);
      fail('Enrollment session has expired', 'verify_session_expired', 409);
    }
    const identity = await requireIdentity(client, userId, true);
    await client.query(
      `UPDATE verify_enrollment_sessions
       SET status='completed', identity_id=$1, completed_at=now() WHERE id=$2`,
      [identity.id, sessionId]);
    // Assisted enrollment is priced per successful unique enrollment.
    // The event records the price; settlement is the tenant billing
    // leg, never a silent money movement here.
    let event = null;
    if (session.tenant_id && identity.tier >= 1) {
      event = await recordTenantEvent(client, {
        tenantId: session.tenant_id, identityId: identity.id,
        product: 'assisted_enrollment', verdict: 'enrolled',
        tierAnswer: identity.tier, currencyCode: 'USD',
        idempotencyKey: `assisted:${sessionId}`,
      });
    }
    // Sponsor sees tier reached, never documents or face.
    return { status: 'completed', tier: identity.tier, event };
  }, 'verify_session_complete');
}

// ── Tenants and the external verification service ───────────────────
async function createTenant({ name, pricing = {}, retentionDays = 30, actorUserId }) {
  if (!name || !String(name).trim()) fail('Tenant name is required', 'verify_tenant_name_required');
  const { rows } = await pool.query(
    `INSERT INTO verify_tenants(name, pricing, retention_days, created_by)
     VALUES ($1,$2::jsonb,$3,$4) RETURNING *`,
    [String(name).trim().slice(0, 160), JSON.stringify(pricing || {}),
      Math.max(0, Math.min(3650, Number(retentionDays) || 30)), actorUserId || null]);
  await audit(pool, { actorUserId, tenantId: rows[0].id, action: 'tenant_created', detail: { name: rows[0].name } });
  return rows[0];
}
async function issueTenantKey({ tenantId, scopes = [], actorUserId }) {
  const allowed = ['tier_attestation', 'dedup_check', 'document_check', 'liveness_face_match', 'assisted_enrollment'];
  const clean = (Array.isArray(scopes) ? scopes : []).filter((s) => allowed.includes(s));
  if (!clean.length) fail('At least one valid scope is required', 'verify_tenant_scope_required');
  const { key, keyPrefix, keyHash } = vc.generateTenantKey();
  const { rows } = await pool.query(
    `INSERT INTO verify_tenant_keys(tenant_id, key_prefix, key_hash, scopes)
     VALUES ($1,$2,$3,$4) RETURNING id, key_prefix, scopes, created_at`,
    [tenantId, keyPrefix, keyHash, clean]);
  await audit(pool, { actorUserId, tenantId, action: 'tenant_key_issued', detail: { scopes: clean } });
  // Shown once. Only the hash is stored.
  return { ...rows[0], key };
}
async function revokeTenantKey({ keyId, actorUserId }) {
  const { rows } = await pool.query(
    `UPDATE verify_tenant_keys SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL
     RETURNING tenant_id`, [keyId]);
  if (!rows[0]) fail('Tenant key not found or already revoked', 'verify_tenant_key_not_found', 404);
  await audit(pool, { actorUserId, tenantId: rows[0].tenant_id, action: 'tenant_key_revoked', detail: { keyId } });
  return { revoked: true };
}
async function authenticateTenantKey(rawKey) {
  if (!rawKey) fail('Tenant API key is required', 'verify_tenant_key_required', 401);
  const { rows } = await pool.query(
    `SELECT k.id AS key_id, k.scopes, t.* FROM verify_tenant_keys k
     JOIN verify_tenants t ON t.id=k.tenant_id
     WHERE k.key_hash=$1 AND k.revoked_at IS NULL`, [vc.hashTenantKey(rawKey)]);
  if (!rows[0]) fail('Tenant API key is not valid', 'verify_tenant_key_invalid', 401);
  if (rows[0].status !== 'active') fail('Tenant is suspended', 'verify_tenant_suspended', 403);
  await pool.query('UPDATE verify_tenant_keys SET last_used_at=now() WHERE id=$1', [rows[0].key_id]);
  return rows[0];
}
function priceFor(cfg, tenant, product, currencyCode) {
  const tenantPrice = tenant && tenant.pricing && tenant.pricing[product]
    && tenant.pricing[product][currencyCode];
  if (Number.isSafeInteger(tenantPrice)) return tenantPrice;
  const base = cfg.pricing && cfg.pricing[product] && cfg.pricing[product][currencyCode];
  if (!Number.isSafeInteger(base)) {
    fail(`No ${currencyCode} price configured for ${product}`, 'verify_price_missing', 503);
  }
  return base;
}
async function recordTenantEvent(client, { tenantId, identityId = null, product, verdict,
  score = null, tierAnswer = null, currencyCode = 'USD', consentReceiptId = null,
  idempotencyKey = null }) {
  const cfg = await getConfig(client);
  let tenant = null;
  if (tenantId) {
    const { rows } = await client.query('SELECT * FROM verify_tenants WHERE id=$1', [tenantId]);
    tenant = rows[0] || null;
  }
  const priceMinor = tenantId ? priceFor(cfg, tenant, product, currencyCode) : 0;
  const { rows } = await client.query(
    `INSERT INTO verify_events
       (tenant_id, identity_id, product, verdict, score, tier_answer,
        price_minor, currency_code, consent_receipt_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (tenant_id, idempotency_key)
       WHERE tenant_id IS NOT NULL AND idempotency_key IS NOT NULL
     DO UPDATE SET verdict=verify_events.verdict
     RETURNING *`,
    [tenantId, identityId, product, verdict, score, tierAnswer,
      priceMinor, currencyCode, consentReceiptId, idempotencyKey]);
  return rows[0];
}
async function tenantTierAttestation({ tenant, oxsteedId, currencyCode = 'USD', idempotencyKey = null }) {
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  if (!tenant.scopes.includes('tier_attestation')) fail('Key lacks tier_attestation scope', 'verify_scope_missing', 403);
  const parsed = vc.parseOxsteedId(oxsteedId);
  if (!parsed) fail('That OxSteed ID is not valid', 'verify_id_invalid');
  const { rows } = await pool.query(
    'SELECT * FROM verify_identities WHERE oxsteed_id=$1', [parsed.oxsteedId]);
  const identity = rows[0];
  if (!identity || identity.status !== 'active') {
    const event = await recordTenantEvent(pool, {
      tenantId: tenant.id, product: 'tier_attestation', verdict: 'not_found',
      currencyCode, idempotencyKey,
    });
    return { verdict: 'not_found', tier: null, eventId: event.id, priceMinor: Number(event.price_minor) };
  }
  // Consent per use, naming this tenant. No consent, no answer,
  // and the refusal itself is the recorded event.
  const { rows: consents } = await pool.query(
    `SELECT * FROM verify_consent_receipts
     WHERE identity_id=$1 AND purpose='tier_attestation' AND revoked_at IS NULL
       AND evidence->>'tenantId' = $2
     ORDER BY granted_at DESC LIMIT 1`, [identity.id, tenant.id]);
  if (!consents[0]) {
    const event = await recordTenantEvent(pool, {
      tenantId: tenant.id, identityId: identity.id, product: 'tier_attestation',
      verdict: 'consent_required', currencyCode, idempotencyKey,
    });
    return { verdict: 'consent_required', tier: null, eventId: event.id, priceMinor: Number(event.price_minor) };
  }
  const event = await recordTenantEvent(pool, {
    tenantId: tenant.id, identityId: identity.id, product: 'tier_attestation',
    verdict: 'attested', tierAnswer: identity.tier, currencyCode,
    consentReceiptId: consents[0].id, idempotencyKey,
  });
  await audit(pool, { tenantId: tenant.id, identityId: identity.id, action: 'tier_attested', detail: { tier: identity.tier } });
  return {
    verdict: 'attested', tier: identity.tier, oxsteedId: identity.oxsteed_id,
    eventId: event.id, priceMinor: Number(event.price_minor), currencyCode,
  };
}
async function tenantDedupCheck({ tenant, embedding, currencyCode = 'USD', idempotencyKey = null }) {
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  if (!tenant.scopes.includes('dedup_check')) fail('Key lacks dedup_check scope', 'verify_scope_missing', 403);
  const vector = vc.validateEmbedding(embedding);
  // Tenant scope only: one customer's enrollments never leak into
  // another customer's answers.
  const { bestScore, scanned } = await dedupScan(pool, { vector, tenantId: tenant.id, cfg });
  const verdict = vc.dedupVerdict(bestScore, {
    matchThreshold: cfg.dedup_match_threshold, reviewThreshold: cfg.dedup_review_threshold,
  });
  const event = await recordTenantEvent(pool, {
    tenantId: tenant.id, product: 'dedup_check',
    verdict: verdict === 'duplicate' ? 'duplicate' : verdict === 'review' ? 'review' : 'clear',
    score: bestScore === null ? null : Number(bestScore.toFixed(4)),
    currencyCode, idempotencyKey,
  });
  await audit(pool, { tenantId: tenant.id, action: 'tenant_dedup_checked', detail: { verdict, scanned } });
  // Verdict only. No score band detail beyond the verdict, no identity.
  return { verdict: event.verdict, eventId: event.id, priceMinor: Number(event.price_minor), currencyCode };
}

// ── Admin ───────────────────────────────────────────────────────────
async function adminOverview() {
  const [tiers, review, events, tenants, deletions, revocations] = await Promise.all([
    pool.query(`SELECT tier, status, COUNT(*)::int AS n FROM verify_identities GROUP BY tier, status ORDER BY tier`),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_review_queue WHERE status='pending'`),
    pool.query(`SELECT product, verdict, COUNT(*)::int AS n, COALESCE(SUM(price_minor),0)::bigint AS price_minor
                FROM verify_events WHERE created_at >= now() - INTERVAL '30 days'
                GROUP BY product, verdict ORDER BY product, verdict`),
    pool.query(`SELECT t.id, t.name, t.status, t.retention_days, t.created_at,
                  (SELECT COUNT(*)::int FROM verify_tenant_keys k
                    WHERE k.tenant_id=t.id AND k.revoked_at IS NULL) AS active_keys
                FROM verify_tenants t ORDER BY t.created_at DESC`),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_deletion_receipts
                WHERE created_at >= now() - INTERVAL '30 days'`),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_consent_receipts
                WHERE revoked_at >= now() - INTERVAL '30 days'`),
  ]);
  return {
    tiers: tiers.rows, pendingReview: review.rows[0].n,
    events30d: events.rows, tenants: tenants.rows,
    deletions30d: deletions.rows[0].n, consentRevocations30d: revocations.rows[0].n,
    capabilities: {
      embeddingConfigured: vc.embeddingKeyConfigured(),
      credentialConfigured: vc.credentialKeysConfigured(),
      diditConfigured: Boolean(process.env.DIDIT_API_KEY),
    },
    config: await getConfig(),
  };
}
async function adminReviewQueue() {
  // Verdicts and scores only, by schema design.
  const { rows } = await pool.query(
    `SELECT q.id, q.kind, q.verdict, q.score, q.status, q.created_at,
            i.oxsteed_id, i.tier
     FROM verify_review_queue q
     LEFT JOIN verify_identities i ON i.id=q.identity_id
     WHERE q.status='pending' ORDER BY q.created_at ASC LIMIT 200`);
  return rows;
}
async function adminDecideReview({ reviewId, actorUserId, approve, note = null }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM verify_review_queue WHERE id=$1 FOR UPDATE', [reviewId]);
    const item = rows[0];
    if (!item) fail('Review item not found', 'verify_review_not_found', 404);
    if (item.status !== 'pending') fail('Review item already decided', 'verify_review_decided', 409);
    await client.query(
      `UPDATE verify_review_queue SET status=$1, decided_by=$2, decided_at=now(), decision_note=$3
       WHERE id=$4`,
      [approve ? 'approved' : 'rejected', actorUserId, note ? String(note).slice(0, 500) : null, reviewId]);
    if (item.identity_id) {
      const { rows: ids } = await client.query(
        'SELECT * FROM verify_identities WHERE id=$1 FOR UPDATE', [item.identity_id]);
      const identity = ids[0];
      if (identity && item.kind === 'dedup_borderline') {
        const { rows: stored } = await client.query(
          `SELECT 1 FROM verify_embeddings WHERE identity_id=$1 AND deleted_at IS NULL LIMIT 1`,
          [identity.id]);
        if (approve && identity.tier < 1 && stored[0]) {
          await recordTierEvent(client, identity, 1,
            { kind: 'dedup_review_approved', reviewId }, actorUserId);
        } else if (!approve) {
          await wipeEmbeddings(client, identity, 'dedup_review_rejected', actorUserId);
        }
      }
      if (identity && item.kind === 'tier3' && approve && identity.tier === 2) {
        await recordTierEvent(client, identity, 3,
          { kind: 'tier3_review_approved', reviewId }, actorUserId);
      }
    }
    await audit(client, {
      actorUserId, identityId: item.identity_id,
      action: approve ? 'review_approved' : 'review_rejected',
      detail: { reviewId, kind: item.kind },
    });
    return { status: approve ? 'approved' : 'rejected' };
  }, 'verify_review_decide');
}
async function adminSetIdentityStatus({ identityId, status, actorUserId }) {
  if (!['active', 'suspended', 'revoked'].includes(status)) {
    fail('Unknown identity status', 'verify_status_invalid');
  }
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM verify_identities WHERE id=$1 FOR UPDATE', [identityId]);
    if (!rows[0]) fail('Identity not found', 'verify_identity_not_found', 404);
    await client.query(
      'UPDATE verify_identities SET status=$1, updated_at=now() WHERE id=$2', [status, identityId]);
    if (status !== 'active') {
      await client.query(
        `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='identity_suspended'
         WHERE identity_id=$1 AND revoked_at IS NULL`, [identityId]);
    }
    await audit(client, { actorUserId, identityId, action: 'identity_status_set', detail: { status } });
    return { status };
  }, 'verify_identity_status');
}
async function adminRequestTier3({ userId }) {
  const identity = await requireIdentity(pool, userId);
  if (identity.tier < 2) fail('Tier 3 requires Tier 2 first', 'verify_tier_order');
  if (identity.tier >= 3) return { tier: 3, alreadyTier3: true };
  const { rows } = await pool.query(
    `INSERT INTO verify_review_queue(identity_id, kind, verdict)
     VALUES ($1,'tier3','requested') RETURNING id`, [identity.id]);
  return { tier: identity.tier, reviewId: rows[0].id };
}

module.exports = {
  CONFIG_DEFAULTS, CONSENT_PURPOSES, getConfig, setConfig, enroll,
  getMyIdentity, grantConsent, revokeConsent, deleteMyEmbeddings,
  rejectRawImages, enrollEmbedding, faceMatch, documentTierUpgrade,
  issueCredential, verifyCredential, revokeCredential, addTrustedPerson,
  requestRecovery, decideRecovery, myRecoveryRequests,
  startEnrollmentSession, completeEnrollmentSession, createTenant,
  issueTenantKey, revokeTenantKey, authenticateTenantKey,
  tenantTierAttestation, tenantDedupCheck, adminOverview,
  adminReviewQueue, adminDecideReview, adminSetIdentityStatus,
  adminRequestTier3, publicIdentity,
};
