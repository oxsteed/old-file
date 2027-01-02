'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const recoveryContact=[{alias:'u',prefix:'requester',fields:{email:'requester_email'},deleted:'null'}];

// OxSteed Verify service (approved spec 2026-12-15, section 17;
// hardened in the PR #1048 review fix, decisions D-2271).
// Quality and long-term stability over speed. Identity fails closed:
// uncertain match means review or refusal with an explained path,
// never a guess. No function here returns an embedding, a face, a
// document image, or a candidate identity. Deduplication answers
// duplicate, review, or clear inside one named purpose scope; it
// cannot answer who a face is. Face evidence is accepted only with
// a trusted adapter attestation (see verifyCrypto): a self-asserted
// embedding and liveness flag mint nothing.
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const { isDiditVerificationFresh } = require('../utils/diditGate');
const vc = require('./verifyCrypto');
const walletPass = require('./verifyWalletPass');
const providerClient = require('./verifyProviderClient');
const { encrypt, decrypt } = require('../utils/encryption');
const crypto = require('crypto');
const { encryptBirthYear, rebindBirthYearForOwnerTransfer } = require('../security/phase2IdentityFields');
const { encryptJsonbPayload } = require('../security/jsonbEncryption');
const tenantAuditName = require('../security/verifyTenantAuditName');

function fail(msg, code, status = 400) { throw new AppError(msg, status, code); }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

const PRICING_PRODUCTS = ['document_check', 'liveness_face_match', 'dedup_check',
  'dedup_enroll', 'tier_attestation', 'assisted_enrollment'];
// Verify products (D-2405..D-2408, D-2513..D-2518): one catalog
// truth for docs, pricing, admin, and tenant availability.
// Availability is computed from real capability, never hardcoded:
// a product is production-available only when its full leg can
// complete (external switch on, provider workflow configured for
// document/liveness, station network for assisted, dedup switch
// for dedup). Anything else is sandbox-only or disabled, so the
// catalog never sells an uncompletable verification event.
const PRODUCT_CATALOG = [
  { product: 'document_check', endpoint: '/api/verify/tenant/document-check', leg: 'provider' },
  { product: 'liveness_face_match', endpoint: '/api/verify/tenant/liveness-face-match', leg: 'provider' },
  { product: 'dedup_check', endpoint: '/api/verify/tenant/dedup-check', leg: 'dedup' },
  { product: 'dedup_enroll', endpoint: '/api/verify/tenant/dedup-enroll', leg: 'dedup' },
  { product: 'tier_attestation', endpoint: '/api/verify/tenant/tier-attestation', leg: 'external' },
  { product: 'assisted_enrollment', endpoint: '/api/verify/tenant/assisted-enrollment', leg: 'station' },
];
function productProductionAvailable(entry, cfg, providerCaps) {
  if (!cfg.external_api_enabled) return false;
  if (entry.leg === 'external') return true;
  if (entry.leg === 'dedup') return Boolean(cfg.dedup_enabled);
  // Station-assisted institutional referrals have no verified beneficiary/session binding yet.
  if (entry.leg === 'station') return false;
  if (entry.leg === 'provider') {
    return Boolean(cfg.provider_sessions_enabled) && Boolean(providerCaps[entry.product]);
  }
  return false;
}
function buildProductCatalog(cfg = CONFIG_DEFAULTS, providerCaps = null) {
  const external = Boolean(cfg.external_api_enabled);
  const caps = providerCaps || providerClient.providerCapabilities();
  const wallet = walletPass.walletCapabilities();
  return {
    policyVersion: cfg.policy_version,
    // Tenants are invite-only by construction: an admin creates the
    // tenant and issues scoped keys. There is no self-serve signup.
    access: { tenantAccess: 'invite_only', selfServeSignup: false },
    terms: {
      verdictsOnly: true, biometricDataReturned: false,
      searchableGallery: false, dataSale: false,
      sandboxSyntheticOnly: true, sandboxPriceMinor: 0,
      pricedOnTerminalVerdict: true,
      expiredSessionPriced: false,
    },
    credentials: {
      qr: { available: Boolean(cfg.credential_issuance_enabled) },
      walletApple: {
        available: Boolean(cfg.credential_issuance_enabled)
          && Boolean(cfg.wallet_pass_enabled) && wallet.apple,
      },
      walletGoogle: {
        available: Boolean(cfg.credential_issuance_enabled)
          && Boolean(cfg.wallet_pass_enabled) && wallet.google,
      },
      printedCard: {
        available: Boolean(cfg.credential_issuance_enabled),
        firstFree: Boolean(cfg.printed_card_first_free),
        reissuePriceMinor: Number(cfg.printed_card_price_minor || 0),
        currencyCode: cfg.printed_card_currency || 'USD',
        paidReissue: 'station_payment',
      },
    },
    products: PRODUCT_CATALOG.map((entry) => {
      const productionAvailable = productProductionAvailable(entry, cfg, caps);
      return {
        product: entry.product, scope: entry.product, endpoint: entry.endpoint,
        pricingMinor: { ...(cfg.pricing?.[entry.product] || {}) },
        productionAvailable,
        sandboxAvailable: external,
        availability: productionAvailable
          ? 'production' : (external ? 'sandbox_only' : 'disabled'),
      };
    }),
  };
}
async function getProductCatalog() { return buildProductCatalog(await getConfig()); }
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
  printed_card_currency: 'USD',
  wallet_pass_enabled: true,
  provider_sessions_enabled: true,
  tenant_webhooks_enabled: true,
  embedding_retention: 'account_life_plus_legal_minimum',
  didit_retention: 'shortest_delete_with_session',
  tier0_monthly_ceiling_htg_minor: 1500000,
  dedup_scan_limit: 200000,
  consent_ttl_days: 30,
  pricing: {
    document_check: { USD: 33, HTG: 4500 },
    liveness_face_match: { USD: 25, HTG: 3400 },
    dedup_check: { USD: 20, HTG: 2700 },
    dedup_enroll: { USD: 20, HTG: 2700 },
    tier_attestation: { USD: 10, HTG: 1400 },
    assisted_enrollment: { USD: 150, HTG: 20000 },
  },
  policy_version: '2026-12-15',
};
const CONSENT_PURPOSES = ['face_dedup', 'face_match', 'document_check', 'tier_attestation', 'assisted_enrollment'];
const FACE_PURPOSES = ['face_dedup', 'face_match'];
const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const DUMMY_PIN_HASH = vc.hashPin('00000000');

