'use strict';

/**
 * D-2480: OxSteed Credit is a wallet capability, not a persona.
 *
 * A user's visible mode (customer, helper, business owner, ...) derives
 * `users.role`, and switching mode must never strand the person's own
 * Credit wallet behind a customer-only gate. The eligible wallet-owner
 * roles are exactly the set the database wallet guards already accept
 * (migration 751): customer, helper, helper_pro, broker. Every other
 * role (admin, super_admin, employee, ...) fails closed here; admins use
 * the admin Credit surfaces, never the self-serve wallet as themselves.
 *
 * This module is the one place that names the set in application code.
 * SQL sites spell the same list literally; the regression gate in
 * __tests__/creditConversationAccess.test.js fails if a Credit surface
 * reintroduces a customer-only role check or a divergent list.
 */

const CREDIT_WALLET_ROLES = Object.freeze(['customer', 'helper', 'helper_pro', 'broker']);

function hasCreditWalletCapability(role) {
  return CREDIT_WALLET_ROLES.includes(role);
}

module.exports = { CREDIT_WALLET_ROLES, hasCreditWalletCapability };
