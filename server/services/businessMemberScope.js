'use strict';

/**
 * businessMemberScope (G6R-N1, D-2179): one permission-scoped answer
 * for "which businesses may this member see, and how much" on the
 * surfaces that historically admitted any active member: the incoming
 * booking inbox and business customer threads.
 *
 * Membership alone is not a read grant. Both expiry columns
 * (access_valid_until, expires_at) close access, and the effective
 * permission set (role defaults plus per-membership overrides, so a
 * deny override bites) decides the scope:
 *   - bookings: full for owner, manager, bookings.manage, or
 *     jobs.view_all; own-assigned only for other members.
 *   - messages: all threads for messages.view_all, assigned threads
 *     (helper_id = the member) for messages.view_assigned, and reply
 *     additionally requires messages.reply. Mirrors
 *     requireBusinessMessageAccess on the business-operations routes.
 */

const pool = require('../db');
const permissionsService = require('./permissionsService');

async function resolveMemberScopes(userId, { client = pool, fresh = false } = {}) {
  const scopes = new Map();
  if (!userId) return scopes;
  const clock = client === pool ? 'NOW()' : 'statement_timestamp()';
  const lookup = client.query(
    `SELECT b.id AS business_id, 'owner' AS role, NULL::bigint AS membership_id
       FROM businesses b
      WHERE b.user_id = $1 AND b.is_active = TRUE
     UNION ALL
     SELECT bm.business_id, bm.role, bm.id AS membership_id
       FROM business_members bm
       JOIN businesses b ON b.id = bm.business_id AND b.is_active = TRUE
      WHERE bm.member_id = $1 AND bm.status = 'active'
        AND (bm.access_valid_until IS NULL OR bm.access_valid_until > ${clock})
        AND (bm.expires_at IS NULL OR bm.expires_at > ${clock})`,
    [userId],
  );
  const { rows } = client === pool ? await lookup.catch(() => ({ rows: [] })) : await lookup;
  for (const row of rows) {
    const businessId = Number(row.business_id);
    if (!Number.isFinite(businessId)) continue;
    // Owner row wins over a member row for the same business.
    if (scopes.has(businessId) && scopes.get(businessId).role === 'owner') continue;
    let permissions = new Set();
    try {
      const context = { businessId, userId, role: row.role, membershipId: row.membership_id };
      const resolved = client === pool && !fresh
        ? await permissionsService.getEffectivePermissions(context)
        : await permissionsService.getEffectivePermissions(context, { client, fresh: true });
      permissions = resolved.permissions || new Set();
    } catch (error) {
      if (client !== pool) throw error;
      permissions = new Set();
    }
    scopes.set(businessId, {
      businessId,
      role: row.role,
      membershipId: row.membership_id,
      permissions,
    });
  }
  return scopes;
}

function hasBookingFullScope(scope) {
  if (!scope) return false;
  if (scope.role === 'owner' || scope.role === 'manager') return true;
  return scope.permissions.has('bookings.manage') || scope.permissions.has('jobs.view_all');
}

function messageScopeFor(scope, action = 'view') {
  if (!scope) return null;
  if (scope.role === 'owner') return 'all';
  if (!scope.permissions.has('business.view')) return null;
  if (action === 'reply' && !scope.permissions.has('messages.reply')) return null;
  if (scope.permissions.has('messages.view_all')) return 'all';
  if (scope.permissions.has('messages.view_assigned')) return 'assigned';
  return null;
}

/** Business ids split by message scope for one action. */
async function resolveMessageBusinessIds(userId, action = 'view') {
  const scopes = await resolveMemberScopes(userId);
  const all = [];
  const assigned = [];
  for (const scope of scopes.values()) {
    const level = messageScopeFor(scope, action);
    if (level === 'all') all.push(scope.businessId);
    else if (level === 'assigned') assigned.push(scope.businessId);
  }
  return { all, assigned, scopes };
}

/** True when the member may open one business customer thread. */
async function canAccessBusinessThread(userId, businessId, { assignedHelperId = null, action = 'view', client = pool, fresh = false } = {}) {
  if (!userId || !businessId) return false;
  const scopes = await resolveMemberScopes(userId, { client, fresh });
  const scope = scopes.get(Number(businessId));
  const level = messageScopeFor(scope, action);
  if (level === 'all') return true;
  if (level === 'assigned') {
    return Boolean(assignedHelperId && String(assignedHelperId) === String(userId));
  }
  return false;
}