async function getConfig(client = pool) {
  const { rows } = await client.query('SELECT key, value FROM verify_config');
  const cfg = { ...CONFIG_DEFAULTS };
  for (const r of rows) if (r.key in CONFIG_DEFAULTS) cfg[r.key] = r.value;
  // A malformed threshold table in the database must fail closed,
  // never silently widen what counts as clear.
  for (const key of ['dedup_match_threshold', 'dedup_review_threshold', 'face_match_threshold']) {
    if (typeof cfg[key] !== 'number' || !(cfg[key] >= 0 && cfg[key] <= 1)) {
      fail('Verify threshold configuration is invalid', 'verify_config_invalid', 503);
    }
  }
  if (cfg.dedup_review_threshold > cfg.dedup_match_threshold) {
    fail('Verify dedup thresholds are inverted', 'verify_config_invalid', 503);
  }
  return cfg;
}
function validatePricing(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const product of PRICING_PRODUCTS) {
    const entry = value[product];
    if (!entry || typeof entry !== 'object') return false;
    for (const currency of ['USD', 'HTG']) {
      if (!Number.isSafeInteger(entry[currency]) || entry[currency] < 0) return false;
    }
    if (Object.keys(entry).some((k) => !['USD', 'HTG'].includes(k))) return false;
  }
  return Object.keys(value).every((k) => PRICING_PRODUCTS.includes(k));
}
async function setConfig({ key, value, actorUserId }) {
  if (!(key in CONFIG_DEFAULTS)) fail('Unknown verify config key', 'verify_config_key_invalid');
  const bad = () => fail(`${key} value is invalid`, 'verify_config_value_invalid');
  const expected = typeof CONFIG_DEFAULTS[key];
  if (expected === 'boolean' && typeof value !== 'boolean') bad();
  if (key.endsWith('_threshold')) {
    if (typeof value !== 'number' || !(value >= 0 && value <= 1)) bad();
    const cfg = await getConfig();
    const next = { ...cfg, [key]: value };
    if (next.dedup_review_threshold > next.dedup_match_threshold) {
      fail('dedup_review_threshold cannot exceed dedup_match_threshold', 'verify_config_value_invalid');
    }
  } else if (expected === 'number') {
    const ranges = {
      credential_ttl_days: [1, 365], printed_card_price_minor: [0, 1000000000],
      tier0_monthly_ceiling_htg_minor: [0, Number.MAX_SAFE_INTEGER],
      dedup_scan_limit: [100, 1000000], consent_ttl_days: [1, 90],
    };
    const [lo, hi] = ranges[key] || [0, Number.MAX_SAFE_INTEGER];
    if (!Number.isSafeInteger(value) || value < lo || value > hi) bad();
  } else if (key === 'pricing') {
    if (!validatePricing(value)) bad();
  } else if (key === 'embedding_retention') {
    if (value !== 'account_life_plus_legal_minimum') bad();
  } else if (key === 'printed_card_currency') {
    if (!['USD', 'HTG'].includes(value)) bad();
  } else if (key === 'didit_retention') {
    if (value !== 'shortest_delete_with_session') bad();
  } else if (key === 'policy_version') {
    if (typeof value !== 'string' || !value.trim() || value.length > 40) bad();
  }
  await pool.query(
    `INSERT INTO verify_config(key, value, updated_by) VALUES ($1,$2::jsonb,$3)
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [key, JSON.stringify(value), actorUserId || null]);
  await audit(pool, { actorUserId, action: 'config_set', detail: { key } });
  return getConfig();
}
// D-2508: verify audit detail is the first JSONB writer on the strict
// per-value gate. Operational keys are inventoried here; S2/S3 values
// (tenant name) encrypt per value, S1/unknown keys fail closed.
const VERIFY_AUDIT_OPERATIONAL_KEYS = Object.freeze([
  'key', 'keyId', 'enrolledVia', 'purpose', 'scope', 'verdict', 'scanned',
  'incomparable', 'kind', 'credentialId', 'method', 'recoveryId',
  'viaTrustedPerson', 'viaStationOperator', 'sandbox', 'product',
  'syntheticVerdict', 'tier', 'status', 'reviewId', 'replacing', 'scopes',
  // Verify products (D-2513..D-2518): print-job/session/station row
  // references and the closed payment-status enum.
  'paymentStatus', 'jobId', 'stationId', 'sessionId',
]);
async function audit(client, { actorUserId = null, identityId = null, tenantId = null, action, detail = {} }) {
  // AAD binding is identity/tenant/actor in that order; a future reader
  // must reconstruct the same binding from the audit row columns.
  const safeDetail = encryptJsonbPayload(detail, {
    table: 'verify_audit_log', column: 'detail',
    rowId: identityId || tenantId || actorUserId || 'system',
    operationalKeys: VERIFY_AUDIT_OPERATIONAL_KEYS,
  });
  if (tenantAuditName.activation.dualWrite && action === tenantAuditName.ACTION) {
    // Only createTenant reaches this staged family, inside the same
    // transaction as its audit row. The original audit evidence stays intact.
    const id = crypto.randomUUID();
    await client.query(
      `INSERT INTO verify_audit_log(id, actor_user_id, identity_id, tenant_id, action, detail)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
      [id, actorUserId, identityId, tenantId, action, JSON.stringify(safeDetail)]);
    await tenantAuditName.insertShadow(client, id, detail);
    return;
  }
  await client.query(
    `INSERT INTO verify_audit_log(actor_user_id, identity_id, tenant_id, action, detail)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [actorUserId, identityId, tenantId, action, JSON.stringify(safeDetail)]);
}
function publicIdentity(row) {
  if (!row) return null;
  return {
    id: row.id, oxsteedId: row.oxsteed_id, entityType: row.entity_type,
    tier: row.tier, status: row.status, displayName: row.display_name,
    countryCode: row.country_code, enrolledVia: row.enrolled_via,
    recoveryPinSet: Boolean(row.recovery_pin_hash),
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
// Serialize a named scope inside the caller's transaction. Dedup
// scan-then-insert without this lock lets two concurrent enrollments
// of the same face both read clear and both store a template.
async function advisoryLock(client, key) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
}
const dedupScopeLock = (client, tenantId) =>
  advisoryLock(client, `verify:dedup:${tenantId || 'oxsteed'}`);
// Single-use adapter nonces: a captured attestation replayed inside
// its expiry window is refused, not re-honored.
async function consumeNonce(client, verified) {
  const { rowCount } = await client.query(
    `INSERT INTO verify_adapter_nonces(nonce_hash, purpose, expires_at)
     VALUES ($1,$2,$3) ON CONFLICT (nonce_hash) DO NOTHING`,
    [vc.sha256(verified.nonce), verified.purpose || 'face', verified.expiresAt]);
  if (!rowCount) fail('Face attestation has already been used', 'verify_face_attestation_replay', 403);
}
async function requireActiveStation(client, stationId) {
  if (!isUuid(stationId)) fail('stationId is invalid', 'verify_station_invalid');
  const { rows } = await client.query(
    'SELECT id, owner_user_id, status FROM credit_stations WHERE id=$1', [stationId]);
  if (!rows[0] || rows[0].status !== 'active') {
    fail('Station is not active', 'verify_station_not_active', 409);
  }
  return rows[0];
}
async function recordTierEvent(client, identity, toTier, evidence, actorUserId) {
  // Lock the identity row first so concurrent tier changes cannot
  // fork the hash chain or record from a stale tier.
  const { rows: locked } = await client.query(
    'SELECT tier FROM verify_identities WHERE id=$1 FOR UPDATE', [identity.id]);
  const fromTier = locked[0] ? locked[0].tier : identity.tier;
  const { rows } = await client.query(
    `SELECT event_hash FROM verify_tier_events WHERE identity_id=$1
     ORDER BY created_at DESC, id DESC LIMIT 1`, [identity.id]);
  const prevHash = rows[0] ? rows[0].event_hash : null;
  const eventHash = vc.sha256(JSON.stringify({
    identityId: identity.id, from: fromTier, to: toTier,
    evidence, actorUserId: actorUserId || null, prevHash,
    at: new Date().toISOString(),
  }));
  await client.query(
    `INSERT INTO verify_tier_events(identity_id, from_tier, to_tier, evidence, actor_user_id, prev_hash, event_hash)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)`,
    [identity.id, fromTier, toTier, JSON.stringify(evidence || {}), actorUserId || null, prevHash, eventHash]);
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
  // Assisted and sponsored enrollment are claims about a real station
  // flow; a caller cannot self-assert them without an active station.
  if (enrolledVia !== 'self') await requireActiveStation(pool, stationId);
  else if (stationId) await requireActiveStation(pool, stationId);
  const cc = countryCode ? String(countryCode).toUpperCase() : null;
  if (cc && !/^[A-Z]{2}$/.test(cc)) fail('countryCode must be two letters', 'verify_country_invalid');
  const existing = await identityForUser(pool, userId);
  if (existing) return { identity: publicIdentity(existing), alreadyEnrolled: true };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const identity = await withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO verify_identities
             (user_id, oxsteed_id, entity_type, display_name, birth_year, birth_year_encrypted,
              age_attested_at, country_code, enrolled_via, station_id)
           VALUES ($1,$2,$3,$4,NULL,$5,now(),$6,$7,$8) RETURNING *`,
          [userId, vc.generateOxsteedId(entityType), entityType,
            displayName ? String(displayName).slice(0, 160) : null,
            encryptBirthYear(userId, birthYear), cc, enrolledVia, stationId]);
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
        continue;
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
    faceAdapterConfigured: vc.faceAdapterConfigured(),
    faceEnrollmentAvailable: Boolean(cfg.dedup_enabled)
      && vc.embeddingKeyConfigured() && vc.faceAdapterConfigured(),
    credentialConfigured: vc.credentialKeysConfigured(),
    diditConfigured: Boolean(process.env.DIDIT_API_KEY),
    enrollmentEnabled: Boolean(cfg.enrollment_enabled),
    // The source-only hold forbids new institutional verdict settlement until
    // beneficiary/session consent binding is proven. Other station tools remain available.
    assistedSettlementAvailable: false,
    dedupEnabled: Boolean(cfg.dedup_enabled),
    tier0MonthlyCeilingHtgMinor: cfg.tier0_monthly_ceiling_htg_minor,
    printedCardFirstFree: Boolean(cfg.printed_card_first_free),
    printedCardPriceMinor: Number(cfg.printed_card_price_minor || 0),
    printedCardsIssued: 0,
    printedCardNextFree: Boolean(cfg.printed_card_first_free),
    printedCardCurrency: cfg.printed_card_currency || 'USD',
    // A paid reissue is completable at a station (payment in
    // person, token withheld until printed), so the card kind is
    // available; the UI names the station path and the price.
    printedCardAvailable: Boolean(cfg.credential_issuance_enabled),
    printedCardPaidReissue: 'station_payment',
    walletAppleAvailable: Boolean(cfg.credential_issuance_enabled)
      && Boolean(cfg.wallet_pass_enabled) && walletPass.walletCapabilities().apple,
    walletGoogleAvailable: Boolean(cfg.credential_issuance_enabled)
      && Boolean(cfg.wallet_pass_enabled) && walletPass.walletCapabilities().google,
    policyVersion: cfg.policy_version,
  };
  capabilities.walletPassAvailable = capabilities.walletAppleAvailable
    || capabilities.walletGoogleAvailable;
  capabilities.availableCredentialKinds = ['qr'];
  if (capabilities.walletAppleAvailable) capabilities.availableCredentialKinds.push('wallet_apple');
  if (capabilities.walletGoogleAvailable) capabilities.availableCredentialKinds.push('wallet_google');
  if (capabilities.printedCardAvailable) capabilities.availableCredentialKinds.push('printed_card');
  if (!identity) return { identity: null, capabilities };
  const [consents, credentials, tierEvents, trusted, printed] = await Promise.all([
    pool.query(`SELECT id, purpose, locale, policy_version, granted_at, revoked_at,
                       consumed_at, expires_at, evidence->>'tenantId' AS tenant_id
                FROM verify_consent_receipts WHERE identity_id=$1 ORDER BY granted_at DESC`, [identity.id]),
    pool.query(`SELECT id, kind, claims, issued_at, expires_at, revoked_at, printed_free
                FROM verify_credentials WHERE identity_id=$1 ORDER BY issued_at DESC LIMIT 50`, [identity.id]),
    pool.query(`SELECT from_tier, to_tier, evidence, event_hash, created_at
                FROM verify_tier_events WHERE identity_id=$1 ORDER BY created_at DESC LIMIT 50`, [identity.id]),
    pool.query(`SELECT i.oxsteed_id, t.created_at FROM verify_trusted_persons t
                JOIN verify_identities i ON i.user_id=t.trusted_user_id
                WHERE t.identity_id=$1`, [identity.id]),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_credentials
                WHERE identity_id=$1 AND kind='printed_card'`, [identity.id]),
  ]);
  capabilities.printedCardsIssued = printed.rows[0].n;
  capabilities.printedCardNextFree = Boolean(cfg.printed_card_first_free)
    && capabilities.printedCardsIssued === 0;
  capabilities.printedCardNextPriceMinor = capabilities.printedCardNextFree
    ? 0 : capabilities.printedCardPriceMinor;
  return {
    identity: publicIdentity(identity), capabilities,
    consents: consents.rows, credentials: credentials.rows,
    tierEvents: tierEvents.rows, trustedPersons: trusted.rows,
  };
}

// ── Consent ─────────────────────────────────────────────────────────
// Consent is per purpose and, for tier attestation, per use: one
// grant naming one tenant answers exactly one attestation inside its
// expiry, then it is consumed. Evidence is server-shaped; a caller
// cannot stuff arbitrary claims into a receipt.
async function activeConsent(client, identityId, purpose) {
  const { rows } = await client.query(
    `SELECT * FROM verify_consent_receipts
     WHERE identity_id=$1 AND purpose=$2 AND revoked_at IS NULL
       AND consumed_at IS NULL AND (expires_at IS NULL OR expires_at > now())
     ORDER BY granted_at DESC LIMIT 1`, [identityId, purpose]);
  return rows[0] || null;
}
async function grantConsent({ userId, purpose, locale = 'en', evidence = {} }) {
  if (!CONSENT_PURPOSES.includes(purpose)) fail('Unknown consent purpose', 'verify_consent_purpose_invalid');
  if (!LOCALES.includes(locale)) fail('locale is invalid', 'verify_locale_invalid');
  const cfg = await getConfig();
  const cleanEvidence = {};
  let expiresAt = null;
  if (purpose === 'tier_attestation' || (purpose === 'assisted_enrollment' && evidence && evidence.tenantId)) {
    const tenantId = evidence && evidence.tenantId;
    if (!isUuid(tenantId)) fail('Consent must name the tenant it is for', 'verify_consent_tenant_required');
    const { rows } = await pool.query(
      'SELECT id FROM verify_tenants WHERE id=$1 AND status=\'active\'', [tenantId]);
    if (!rows[0]) fail('Consent tenant is not an active Verify tenant', 'verify_consent_tenant_invalid', 404);
    cleanEvidence.tenantId = tenantId;
  }
  if (purpose === 'tier_attestation') {
    expiresAt = new Date(Date.now() + Number(cfg.consent_ttl_days || 30) * 86400000);
  }
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    const existing = await activeConsent(client, identity.id, purpose);
    if (existing && purpose !== 'tier_attestation') return { consent: existing, alreadyGranted: true };
    const { rows } = await client.query(
      `INSERT INTO verify_consent_receipts(identity_id, purpose, locale, policy_version, evidence, expires_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING *`,
      [identity.id, purpose, locale, cfg.policy_version,
        JSON.stringify(cleanEvidence), expiresAt]);
    await audit(client, { actorUserId: userId, identityId: identity.id, action: 'consent_granted', detail: { purpose } });
    return { consent: rows[0], alreadyGranted: false };
  }, 'verify_consent_grant');
}
async function wipeEmbeddings(client, identity, scope, actorUserId, { pendingOnly = false } = {}) {
  const { rows } = await client.query(
    `UPDATE verify_embeddings SET ciphertext=NULL, iv=NULL, auth_tag=NULL, deleted_at=now()
     WHERE identity_id=$1 AND deleted_at IS NULL
       AND ($2::boolean = false OR purpose='face_dedup_pending') RETURNING id`,
    [identity.id, pendingOnly]);
  const receiptHash = vc.sha256(JSON.stringify({
    identityId: identity.id, scope, count: rows.length, at: new Date().toISOString(),
  }));
  const { rows: receipt } = await client.query(
    `INSERT INTO verify_deletion_receipts(identity_id, scope, deleted_count, receipt_hash)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [identity.id, scope, rows.length, receiptHash]);
  if (!pendingOnly) {
    // Face gone means the tier face earned goes with it, and every
    // live credential is revoked so a stale QR cannot keep proving
    // tier. A pending-only wipe (review rejection) touches neither:
    // the established template and tier were never in question.
    if (identity.tier >= 1) {
      await recordTierEvent(client, identity, 0, { kind: 'face_revoked', scope }, actorUserId);
    }
    await client.query(
      `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='face_revoked'
       WHERE identity_id=$1 AND revoked_at IS NULL`, [identity.id]);
  }
  await audit(client, {
    actorUserId, identityId: identity.id, action: 'embeddings_deleted',
    detail: { scope, count: rows.length },
  });
  return receipt[0];
}
async function revokeConsent({ userId, purpose, tenantId = null }) {
  if (!CONSENT_PURPOSES.includes(purpose)) fail('Unknown consent purpose', 'verify_consent_purpose_invalid');
  if (tenantId && !isUuid(tenantId)) fail('tenantId is invalid', 'verify_consent_tenant_invalid');
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    const { rowCount } = await client.query(
      `UPDATE verify_consent_receipts SET revoked_at=now()
       WHERE identity_id=$1 AND purpose=$2 AND revoked_at IS NULL
         AND ($3::uuid IS NULL OR evidence->>'tenantId' = $3::text)`,
      [identity.id, purpose, tenantId]);
    let deletionReceipt = null;
    if (FACE_PURPOSES.includes(purpose)) {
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
// Compare only like with like. A stored template from another model
// or dimension is incomparable, and incomparable never reads as
// clear: it forces review, because switching models must not become
// a duplicate-enrollment bypass.
async function dedupScan(client, { vector, modelId, tenantId = null,
  excludeIdentityId = null, excludeSubjectRefHash = null, cfg }) {
  const limit = Number(cfg.dedup_scan_limit || 200000);
  const { rows } = await client.query(
    `SELECT identity_id, subject_ref_hash, model_id, ciphertext, iv, auth_tag, dimensions, key_version
     FROM verify_embeddings
     WHERE purpose='face_dedup' AND deleted_at IS NULL
       AND tenant_id IS NOT DISTINCT FROM $1
       AND ($2::uuid IS NULL OR identity_id IS DISTINCT FROM $2)
       AND ($3::text IS NULL OR subject_ref_hash IS DISTINCT FROM $3)
     ORDER BY created_at, id LIMIT $4`,
    [tenantId, excludeIdentityId, excludeSubjectRefHash, limit + 1]);
  if (rows.length > limit) {
    fail('Deduplication scope is beyond the safe scan limit; manual review required',
      'verify_dedup_scope_too_large', 503);
  }
  // Parent keys are versioned; derive per row version, cached per scan.
  const derivedKeysByVersion = new Map();
  const derivedKeyFor = (version) => {
    const v = version ?? 1;
    if (!derivedKeysByVersion.has(v)) derivedKeysByVersion.set(v, vc.scopeKey(tenantId, v));
    return derivedKeysByVersion.get(v);
  };
  let best = null;
  let incomparable = 0;
  for (const row of rows) {
    if (row.model_id !== modelId || row.dimensions !== vector.length) {
      incomparable += 1;
      continue;
    }
    let stored;
    try {
      stored = vc.decryptEmbedding(row, tenantId, derivedKeyFor(row.key_version));
    } catch (err) {
      if (err instanceof AppError) throw err;
      fail('Stored face templates cannot be read with the configured key',
        'verify_embedding_unreadable', 503);
    }
    const score = vc.cosineSimilarity(vector, stored);
    if (score !== null && (best === null || score > best)) best = score;
  }
  return { bestScore: best, scanned: rows.length, incomparable };
}
function verdictFromScan({ bestScore, incomparable }, cfg) {
  if (bestScore !== null && bestScore >= cfg.dedup_match_threshold) return 'duplicate';
  if ((bestScore !== null && bestScore >= cfg.dedup_review_threshold) || incomparable > 0) return 'review';
  return 'clear';
}
async function storeTemplate(client, { identityId = null, tenantId = null,
  subjectRefHash = null, consentRefHash = null, purpose, modelId, encrypted }) {
  if (subjectRefHash) {
    await client.query(
      `INSERT INTO verify_embeddings
         (identity_id, tenant_id, subject_ref_hash, consent_ref_hash, purpose,
          model_id, dimensions, ciphertext, iv, auth_tag, key_version)
       VALUES (NULL,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (tenant_id, subject_ref_hash, purpose)
         WHERE subject_ref_hash IS NOT NULL AND deleted_at IS NULL
       DO UPDATE SET model_id=EXCLUDED.model_id, dimensions=EXCLUDED.dimensions,
         ciphertext=EXCLUDED.ciphertext, iv=EXCLUDED.iv, auth_tag=EXCLUDED.auth_tag,
         consent_ref_hash=EXCLUDED.consent_ref_hash`,
      [tenantId, subjectRefHash, consentRefHash, purpose, modelId,
        encrypted.dimensions, encrypted.ciphertext, encrypted.iv,
        encrypted.authTag, encrypted.keyVersion]);
    return;
  }
  await client.query(
    `INSERT INTO verify_embeddings
       (identity_id, tenant_id, purpose, model_id, dimensions, ciphertext, iv, auth_tag, key_version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (identity_id, purpose, (COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)))
       WHERE deleted_at IS NULL
     DO UPDATE SET model_id=EXCLUDED.model_id, dimensions=EXCLUDED.dimensions,
       ciphertext=EXCLUDED.ciphertext, iv=EXCLUDED.iv, auth_tag=EXCLUDED.auth_tag`,
    [identityId, tenantId, purpose, modelId, encrypted.dimensions,
      encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.keyVersion]);
}
async function supersedePendingReviews(client, { identityId = null, tenantId = null, subjectRefHash = null }) {
  await client.query(
    `UPDATE verify_review_queue
     SET status='rejected', decided_at=now(), decision_note='superseded'
     WHERE status='pending' AND kind IN ('dedup_borderline','dedup_duplicate')
       AND identity_id IS NOT DISTINCT FROM $1
       AND tenant_id IS NOT DISTINCT FROM $2
       AND subject_ref_hash IS NOT DISTINCT FROM $3`,
    [identityId, tenantId, subjectRefHash]);
}
async function activeTemplate(client, { identityId = null, tenantId = null, subjectRefHash = null }) {
  const { rows } = await client.query(
    `SELECT * FROM verify_embeddings
     WHERE purpose='face_dedup' AND deleted_at IS NULL
       AND identity_id IS NOT DISTINCT FROM $1
       AND tenant_id IS NOT DISTINCT FROM $2
       AND subject_ref_hash IS NOT DISTINCT FROM $3 LIMIT 1`,
    [identityId, tenantId, subjectRefHash]);
  return rows[0] || null;
}
// Replacing an established template is an identity-continuity event,
// not an update. The new face must match the old template and the
// holder must step up; on replacement every live credential is
// revoked so nothing signed against the old template keeps proving
// tier. Without a match the old template stands untouched.
function assertTemplateReplacement({ existing, vector, modelId, tenantId, cfg, stepUpVerified }) {
  if (!existing) return false;
  if (!stepUpVerified) {
    fail('Replacing your face template requires confirming your password or authenticator code first',
      'verify_template_replace_stepup_required', 403);
  }
  if (existing.model_id !== modelId || existing.dimensions !== vector.length) {
    fail('Your enrolled template uses a different face model and cannot prove continuity. Revoke face consent and enroll again, or visit a station.',
      'verify_template_model_mismatch', 409);
  }
  const score = vc.cosineSimilarity(vector, vc.decryptEmbedding(existing, tenantId));
  if (score === null || score < cfg.face_match_threshold) {
    fail('This face does not match your enrolled template, so the enrolled template was kept. Use account recovery or visit a station for help.',
      'verify_template_replace_no_match', 409);
  }
  return true;
}
async function hasFaceTemplate(userId) {
  const identity = await identityForUser(pool, userId);
  if (!identity) return false;
  return Boolean(await activeTemplate(pool, { identityId: identity.id }));
}
async function enrollEmbedding({ userId, embedding, modelId, livenessVerdict,
  attestation, stepUpVerified = false }) {
  const cfg = await getConfig();
  if (!cfg.dedup_enabled) fail('Face deduplication is currently off', 'verify_dedup_disabled', 503);
  const verified = vc.verifyAdapterAttestation({
    attestation, purpose: 'face_enroll', subject: userId,
    embedding, modelId, livenessVerdict,
  });
  verified.purpose = 'face_enroll';
  const vector = vc.validateEmbedding(embedding);
  const encrypted = vc.encryptEmbedding(vector, null);
  const outcome = await withTransaction(pool, async (client) => {
    await dedupScopeLock(client, null);
    await consumeNonce(client, verified);
    const identity = await requireIdentity(client, userId, true);
    const consent = await activeConsent(client, identity.id, 'face_dedup');
    if (!consent) fail('Face consent is required before enrollment', 'verify_consent_required', 403);
    const existing = await activeTemplate(client, { identityId: identity.id });
    const replacing = assertTemplateReplacement({
      existing, vector, modelId: verified.modelId, tenantId: null, cfg, stepUpVerified,
    });
    const scan = await dedupScan(client, {
      vector, modelId: verified.modelId, tenantId: null,
      excludeIdentityId: identity.id, cfg,
    });
    const verdict = verdictFromScan(scan, cfg);
    await audit(client, {
      actorUserId: userId, identityId: identity.id, action: 'dedup_checked',
      detail: { verdict, scanned: scan.scanned, incomparable: scan.incomparable },
    });
    if (verdict !== 'clear') {
      // Borderline and duplicate faces are stored pending only. The
      // active template, tier, and credentials do not move until a
      // reviewer approves; rejection deletes only the pending row.
      await supersedePendingReviews(client, { identityId: identity.id });
      await storeTemplate(client, {
        identityId: identity.id, purpose: 'face_dedup_pending',
        modelId: verified.modelId, encrypted,
      });
      const { rows } = await client.query(
        `INSERT INTO verify_review_queue(identity_id, kind, verdict, score, evidence)
         VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id`,
        [identity.id, verdict === 'duplicate' ? 'dedup_duplicate' : 'dedup_borderline',
          verdict, scan.bestScore,
          JSON.stringify({ modelId: verified.modelId, adapterId: verified.adapterId,
            scanned: scan.scanned, incomparable: scan.incomparable, replacing })]);
      return { verdict, tier: identity.tier, reviewId: rows[0].id, duplicate: verdict === 'duplicate' };
    }
    await supersedePendingReviews(client, { identityId: identity.id });
    await client.query(
      `UPDATE verify_embeddings SET ciphertext=NULL, iv=NULL, auth_tag=NULL, deleted_at=now()
       WHERE identity_id=$1 AND purpose='face_dedup_pending' AND deleted_at IS NULL`,
      [identity.id]);
    await storeTemplate(client, {
      identityId: identity.id, purpose: 'face_dedup',
      modelId: verified.modelId, encrypted,
    });
    if (replacing) {
      await client.query(
        `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='template_replaced'
         WHERE identity_id=$1 AND revoked_at IS NULL`, [identity.id]);
    }
    if (identity.tier < 1) {
      await recordTierEvent(client, identity, 1,
        { kind: 'face_dedup_clear', modelId: verified.modelId, adapterId: verified.adapterId }, userId);
    }
    return { verdict, tier: identity.tier, replaced: replacing };
  }, 'verify_enroll_embedding');
  if (outcome.duplicate) {
    fail('This face appears to be enrolled already. Use account recovery or visit a station for help.',
      'verify_duplicate_face', 409);
  }
  return outcome;
}
async function faceMatch({ userId, embedding, modelId, livenessVerdict = 'pass', attestation }) {
  const cfg = await getConfig();
  const verified = vc.verifyAdapterAttestation({
    attestation, purpose: 'face_match', subject: userId,
    embedding, modelId, livenessVerdict,
  });
  verified.purpose = 'face_match';
  const vector = vc.validateEmbedding(embedding);
  return withTransaction(pool, async (client) => {
    await consumeNonce(client, verified);
    const identity = await requireIdentity(client, userId);
    // Purpose separation: dedup consent does not silently authorize
    // match checks. Each purpose is granted on its own receipt.
    const consent = await activeConsent(client, identity.id, 'face_match');
    if (!consent) fail('Face match consent is required', 'verify_consent_required', 403);
    const template = await activeTemplate(client, { identityId: identity.id });
    if (!template) fail('No enrolled face template for this identity', 'verify_embedding_missing', 404);
    if (template.model_id !== verified.modelId || template.dimensions !== vector.length) {
      fail('Face model does not match the enrolled template model', 'verify_template_model_mismatch', 409);
    }
    const score = vc.cosineSimilarity(vector, vc.decryptEmbedding(template, null));
    const verdict = score !== null && score >= cfg.face_match_threshold ? 'match' : 'no_match';
    await audit(client, {
      actorUserId: userId, identityId: identity.id, action: 'face_match_checked',
      detail: { verdict },
    });
    // Verdict only. An exact score is a hill-climbing oracle against
    // the stored template.
    return { verdict };
  }, 'verify_face_match');
}

// ── Tier 2 via the Didit bridge ─────────────────────────────────────
// Evidence, not a flag: Tier 2 requires an active document-check
// consent, an active face template (Tier 1), and a fresh provider
// verdict (didit_status verified inside the two-year window with a
// session reference). Legacy identity_verified / id_verified booleans
// are super-admin-flippable labels and prove nothing here.
async function documentTierUpgrade({ userId }) {
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    if (identity.tier < 1) {
      fail('Reach Tier 1 (unique person) before document verification', 'verify_tier_order');
    }
    if (identity.tier >= 2) return { tier: identity.tier, alreadyDocumented: true };
    const consent = await activeConsent(client, identity.id, 'document_check');
    if (!consent) fail('Document-check consent is required before Tier 2', 'verify_consent_required', 403);
    const template = await activeTemplate(client, { identityId: identity.id });
    if (!template) fail('An active face template is required before Tier 2', 'verify_embedding_missing', 409);
    const { rows } = await client.query(
      'SELECT didit_status, didit_verified_at, didit_session_id FROM users WHERE id=$1',
      [userId]);
    const u = rows[0] || {};
    const documented = String(u.didit_status || '').toLowerCase() === 'verified'
      && isDiditVerificationFresh(u.didit_verified_at)
      && Boolean(u.didit_session_id);
    if (!documented) {
      fail('No fresh approved document check on file yet. Complete document verification first.',
        'verify_document_not_approved', 409);
    }
    await recordTierEvent(client, identity, 2,
      { kind: 'document_verified', provider: 'didit_bridge',
        retention: 'shortest_delete_with_session',
        diditSessionHash: vc.sha256(u.didit_session_id),
        verifiedAt: new Date(u.didit_verified_at).toISOString(),
        consentReceiptId: consent.id },
      userId);
    await audit(client, { actorUserId: userId, identityId: identity.id, action: 'tier2_documented', detail: {} });
    return { tier: identity.tier, alreadyDocumented: false };
  }, 'verify_document_tier');
}

// ── Credentials ─────────────────────────────────────────────────────
// Claims carry only what evidence proves: OxSteed ID, tier, entity.
// The display name is self-asserted at enrollment, so it is not a
// credential claim until a verified-name source exists.
//
// Wallet kinds issue only when operator signing configuration is
// complete (D-2515); otherwise the kind is refused and unseen.
// Printed cards always create a print job (D-2516): free cards
// print at once (self-print payload, or a station queue job), a
// paid reissue is a station job whose token is withheld until the
// operator confirms payment collected in person and marks it
// printed, so no unpaid card can prove tier.
async function issueCredential({ userId, kind = 'qr', stationId = null }) {
  const cfg = await getConfig();
  if (!cfg.credential_issuance_enabled) fail('Credential issuance is currently off', 'verify_credential_disabled', 503);
  if (!['qr', 'wallet_apple', 'wallet_google', 'printed_card'].includes(kind)) {
    fail('Unknown credential kind', 'verify_credential_kind_invalid');
  }
  if (kind.startsWith('wallet')) {
    const caps = walletPass.walletCapabilities();
    const available = Boolean(cfg.wallet_pass_enabled)
      && (kind === 'wallet_apple' ? caps.apple : caps.google);
    if (!available) {
      fail('Wallet passes are not available yet. Use the QR credential.',
        'verify_wallet_pass_unavailable', 503);
    }
  }
  if (stationId) await requireActiveStation(pool, stationId);
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    let printedFree = false;
    let priceMinor = 0;
    let paymentStatus = 'free';
    if (kind === 'printed_card') {
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS n FROM verify_credentials
         WHERE identity_id=$1 AND kind='printed_card'`, [identity.id]);
      printedFree = Boolean(cfg.printed_card_first_free) && rows[0].n === 0;
      priceMinor = printedFree ? 0 : Number(cfg.printed_card_price_minor || 0);
      if (priceMinor > 0) {
        if (!stationId) {
          fail('A paid printed card reissue is completed at a station. Choose a station to order it.',
            'verify_printed_card_station_required', 402);
        }
        paymentStatus = 'due';
      }
    }
    const ttlDays = Number(cfg.credential_ttl_days || 90);
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    const claims = {
      iss: 'oxsteed-verify', sub: identity.oxsteed_id, name: null,
      tier: identity.tier, entity: identity.entity_type, kind,
      notGovernmentId: true, iat: new Date().toISOString(),
      exp: expiresAt.toISOString(),
    };
    // Reissue rotates: the prior credential of this kind dies, so a
    // lost QR, pass, or card cannot keep proving tier beside its
    // replacement. A queued print job for the rotated card dies too.
    const { rows: prior } = await client.query(
      `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='rotated'
       WHERE identity_id=$1 AND kind=$2 AND revoked_at IS NULL RETURNING id`,
      [identity.id, kind]);
    if (prior.length) {
      await client.query(
        `UPDATE verify_print_jobs SET status='cancelled', cancelled_at=now(), updated_at=now()
         WHERE credential_id = ANY($1::uuid[]) AND status='queued'`,
        [prior.map((r) => r.id)]);
    }
    const { rows } = await client.query(
      `INSERT INTO verify_credentials(identity_id, kind, claims, expires_at, printed_free, station_id)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6) RETURNING *`,
      [identity.id, kind, JSON.stringify(claims), expiresAt, printedFree, stationId]);
    const credential = rows[0];
    const token = vc.signCredential({ ...claims, jti: credential.id });
    let printJob = null;
    if (kind === 'printed_card') {
      const selfPrint = !stationId;
      const { rows: jobs } = await client.query(
        `INSERT INTO verify_print_jobs
           (credential_id, identity_id, station_id, status, payment_status,
            price_minor, currency_code, reissue_of_credential_id, requested_by,
            printed_by, printed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [credential.id, identity.id, stationId,
          selfPrint ? 'printed' : 'queued', paymentStatus, priceMinor,
          cfg.printed_card_currency || 'USD',
          prior[0] ? prior[0].id : null, userId,
          selfPrint ? userId : null, selfPrint ? new Date() : null]);
      printJob = publicPrintJob(jobs[0]);
    }
    await audit(client, {
      actorUserId: userId, identityId: identity.id, action: 'credential_issued',
      detail: { kind, credentialId: credential.id, paymentStatus },
    });
    const paidDue = paymentStatus === 'due';
    let wallet = null;
    if (kind === 'wallet_apple') {
      wallet = {
        kind, fileName: 'oxsteed-verify.pkpass',
        contentType: 'application/vnd.apple.pkpass',
        passBase64: walletPass.buildApplePass({
          credentialId: credential.id, oxsteedId: identity.oxsteed_id,
          tier: identity.tier, entity: identity.entity_type,
          token, expiresAt: credential.expires_at,
        }).toString('base64'),
      };
    } else if (kind === 'wallet_google') {
      wallet = {
        kind,
        saveUrl: walletPass.buildGoogleSaveUrl({
          credentialId: credential.id, oxsteedId: identity.oxsteed_id,
          tier: identity.tier, entity: identity.entity_type,
          token, expiresAt: credential.expires_at,
        }),
      };
    }
    return {
      credential: {
        id: credential.id, kind, claims, expiresAt: credential.expires_at,
        printedFree, priceMinor,
        currencyCode: cfg.printed_card_currency || 'USD',
      },
      // A paid station card carries no token until printed: the
      // signed token is deterministic from claims plus credential
      // id and is regenerated for the operator at print time.
      token: paidDue ? null : token,
      walletPass: wallet,
      printJob,
      printedCard: kind === 'printed_card' ? {
        oxsteedId: identity.oxsteed_id, tier: identity.tier,
        qrToken: paidDue ? null : token, notGovernmentId: true,
        printedFree, priceMinor,
        currencyCode: cfg.printed_card_currency || 'USD',
        paymentStatus, printJobId: printJob ? printJob.id : null,
        stationId: stationId || null,
      } : null,
    };
  }, 'verify_issue_credential');
}
function publicPrintJob(row) {
  if (!row) return null;
  return {
    id: row.id, credentialId: row.credential_id, stationId: row.station_id,
    status: row.status, paymentStatus: row.payment_status,
    priceMinor: Number(row.price_minor), currencyCode: row.currency_code,
    reissueOfCredentialId: row.reissue_of_credential_id,
    printedAt: row.printed_at, createdAt: row.created_at,
  };
}
// Holder print jobs: status and price only, never another holder's.
async function myPrintJobs(userId) {
  const identity = await identityForUser(pool, userId);
  if (!identity) return { jobs: [] };
  const { rows } = await pool.query(
    `SELECT * FROM verify_print_jobs WHERE identity_id=$1
     ORDER BY created_at DESC LIMIT 50`, [identity.id]);
  return { jobs: rows.map(publicPrintJob) };
}
// Station print queue: only stations the caller operates, only
// their queued jobs. The operator sees the OxSteed ID and tier to
// print, never contact or document data.
async function stationPrintQueue({ operatorUserId }) {
  const { rows: stations } = await pool.query(
    `SELECT id, name FROM credit_stations
     WHERE owner_user_id=$1 AND status='active' ORDER BY created_at ASC LIMIT 50`,
    [operatorUserId]);
  if (!stations.length) return { stations, jobs: [] };
  const { rows } = await pool.query(
    `SELECT j.*, i.oxsteed_id, i.tier FROM verify_print_jobs j
     JOIN verify_identities i ON i.id=j.identity_id
     WHERE j.station_id = ANY($1::uuid[]) AND j.status='queued'
     ORDER BY j.created_at ASC LIMIT 100`,
    [stations.map((st) => st.id)]);
  return {
    stations,
    jobs: rows.map((row) => ({
      ...publicPrintJob(row), oxsteedId: row.oxsteed_id, tier: row.tier,
    })),
  };
}
// Marking printed is the settlement: for a payment-due job the
// operator attests payment was collected in person, and only then
// is the printable card payload (with token) released. The
// credential must still be live; a rotated or revoked card cannot
// be printed back into validity.
async function markPrintJobPrinted({ operatorUserId, jobId, paymentCollected = false }) {
  if (!isUuid(jobId)) fail('Print job not found', 'verify_print_job_not_found', 404);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT j.*, i.oxsteed_id, i.tier, i.status AS identity_status,
              c.claims, c.expires_at AS credential_expires_at, c.revoked_at
       FROM verify_print_jobs j
       JOIN verify_identities i ON i.id=j.identity_id
       JOIN verify_credentials c ON c.id=j.credential_id
       WHERE j.id=$1 FOR UPDATE OF j`, [jobId]);
    const job = rows[0];
    if (!job || !job.station_id) fail('Print job not found', 'verify_print_job_not_found', 404);
    const station = await requireActiveStation(client, job.station_id);
    if (station.owner_user_id !== operatorUserId) {
      fail('Print jobs can only be printed by the operator of their station',
        'verify_print_job_operator_mismatch', 403);
    }
    if (job.status !== 'queued') fail('Print job is no longer queued', 'verify_print_job_closed', 409);
    if (job.revoked_at || job.identity_status !== 'active'
      || new Date(job.credential_expires_at).getTime() <= Date.now()) {
      fail('This card credential is no longer valid and cannot be printed',
        'verify_print_job_credential_invalid', 409);
    }
    if (job.payment_status === 'due' && paymentCollected !== true) {
      fail('Confirm payment was collected in person before printing a paid card',
        'verify_printed_card_payment_required', 402);
    }
    const nextPayment = job.payment_status === 'due' ? 'paid_at_station' : job.payment_status;
    const { rows: updated } = await client.query(
      `UPDATE verify_print_jobs
       SET status='printed', payment_status=$1, printed_by=$2,
           printed_at=now(), updated_at=now()
       WHERE id=$3 RETURNING *`,
      [nextPayment, operatorUserId, jobId]);
    await audit(client, {
      actorUserId: operatorUserId, identityId: job.identity_id,
      action: 'printed_card_printed',
      detail: { jobId, stationId: job.station_id, paymentStatus: nextPayment },
    });
    const claims = job.claims || {};
    const token = vc.signCredential({ ...claims, jti: job.credential_id });
    return {
      job: publicPrintJob(updated[0]),
      printedCard: {
        oxsteedId: job.oxsteed_id, tier: job.tier, qrToken: token,
        notGovernmentId: true, priceMinor: Number(job.price_minor),
        currencyCode: job.currency_code, paymentStatus: nextPayment,
      },
    };
  }, 'verify_print_job_printed');
}
async function cancelPrintJob({ userId, jobId }) {
  if (!isUuid(jobId)) fail('Print job not found', 'verify_print_job_not_found', 404);
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    const { rows } = await client.query(
      `UPDATE verify_print_jobs
       SET status='cancelled', cancelled_at=now(), updated_at=now()
       WHERE id=$1 AND identity_id=$2 AND status='queued' RETURNING *`,
      [jobId, identity.id]);
    if (!rows[0]) fail('Print job not found or no longer queued', 'verify_print_job_not_found', 404);
    // Cancelling the print job cancels the card: a queued paid card
    // must not become usable by another path.
    await client.query(
      `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='print_cancelled'
       WHERE id=$1 AND revoked_at IS NULL`, [rows[0].credential_id]);
    await audit(client, {
      actorUserId: userId, identityId: identity.id,
      action: 'printed_card_cancelled', detail: { jobId },
    });
    return { job: publicPrintJob(rows[0]) };
  }, 'verify_print_job_cancel');
}
async function verifyCredential({ token }) {
  const offline = vc.verifyCredentialToken(token);
  if (!offline.valid) return { valid: false, reason: offline.reason, offlineChecked: true };
  const p = offline.payload;
  if (!isUuid(p.jti) || !vc.isValidOxsteedId(p.sub) || !p.exp
    || !Number.isInteger(p.tier) || p.tier < 0 || p.tier > 3 || !p.kind) {
    return { valid: false, reason: 'malformed_claims', offlineChecked: true };
  }
  const { rows } = await pool.query(
    `SELECT c.revoked_at, c.expires_at, c.kind, i.status, i.tier AS current_tier, i.oxsteed_id
     FROM verify_credentials c JOIN verify_identities i ON i.id=c.identity_id
     WHERE c.id=$1`, [p.jti]);
  if (!rows[0]) return { valid: false, reason: 'unknown_credential', offlineChecked: true, onlineChecked: true };
  const row = rows[0];
  if (row.oxsteed_id !== p.sub || row.kind !== p.kind
    || new Date(row.expires_at).getTime() !== new Date(p.exp).getTime()) {
    return { valid: false, reason: 'claims_mismatch', onlineChecked: true };
  }
  if (row.revoked_at) return { valid: false, reason: 'revoked', offlineChecked: true, onlineChecked: true };
  if (row.status !== 'active') return { valid: false, reason: 'identity_inactive', onlineChecked: true };
  if (row.current_tier < p.tier) {
    // The signed tier claim is stale after a downgrade. Reporting
    // valid beside a lower current tier invites relying parties to
    // trust the claim they scanned.
    return { valid: false, reason: 'tier_downgraded', onlineChecked: true, currentTier: row.current_tier };
  }
  return {
    valid: true, onlineChecked: true, offlineChecked: true,
    claims: p, currentTier: row.current_tier,
  };
}
async function revokeCredential({ userId, credentialId, actorUserId = null }) {
  if (!isUuid(credentialId)) fail('Credential not found or already revoked', 'verify_credential_not_found', 404);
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
      'SELECT user_id, tier FROM verify_identities WHERE oxsteed_id=$1 AND status=\'active\'',
      [parsed.oxsteedId]);
    if (!rows[0]) fail('No active identity with that OxSteed ID', 'verify_id_not_found', 404);
    if (rows[0].user_id === userId) fail('You cannot designate yourself', 'verify_trusted_self');
    if (rows[0].tier < 1) {
      fail('A trusted person must complete face verification first', 'verify_trusted_unverified', 409);
    }
    const { rows: count } = await client.query(
      'SELECT COUNT(*)::int AS n FROM verify_trusted_persons WHERE identity_id=$1', [identity.id]);
    if (count[0].n >= 3) fail('At most three trusted persons can be designated', 'verify_trusted_limit', 409);
    await client.query(
      `INSERT INTO verify_trusted_persons(identity_id, trusted_user_id) VALUES ($1,$2)
       ON CONFLICT DO NOTHING`, [identity.id, rows[0].user_id]);
    await audit(client, { actorUserId: userId, identityId: identity.id, action: 'trusted_person_added', detail: {} });
    return { added: true };
  }, 'verify_trusted_add');
}
async function setRecoveryPin({ userId, pin }) {
  if (!/^\d{4,8}$/.test(String(pin || ''))) {
    fail('Recovery PIN must be 4 to 8 digits', 'verify_pin_invalid');
  }
  return withTransaction(pool, async (client) => {
    const identity = await requireIdentity(client, userId, true);
    await client.query(
      'UPDATE verify_identities SET recovery_pin_hash=$1, recovery_pin_set_at=now() WHERE id=$2',
      [vc.hashPin(pin), identity.id]);
    await audit(client, { actorUserId: userId, identityId: identity.id, action: 'recovery_pin_set', detail: {} });
    return { set: true };
  }, 'verify_recovery_pin_set');
}
// Recovery is restorative and non-oracle. Every well-formed request
// gets the identical accepted answer and creates a request row,
// whether or not the OxSteed ID is real, has a trusted person, or is
// over the pending cap; existence is learned by nobody from the
// response or from the requester's own list. Approval requires the
// method's evidence, recorded at request time: face match plus PIN,
// face match plus the designated trusted person's confirmation, or
// an in-person station procedure decided by the operator of the
// station that ran it, with that station and a note. Approval
// rebinds the identity to the requester's account and revokes
// every live credential.
async function requestRecovery({ requesterUserId, oxsteedId, method,
  embedding = null, modelId = null, livenessVerdict = 'pass',
  attestation = null, pin = null }) {
  const parsed = vc.parseOxsteedId(oxsteedId);
  if (!parsed) fail('That OxSteed ID is not valid. Check the digits and try again.', 'verify_id_invalid');
  if (!['face_pin', 'trusted_person', 'station_procedure'].includes(method)) {
    fail('Unknown recovery method', 'verify_recovery_method_invalid');
  }
  const cfg = await getConfig();
  let verified = null;
  let vector = null;
  if (embedding && attestation) {
    verified = vc.verifyAdapterAttestation({
      attestation, purpose: 'recovery_face', subject: parsed.oxsteedId,
      embedding, modelId, livenessVerdict,
    });
    verified.purpose = 'recovery_face';
    vector = vc.validateEmbedding(embedding);
  }
  const targetHash = vc.sha256(parsed.oxsteedId);
  await withTransaction(pool, async (client) => {
    await advisoryLock(client, `verify:recovery:${targetHash}`);
    if (verified) await consumeNonce(client, verified);
    const { rows } = await client.query(
      'SELECT * FROM verify_identities WHERE oxsteed_id=$1', [parsed.oxsteedId]);
    const identity = rows[0] && rows[0].status === 'active' ? rows[0] : null;
    const evidence = {
      faceMatch: false, pinVerified: false,
      trustedDesignated: false, stationProcedure: false,
    };
    let trustedUserId = null;
    if (identity && vector) {
      const template = await activeTemplate(client, { identityId: identity.id });
      if (template && template.model_id === verified.modelId
        && template.dimensions === vector.length) {
        const score = vc.cosineSimilarity(vector, vc.decryptEmbedding(template, null));
        evidence.faceMatch = Boolean(score !== null && score >= cfg.face_match_threshold);
      }
    }
    if (method === 'face_pin' && pin) {
      evidence.pinPresented = true;
      if (identity && identity.recovery_pin_hash) {
        const { rows: failures } = await client.query(
          `SELECT COUNT(*)::int AS n FROM verify_recovery_requests
           WHERE identity_id=$1 AND method='face_pin' AND created_at > now() - INTERVAL '24 hours'
             AND (evidence->>'pinPresented')::boolean = true
             AND (evidence->>'pinVerified')::boolean = false`, [identity.id]);
        // PIN lockout persists across requests; five failed PIN
        // presentations in a day stop PIN verification, never the
        // uniform accepted answer.
        evidence.pinVerified = failures[0].n < 5 && vc.verifyPin(pin, identity.recovery_pin_hash);
      } else {
        // Dummy verification so response timing does not reveal
        // whether the identity or its PIN exists.
        vc.verifyPin(pin, DUMMY_PIN_HASH);
      }
    }
    if (identity && method === 'trusted_person') {
      const { rows: trusted } = await client.query(
        'SELECT trusted_user_id FROM verify_trusted_persons WHERE identity_id=$1 LIMIT 1',
        [identity.id]);
      if (trusted[0]) {
        trustedUserId = trusted[0].trusted_user_id;
        evidence.trustedDesignated = true;
      }
    }
    const { rows: pending } = await client.query(
      `SELECT COUNT(*)::int AS n FROM verify_recovery_requests
       WHERE target_id_hash=$1 AND status='pending' AND expires_at > now()`, [targetHash]);
    const { rows: mine } = await client.query(
      `SELECT COUNT(*)::int AS n FROM verify_recovery_requests
       WHERE requester_user_id=$1 AND status='pending' AND expires_at > now()`,
      [requesterUserId]);
    const capped = pending[0].n >= 3 || mine[0].n >= 5;
    await client.query(
      `INSERT INTO verify_recovery_requests
         (identity_id, requester_user_id, target_id_hash, method, trusted_user_id,
          evidence, status, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7, now() + INTERVAL '72 hours')`,
      [identity ? identity.id : null, requesterUserId, targetHash, method,
        trustedUserId, JSON.stringify(evidence), capped ? 'expired' : 'pending']);
    await audit(client, {
      actorUserId: requesterUserId, identityId: identity ? identity.id : null,
      action: 'recovery_requested', detail: { method },
    });
  }, 'verify_recovery_request');
  return { accepted: true, status: 'pending_review' };
}
async function decideRecovery({ recoveryId, deciderUserId, approve,
  viaTrustedPerson = false, viaStationOperator = false,
  stationId = null, note = null }) {
  if (!isUuid(recoveryId)) fail('Recovery request not found', 'verify_recovery_not_found', 404);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM verify_recovery_requests WHERE id=$1 FOR UPDATE', [recoveryId]);
    const recovery = rows[0];
    if (!recovery) fail('Recovery request not found', 'verify_recovery_not_found', 404);
    if (recovery.status !== 'pending') fail('Recovery request already decided', 'verify_recovery_decided', 409);
    if (new Date(recovery.expires_at).getTime() <= Date.now()) {
      await client.query(
        "UPDATE verify_recovery_requests SET status='expired' WHERE id=$1", [recoveryId]);
      return { status: 'expired' };
    }
    if (viaTrustedPerson) {
      let designated = recovery.trusted_user_id === deciderUserId;
      if (!designated && recovery.identity_id) {
        const { rows: trusted } = await client.query(
          `SELECT 1 FROM verify_trusted_persons
           WHERE identity_id=$1 AND trusted_user_id=$2`,
          [recovery.identity_id, deciderUserId]);
        designated = Boolean(trusted[0]);
      }
      if (!designated) {
        fail('Only a designated trusted person can decide this recovery', 'verify_recovery_forbidden', 403);
      }
    }
    if (viaStationOperator) {
      // The operator path decides station-procedure requests only,
      // and only for a station the decider operates. This gate runs
      // before reject as well as approve: citing another operator's
      // station gives no standing to decide either way. An admin
      // who does not operate the station can still reject through
      // the admin route, but cannot approve a station procedure.
      if (recovery.method !== 'station_procedure') {
        fail('Only a station-procedure recovery can be decided by a station operator',
          'verify_recovery_forbidden', 403);
      }
      if (!stationId) {
        fail('Station procedure decision requires the station that ran it',
          'verify_recovery_evidence_insufficient', 409);
      }
      const station = await requireActiveStation(client, stationId);
      if (station.owner_user_id !== deciderUserId) {
        fail('Station procedure approval must come from the operator of the station that ran it',
          'verify_recovery_station_decider_mismatch', 403);
      }
    }
    if (!approve) {
      await client.query(
        `UPDATE verify_recovery_requests
         SET status='rejected', decided_by=$1, decided_at=now() WHERE id=$2`,
        [deciderUserId, recoveryId]);
      await audit(client, {
        actorUserId: deciderUserId, identityId: recovery.identity_id,
        action: 'recovery_rejected',
        detail: { recoveryId, viaTrustedPerson, viaStationOperator },
      });
      return { status: 'rejected' };
    }
    // Approval is where evidence is enforced. The requester can
    // never approve their own recovery, including when they are the
    // designated trusted person.
    if (recovery.requester_user_id && recovery.requester_user_id === deciderUserId) {
      fail('The recovery requester cannot approve their own recovery', 'verify_recovery_self_approve', 403);
    }
    if (!recovery.identity_id || !recovery.requester_user_id) {
      fail('Recovery evidence is insufficient to approve', 'verify_recovery_evidence_insufficient', 409);
    }
    const evidence = recovery.evidence || {};
    if (recovery.method === 'face_pin') {
      if (viaTrustedPerson || !evidence.faceMatch || !evidence.pinVerified) {
        fail('Face match plus PIN evidence is required to approve this recovery',
          'verify_recovery_evidence_insufficient', 409);
      }
    } else if (recovery.method === 'trusted_person') {
      if (!viaTrustedPerson || !evidence.faceMatch || !evidence.trustedDesignated) {
        fail('Face match plus trusted-person confirmation is required to approve this recovery',
          'verify_recovery_evidence_insufficient', 409);
      }
    } else if (recovery.method === 'station_procedure') {
      if (viaTrustedPerson || !stationId || !note || !String(note).trim()) {
        fail('Station procedure approval requires an active station and a decision note',
          'verify_recovery_evidence_insufficient', 409);
      }
      const station = await requireActiveStation(client, stationId);
      // The decider is bound to the station whose in-person
      // procedure they attest: citing another operator's station
      // proves nothing about a procedure the decider ran.
      if (station.owner_user_id !== deciderUserId) {
        fail('Station procedure approval must come from the operator of the station that ran it',
          'verify_recovery_station_decider_mismatch', 403);
      }
    }
    const { rows: identities } = await client.query(
      'SELECT * FROM verify_identities WHERE id=$1 FOR UPDATE', [recovery.identity_id]);
    const identity = identities[0];
    if (!identity || identity.status !== 'active') {
      fail('Recovery evidence is insufficient to approve', 'verify_recovery_evidence_insufficient', 409);
    }
    let transferredBirthYear = null;
    if (identity.user_id !== recovery.requester_user_id) {
      const conflict = await identityForUser(client, recovery.requester_user_id, true);
      if (conflict) {
        fail('The requester already holds an OxSteed identity; account merge needs admin handling',
          'verify_recovery_identity_conflict', 409);
      }
      // The current identity is still locked and owned by the old account.
      // Authenticate/rebind existing owner-bound evidence before marking
      // the request approved or moving any identity/credential authority.
      try {
        transferredBirthYear = rebindBirthYearForOwnerTransfer(identity, recovery.requester_user_id);
      } catch {
        fail('Recovery evidence cannot safely be transferred',
          'verify_recovery_birth_year_unavailable', 409);
      }
    }
    const decisionEvidence = {
      ...evidence, stationProcedure: recovery.method === 'station_procedure',
      stationId: stationId || null,
      decisionNote: note ? String(note).slice(0, 500) : null,
    };
    await client.query(
      `UPDATE verify_recovery_requests
       SET status='approved', decided_by=$1, decided_at=now(), evidence=$2::jsonb
       WHERE id=$3`,
      [deciderUserId, JSON.stringify(decisionEvidence), recoveryId]);
    // Restorative effect: the identity moves to the requester's
    // account. Old credentials die, trusted designations reset, and
    // a PIN proven in face-plus-PIN recovery is kept while other
    // methods clear it for re-setting under the restored account.
    await client.query(
      `UPDATE verify_identities
       SET user_id=$1, updated_at=now(),
           birth_year_encrypted = CASE WHEN user_id IS DISTINCT FROM $1 THEN $4 ELSE birth_year_encrypted END,
           recovery_pin_hash = CASE WHEN $3 THEN recovery_pin_hash ELSE NULL END,
           recovery_pin_set_at = CASE WHEN $3 THEN recovery_pin_set_at ELSE NULL END
       WHERE id=$2`,
      [recovery.requester_user_id, identity.id, recovery.method === 'face_pin', transferredBirthYear]);
    await client.query(
      `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='recovery_reissue'
       WHERE identity_id=$1 AND revoked_at IS NULL`, [identity.id]);
    await client.query(
      'DELETE FROM verify_trusted_persons WHERE identity_id=$1', [identity.id]);
    await audit(client, {
      actorUserId: deciderUserId, identityId: identity.id,
      action: 'recovery_approved',
      detail: { recoveryId, method: recovery.method, viaTrustedPerson, viaStationOperator },
    });
    return { status: 'approved', oxsteedId: identity.oxsteed_id, tier: identity.tier };
  }, 'verify_recovery_decide');
}
async function myRecoveryRequests(userId) {
  const identity = await identityForUser(pool, userId);
  const { rows } = await pool.query(
    `SELECT r.id, r.method, r.status, r.expires_at, r.created_at,
            (r.trusted_user_id = $1) AS awaiting_me,
            (r.requester_user_id = $1) AS requested_by_me
     FROM verify_recovery_requests r
     WHERE r.trusted_user_id=$1 OR r.requester_user_id=$1
        OR ($2::uuid IS NOT NULL AND r.identity_id=$2)
     ORDER BY r.created_at DESC LIMIT 50`,
    [userId, identity ? identity.id : null]);
  return rows;
}
function maskEmail(email) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at < 1) return null;
  return `${value[0]}***${value.slice(at)}`;
}
// Operator discovery for station-procedure recovery. A request is
// not bound to a station when it is made, so there is no operator
// queue to browse: the person stands at the station and presents
// their OxSteed ID, and the operator looks that one ID up. Callers
// who operate no active station get an empty answer and learn
// nothing; the requester email is masked, since the operator
// confirms the person in front of them, not an inbox.
async function stationRecoveryQueue({ operatorUserId, oxsteedId = null }) {
  const { rows: stations } = await pool.query(
    `SELECT id, name FROM credit_stations
     WHERE owner_user_id=$1 AND status='active' ORDER BY created_at ASC LIMIT 50`,
    [operatorUserId]);
  if (!stations.length || !oxsteedId) return { stations, requests: [] };
  const parsed = vc.parseOxsteedId(oxsteedId);
  if (!parsed) return { stations, requests: [] };
  const { rows } = await pool.query(
    `SELECT r.id, r.method, r.status, r.expires_at, r.created_at,
            i.oxsteed_id, ${contactRead.projectJoined(recoveryContact)},
            (r.requester_user_id = $2) AS requested_by_me
     FROM verify_recovery_requests r
     JOIN verify_identities i ON i.id=r.identity_id
     LEFT JOIN users u ON u.id=r.requester_user_id
     WHERE r.method='station_procedure' AND r.status='pending'
       AND r.expires_at > now() AND i.oxsteed_id=$1
     ORDER BY r.created_at ASC LIMIT 50`,
    [parsed.oxsteedId, operatorUserId]);
  return {
    stations,
    requests: rows.map(row=>contactRead.hydrateJoined(row,recoveryContact)).map((row) => ({
      id: row.id, method: row.method, status: row.status,
      oxsteedId: row.oxsteed_id, expiresAt: row.expires_at,
      createdAt: row.created_at, requestedByMe: row.requested_by_me === true,
      requesterEmailMasked: maskEmail(row.requester_email),
    })),
  };
}
async function adminRecoveryQueue() {
  const { rows } = await pool.query(
    `SELECT r.id, r.method, r.status, r.evidence, r.expires_at, r.created_at,
            i.oxsteed_id, i.tier, ${contactRead.projectJoined(recoveryContact)}
     FROM verify_recovery_requests r
     LEFT JOIN verify_identities i ON i.id=r.identity_id
     LEFT JOIN users u ON u.id=r.requester_user_id
     WHERE r.status='pending' ORDER BY r.created_at ASC LIMIT 200`);
  return rows.map(row=>contactRead.hydrateJoined(row,recoveryContact));
}

// ── Enrollment sessions (assisted and diaspora sponsor) ─────────────
// Controlled, source-only hold. Do not remove until an independently verified
// beneficiary invitation and per-session consent contract is implemented.
// This is not a pricing, payer, provider, or general identity-enrollment switch.
function denyUnboundSponsoredEnrollment() {
  fail('Assisted or sponsored enrollment is temporarily unavailable pending verified beneficiary authorization',
    'verify_sponsored_binding_required', 503);
}
async function startEnrollmentSession({ userId, kind, stationId = null, tenantId = null }) {
  // Tenant assisted billing exists only through tenant referral
  // sessions the tenant created with its own key (D-2517). A caller
  // naming a tenant here could bill a tenant that never asked.
  if (tenantId) {
    fail('Tenant assisted enrollment starts from the tenant referral, not a self-created session',
      'verify_tenant_session_forbidden', 403);
  }
  if (!['self', 'assisted', 'diaspora_sponsor'].includes(kind)) {
    fail('Unknown enrollment session kind', 'verify_session_kind_invalid');
  }
  if (kind === 'assisted') await requireActiveStation(pool, stationId);
  else if (stationId) await requireActiveStation(pool, stationId);
  if (kind !== 'self') denyUnboundSponsoredEnrollment();
  const { rows: active } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM verify_enrollment_sessions
     WHERE created_by_user_id=$1 AND status='started' AND expires_at > now()`, [userId]);
  if (active[0].n >= 5) fail('Too many open enrollment sessions', 'verify_session_limit', 409);
  const { rows } = await pool.query(
    `INSERT INTO verify_enrollment_sessions
       (kind, station_id, sponsor_user_id, created_by_user_id, tenant_id, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + INTERVAL '24 hours') RETURNING *`,
    [kind, stationId, kind === 'diaspora_sponsor' ? userId : null, userId, null]);
  return rows[0];
}
async function completeEnrollmentSession({ sessionId, userId }) {
  if (!isUuid(sessionId)) fail('Enrollment session not found', 'verify_session_not_found', 404);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM verify_enrollment_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
    const session = rows[0];
    if (!session) fail('Enrollment session not found', 'verify_session_not_found', 404);
    if (session.status !== 'started') fail('Enrollment session already closed', 'verify_session_closed', 409);
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      await client.query(
        "UPDATE verify_enrollment_sessions SET status='expired' WHERE id=$1", [sessionId]);
      return { status: 'expired' };
    }
    if (session.kind === 'self' && session.created_by_user_id
      && session.created_by_user_id !== userId) {
      fail('This enrollment session belongs to another account', 'verify_session_forbidden', 403);
    }
    const identity = await requireIdentity(client, userId, true);
    if (session.kind !== 'self') denyUnboundSponsoredEnrollment();
    await client.query(
      `UPDATE verify_enrollment_sessions
       SET status='completed', identity_id=$1, completed_at=now() WHERE id=$2`,
      [identity.id, sessionId]);
    return { status: 'completed', tier: identity.tier, event: null };
  }, 'verify_session_complete');
}
async function getEnrollmentSession({ sessionId, userId }) {
  if (!isUuid(sessionId)) fail('Enrollment session not found', 'verify_session_not_found', 404);
  const { rows } = await pool.query(
    `SELECT s.id, s.kind, s.status, s.expires_at, s.created_at, s.completed_at,
            s.created_by_user_id, s.sponsor_user_id, i.user_id AS identity_user_id, i.tier
     FROM verify_enrollment_sessions s
     LEFT JOIN verify_identities i ON i.id=s.identity_id WHERE s.id=$1`, [sessionId]);
  const session = rows[0];
  if (!session || ![session.created_by_user_id, session.sponsor_user_id,
    session.identity_user_id].includes(userId)) {
    fail('Enrollment session not found', 'verify_session_not_found', 404);
  }
  // Sponsor and agent see status and tier reached, never documents
  // or face.
  return {
    id: session.id, kind: session.kind, status: session.status,
    tier: session.tier, expiresAt: session.expires_at,
    createdAt: session.created_at, completedAt: session.completed_at,
  };
}

