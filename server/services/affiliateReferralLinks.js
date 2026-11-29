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
 * commission batch does not read affiliate_referral_attributions yet;
 * converting a referral attribution into a commission belongs to the
 * referral-outcomes slice (761-765). Preview payloads never invent a
 * conversion: counts come from stored attribution rows only.
 */

const crypto = require('crypto');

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
    const link = await resolveReferralLink(pool, { code: linkCode, referrerId });
    if (!link) return null;
    const { rows } = await pool.query(
      `INSERT INTO affiliate_referral_attributions
           (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status)
         VALUES ($1, $2, $3, $4, 'pending')
         ON CONFLICT (referred_user_id, referral_link_id) DO NOTHING
         RETURNING *`,
      [link.id, link.affiliate_program_id, referrerId, referredUserId]
    );
    return rows[0] || null;
  } catch {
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
};
