'use strict';

// Equipment audit G11S-A1 (D-2402): one public-visibility predicate for
// tool listings. Browse, public detail, alternatives, Discover, mobile
// nearby, sitemap, and public safety documents must all hide the same
// listings: grant-revoked owners, owners who cannot complete an
// invoice (no active payment method, orderable-only), and damage-held
// tools. Before this module each surface copied a subset and Discover,
// mobile, and sitemap bypassed the gates browse enforced.

const { unresolvedDamageHoldSql } = require('./toolRentalRules');

function ownerGrantFilterApplies() {
  try {
    return require('../services/access/flags').toolOwnerEnforcement() !== 'off';
  } catch { return true; }
}

function ownerGrantFilterSql(alias = 't') {
  return `EXISTS (
    SELECT 1 FROM access_grants ag
     WHERE ag.user_id = ${alias}.user_id
       AND ag.capability = 'tool_owner.list_equipment'
       AND ag.status = 'active'
       AND (ag.expires_at IS NULL OR ag.expires_at > NOW())
  )`;
}

function ownerPaymentFilterSql(alias = 't') {
  return `EXISTS (
    SELECT 1 FROM owner_payment_methods opm
     WHERE opm.owner_id = ${alias}.user_id
       AND opm.is_active = TRUE
  )`;
}

function damageHoldFilterSql(alias = 't') {
  return `NOT ${unresolvedDamageHoldSql(`${alias}.id`)}`;
}

// The gate legs beyond is_available/moderation_hold/owner account state,
// which each surface already checks in its own shape. Returns SQL
// fragments to AND into the WHERE clause.
function publicToolGateSql(alias = 't') {
  const legs = [];
  if (ownerGrantFilterApplies()) legs.push(ownerGrantFilterSql(alias));
  legs.push(ownerPaymentFilterSql(alias));
  legs.push(damageHoldFilterSql(alias));
  return legs.map((leg) => `AND ${leg}`).join('\n            ');
}

module.exports = {
  ownerGrantFilterApplies,
  ownerGrantFilterSql,
  ownerPaymentFilterSql,
  damageHoldFilterSql,
  publicToolGateSql,
};
