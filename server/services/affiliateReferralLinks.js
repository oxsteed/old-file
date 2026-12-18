'use strict';

/**
 * Group 15 Slice 6b (D-817..D-822): partner-managed referral links.
 *
 * A managed link is a row in affiliate_referral_links owned by one
 * affiliate program. Its URL is a signup URL that carries both the
 * owner's user referral code (`ref`, the existing user-level referral
 * that the OTP signup flow already resolves to referred_by) and the
 * link code (`aff`). The signup flow validates `aff` and, when the link
 * is still active and belongs to the referrer's program, records one
 * affiliate_referral_attributions row (status pending) at OTP verify.
 *
 * Nothing here moves money: attributions are records only. The
 * checkout resolver (affiliateAttribution) reads this ledger inside
 * the 90-day window (D-2212) for both signup attributions and, since
 * PART-A1 (D-2319), existing-customer claims recorded by
 * claimExistingCustomerAttribution. Preview payloads never invent a
 * conversion: counts come from stored attribution rows only.
 */

const crypto = require('crypto');
const logger = require('../utils/logger');
const { PAYABLE_PROGRAM_TYPES } = require('./affiliateProgramReadiness');
const { withTransaction } = require('../utils/transaction');

const REFERRAL_LINK_CODE_LENGTH = 12;
const REFERRAL_LINK_CODE_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// Labels are campaign labels (757): short, human-readable, unique per
// program so the owner can tell campaigns apart in a list.
const REFERRAL_LINK_LABEL_MAX = 80;
const REFERRAL_LINK_CODE_PATTERN = /^[A-Za-z0-9]{12}$/;

function appBaseUrl() {
  return (
    process.env.APP_URL ||
    process.env.CLIENT_URL ||
    'https://oxsteed.com'
  ).replace(/\/$/, '');
}

function generateReferralLinkCode() {
  const bytes = crypto.randomBytes(REFERRAL_LINK_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < REFERRAL_LINK_CODE_LENGTH; i += 1) {
    code += REFERRAL_LINK_CODE_ALPHABET[bytes[i] % REFERRAL_LINK_CODE_ALPHABET.length];
  }
  return code;
}

function isValidReferralLinkCode(value) {
  return typeof value === 'string' && REFERRAL_LINK_CODE_PATTERN.test(value);
}

function isValidReferralLinkLabel(value) {
  return (
    typeof value === 'string' &&
    value.trim().length >= 1 &&
    value.trim().length <= REFERRAL_LINK_LABEL_MAX
  );
}

// Canonical managed-link URL. mode=helper preselects the helper signup
// flow: program owners are helpers by schema (affiliate_programs.
// helper_id), the same mapping the generic referral share URL uses for
// helper referrers.
function buildReferralLinkUrl({ referralCode, linkCode }) {
  const params = new URLSearchParams({
    mode: 'helper',
    ref: referralCode,
    aff: linkCode,
  });
  return `${appBaseUrl()}/join?${params.toString()}`;
}

