'use strict';

/**
 * Shared admin-account lifecycle side effects (Dec 1 audit batch, A1/A14,
 * decisions D-1113/D-1116).
 *
 * A demotion or a disable must never leave live grants, delegations,
 * tokens, or sessions behind: both used to be implemented inline in
 * separate controllers, and the two copies drifted (disable revoked only
 * grantor delegations and never touched tokens or direct grants; demotion
 * revoked both directions but only in updateUserRole, not in edit-full).
 * These helpers are the single implementation, used by
 * superAdminController (toggle, role change), superAdminUserController
 * (edit-full demotion), and adminAccountRequestService (disable/demote
 * executors).
 *
 * Both helpers run inside the caller's transaction for the database
 * writes. Token revocation is a Redis/in-memory write, not a database
 * write: if it throws (revocation store unavailable) the caller must fail
 * the operation rather than continue, and the database transaction rolls
 * back. The socket force_logout broadcast is NOT done here — it must
 * happen after the transaction commits, so callers broadcast themselves.
 */

const { userContactRead: contactRead } = require('../security/userContactRead');
const { logAdminAction } = require('./auditService');
const tokenRevocationService = require('./tokenRevocationService');
const { userIdEq } = require('../utils/schemaProbe');

/**
 * Revoke everything a demoted admin could use to resurrect standing:
 * direct permission grants and delegation rows in both directions
 * (grantor and grantee). Returns the counts so the caller can audit them.
 */
async function revokeGrantsOnDemotion(client, userId, adminId) {
  const { rowCount: revokedDirectGrants } = await client.query(
    `UPDATE admin_permission_grants
        SET revoked_at = NOW(), revoked_by = $2
      WHERE grantee_id = $1 AND revoked_at IS NULL`,
    [userId, adminId]
  );
  // Delegations in both directions: as grantor their delegated authority
  // dies with their standing, and as grantee their received delegations
  // die too (mirrors the disable path and the 99983 trigger, which only
  // fires on is_active).
  const { rowCount: asGrantor } = await client.query(
    `UPDATE delegation_grants SET status = 'revoked', revoked_at = NOW(),
            revoked_by = $2, revoke_reason = 'Grantor demoted from admin role'
      WHERE grantor_admin_id = $1 AND status = 'active'`,
    [userId, adminId]
  );
  const { rowCount: asGrantee } = await client.query(
    `UPDATE delegation_grants SET status = 'revoked', revoked_at = NOW(),
            revoked_by = $2, revoke_reason = 'Grantee demoted from admin role'
      WHERE grantee_admin_id = $1 AND status = 'active'`,
    [userId, adminId]
  );
  return { revokedDirectGrants, revokedDelegations: asGrantor + asGrantee };
}

/**
 * Disable an admin account inside the caller's transaction: CAS flip of
 * is_active, revocation of direct grants and delegations in both
 * directions, revocation of all tokens, session invalidation, audit row.
 * Throws `admin_state_changed` when the account moved under the caller.
 * The caller broadcasts force_logout after the transaction commits.
 */
async function disableAdminAccountInTransaction(client, { userId, actorId, reason, req }) {
  const { rows } = await client.query(
    `UPDATE users SET is_active = false, updated_at = NOW()
      WHERE id = $1 AND is_active = true
      RETURNING id, role, ${contactRead.encrypted ? '' : 'email, '}is_active`,
    [userId]
  );
  if (!rows.length) {
    const err = new Error('Admin status changed during update.');
    err.code = 'admin_state_changed';
    throw err;
  }
  const target = rows[0];
  await client.query(
    `UPDATE delegation_grants SET status = 'revoked', revoked_at = NOW(),
            revoked_by = $2, revoke_reason = 'Grantor account disabled'
      WHERE grantor_admin_id = $1 AND status = 'active'`,
    [userId, actorId]
  );
  await client.query(
    `UPDATE delegation_grants SET status = 'revoked', revoked_at = NOW(),
            revoked_by = $2, revoke_reason = 'Grantee account disabled'
      WHERE grantee_admin_id = $1 AND status = 'active'`,
    [userId, actorId]
  );
  await client.query(
    `UPDATE admin_permission_grants
        SET revoked_at = NOW(), revoked_by = $2
      WHERE grantee_id = $1 AND revoked_at IS NULL`,
    [userId, actorId]
  );
  // Tokens before sessions: a revocation-store outage must fail the
  // disable rather than leave the old session usable after the admin
  // believes the account is disabled.
  await tokenRevocationService.revokeAllUserTokens(String(userId));
  await client.query(
    `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')}`,
    [String(userId)]
  );
  await logAdminAction({
    client,
    adminId: actorId,
    action: 'admin_account_disabled',
    targetType: 'user',
    targetId: userId,
    description: reason || null,
    before: { is_active: true, ...(contactRead.encrypted ? {} : { email: target.email }) },
    after: { is_active: false },
    req,
  });
  return target;
}

module.exports = {
  revokeGrantsOnDemotion,
  disableAdminAccountInTransaction,
};