// ── Tenants and the external verification service ───────────────────
async function createTenant({ name, pricing = {}, retentionDays = 30, sandbox = false, actorUserId }) {
  if (!name || !String(name).trim()) fail('Tenant name is required', 'verify_tenant_name_required');
  if (pricing && (typeof pricing !== 'object' || Array.isArray(pricing))) {
    fail('Tenant pricing is invalid', 'verify_tenant_pricing_invalid');
  }
  for (const [product, entry] of Object.entries(pricing || {})) {
    if (!PRICING_PRODUCTS.includes(product) || !entry || typeof entry !== 'object'
      || Object.entries(entry).some(([currency, amount]) =>
        !['USD', 'HTG'].includes(currency) || !Number.isSafeInteger(amount) || amount < 0)) {
      fail('Tenant pricing is invalid', 'verify_tenant_pricing_invalid');
    }
  }
  if (!Number.isSafeInteger(Number(retentionDays)) || Number(retentionDays) < 0
    || Number(retentionDays) > 3650) {
    fail('retentionDays is invalid', 'verify_tenant_retention_invalid');
  }
  // The tenant and its required audit record must commit together. A
  // keyring or audit-storage failure must not leave an unlogged tenant.
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO verify_tenants(name, pricing, retention_days, sandbox, created_by)
       VALUES ($1,$2::jsonb,$3,$4,$5) RETURNING *`,
      [String(name).trim().slice(0, 160), JSON.stringify(pricing || {}),
        Number(retentionDays), Boolean(sandbox), actorUserId || null]);
    await audit(client, { actorUserId, tenantId: rows[0].id, action: 'tenant_created', detail: { name: rows[0].name, sandbox: Boolean(sandbox) } });
    return rows[0];
  }, 'verify_create_tenant');
}
async function issueTenantKey({ tenantId, scopes = [], actorUserId }) {
  const allowed = ['tier_attestation', 'dedup_check', 'dedup_enroll', 'document_check', 'liveness_face_match', 'assisted_enrollment'];
  const clean = (Array.isArray(scopes) ? scopes : []).filter((s) => allowed.includes(s));
  if (!clean.length) fail('At least one valid scope is required', 'verify_tenant_scope_required');
  if (!isUuid(tenantId)) fail('Tenant not found', 'verify_tenant_not_found', 404);
  const { rows: tenants } = await pool.query(
    'SELECT id, status FROM verify_tenants WHERE id=$1', [tenantId]);
  if (!tenants[0]) fail('Tenant not found', 'verify_tenant_not_found', 404);
  if (tenants[0].status !== 'active') fail('Tenant is suspended', 'verify_tenant_suspended', 403);
  const { key, keyPrefix, keyHash } = vc.generateTenantKey();
  const { rows } = await pool.query(
    `INSERT INTO verify_tenant_keys(tenant_id, key_prefix, key_hash, scopes)
     VALUES ($1,$2,$3,$4) RETURNING id, key_prefix, scopes, created_at`,
    [tenantId, keyPrefix, keyHash, clean]);
  await audit(pool, { actorUserId, tenantId, action: 'tenant_key_issued', detail: { scopes: clean } });
  return { ...rows[0], key };
}
async function revokeTenantKey({ keyId, actorUserId }) {
  if (!isUuid(keyId)) fail('Tenant key not found or already revoked', 'verify_tenant_key_not_found', 404);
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
  if (tenantPrice !== undefined) {
    if (!Number.isSafeInteger(tenantPrice) || tenantPrice < 0) {
      fail('Tenant pricing is invalid', 'verify_price_invalid', 503);
    }
    return tenantPrice;
  }
  const base = cfg.pricing && cfg.pricing[product] && cfg.pricing[product][currencyCode];
  if (!Number.isSafeInteger(base) || base < 0) {
    fail(`No ${currencyCode} price configured for ${product}`, 'verify_price_missing', 503);
  }
  return base;
}
function validateTenantCall({ currencyCode, idempotencyKey }) {
  if (!['USD', 'HTG'].includes(currencyCode)) {
    fail('currencyCode must be USD or HTG', 'verify_currency_invalid');
  }
  if (idempotencyKey !== null && idempotencyKey !== undefined
    && (typeof idempotencyKey !== 'string' || !idempotencyKey
      || idempotencyKey.length > 200)) {
    fail('idempotencyKey is invalid', 'verify_idempotency_key_invalid');
  }
}
// Idempotency binds a key to one exact request fingerprint. Replay
// returns the stored verdict, tier, and price; it never recomputes
// against current consent, tier, or dedup state, and the same key
// carrying a different request is a conflict, not a second answer.
async function findIdempotentEvent(client, { tenantId, idempotencyKey, product, requestHash }) {
  if (!idempotencyKey) return null;
  await advisoryLock(client, `verify:idem:${tenantId}:${idempotencyKey}`);
  const { rows } = await client.query(
    'SELECT * FROM verify_events WHERE tenant_id=$1 AND idempotency_key=$2',
    [tenantId, idempotencyKey]);
  const existing = rows[0] || null;
  if (existing && (existing.product !== product
    || (existing.request_hash && requestHash && existing.request_hash !== requestHash))) {
    fail('Idempotency key was already used for a different request',
      'verify_idempotency_conflict', 409);
  }
  return existing;
}
async function recordTenantEvent(client, { tenantId, identityId = null, product, verdict,
  score = null, tierAnswer = null, currencyCode = 'USD', consentReceiptId = null,
  idempotencyKey = null, requestHash = null, priceMinorOverride = null }) {
  const cfg = await getConfig(client);
  let tenant = null;
  if (tenantId) {
    const { rows } = await client.query('SELECT * FROM verify_tenants WHERE id=$1', [tenantId]);
    tenant = rows[0] || null;
  }
  const sandbox = Boolean(tenant && tenant.sandbox);
  const priceMinor = tenantId && !sandbox
    ? (priceMinorOverride !== null && priceMinorOverride !== undefined
      ? priceMinorOverride : priceFor(cfg, tenant, product, currencyCode))
    : 0;
  const { rows } = await client.query(
    `INSERT INTO verify_events
       (tenant_id, identity_id, product, verdict, score, tier_answer,
        price_minor, currency_code, consent_receipt_id, idempotency_key, request_hash, sandbox)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (tenant_id, idempotency_key)
       WHERE tenant_id IS NOT NULL AND idempotency_key IS NOT NULL
     DO NOTHING RETURNING *`,
    [tenantId, identityId, product, verdict, score, tierAnswer,
      priceMinor, currencyCode, consentReceiptId, idempotencyKey, requestHash, sandbox]);
  if (rows[0]) return { event: rows[0], replayed: false };
  const existing = await findIdempotentEvent(client, {
    tenantId, idempotencyKey, product, requestHash,
  });
  if (!existing) fail('Verification event could not be recorded', 'verify_event_failed', 503);
  return { event: existing, replayed: true };
}
function storedEventAnswer(event, extra = {}) {
  return {
    verdict: event.verdict, tier: event.tier_answer,
    eventId: event.id, priceMinor: Number(event.price_minor),
    currencyCode: event.currency_code, sandbox: Boolean(event.sandbox),
    replayed: true, ...extra,
  };
}
// Tier attestation consent is per use and existence-blind: unknown
// ID, inactive identity, and missing or consumed consent all answer
// the same not_attested verdict at the same price. A tenant learns
// a tier only when the person granted that tenant a fresh receipt,
// and that receipt is consumed by the answer it authorized.
async function tenantTierAttestation({ tenant, oxsteedId, currencyCode = 'USD', idempotencyKey = null }) {
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  if (!tenant.scopes.includes('tier_attestation')) fail('Key lacks tier_attestation scope', 'verify_scope_missing', 403);
  validateTenantCall({ currencyCode, idempotencyKey });
  const parsed = vc.parseOxsteedId(oxsteedId);
  if (!parsed) fail('That OxSteed ID is not valid', 'verify_id_invalid');
  const requestHash = vc.sha256(JSON.stringify({
    product: 'tier_attestation', oxsteedId: parsed.oxsteedId, currencyCode,
  }));
  return withTransaction(pool, async (client) => {
    const replay = await findIdempotentEvent(client, {
      tenantId: tenant.id, idempotencyKey, product: 'tier_attestation', requestHash,
    });
    if (replay) {
      return storedEventAnswer(replay,
        replay.verdict === 'attested' ? { oxsteedId: parsed.oxsteedId } : {});
    }
    const { rows } = await client.query(
      'SELECT * FROM verify_identities WHERE oxsteed_id=$1', [parsed.oxsteedId]);
    const identity = rows[0] && rows[0].status === 'active' ? rows[0] : null;
    let consent = null;
    if (identity) {
      const consumed = await client.query(
        `UPDATE verify_consent_receipts SET consumed_at=clock_timestamp()
         WHERE id = (SELECT id FROM verify_consent_receipts
                     WHERE identity_id=$1 AND purpose='tier_attestation'
                       AND revoked_at IS NULL AND consumed_at IS NULL
                       AND (expires_at IS NULL OR expires_at > clock_timestamp())
                       AND evidence->>'tenantId' = $2
                     ORDER BY granted_at DESC LIMIT 1)
           AND identity_id=$1 AND purpose='tier_attestation'
           AND revoked_at IS NULL AND consumed_at IS NULL
           AND (expires_at IS NULL OR expires_at > clock_timestamp())
           AND evidence->>'tenantId' = $2
         RETURNING id`, [identity.id, tenant.id]);
      consent = consumed.rows[0] || null;
    }
    if (!identity || !consent) {
      const { event } = await recordTenantEvent(client, {
        tenantId: tenant.id, identityId: identity ? identity.id : null,
        product: 'tier_attestation', verdict: 'not_attested',
        currencyCode, idempotencyKey, requestHash,
      });
      return {
        verdict: 'not_attested', tier: null, eventId: event.id,
        priceMinor: Number(event.price_minor), currencyCode,
      };
    }
    const { event } = await recordTenantEvent(client, {
      tenantId: tenant.id, identityId: identity.id, product: 'tier_attestation',
      verdict: 'attested', tierAnswer: identity.tier, currencyCode,
      consentReceiptId: consent.id, idempotencyKey, requestHash,
    });
    await audit(client, { tenantId: tenant.id, identityId: identity.id, action: 'tier_attested', detail: { tier: identity.tier } });
    return {
      verdict: 'attested', tier: identity.tier, oxsteedId: identity.oxsteed_id,
      eventId: event.id, priceMinor: Number(event.price_minor), currencyCode,
    };
  }, 'verify_tenant_attestation');
}
// Tenant dedup is populated by tenant dedup enrollment below: the
// tenant enrolls its own subjects (hashed reference, tenant-attested
// consent reference) into its scope, and checks scan that scope.
// Scopes never leak into each other or into the OxSteed scope.
async function tenantDedupCheck({ tenant, embedding, modelId, livenessVerdict = 'pass',
  attestation, currencyCode = 'USD', idempotencyKey = null }) {
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  if (!tenant.scopes.includes('dedup_check')) fail('Key lacks dedup_check scope', 'verify_scope_missing', 403);
  validateTenantCall({ currencyCode, idempotencyKey });
  const vector = vc.validateEmbedding(embedding);
  const requestHash = vc.sha256(JSON.stringify({
    product: 'dedup_check', modelId: modelId ? String(modelId) : null,
    embeddingHash: vc.embeddingHash(vector), currencyCode,
  }));
  return withTransaction(pool, async (client) => {
    // Replay before attestation: a stored verdict answers a retry
    // even after the short-lived adapter attestation expired. The
    // fingerprint binds the exact request, so replay cannot be
    // used to ask a new question.
    const replay = await findIdempotentEvent(client, {
      tenantId: tenant.id, idempotencyKey, product: 'dedup_check', requestHash,
    });
    if (replay) return storedEventAnswer(replay);
    const verified = vc.verifyAdapterAttestation({
      attestation, purpose: 'tenant_dedup', subject: tenant.id,
      embedding, modelId, livenessVerdict,
    });
    verified.purpose = 'tenant_dedup';
    await dedupScopeLock(client, tenant.id);
    await consumeNonce(client, verified);
    const scan = await dedupScan(client, {
      vector, modelId: verified.modelId, tenantId: tenant.id, cfg,
    });
    const verdict = verdictFromScan(scan, cfg);
    const { event } = await recordTenantEvent(client, {
      tenantId: tenant.id, product: 'dedup_check', verdict,
      score: scan.bestScore === null ? null : Number(scan.bestScore.toFixed(4)),
      currencyCode, idempotencyKey, requestHash,
    });
    await audit(client, { tenantId: tenant.id, action: 'tenant_dedup_checked', detail: { verdict, scanned: scan.scanned } });
    return { verdict, eventId: event.id, priceMinor: Number(event.price_minor), currencyCode };
  }, 'verify_tenant_dedup_check');
}
async function tenantDedupEnroll({ tenant, subjectRef, consentRef, embedding, modelId,
  livenessVerdict = 'pass', attestation,
  currencyCode = 'USD', idempotencyKey = null }) {
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  // Enrollment writes a template into the tenant scope; a
  // check-only key must not gain that write by scope overlap.
  if (!tenant.scopes.includes('dedup_enroll')) {
    fail('Key lacks dedup_enroll scope', 'verify_scope_missing', 403);
  }
  validateTenantCall({ currencyCode, idempotencyKey });
  if (!subjectRef || String(subjectRef).length > 200) {
    fail('subjectRef is required', 'verify_subject_ref_required');
  }
  if (!consentRef || String(consentRef).length > 500) {
    fail('A consent reference from the tenant is required for dedup enrollment',
      'verify_consent_ref_required');
  }
  const subjectRefHash = vc.sha256(`${tenant.id}:${subjectRef}`);
  const consentRefHash = vc.sha256(String(consentRef));
  const vector = vc.validateEmbedding(embedding);
  // The consent reference is part of the request fingerprint: the
  // same key carrying a different consent reference is a different
  // request and conflicts, never a silent replay.
  const requestHash = vc.sha256(JSON.stringify({
    product: 'dedup_enroll', subjectRefHash, consentRefHash,
    modelId: modelId ? String(modelId) : null,
    embeddingHash: vc.embeddingHash(vector), currencyCode,
  }));
  return withTransaction(pool, async (client) => {
    // Replay before attestation, as in dedup check.
    const replay = await findIdempotentEvent(client, {
      tenantId: tenant.id, idempotencyKey, product: 'dedup_enroll', requestHash,
    });
    if (replay) return storedEventAnswer(replay);
    const verified = vc.verifyAdapterAttestation({
      attestation, purpose: 'tenant_dedup_enroll',
      subject: `${tenant.id}:${subjectRefHash}`,
      embedding, modelId, livenessVerdict,
    });
    verified.purpose = 'tenant_dedup_enroll';
    const encrypted = vc.encryptEmbedding(vector, tenant.id);
    await dedupScopeLock(client, tenant.id);
    await consumeNonce(client, verified);
    const existing = await activeTemplate(client, {
      tenantId: tenant.id, subjectRefHash,
    });
    const replacing = assertTemplateReplacement({
      existing, vector, modelId: verified.modelId, tenantId: tenant.id,
      // The tenant key plus a match against the subject's own
      // template is the replacement authority in tenant scope.
      cfg, stepUpVerified: true,
    });
    const scan = await dedupScan(client, {
      vector, modelId: verified.modelId, tenantId: tenant.id,
      excludeSubjectRefHash: subjectRefHash, cfg,
    });
    const verdict = verdictFromScan(scan, cfg);
    if (verdict !== 'clear') {
      await supersedePendingReviews(client, { tenantId: tenant.id, subjectRefHash });
      await storeTemplate(client, {
        tenantId: tenant.id, subjectRefHash,
        consentRefHash,
        purpose: 'face_dedup_pending', modelId: verified.modelId, encrypted,
      });
      const { rows } = await client.query(
        `INSERT INTO verify_review_queue(tenant_id, subject_ref_hash, kind, verdict, score, evidence)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING id`,
        [tenant.id, subjectRefHash,
          verdict === 'duplicate' ? 'dedup_duplicate' : 'dedup_borderline',
          verdict, scan.bestScore,
          JSON.stringify({ modelId: verified.modelId, adapterId: verified.adapterId,
            scanned: scan.scanned, incomparable: scan.incomparable, replacing })]);
      const { event } = await recordTenantEvent(client, {
        tenantId: tenant.id, product: 'dedup_enroll', verdict,
        score: scan.bestScore === null ? null : Number(scan.bestScore.toFixed(4)),
        currencyCode, idempotencyKey, requestHash,
      });
      return {
        verdict, reviewId: rows[0].id, eventId: event.id,
        priceMinor: Number(event.price_minor), currencyCode,
      };
    }
    await supersedePendingReviews(client, { tenantId: tenant.id, subjectRefHash });
    await client.query(
      `UPDATE verify_embeddings SET ciphertext=NULL, iv=NULL, auth_tag=NULL, deleted_at=now()
       WHERE tenant_id=$1 AND subject_ref_hash=$2
         AND purpose='face_dedup_pending' AND deleted_at IS NULL`,
      [tenant.id, subjectRefHash]);
    await storeTemplate(client, {
      tenantId: tenant.id, subjectRefHash,
      consentRefHash,
      purpose: 'face_dedup', modelId: verified.modelId, encrypted,
    });
    const { event } = await recordTenantEvent(client, {
      tenantId: tenant.id, product: 'dedup_enroll', verdict,
      score: scan.bestScore === null ? null : Number(scan.bestScore.toFixed(4)),
      currencyCode, idempotencyKey, requestHash,
    });
    await audit(client, { tenantId: tenant.id, action: 'tenant_dedup_enrolled', detail: { verdict, replacing } });
    return {
      verdict, replaced: replacing, eventId: event.id,
      priceMinor: Number(event.price_minor), currencyCode,
    };
  }, 'verify_tenant_dedup_enroll');
}

// Document, liveness, and assisted tenant products (D-2513, D-2517).
// Sandbox tenants get synthetic verdict events for integration
// testing, stamped and zero-priced. Production document/liveness
// checks are hosted provider sessions: the tenant creates a
// session, the subject completes at the provider, and the signed
// provider webhook settles exactly one priced verdict event.
// Production assisted enrollment is a referral bound to an active
// station, settled by that station's operator. Raw subject and
// consent references are hashed and never stored; the provider
// decision payload is never stored either.
function validateTenantProductInput({ tenant, product, subjectRef, consentRef, currencyCode, idempotencyKey }) {
  if (!tenant.scopes.includes(product)) fail(`Key lacks ${product} scope`, 'verify_scope_missing', 403);
  validateTenantCall({ currencyCode, idempotencyKey });
  if (!subjectRef || String(subjectRef).length > 200) {
    fail('subjectRef is required', 'verify_subject_ref_required');
  }
  if (!consentRef || String(consentRef).length > 500) {
    fail('A consent reference from the tenant is required', 'verify_consent_ref_required');
  }
}
function tenantProductRequestHash({ tenant, product, subjectRef, consentRef, currencyCode, extra = {} }) {
  return vc.sha256(JSON.stringify({
    product,
    subjectRefHash: vc.sha256(`${tenant.id}:${subjectRef}`),
    consentRefHash: vc.sha256(String(consentRef)),
    currencyCode, ...extra,
  }));
}
async function tenantSyntheticProduct({ tenant, product, subjectRef, consentRef,
  syntheticVerdict = 'pass', currencyCode = 'USD', idempotencyKey = null }) {
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  validateTenantProductInput({ tenant, product, subjectRef, consentRef, currencyCode, idempotencyKey });
  if (!['pass', 'fail', 'review'].includes(syntheticVerdict)) {
    fail('syntheticVerdict must be pass, fail, or review', 'verify_synthetic_verdict_invalid');
  }
  const requestHash = tenantProductRequestHash({
    tenant, product, subjectRef, consentRef, currencyCode, extra: { syntheticVerdict },
  });
  return withTransaction(pool, async (client) => {
    const replay = await findIdempotentEvent(client, {
      tenantId: tenant.id, idempotencyKey, product, requestHash,
    });
    if (replay) return storedEventAnswer(replay, { synthetic: true });
    const { event } = await recordTenantEvent(client, {
      tenantId: tenant.id, product, verdict: syntheticVerdict,
      currencyCode, idempotencyKey, requestHash,
    });
    await audit(client, { tenantId: tenant.id, action: 'tenant_synthetic_product', detail: { product, verdict: syntheticVerdict } });
    return {
      verdict: syntheticVerdict, eventId: event.id, priceMinor: Number(event.price_minor),
      currencyCode, sandbox: true, synthetic: true,
    };
  }, 'verify_tenant_synthetic_product');
}
function publicProviderSession(row, extra = {}) {
  return {
    sessionId: row.id, product: row.product, status: row.status,
    verdict: ['pass', 'fail', 'review'].includes(row.status) ? row.status : null,
    priceMinor: Number(row.price_minor), currencyCode: row.currency_code,
    sandbox: false, expiresAt: row.expires_at,
    eventId: row.event_id || null, ...extra,
  };
}
async function findProviderSessionReplay(client, { tenant, product, idempotencyKey, requestHash }) {
  if (!idempotencyKey) return null;
  await advisoryLock(client, `verify:session:${tenant.id}:${idempotencyKey}`);
  const { rows } = await client.query(
    'SELECT * FROM verify_provider_sessions WHERE tenant_id=$1 AND idempotency_key=$2',
    [tenant.id, idempotencyKey]);
  const existing = rows[0] || null;
  if (existing && (existing.product !== product || existing.request_hash !== requestHash)) {
    fail('Idempotency key was already used for a different request',
      'verify_idempotency_conflict', 409);
  }
  return existing;
}
function hostedUrlForSession(row) {
  if (!row.hosted_url_ciphertext) return null;
  try {
    return decrypt(row.hosted_url_ciphertext, {
      purpose: 'identity', table: 'verify_provider_sessions',
      column: 'hosted_url_ciphertext', rowId: row.id,
    });
  } catch { return null; }
}
async function tenantProviderProduct({ tenant, product, subjectRef, consentRef,
  currencyCode = 'USD', idempotencyKey = null }) {
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  validateTenantProductInput({ tenant, product, subjectRef, consentRef, currencyCode, idempotencyKey });
  if (!cfg.provider_sessions_enabled || !providerClient.providerConfigured(product)) {
    fail('This Verify product is sandbox-only until its provider session leg is configured',
      'verify_product_unavailable', 503);
  }
  const requestHash = tenantProductRequestHash({
    tenant, product, subjectRef, consentRef, currencyCode,
  });
  const priceMinor = priceFor(cfg, tenant, product, currencyCode);
  // Reserve the session row first (idempotency anchor), then call
  // the provider lock-free, then bind the provider session. A
  // provider failure cancels the reservation so the same
  // idempotency key can retry cleanly.
  const reserved = await withTransaction(pool, async (client) => {
    const replay = await findProviderSessionReplay(client, {
      tenant, product, idempotencyKey, requestHash,
    });
    if (replay && replay.status !== 'cancelled') return { replay };
    if (replay) {
      // A reservation cancelled by a provider failure may retry
      // under the same idempotency key and fingerprint.
      const { rows: revived } = await client.query(
        `UPDATE verify_provider_sessions
         SET status='pending', provider_session_id=NULL,
             hosted_url_ciphertext=NULL,
             expires_at=now() + INTERVAL '7 days', updated_at=now()
         WHERE id=$1 RETURNING *`, [replay.id]);
      return { session: revived[0] };
    }
    const { rows } = await client.query(
      `INSERT INTO verify_provider_sessions
         (tenant_id, product, subject_ref_hash, consent_ref_hash, currency_code,
          price_minor, idempotency_key, request_hash, provider, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'didit', now() + INTERVAL '7 days')
       RETURNING *`,
      [tenant.id, product, vc.sha256(`${tenant.id}:${subjectRef}`),
        vc.sha256(String(consentRef)), currencyCode, priceMinor,
        idempotencyKey, requestHash]);
    return { session: rows[0] };
  }, 'verify_provider_session_reserve');
  if (reserved.replay) {
    const row = reserved.replay;
    return publicProviderSession(row, {
      hostedUrl: row.status === 'pending' ? hostedUrlForSession(row) : null,
      replayed: true,
    });
  }
  const session = reserved.session;
  let created;
  try {
    created = await providerClient.createProviderSession({ product, sessionId: session.id });
  } catch (err) {
    await pool.query(
      `UPDATE verify_provider_sessions
       SET status='cancelled', updated_at=now() WHERE id=$1 AND status='pending'`,
      [session.id]).catch(() => {});
    throw err;
  }
  const { rows } = await pool.query(
    `UPDATE verify_provider_sessions
     SET provider_session_id=$1, hosted_url_ciphertext=$2, expires_at=$3, updated_at=now()
     WHERE id=$4 AND status='pending' RETURNING *`,
    [created.providerSessionId,
      encrypt(created.hostedUrl, {
        purpose: 'identity', table: 'verify_provider_sessions',
        column: 'hosted_url_ciphertext', rowId: session.id,
      }),
      created.expiresAt, session.id]);
  if (!rows[0]) {
    fail('Verification session could not be bound to the provider',
      'verify_provider_unavailable', 502);
  }
  await audit(pool, {
    tenantId: tenant.id, action: 'tenant_provider_session_created',
    detail: { product, sessionId: session.id },
  });
  return publicProviderSession(rows[0], { hostedUrl: created.hostedUrl });
}
async function tenantAssistedProduct({ tenant, subjectRef, consentRef, stationId = null,
  currencyCode = 'USD', idempotencyKey = null }) {
  const product = 'assisted_enrollment';
  const cfg = await getConfig();
  if (!cfg.external_api_enabled) fail('Verify external API is currently off', 'verify_external_disabled', 503);
  validateTenantProductInput({ tenant, product, subjectRef, consentRef, currencyCode, idempotencyKey });
  if (!cfg.provider_sessions_enabled) {
    fail('Assisted enrollment is currently off', 'verify_product_unavailable', 503);
  }
  await requireActiveStation(pool, stationId);
  const requestHash = tenantProductRequestHash({
    tenant, product, subjectRef, consentRef, currencyCode, extra: { stationId },
  });
  const priceMinor = priceFor(cfg, tenant, product, currencyCode);
  const referralCode = `OXA-${crypto.randomBytes(9).toString('base64url').toUpperCase()}`;
  return withTransaction(pool, async (client) => {
    const replay = await findProviderSessionReplay(client, {
      tenant, product, idempotencyKey, requestHash,
    });
    if (replay) {
      // The referral code is shown once; a replay never re-shows it.
      return publicProviderSession(replay, { stationId: replay.station_id, replayed: true });
    }
    denyUnboundSponsoredEnrollment();
    const { rows } = await client.query(
      `INSERT INTO verify_provider_sessions
         (tenant_id, product, subject_ref_hash, consent_ref_hash, currency_code,
          price_minor, idempotency_key, request_hash, provider, station_id,
          referral_code_hash, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'station',$9,$10, now() + INTERVAL '30 days')
       RETURNING *`,
      [tenant.id, product, vc.sha256(`${tenant.id}:${subjectRef}`),
        vc.sha256(String(consentRef)), currencyCode, priceMinor,
        idempotencyKey, requestHash, stationId, vc.sha256(referralCode)]);
    await audit(client, {
      tenantId: tenant.id, action: 'tenant_assisted_referral_created',
      detail: { sessionId: rows[0].id, stationId },
    });
    return publicProviderSession(rows[0], { stationId, referralCode });
  }, 'verify_tenant_assisted_referral');
}
async function tenantProduct(args) {
  const { tenant, product } = args;
  if (tenant.sandbox) return tenantSyntheticProduct(args);
  if (product === 'assisted_enrollment') return tenantAssistedProduct(args);
  return tenantProviderProduct(args);
}
const tenantDocumentCheck = (args) => tenantProduct({ ...args, product: 'document_check' });
const tenantLivenessFaceMatch = (args) => tenantProduct({ ...args, product: 'liveness_face_match' });
const tenantAssistedEnrollment = (args) => tenantProduct({ ...args, product: 'assisted_enrollment' });

// Tenant polling: own sessions only, verdict and price only.
async function tenantGetSession({ tenant, sessionId }) {
  if (!isUuid(sessionId)) fail('Session not found', 'verify_session_not_found', 404);
  const { rows } = await pool.query(
    'SELECT * FROM verify_provider_sessions WHERE id=$1 AND tenant_id=$2',
    [sessionId, tenant.id]);
  if (!rows[0]) fail('Session not found', 'verify_session_not_found', 404);
  const row = rows[0];
  if (row.status === 'pending' && new Date(row.expires_at).getTime() <= Date.now()) {
    const { rows: expired } = await pool.query(
      `UPDATE verify_provider_sessions
       SET status='expired', completed_at=now(), updated_at=now()
       WHERE id=$1 AND status='pending' RETURNING *`, [sessionId]);
    if (expired[0]) return publicProviderSession(expired[0]);
  }
  return publicProviderSession(row, {
    hostedUrl: row.status === 'pending' && row.provider === 'didit'
      ? hostedUrlForSession(row) : null,
    stationId: row.station_id || null,
  });
}

// Settlement is exactly once: the session row lock plus the event
// idempotency key (session id) make webhook replays and operator
// double-taps return the stored verdict at the quoted price.
async function settleProviderSession(client, session, verdict, { identityId = null } = {}) {
  const { rows: tenants } = await client.query(
    'SELECT * FROM verify_tenants WHERE id=$1', [session.tenant_id]);
  const tenant = tenants[0];
  const { event } = await recordTenantEvent(client, {
    tenantId: session.tenant_id, identityId,
    product: session.product, verdict,
    currencyCode: session.currency_code,
    idempotencyKey: `session:${session.id}`,
    requestHash: session.request_hash,
    priceMinorOverride: Number(session.price_minor),
  });
  const { rows } = await client.query(
    `UPDATE verify_provider_sessions
     SET status=$1, event_id=$2, identity_id=$3, completed_at=now(), updated_at=now()
     WHERE id=$4 RETURNING *`,
    [verdict, event.id, identityId, session.id]);
  await enqueueTenantWebhook(client, { tenant, session: rows[0], event });
  await audit(client, {
    tenantId: session.tenant_id, identityId,
    action: 'tenant_product_settled',
    detail: { product: session.product, verdict, sessionId: session.id },
  });
  return { session: rows[0], event };
}
// Called by the signed Didit webhook handler after signature
// verification. Only the status crosses into Verify; the decision
// payload is read by nobody here and stored nowhere. The seam is
// the vendor_data label set at session creation: tenant product
// sessions carry `verify:<sessionId>`, ordinary OxSteed user
// sessions carry the user id. A webhook without the verify label
// is not a tenant session and must not touch Verify state (or
// consume the user-session path) at all.
async function settleProviderWebhook({ providerSessionId, rawStatus, vendorData }) {
  if (!providerSessionId) return { matched: false };
  const label = typeof vendorData === 'string' ? vendorData : '';
  if (!label.startsWith('verify:')) return { matched: false };
  const expectedSessionId = label.slice('verify:'.length);
  if (!isUuid(expectedSessionId)) return { matched: false };
  const mapped = providerClient.verdictFromProviderStatus(rawStatus);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM verify_provider_sessions
       WHERE provider='didit' AND provider_session_id=$1 AND id=$2 FOR UPDATE`,
      [String(providerSessionId), expectedSessionId]);
    const session = rows[0];
    if (!session) return { matched: false };
    if (session.status !== 'pending') {
      return { matched: true, duplicate: true, status: session.status };
    }
    if (!mapped.terminal) return { matched: true, pending: true };
    if (!mapped.priced) {
      await client.query(
        `UPDATE verify_provider_sessions
         SET status='expired', completed_at=now(), updated_at=now() WHERE id=$1`,
        [session.id]);
      await audit(client, {
        tenantId: session.tenant_id, action: 'tenant_product_expired',
        detail: { product: session.product, sessionId: session.id },
      });
      return { matched: true, status: 'expired' };
    }
    const settled = await settleProviderSession(client, session, mapped.verdict);
    return { matched: true, status: settled.session.status, eventId: settled.event.id };
  }, 'verify_provider_webhook_settle');
}
// Assisted settlement: only the operator of the bound station,
// presenting the referral code. A pass requires the enrolled
// OxSteed ID at Tier 1 or above (unique person); fail and review
// settle without naming an identity.
async function settleAssistedSession({ operatorUserId, sessionId, referralCode,
  verdict, oxsteedId = null }) {
  if (!isUuid(sessionId)) fail('Session not found', 'verify_session_not_found', 404);
  if (!['pass', 'fail', 'review'].includes(verdict)) {
    fail('verdict must be pass, fail, or review', 'verify_verdict_invalid');
  }
  if (!referralCode) fail('Referral code is required', 'verify_referral_code_required');
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM verify_provider_sessions
       WHERE id=$1 AND product='assisted_enrollment' FOR UPDATE`, [sessionId]);
    const session = rows[0];
    if (!session) fail('Session not found', 'verify_session_not_found', 404);
    const station = await requireActiveStation(client, session.station_id);
    if (station.owner_user_id !== operatorUserId) {
      fail('Assisted sessions settle only by the operator of their station',
        'verify_assisted_operator_mismatch', 403);
    }
    const given = Buffer.from(vc.sha256(String(referralCode).trim().toUpperCase()), 'hex');
    const expected = Buffer.from(session.referral_code_hash || '', 'hex');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      fail('Referral code does not match this session', 'verify_referral_code_invalid', 403);
    }
    if (session.status !== 'pending') {
      return publicProviderSession(session, { duplicate: true });
    }
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      const { rows: expired } = await client.query(
        `UPDATE verify_provider_sessions
         SET status='expired', completed_at=now(), updated_at=now() WHERE id=$1 RETURNING *`,
        [sessionId]);
      return publicProviderSession(expired[0]);
    }
    // Historical terminal replays and unpriced expiry above remain intact.
    // No pending verdict can create usage/settlement evidence without the
    // exact beneficiary and consent binding, regardless of claimed verdict.
    denyUnboundSponsoredEnrollment();
    let identityId = null;
    if (verdict === 'pass') {
      const parsed = vc.parseOxsteedId(oxsteedId);
      if (!parsed) fail('A pass requires the enrolled OxSteed ID', 'verify_id_invalid');
      const { rows: identities } = await client.query(
        `SELECT id, tier, status FROM verify_identities WHERE oxsteed_id=$1`,
        [parsed.oxsteedId]);
      if (!identities[0] || identities[0].status !== 'active' || identities[0].tier < 1) {
        fail('A pass requires an active Tier 1 or above identity',
          'verify_assisted_identity_not_ready', 409);
      }
      identityId = identities[0].id;
    }
    const settled = await settleProviderSession(client, session, verdict, { identityId });
    return publicProviderSession(settled.session);
  }, 'verify_assisted_settle');
}

// ── Tenant webhooks (D-2514) ────────────────────────────────────────
// Secret shown once, stored encrypted. Deliveries are an outbox:
// enqueue inside the settlement transaction, deliver after commit
// (best effort) and by retry sweep, signed HMAC over timestamp.body.
async function setTenantWebhook({ tenantId, webhookUrl, actorUserId }) {
  if (!isUuid(tenantId)) fail('Tenant not found', 'verify_tenant_not_found', 404);
  const cfg = await getConfig();
  if (!cfg.tenant_webhooks_enabled) {
    fail('Tenant webhooks are currently off', 'verify_webhooks_disabled', 503);
  }
  if (!webhookUrl) {
    const { rows } = await pool.query(
      `UPDATE verify_tenants
       SET webhook_url=NULL, webhook_secret_ciphertext=NULL,
           webhook_enabled=false, updated_at=now()
       WHERE id=$1 RETURNING id`, [tenantId]);
    if (!rows[0]) fail('Tenant not found', 'verify_tenant_not_found', 404);
    await audit(pool, { actorUserId, tenantId, action: 'tenant_webhook_disabled', detail: {} });
    return { tenantId, webhookEnabled: false };
  }
  const cleanUrl = providerClient.validateWebhookUrl(webhookUrl);
  const secret = `oxv_whsec_${crypto.randomBytes(32).toString('base64url')}`;
  const { rows } = await pool.query(
    `UPDATE verify_tenants
     SET webhook_url=$1, webhook_secret_ciphertext=$2,
         webhook_enabled=true, updated_at=now()
     WHERE id=$3 RETURNING id`,
    [cleanUrl, encrypt(secret, {
      purpose: 'identity', table: 'verify_tenants',
      column: 'webhook_secret_ciphertext', rowId: tenantId,
    }), tenantId]);
  if (!rows[0]) fail('Tenant not found', 'verify_tenant_not_found', 404);
  await audit(pool, { actorUserId, tenantId, action: 'tenant_webhook_set', detail: {} });
  return { tenantId, webhookEnabled: true, webhookUrl: cleanUrl, webhookSecret: secret };
}
async function enqueueTenantWebhook(client, { tenant, session, event }) {
  if (!tenant || !tenant.webhook_enabled || !tenant.webhook_url
    || !tenant.webhook_secret_ciphertext) return null;
  const cfg = await getConfig(client);
  if (!cfg.tenant_webhooks_enabled) return null;
  const { rows } = await client.query(
    `INSERT INTO verify_webhook_deliveries
       (tenant_id, event_id, session_id, product, verdict)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [tenant.id, event.id, session.id, session.product, event.verdict]);
  return rows[0].id;
}
function webhookPayload(delivery, event) {
  return {
    type: 'verify.verdict',
    deliveryId: delivery.id,
    sessionId: delivery.session_id,
    eventId: delivery.event_id,
    product: delivery.product,
    verdict: delivery.verdict,
    priceMinor: event ? Number(event.price_minor) : null,
    currencyCode: event ? event.currency_code : null,
    sandbox: event ? Boolean(event.sandbox) : false,
  };
}
async function attemptWebhookDelivery(deliveryId, { fetchImpl = fetch } = {}) {
  const claimed = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT d.*, t.webhook_url, t.webhook_secret_ciphertext, t.webhook_enabled,
              e.price_minor, e.currency_code, e.sandbox
       FROM verify_webhook_deliveries d
       JOIN verify_tenants t ON t.id=d.tenant_id
       LEFT JOIN verify_events e ON e.id=d.event_id
       WHERE d.id=$1 FOR UPDATE OF d`, [deliveryId]);
    const delivery = rows[0];
    if (!delivery || delivery.status !== 'pending') return null;
    if (!delivery.webhook_enabled || !delivery.webhook_url
      || !delivery.webhook_secret_ciphertext) {
      await client.query(
        `UPDATE verify_webhook_deliveries
         SET status='failed', last_error_code='webhook_disabled', updated_at=now()
         WHERE id=$1`, [deliveryId]);
      return null;
    }
    return delivery;
  }, 'verify_webhook_claim');
  if (!claimed) return { delivered: false, skipped: true };
  let secret;
  try {
    secret = decrypt(claimed.webhook_secret_ciphertext, {
      purpose: 'identity', table: 'verify_tenants',
      column: 'webhook_secret_ciphertext', rowId: claimed.tenant_id,
    });
  } catch {
    await pool.query(
      `UPDATE verify_webhook_deliveries
       SET status='failed', last_error_code='secret_unreadable', updated_at=now()
       WHERE id=$1`, [deliveryId]);
    return { delivered: false, errorCode: 'secret_unreadable' };
  }
  const result = await providerClient.deliverWebhook({
    url: claimed.webhook_url, secret,
    payload: webhookPayload(claimed, claimed),
    fetchImpl,
  });
  const attempts = claimed.attempts + 1;
  if (result.delivered) {
    await pool.query(
      `UPDATE verify_webhook_deliveries
       SET status='delivered', attempts=$1, last_status_code=$2,
           last_error_code=NULL, delivered_at=now(), updated_at=now()
       WHERE id=$3`, [attempts, result.statusCode, deliveryId]);
    return { delivered: true, attempts };
  }
  const exhausted = attempts >= 8;
  const backoffMinutes = Math.min(2 ** attempts, 360);
  await pool.query(
    `UPDATE verify_webhook_deliveries
     SET status=$1, attempts=$2, last_status_code=$3, last_error_code=$4,
         next_attempt_at=now() + ($5 || ' minutes')::interval, updated_at=now()
     WHERE id=$6`,
    [exhausted ? 'failed' : 'pending', attempts, result.statusCode,
      result.errorCode, String(backoffMinutes), deliveryId]);
  return { delivered: false, attempts, exhausted, errorCode: result.errorCode };
}
// Retry sweep for due deliveries; safe to call from a scheduler or
// an admin action. Bounded batch, oldest first.
async function retryDueWebhookDeliveries({ limit = 25, fetchImpl = fetch } = {}) {
  const { rows } = await pool.query(
    `SELECT id FROM verify_webhook_deliveries
     WHERE status='pending' AND next_attempt_at <= now()
     ORDER BY next_attempt_at ASC LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 25, 1), 100)]);
  const results = [];
  for (const row of rows) {
    results.push({ deliveryId: row.id, ...(await attemptWebhookDelivery(row.id, { fetchImpl })) });
  }
  return { attempted: results.length, results };
}
async function tenantWebhookDeliveries({ tenant }) {
  const { rows } = await pool.query(
    `SELECT id, event_id, session_id, product, verdict, status, attempts,
            last_status_code, last_error_code, delivered_at, created_at
     FROM verify_webhook_deliveries WHERE tenant_id=$1
     ORDER BY created_at DESC LIMIT 50`, [tenant.id]);
  return { deliveries: rows };
}
async function tenantRetryWebhookDelivery({ tenant, deliveryId, fetchImpl = fetch }) {
  if (!isUuid(deliveryId)) fail('Delivery not found', 'verify_delivery_not_found', 404);
  const { rows } = await pool.query(
    `UPDATE verify_webhook_deliveries
     SET status='pending', attempts=0, next_attempt_at=now(), updated_at=now()
     WHERE id=$1 AND tenant_id=$2 AND status='failed' RETURNING id`,
    [deliveryId, tenant.id]);
  if (!rows[0]) fail('Delivery not found or not failed', 'verify_delivery_not_found', 404);
  return attemptWebhookDelivery(deliveryId, { fetchImpl });
}