function serializeReferralLink(row, { referralCode } = {}) {
  const link = {
    id: row.id,
    affiliateProgramId: row.affiliate_program_id,
    label: row.label,
    code: row.code,
    status: row.status,
    archivedAt: row.archived_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (referralCode) {
    link.url = buildReferralLinkUrl({ referralCode, linkCode: row.code });
  }
  return link;
}

// Resolve a link code the way the signup flow needs it: the link must
// exist and be active, and its program must belong to the referrer named
// by `ref`. Anything else resolves to null (fail closed: no attribution
// is ever recorded for an unknown, archived, or mismatched code).
async function resolveReferralLink(pool, { code, referrerId }) {
  if (!isValidReferralLinkCode(code)) return null;
  const { rows } = await pool.query(
    `SELECT l.*, p.helper_id, p.program_type, p.commission_rate,
            p.terms_version, p.terms_accepted_at, p.status AS program_status
       FROM affiliate_referral_links l
       JOIN affiliate_programs p ON p.id = l.affiliate_program_id
      WHERE l.code = $1 AND l.status = 'active' AND p.status = 'active'`,
    [code]
  );
  if (!rows.length) return null;
  const link = rows[0];
  if (referrerId && String(link.helper_id) !== String(referrerId)) return null;
  return link;
}

// Record the signup attribution for a verified registration. Best
// effort after the user insert: the link is re-checked (still active,
// still the referrer's program) and a duplicate (referred user, link)
// pair is a no-op. Returns the attribution row or null when nothing
// was recorded; never throws into the signup flow.
async function recordReferralAttribution(pool, { linkCode, referrerId, referredUserId }) {
  try {
    if (!linkCode || !referrerId || !referredUserId) return null;
    // AFF-07: self-referral is never attributed. The same account
    // cannot sign up twice, so this also covers a second account
    // created on the referrer's own device: when both signup device
    // fingerprints are stored and equal, the attribution is refused.
    if (String(referrerId) === String(referredUserId)) return null;
    const { rows: deviceRows } = await pool.query(
      `SELECT
         (SELECT signup_device_fingerprint FROM users WHERE id = $1) AS referrer_device,
         (SELECT signup_device_fingerprint FROM users WHERE id = $2) AS referred_device`,
      [referrerId, referredUserId]
    );
    const referrerDevice = deviceRows[0]?.referrer_device;
    const referredDevice = deviceRows[0]?.referred_device;
    if (referrerDevice && referredDevice && referrerDevice === referredDevice) {
      logger.warn('Refused same-device referral attribution', { linkCode, referrerId, referredUserId });
      return null;
    }
    const link = await resolveReferralLink(pool, { code: linkCode, referrerId });
    if (!link) return null;
    const { rows } = await pool.query(
      `INSERT INTO affiliate_referral_attributions
           (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status, source_kind)
         VALUES ($1, $2, $3, $4, 'pending', 'signup')
         ON CONFLICT (referred_user_id, referral_link_id) DO NOTHING
         RETURNING *`,
      [link.id, link.affiliate_program_id, referrerId, referredUserId]
    );
    return rows[0] || null;
  } catch (err) {
    // G15-A12 (D-913): the attribution must never fail signup, but a
    // silent swallow leaves a broken attribution path invisible — a
    // week of lost attributions with no trace. Log the failure with
    // the link code and both ids, and still return null.
    logger.warn('Failed to record referral attribution', { linkCode, referrerId, referredUserId, error: err.message });
    return null;
  }
}

async function countLinkAttributions(pool, linkId) {
  const { rows } = await pool.query(
    `SELECT status, COUNT(*)::int AS n
       FROM affiliate_referral_attributions
      WHERE referral_link_id = $1
      GROUP BY status`,
    [linkId]
  );
  const counts = { pending: 0, confirmed: 0, reversed: 0, total: 0 };
  for (const row of rows) {
    if (Object.prototype.hasOwnProperty.call(counts, row.status)) {
      counts[row.status] = row.n;
    }
    counts.total += row.n;
  }
  return counts;
}

// ── Referral outcomes (Group 15 Slice 6c, D-823..D-827) ───────────────
// Conversion (761): a pending attribution converts when the referred
// user earns their first affiliate commission — any program they own as
// helper, any non-void commission status. The sweep is idempotent (it
// only touches pending rows) and runs from the nightly commission batch,
// so a conversion is recorded once, the night the earning appears. No
// money moves here and no referrer commission is created: the referrer
// earns nothing from the referred helper's sales under any existing
// rule, so "earned" below is always commissions earned BY referred
// helpers, never money owed to the owner.
async function convertReferralAttributions(pool) {
  // The UPDATE target is not in scope for a LATERAL subquery, so the
  // earliest commission per pending attribution is picked in a CTE
  // first (DISTINCT ON keeps the earliest commission per attribution).
  const { rows } = await pool.query(
    `WITH first_commissions AS (
       SELECT DISTINCT ON (a.id)
              a.id AS attribution_id,
              ac.id AS commission_id
         FROM affiliate_referral_attributions a
         JOIN affiliate_programs ap ON ap.helper_id = a.referred_user_id
         JOIN affiliate_commissions ac
           ON ac.affiliate_program_id = ap.id
          AND ac.status <> 'void'
        WHERE a.status = 'pending'
        ORDER BY a.id, ac.created_at ASC, ac.id ASC
     )
     UPDATE affiliate_referral_attributions a
        SET status = 'confirmed',
            converted_at = NOW(),
            first_commission_id = fc.commission_id
       FROM first_commissions fc
      WHERE a.id = fc.attribution_id
      RETURNING a.id`
  );
  return rows.length;
}

function serializeReferralAttribution(row) {
  const createdAt = row.created_at ? new Date(row.created_at) : null;
  const ageDays = createdAt
    ? Math.max(0, Math.floor((Date.now() - createdAt.getTime()) / 86400000))
    : null;
  return {
    id: row.id,
    referralLinkId: row.referral_link_id,
    affiliateProgramId: row.affiliate_program_id,
    referrerId: row.referrer_id,
    referredUserId: row.referred_user_id,
    referredFirstName: row.referred_first_name || null,
    status: row.status,
    sourceKind: row.source_kind || 'signup',
    createdAt: row.created_at,
    // Days since the signup, so a pending row shows its age instead of
    // reading as stalled or lost. A pending row is never paid or payable.
    ageDays,
    convertedAt: row.converted_at || null,
    firstCommissionId: row.first_commission_id || null,
    firstCommissionCents:
      row.first_commission_cents == null ? null : Number(row.first_commission_cents),
    reversedAt: row.reversed_at || null,
    reversalReason: row.reversal_reason || null,
    reversedBy: row.reversed_by || null,
  };
}

// Owner attribution list (762): every attribution for a program, with
// the referred helper's first name and first-commission cents. Filtered
// by status and/or link; pending rows carry their age and never read as
// paid or payable.
async function listReferralAttributions(pool, { programId, linkId, status, limit = 50, offset = 0 } = {}) {
  const params = [programId];
  let query = `
    SELECT a.*,
           u.first_name AS referred_first_name,
           fc.commission_cents AS first_commission_cents
      FROM affiliate_referral_attributions a
      JOIN users u ON u.id = a.referred_user_id
      LEFT JOIN affiliate_commissions fc ON fc.id = a.first_commission_id
     WHERE a.affiliate_program_id = $1`;
  if (linkId) {
    params.push(linkId);
    query += ` AND a.referral_link_id = $${params.length}`;
  }
  if (status) {
    params.push(status);
    query += ` AND a.status = $${params.length}`;
  }
  // G15-A15 (D-916): the owner attributions list paginates like the
  // other owner lists (default 50, max 200) instead of returning the
  // whole history. Callers that omit the page take the default.
  const pageLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const pageOffset = Math.max(parseInt(offset, 10) || 0, 0);
  query += ` ORDER BY a.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
  params.push(pageLimit, pageOffset);
  const { rows } = await pool.query(query, params);
  return rows.map((row) => serializeReferralAttribution(row));
}

// Campaign performance (765): per-link aggregates derived on read, never
// stored counters. earnedCents is the sum of non-void commissions earned
// by helpers recruited through this link (status confirmed only, so a
// reversed attribution drops out of earnings). A helper recruited via
// two links counts in both: they were recruited twice. The program's own
// totals (affiliate_programs.total_commission_cents etc.) are the
// owner's own commissions, not referral earnings, and are not used here.
async function referralPerformance(pool, programId) {
  const { rows } = await pool.query(
    `SELECT l.id, l.label, l.code, l.status AS link_status,
            l.created_at AS link_created_at,
            COUNT(a.id)::int AS signups,
            COUNT(a.id) FILTER (WHERE a.status = 'pending')::int AS pending,
            COUNT(a.id) FILTER (WHERE a.status = 'confirmed')::int AS confirmed,
            COUNT(a.id) FILTER (WHERE a.status = 'reversed')::int AS reversed,
            COALESCE((
              SELECT SUM(ac.commission_cents)
                FROM affiliate_referral_attributions a2
                JOIN affiliate_programs ap2 ON ap2.helper_id = a2.referred_user_id
                JOIN affiliate_commissions ac
                  ON ac.affiliate_program_id = ap2.id
                 AND ac.status <> 'void'
               WHERE a2.referral_link_id = l.id
                 AND a2.status = 'confirmed'
            ), 0)::bigint AS earned_cents
       FROM affiliate_referral_links l
       LEFT JOIN affiliate_referral_attributions a
         ON a.referral_link_id = l.id
      WHERE l.affiliate_program_id = $1
      GROUP BY l.id
      ORDER BY l.created_at DESC`,
    [programId]
  );
  const links = rows.map((row) => ({
    linkId: row.id,
    label: row.label,
    code: row.code,
    linkStatus: row.link_status,
    createdAt: row.link_created_at,
    signups: row.signups,
    pending: row.pending,
    confirmed: row.confirmed,
    reversed: row.reversed,
    earnedCents: Number(row.earned_cents),
  }));
  const totals = links.reduce(
    (acc, link) => {
      acc.links += 1;
      acc.signups += link.signups;
      acc.pending += link.pending;
      acc.confirmed += link.confirmed;
      acc.reversed += link.reversed;
      acc.earnedCents += link.earnedCents;
      return acc;
    },
    { links: 0, signups: 0, pending: 0, confirmed: 0, reversed: 0, earnedCents: 0 }
  );
  return { links, totals };
}


// ── Existing-customer attribution (PART-A1, D-2319..D-2321) ─────────
// A signed-in existing customer who arrives through a partner link
// can explicitly claim that partner: one pending attribution row with
// source_kind='existing_customer', which the checkout resolver then
// honors inside the same 90-day window as a signup attribution.
// Guarded and fail closed (flippable decisions):
//   D-2319 explicit consent only: the claim is a deliberate tap by
//     the signed-in customer, never a silent page-load write.
//   D-2320 first touch wins: while any pending/confirmed attribution
//     for this customer is inside the 90-day window, a different
//     partner cannot take the attribution over (409). Re-claiming
//     the same link is idempotent and returns the existing row.
//   D-2321 the signup guards apply unchanged: no self-attribution,
//     no same-signup-device attribution, link and program active,
//     program type payable. Anything else records nothing.
const EXISTING_CUSTOMER_WINDOW_DAYS = 90;

function claimError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function claimExistingCustomerAttribution(pool, { linkCode, userId }) {
  if (!isValidReferralLinkCode(linkCode)) {
    throw claimError(404, 'referral_link_not_found', 'Referral link not found');
  }
  return withTransaction(pool, async (client) => {
    // Serialize claims per customer so two partners cannot both pass
    // the first-touch check in concurrent transactions.
    const { rows: [customer] } = await client.query(
      'SELECT id, signup_device_fingerprint FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );
    if (!customer) throw claimError(401, 'unauthorized', 'Unauthorized');
    const link = await resolveReferralLink(client, { code: linkCode });
    if (!link) throw claimError(404, 'referral_link_not_found', 'Referral link not found');
    if (!PAYABLE_PROGRAM_TYPES.has(String(link.program_type || ''))) {
      throw claimError(422, 'program_not_payable', 'This partner program cannot earn commissions');
    }
    if (String(link.helper_id) === String(userId)) {
      throw claimError(422, 'self_attribution', 'You cannot attribute your purchases to your own partner link');
    }
    const { rows: [referrer] } = await client.query(
      'SELECT signup_device_fingerprint FROM users WHERE id = $1',
      [link.helper_id]
    );
    if (customer.signup_device_fingerprint
      && referrer?.signup_device_fingerprint
      && customer.signup_device_fingerprint === referrer.signup_device_fingerprint) {
      throw claimError(422, 'same_device_attribution', 'This partner link cannot be claimed from this account');
    }
    const { rows: active } = await client.query(
      `SELECT * FROM affiliate_referral_attributions
        WHERE referred_user_id = $1
          AND status IN ('pending', 'confirmed')
          AND created_at > NOW() - ($2 || ' days')::interval
        ORDER BY created_at DESC`,
      [userId, String(EXISTING_CUSTOMER_WINDOW_DAYS)]
    );
    const sameLink = active.find((row) => String(row.referral_link_id) === String(link.id));
    if (sameLink) return { attribution: sameLink, alreadyClaimed: true };
    if (active.length) {
      throw claimError(409, 'attribution_already_active', 'Another partner already holds your active attribution');
    }
    const { rows: [inserted] } = await client.query(
      `INSERT INTO affiliate_referral_attributions
           (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status, source_kind)
         VALUES ($1, $2, $3, $4, 'pending', 'existing_customer')
         ON CONFLICT (referred_user_id, referral_link_id) DO NOTHING
         RETURNING *`,
      [link.id, link.affiliate_program_id, link.helper_id, userId]
    );
    if (inserted) return { attribution: inserted, alreadyClaimed: false };
    // A reversed/expired row for this link already exists: the unique
    // pair blocks a fresh row, and silently reviving a reversed
    // attribution would rewrite the reversal audit. Fail closed.
    throw claimError(409, 'attribution_already_recorded', 'This partner link already has a recorded attribution for your account');
  }, 'affiliate_existing_customer_claim');
}

module.exports = {
  REFERRAL_LINK_CODE_LENGTH,
  REFERRAL_LINK_LABEL_MAX,
  generateReferralLinkCode,
  isValidReferralLinkCode,
  isValidReferralLinkLabel,
  buildReferralLinkUrl,
  serializeReferralLink,
  resolveReferralLink,
  recordReferralAttribution,
  countLinkAttributions,
  convertReferralAttributions,
  serializeReferralAttribution,
  listReferralAttributions,
  referralPerformance,
  claimExistingCustomerAttribution,
  EXISTING_CUSTOMER_WINDOW_DAYS,
};