// SQL form of messageScopeFor for the conversation queries that embed
// the member check in a larger WHERE clause. Mirrors
// permissionsService: role defaults from team_role_permissions, then
// unexpired per-membership allow/deny overrides. All interpolated
// values are code-controlled identifiers or parameter placeholders,
// never user input; permission codes come from a fixed allowlist.
const SQL_PERMISSION_CODES = new Set([
  'business.view', 'messages.view_all', 'messages.view_assigned', 'messages.reply',
]);
function permissionSql(code) {
  if (!SQL_PERMISSION_CODES.has(code)) throw new TypeError(`Unknown permission code ${code}`);
  return `(
    EXISTS (
      SELECT 1 FROM membership_permission_overrides mpo
      JOIN team_permissions tp ON tp.id = mpo.permission_id
      WHERE mpo.membership_id = bm.id AND tp.code = '${code}'
        AND mpo.effect = 'allow'
        AND (mpo.expires_at IS NULL OR mpo.expires_at > NOW())
    )
    OR (
      EXISTS (
        SELECT 1 FROM team_role_permissions rp
        JOIN team_roles tr ON tr.id = rp.role_id
        JOIN team_permissions tp ON tp.id = rp.permission_id
        WHERE tr.code = bm.role AND tp.code = '${code}' AND rp.allow = TRUE
      )
      AND NOT EXISTS (
        SELECT 1 FROM membership_permission_overrides mpo
        JOIN team_permissions tp ON tp.id = mpo.permission_id
        WHERE mpo.membership_id = bm.id AND tp.code = '${code}'
          AND mpo.effect = 'deny'
          AND (mpo.expires_at IS NULL OR mpo.expires_at > NOW())
      )
    )
  )`;
}

// The workspace assigns business_conversations to individual members.
// The personal inbox instead uses conversations.helper_id. Do not mix
// the two grants when constructing notification and personal-room lists.
function messageRecipientsSql(workspace = false) {
  const table = workspace ? 'business_conversations' : 'conversations';
  const assigned = workspace
    ? "(c.conversation_type = 'team' OR c.assigned_to_user_id = bm.member_id)"
    : 'c.helper_id = bm.member_id';
  return `WITH thread AS (
    SELECT c.*, b.user_id AS business_owner_id FROM ${table} c
    JOIN businesses b ON b.id = c.business_id AND b.is_active = TRUE
    WHERE c.business_id = $1 AND c.id = $2
  )
  SELECT business_owner_id AS member_id FROM thread
  UNION
  SELECT bm.member_id FROM business_members bm JOIN thread c ON c.business_id = bm.business_id
  WHERE bm.status = 'active'
    AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
    AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
    AND ${permissionSql('business.view')}
    AND (${permissionSql('messages.view_all')}
         OR (${assigned} AND ${permissionSql('messages.view_assigned')}))`;
}

function businessMessageScopeSql({ businessExpr, helperExpr, userParam, action = 'view' }) {
  if (!/^[a-z_]+\.[a-z_]+$/.test(businessExpr) || !/^[a-z_]+\.[a-z_]+$/.test(helperExpr)
    || !/^\$\d+$/.test(userParam) || !['view', 'reply'].includes(action)) {
    throw new TypeError('Invalid business message scope SQL arguments');
  }
  const replyClause = action === 'reply' ? ` AND ${permissionSql('messages.reply')}` : '';
  // C-1b (D-2183): the business owner is admitted to every customer
  // thread of an active business, as canAccessBusinessThread already
  // does (owner = all, D-2179). An owner with no member row used to be
  // excluded from list/send/reaction/archive/attachment queries.
  return `(EXISTS (
    SELECT 1 FROM businesses bo
    WHERE bo.id = ${businessExpr} AND bo.user_id = ${userParam} AND bo.is_active = TRUE
  ) OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = ${businessExpr} AND bm.member_id = ${userParam}
      AND bm.status = 'active'
      AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
      AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
      AND ${permissionSql('business.view')}${replyClause}
      AND (
        ${permissionSql('messages.view_all')}
        OR (${helperExpr} = ${userParam} AND ${permissionSql('messages.view_assigned')})
      )
  ))`;
}

// C-1a (D-2183): the helper_id party leg of a business customer thread.
// On a thread with no business it is the ordinary helper party. On a
// business thread the assigned member must still hold live membership
// (both expiry columns) and the message scope for the action, so a
// removed/expired member, or one denied messages.reply, no longer reads
// or replies through helper_id. The business owner passes through the
// owner leg inside businessMessageScopeSql.
function businessHelperPartySql({ alias, userParam, action = 'view' }) {
  if (!/^[a-z_]+$/.test(alias)) throw new TypeError('Invalid alias');
  return `(${alias}.helper_id = ${userParam} AND (${alias}.business_id IS NULL OR ${businessMessageScopeSql({ businessExpr: `${alias}.business_id`, helperExpr: `${alias}.helper_id`, userParam, action })}))`;
}

// JS form for rows already loaded: same rule as businessHelperPartySql.
async function helperPartyAllowed(userId, row, action = 'view', { client = pool, fresh = false } = {}) {
  if (!row || !userId || String(row.helper_id) !== String(userId)) return false;
  if (row.business_id == null) return true;
  return canAccessBusinessThread(userId, row.business_id, { assignedHelperId: row.helper_id, action, client, fresh });
}

module.exports = {
  resolveMemberScopes,
  hasBookingFullScope,
  messageScopeFor,
  resolveMessageBusinessIds,
  canAccessBusinessThread,
  businessMessageScopeSql, messageRecipientsSql,
  businessHelperPartySql,
  helperPartyAllowed,
};