// ── Admin ───────────────────────────────────────────────────────────
async function adminOverview() {
  const cfg = await getConfig();
  const [tiers, review, recovery, events, tenants, deletions, revocations,
    tenantKeys, identities, sessions, printJobs, deliveries] = await Promise.all([
    pool.query(`SELECT tier, status, COUNT(*)::int AS n FROM verify_identities GROUP BY tier, status ORDER BY tier`),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_review_queue WHERE status='pending'`),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_recovery_requests WHERE status='pending'`),
    pool.query(`SELECT product, verdict, sandbox, COUNT(*)::int AS n, COALESCE(SUM(price_minor),0)::bigint AS price_minor
                FROM verify_events WHERE created_at >= now() - INTERVAL '30 days'
                GROUP BY product, verdict, sandbox ORDER BY product, verdict, sandbox`),
    pool.query(`SELECT t.id, t.name, t.status, t.retention_days, t.sandbox,
                  t.webhook_enabled, t.webhook_url, t.created_at,
                  (SELECT COUNT(*)::int FROM verify_tenant_keys k
                    WHERE k.tenant_id=t.id AND k.revoked_at IS NULL) AS active_keys
                FROM verify_tenants t ORDER BY t.created_at DESC`),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_deletion_receipts
                WHERE created_at >= now() - INTERVAL '30 days'`),
    pool.query(`SELECT COUNT(*)::int AS n FROM verify_consent_receipts
                WHERE revoked_at >= now() - INTERVAL '30 days'`),
    // Tenant keys the admin can revoke: prefix and scopes only,
    // never the key hash or the key itself.
    pool.query(`SELECT k.id, k.tenant_id, t.name AS tenant_name,
                  k.key_prefix, k.scopes, k.created_at, k.last_used_at,
                  k.revoked_at
                FROM verify_tenant_keys k
                JOIN verify_tenants t ON t.id = k.tenant_id
                ORDER BY k.created_at DESC LIMIT 200`),
    // Identities the admin can set status on: OxSteed ID, tier, and
    // status only. No account id, name, or birth data.
    pool.query(`SELECT id, oxsteed_id, tier, status, created_at
                FROM verify_identities ORDER BY created_at DESC LIMIT 100`),
    // Provider sessions and print jobs: product, status, price
    // only. No subject reference, hosted URL, or referral code.
    pool.query(`SELECT product, status, COUNT(*)::int AS n
                FROM verify_provider_sessions
                WHERE created_at >= now() - INTERVAL '30 days'
                GROUP BY product, status ORDER BY product, status`),
    pool.query(`SELECT status, payment_status, COUNT(*)::int AS n,
                  COALESCE(SUM(price_minor),0)::bigint AS price_minor
                FROM verify_print_jobs
                WHERE created_at >= now() - INTERVAL '30 days'
                GROUP BY status, payment_status ORDER BY status, payment_status`),
    pool.query(`SELECT status, COUNT(*)::int AS n FROM verify_webhook_deliveries
                WHERE created_at >= now() - INTERVAL '30 days'
                GROUP BY status ORDER BY status`),
  ]);
  return {
    tiers: tiers.rows, pendingReview: review.rows[0].n,
    pendingRecovery: recovery.rows[0].n,
    events30d: events.rows, tenants: tenants.rows,
    tenantKeys: tenantKeys.rows, identities: identities.rows,
    deletions30d: deletions.rows[0].n, consentRevocations30d: revocations.rows[0].n,
    providerSessions30d: sessions.rows,
    printJobs30d: printJobs.rows,
    webhookDeliveries30d: deliveries.rows,
    capabilities: {
      embeddingConfigured: vc.embeddingKeyConfigured(),
      faceAdapterConfigured: vc.faceAdapterConfigured(),
      credentialConfigured: vc.credentialKeysConfigured(),
      diditConfigured: Boolean(process.env.DIDIT_API_KEY),
      documentProviderConfigured: providerClient.providerConfigured('document_check'),
      livenessProviderConfigured: providerClient.providerConfigured('liveness_face_match'),
      walletAppleConfigured: walletPass.walletCapabilities().apple,
      walletGoogleConfigured: walletPass.walletCapabilities().google,
    },
    config: cfg,
    products: buildProductCatalog(cfg),
  };
}
async function adminReviewQueue() {
  const { rows } = await pool.query(
    `SELECT q.id, q.kind, q.verdict, q.score, q.status, q.evidence, q.created_at,
            i.oxsteed_id, i.tier, t.name AS tenant_name
     FROM verify_review_queue q
     LEFT JOIN verify_identities i ON i.id=q.identity_id
     LEFT JOIN verify_tenants t ON t.id=q.tenant_id
     WHERE q.status='pending' ORDER BY q.created_at ASC LIMIT 200`);
  // The deciding admin must see the evidence they are validating:
  // Tier 3 evidence reference and station, bond and training
  // attestations, dedup model and scan shape. This queue is
  // admin-only (manage_operations); no embedding or candidate
  // identity is ever in evidence.
  return rows.map((row) => ({
    ...row,
    evidence: row.evidence ? {
      kind: row.evidence.kind || null,
      evidenceRef: row.evidence.evidenceRef || null,
      stationId: row.evidence.stationId || null,
      modelId: row.evidence.modelId || null,
      bondAttested: row.evidence.bondAttested === true,
      trainingAttested: row.evidence.trainingAttested === true,
      incomparable: row.evidence.incomparable || 0,
      scanned: row.evidence.scanned ?? null,
      replacing: row.evidence.replacing === true,
    } : {},
  }));
}
// Review decisions mean exactly what they do:
//   dedup approve  promotes the pending template to active (revoking
//                  credentials if it replaces one) and grants Tier 1
//                  to an OxSteed identity below it. No pending
//                  template, no approval; the item stays pending.
//   dedup reject   deletes only the pending template. Established
//                  template, tier, and credentials do not move.
//   tier3 approve  requires Tier 2, recorded station or business
//                  evidence with bond and training attested, and a
//                  decision note. Anything missing leaves the item
//                  pending with an explained refusal.
//   other kinds    have no producer; approval is refused honestly
//                  instead of marking a no-op approved.
async function adminDecideReview({ reviewId, actorUserId, approve, note = null }) {
  if (!isUuid(reviewId)) fail('Review item not found', 'verify_review_not_found', 404);
  const cleanNote = note ? String(note).slice(0, 500) : null;
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM verify_review_queue WHERE id=$1 FOR UPDATE', [reviewId]);
    const item = rows[0];
    if (!item) fail('Review item not found', 'verify_review_not_found', 404);
    if (item.status !== 'pending') fail('Review item already decided', 'verify_review_decided', 409);
    const isDedup = ['dedup_borderline', 'dedup_duplicate'].includes(item.kind);
    if (approve && item.kind === 'dedup_duplicate' && !cleanNote) {
      fail('Approving a duplicate requires a decision note', 'verify_review_note_required', 409);
    }
    if (approve && item.kind === 'tier3' && !cleanNote) {
      fail('Approving Tier 3 requires a decision note', 'verify_review_note_required', 409);
    }
    if (approve && !isDedup && item.kind !== 'tier3') {
      fail('This review kind has no approval path yet', 'verify_review_kind_unsupported', 409);
    }
    if (isDedup) {
      if (!item.identity_id && (!item.tenant_id || !item.subject_ref_hash)) {
        fail('Review item has no subject to decide on', 'verify_review_subject_missing', 409);
      }
      await dedupScopeLock(client, item.tenant_id || null);
      const pendingWhere = item.identity_id
        ? ['identity_id=$1', [item.identity_id]]
        : ['tenant_id=$1 AND subject_ref_hash=$2', [item.tenant_id, item.subject_ref_hash]];
      if (approve) {
        const { rows: pending } = await client.query(
          `SELECT * FROM verify_embeddings
           WHERE ${pendingWhere[0]} AND purpose='face_dedup_pending' AND deleted_at IS NULL`,
          pendingWhere[1]);
        if (!pending[0]) {
          fail('No pending template exists for this review item', 'verify_review_pending_missing', 409);
        }
        // Rescan at approval: the scope moved since the request.
        // A face that enrolled clear while this item sat pending
        // makes the pending template a duplicate now, and promoting
        // it silently would mint two active templates for one face.
        // Escalation to duplicate needs the same noted override a
        // duplicate item needs; the item stays pending without it.
        const cfg = await getConfig(client);
        const pendingVector = vc.decryptEmbedding(pending[0], item.tenant_id || null);
        const rescan = await dedupScan(client, {
          vector: pendingVector, modelId: pending[0].model_id,
          tenantId: item.tenant_id || null,
          excludeIdentityId: item.identity_id || null,
          excludeSubjectRefHash: item.subject_ref_hash || null, cfg,
        });
        const rescanVerdict = verdictFromScan(rescan, cfg);
        if (rescanVerdict === 'duplicate' && item.kind !== 'dedup_duplicate' && !cleanNote) {
          fail('Rescan at approval now finds a duplicate enrollment; approving requires a decision note',
            'verify_review_rescan_duplicate', 409);
        }
        const existing = item.identity_id
          ? await activeTemplate(client, { identityId: item.identity_id })
          : await activeTemplate(client, {
            tenantId: item.tenant_id, subjectRefHash: item.subject_ref_hash,
          });
        if (existing) {
          await client.query(
            `UPDATE verify_embeddings
             SET ciphertext=NULL, iv=NULL, auth_tag=NULL, deleted_at=now()
             WHERE id=$1`, [existing.id]);
        }
        await client.query(
          `UPDATE verify_embeddings SET purpose='face_dedup' WHERE id=$1`, [pending[0].id]);
        if (item.identity_id) {
          const { rows: ids } = await client.query(
            'SELECT * FROM verify_identities WHERE id=$1 FOR UPDATE', [item.identity_id]);
          const identity = ids[0];
          if (identity) {
            if (existing) {
              await client.query(
                `UPDATE verify_credentials SET revoked_at=now(), revoke_reason='template_replaced'
                 WHERE identity_id=$1 AND revoked_at IS NULL`, [identity.id]);
            }
            if (identity.tier < 1 && identity.status === 'active') {
              await recordTierEvent(client, identity, 1,
                { kind: 'dedup_review_approved', reviewId, verdict: item.verdict }, actorUserId);
            }
          }
        }
      } else {
        await client.query(
          `UPDATE verify_embeddings
           SET ciphertext=NULL, iv=NULL, auth_tag=NULL, deleted_at=now()
           WHERE ${pendingWhere[0]} AND purpose='face_dedup_pending' AND deleted_at IS NULL`,
          pendingWhere[1]);
      }
    }
    if (item.kind === 'tier3' && approve) {
      const evidence = item.evidence || {};
      const { rows: ids } = await client.query(
        'SELECT * FROM verify_identities WHERE id=$1 FOR UPDATE', [item.identity_id]);
      const identity = ids[0];
      if (!identity || identity.status !== 'active' || identity.tier !== 2) {
        fail('Tier 3 approval requires an active Tier 2 identity', 'verify_tier_order', 409);
      }
      if (!['station', 'business'].includes(evidence.kind)
        || evidence.bondAttested !== true || evidence.trainingAttested !== true
        || !evidence.evidenceRef) {
        fail('Tier 3 evidence is incomplete: station or business verification, bond, and training are required',
          'verify_tier3_evidence_incomplete', 409);
      }
      if (evidence.kind === 'station') {
        const station = await requireActiveStation(client, evidence.stationId);
        if (station.owner_user_id !== identity.user_id) {
          fail('Tier 3 station evidence does not belong to this identity',
            'verify_tier3_evidence_incomplete', 409);
        }
      }
      const template = await activeTemplate(client, { identityId: identity.id });
      const { rows: docEvents } = await client.query(
        `SELECT 1 FROM verify_tier_events
         WHERE identity_id=$1 AND to_tier=2 AND evidence->>'kind'='document_verified' LIMIT 1`,
        [identity.id]);
      if (!template || !docEvents[0]) {
        fail('Tier 3 requires an active face template and a documented Tier 2 event',
          'verify_tier3_evidence_incomplete', 409);
      }
      await recordTierEvent(client, identity, 3,
        { kind: 'tier3_review_approved', reviewId, evidenceKind: evidence.kind,
          evidenceRefHash: vc.sha256(String(evidence.evidenceRef)) }, actorUserId);
    }
    await client.query(
      `UPDATE verify_review_queue SET status=$1, decided_by=$2, decided_at=now(), decision_note=$3
       WHERE id=$4`,
      [approve ? 'approved' : 'rejected', actorUserId, cleanNote, reviewId]);
    await audit(client, {
      actorUserId, identityId: item.identity_id, tenantId: item.tenant_id,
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
  if (!isUuid(identityId)) fail('Identity not found', 'verify_identity_not_found', 404);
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
// Tier 3 is agent and merchant standing: Tier 2 plus station or
// business verification, bond, and training (spec section 3). The
// request records that evidence; an admin decides on it with a note.
// One pending request per identity.
async function requestTier3({ userId, evidence = {} }) {
  const identity = await requireIdentity(pool, userId);
  if (identity.tier < 2) fail('Tier 3 requires Tier 2 first', 'verify_tier_order');
  if (identity.tier >= 3) return { tier: 3, alreadyTier3: true };
  const evidenceRef = evidence.evidenceRef ? String(evidence.evidenceRef).trim() : '';
  const clean = {
    kind: evidence.kind,
    stationId: evidence.kind === 'station' ? (evidence.stationId || null) : null,
    evidenceRef: evidenceRef ? evidenceRef.slice(0, 200) : null,
    bondAttested: evidence.bondAttested === true,
    trainingAttested: evidence.trainingAttested === true,
  };
  if (!['station', 'business'].includes(clean.kind) || !clean.evidenceRef
    || clean.evidenceRef.length < 3
    || (clean.kind === 'station' && !isUuid(clean.stationId))
    || !clean.bondAttested || !clean.trainingAttested) {
    fail('Tier 3 requires station or business evidence with bond and training attested',
      'verify_tier3_evidence_incomplete', 409);
  }
  if (clean.kind === 'station') {
    const station = await requireActiveStation(pool, clean.stationId);
    if (station.owner_user_id !== userId) {
      fail('Tier 3 station evidence must be a station you operate',
        'verify_tier3_evidence_incomplete', 409);
    }
  }
  return withTransaction(pool, async (client) => {
    await advisoryLock(client, `verify:tier3:${identity.id}`);
    const { rows: pending } = await client.query(
      `SELECT id FROM verify_review_queue
       WHERE identity_id=$1 AND kind='tier3' AND status='pending' LIMIT 1`, [identity.id]);
    if (pending[0]) {
      return { tier: identity.tier, reviewId: pending[0].id, alreadyRequested: true };
    }
    const { rows } = await client.query(
      `INSERT INTO verify_review_queue(identity_id, kind, verdict, evidence)
       VALUES ($1,'tier3','requested',$2::jsonb) RETURNING id`,
      [identity.id, JSON.stringify(clean)]);
    await audit(client, { actorUserId: userId, identityId: identity.id, action: 'tier3_requested', detail: { kind: clean.kind } });
    return { tier: identity.tier, reviewId: rows[0].id, alreadyRequested: false };
  }, 'verify_tier3_request');
}

module.exports = {
  CONFIG_DEFAULTS, CONSENT_PURPOSES, getConfig, setConfig, enroll,
  getMyIdentity, grantConsent, revokeConsent, deleteMyEmbeddings,
  rejectRawImages, enrollEmbedding, faceMatch, hasFaceTemplate,
  documentTierUpgrade, issueCredential, verifyCredential, revokeCredential,
  addTrustedPerson, setRecoveryPin, requestRecovery, decideRecovery,
  myRecoveryRequests, stationRecoveryQueue, adminRecoveryQueue,
  startEnrollmentSession,
  completeEnrollmentSession, getEnrollmentSession, createTenant,
  issueTenantKey, revokeTenantKey, authenticateTenantKey,
  tenantTierAttestation, tenantDedupCheck, tenantDedupEnroll,
  tenantDocumentCheck, tenantLivenessFaceMatch, tenantAssistedEnrollment,
  tenantGetSession, settleProviderWebhook, settleAssistedSession,
  setTenantWebhook, tenantWebhookDeliveries, tenantRetryWebhookDelivery,
  attemptWebhookDelivery, retryDueWebhookDeliveries,
  myPrintJobs, stationPrintQueue, markPrintJobPrinted, cancelPrintJob,
  buildProductCatalog, getProductCatalog, PRODUCT_CATALOG,
  adminOverview, adminReviewQueue, adminDecideReview,
  adminSetIdentityStatus, requestTier3, adminRequestTier3: requestTier3,
  publicIdentity,
};
