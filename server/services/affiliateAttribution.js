'use strict';

// AFF-01 / G15-N1 (referrer-earns, approved 2026-12-13): checkout
// attribution is resolved server-side from a referrer, never from
// the buyer's own affiliate program. Sources, in order:
//   1. An explicit managed referral link code sent at checkout. The
//      link must be active, its program active and payable, and its
//      owner must not be the buyer (self-referral earns nothing).
//   2. The cart builder: a helper who built the cart for someone
//      else is the referrer for that purchase. Their active program
//      of the product's derived type is snapshotted per line.
//   3. The buyer's signup referral attribution: the partner whose
//      link brought the buyer to OxSteed, when that partner is not
//      the buyer and their program is still active and payable.
// No source means no attribution: the line snapshots NULL and no
// commission is ever created for it. Buyer-attributed commissions
// from before this change are legacy rebate history (see the
// attribution_kind label), never payable as referrer commissions.

const { PAYABLE_PROGRAM_TYPES } = require('./affiliateProgramReadiness');

async function resolveExplicitLink(client, { buyerId, referralLinkCode }) {
  if (!referralLinkCode || typeof referralLinkCode !== 'string') return null;
  const code = referralLinkCode.trim();
  if (!/^[A-Za-z0-9]{12}$/.test(code)) return null;
  const { rows } = await client.query(
    `SELECT l.id AS referral_link_id, p.id AS program_id,
            p.helper_id AS referrer_id, p.program_type
       FROM affiliate_referral_links l
       JOIN affiliate_programs p ON p.id = l.affiliate_program_id
      WHERE l.code = $1 AND l.status = 'active' AND p.status = 'active'`,
    [code]
  );
  const link = rows[0];
  if (!link) return null;
  if (String(link.referrer_id) === String(buyerId)) return null;
  if (!PAYABLE_PROGRAM_TYPES.has(String(link.program_type || ''))) return null;
  return link;
}

async function resolveCartHelperPrograms(client, { buyerId, cartHelperId }) {
  if (!cartHelperId || String(cartHelperId) === String(buyerId)) return null;
  const { rows } = await client.query(
    `SELECT id AS program_id, helper_id AS referrer_id, program_type
       FROM affiliate_programs
      WHERE helper_id = $1 AND status = 'active' AND program_type = ANY($2)`,
    [cartHelperId, [...PAYABLE_PROGRAM_TYPES]]
  );
  if (!rows.length) return null;
  return {
    byType: new Map(rows.map((row) => [row.program_type, row])),
    referralLinkId: null,
  };
}

async function resolveSignupAttribution(client, { buyerId }) {
  const { rows } = await client.query(
    `SELECT a.referral_link_id, p.id AS program_id,
            p.helper_id AS referrer_id, p.program_type
       FROM affiliate_referral_attributions a
       JOIN affiliate_programs p ON p.id = a.affiliate_program_id
      WHERE a.referred_user_id = $1
        AND a.referrer_id <> $1
        AND a.status IN ('pending', 'confirmed')
        AND p.status = 'active'
      ORDER BY a.created_at DESC
      LIMIT 1`,
    [buyerId]
  );
  const attribution = rows[0];
  if (!attribution) return null;
  if (String(attribution.referrer_id) === String(buyerId)) return null;
  if (!PAYABLE_PROGRAM_TYPES.has(String(attribution.program_type || ''))) return null;
  return attribution;
}

/**
 * Resolve the referrer attribution for one checkout. Returns
 * { programForLine(programType), referralLinkId } where
 * programForLine returns { program_id, referrer_id } or null.
 * An explicit link or signup attribution names one program for the
 * whole order; the cart-builder source is matched per derived type.
 */
async function resolveCheckoutAttribution(client, { buyerId, cartHelperId, referralLinkCode }) {
  const explicit = await resolveExplicitLink(client, { buyerId, referralLinkCode });
  if (explicit) {
    return {
      programForLine: () => explicit,
      referralLinkId: explicit.referral_link_id,
      source: 'referral_link',
    };
  }
  const cartHelper = await resolveCartHelperPrograms(client, { buyerId, cartHelperId });
  if (cartHelper) {
    return {
      programForLine: (programType) => cartHelper.byType.get(programType) || null,
      referralLinkId: null,
      source: 'cart_helper',
    };
  }
  const signup = await resolveSignupAttribution(client, { buyerId });
  if (signup) {
    return {
      programForLine: () => signup,
      referralLinkId: signup.referral_link_id,
      source: 'signup_attribution',
    };
  }
  return { programForLine: () => null, referralLinkId: null, source: null };
}

module.exports = { resolveCheckoutAttribution };
