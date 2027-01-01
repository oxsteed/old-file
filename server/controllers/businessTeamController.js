'use strict';

/**
 * Extended team / membership controller — sits alongside the existing
 * server/controllers/businessMembersController (which still handles
 * list/invite/revoke via /api/businesses/:id/members).
 *
 * New endpoints (per OxSteed team-role spec):
 *   GET    /api/businesses/:businessId/memberships              — list with permissions
 *   PATCH  /api/businesses/:businessId/memberships/:mid/role    — change role (owner only)
 *   PUT    /api/businesses/:businessId/memberships/:mid/overrides — set permission overrides
 *   GET    /api/businesses/:businessId/team/catalog             — roles + permissions catalog
 *   GET    /api/me/businesses                                   — owned + memberships for switcher
 *   POST   /api/me/workspace-context                            — update last_selected_at
 *   GET    /api/businesses/:businessId/me                       — current user's role + perms here
 */

const {userContactRead:contactRead}=require('../security/userContactRead');
const MEMBER_CONTACT=[{alias:'u',prefix:'member',fields:{email:'user_email'},deleted:'null'}];
const pool = require('../db');
const workforce = require('../services/restaurantWorkforceScope');
const { sendError } = require('../utils/apiError');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');
const permissionsService = require('../services/permissionsService');
const { logBusinessAction } = require('../services/businessAuditLog');
const { canActOnRole } = require('../utils/teamRanks');
const { withTransaction } = require('../utils/transaction');
const { bumpProjection } = require('../services/access/accessService');

const VALID_ROLES = ['manager', 'representative', 'employee', 'support_agent'];

// IDs cross the JSON/URL boundary as either numbers or strings.  parseInt()
// would silently turn values such as "12.5" or "12junk" into 12, which can
// make the client and server disagree about the selected workspace or member.
function parsePositiveInteger(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

exports.listMemberships = async (req, res, next) => {
  try {
    const ctx = await workforce.context(req);
    const params = [req.business.id];
    const storeFilter = workforce.staffClause(ctx, 'bm.member_id', params);
    const locationGate=ctx?.scope?.mode==='assigned' ? ` AND lm.location_id=ANY($${params.length}::bigint[])` : '';
    const { rows } = await pool.query(
      `SELECT bm.id, bm.business_id, bm.member_id, bm.role, bm.status,
              bm.invite_email, bm.invited_at, bm.accepted_at, bm.expires_at,
              bm.member_type, bm.company_name, bm.rehire_owner_approval_required, bm.rehire_owner_approved_at,
              EXISTS (SELECT 1 FROM business_access_code_redemptions rd WHERE rd.membership_id=bm.id) AS via_access_code,
              (SELECT COALESCE(json_agg(json_build_object('id',l.id,'name',l.name) ORDER BY l.name,l.id),'[]'::json)
                 FROM restaurant_location_memberships lm JOIN restaurant_locations l ON l.id=lm.location_id AND l.restaurant_id=lm.restaurant_id
                 JOIN food_restaurants fr ON fr.id=l.restaurant_id AND fr.business_id=bm.business_id
                WHERE lm.membership_id=bm.id AND lm.status='active'${locationGate}) AS locations,
              u.first_name, u.last_name, ${contactRead.projectJoined(MEMBER_CONTACT)}, u.profile_photo_url
         FROM business_members bm
         LEFT JOIN users u ON u.id = bm.member_id
        WHERE bm.business_id = $1 AND bm.status <> 'revoked'${storeFilter}
        ORDER BY (bm.status = 'active') DESC, (bm.status = 'pending') DESC, bm.id ASC`,
      params
    );

    // Raw per-membership overrides (S-08: the Team permissions editor needs
    // the override set itself, not just the resolved permissions).
    const canInspectPermissions = req.businessRole === 'owner' || (ctx?.scope?.mode !== 'assigned' && req.permissions?.has('team.assign_permissions') && req.permissions?.has('team.assign_roles'));
    const overrideRows = canInspectPermissions ? await pool.query(
      `SELECT mpo.membership_id, p.code AS permission_code, mpo.effect,
              mpo.reason, mpo.expires_at
         FROM membership_permission_overrides mpo
         JOIN team_permissions p ON p.id = mpo.permission_id
         JOIN business_members bm ON bm.id = mpo.membership_id
        WHERE bm.business_id = $1 AND bm.id=ANY($2::bigint[])
        ORDER BY mpo.id ASC`,
      [req.business.id, rows.filter(row=>canActOnRole(req.businessRole,row.role)&&String(row.member_id)!==String(req.user.id)).map(row => row.id)]
    ) : {rows: []};
    const overridesByMembership = new Map();
    for (const o of overrideRows.rows) {
      if (!overridesByMembership.has(o.membership_id)) overridesByMembership.set(o.membership_id, []);
      overridesByMembership.get(o.membership_id).push({
        permission_code: o.permission_code,
        effect: o.effect,
        reason: o.reason,
        expires_at: o.expires_at,
      });
    }

    // Attach effective permissions per active membership (parallel)
    const enriched = await Promise.all(
      rows.map(async (raw) => {
        const row=contactRead.hydrateJoined(raw,MEMBER_CONTACT);
        const overrides = canInspectPermissions ? (overridesByMembership.get(row.id) || []) : [];
        if (!canInspectPermissions || !canActOnRole(req.businessRole,row.role) || String(row.member_id)===String(req.user.id) || row.status !== 'active' || !row.member_id) {
          return { ...row, permissions: [], overrides };
        }
        const { permissions } = await permissionsService.getEffectivePermissions({
          businessId: req.business.id,
          userId: row.member_id,
          role: row.role,
          membershipId: row.id,
        });
        return { ...row, permissions: Array.from(permissions), overrides };
      })
    );

    res.json({ data: enriched, scope: ctx?.scope?.mode === 'assigned' ? 'assigned' : 'all' });
  } catch (err) {
    next(err);
  }
};

exports.getMyMembership = async (req, res, next) => {
  try {
    // requireBusinessAccess already populated req.businessRole + req.permissions
    res.json({
      data: {
        business_id: req.business.id,
        business_name: req.business.business_name,
        role: req.businessRole,
        membership_id: req.membership ? req.membership.id : null,
        is_owner: req.businessRole === 'owner',
        permissions: req.permissions ? Array.from(req.permissions) : [],
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.changeMembershipRole = async (req, res, next) => {
  try {
    if (req.businessRole !== 'owner') {
      return sendError(res, 403, 'Only the business owner can change roles.', 'owner_only');
    }
    const mid = parsePositiveInteger(req.params.membershipId);
    const newRole = String(req.body.role || '').trim();
    if (!Number.isFinite(mid) || !VALID_ROLES.includes(newRole)) {
      return sendError(res, 400, 'Invalid role.', 'invalid_role', { allowed: VALID_ROLES });
    }
    // S-09: a role change is a deliberate act, not a dropdown side effect.
    // It requires an explicit confirmation and a reason, and the reason is
    // recorded in the audit entry below.
    const reason = String(req.body.reason || '').trim();
    if (!reason) {
      return sendError(res, 400, 'A reason is required to change a member\'s role.', 'reason_required');
    }
    if (req.body.confirm !== true && req.body.confirmed !== true) {
      return sendError(res, 400, 'Role changes must be explicitly confirmed.', 'confirmation_required');
    }

    const existing = await pool.query(
      'SELECT id, role, member_id, status FROM business_members WHERE id = $1 AND business_id = $2',
      [mid, req.business.id]
    );
    if (existing.rowCount === 0) {
      return sendError(res, 404, 'Membership not found.', 'membership_not_found');
    }
    if (existing.rows[0].status === 'revoked') {
      return sendError(res, 409, 'Cannot change role on a revoked membership.', 'membership_revoked');
    }
    if (existing.rows[0].role === newRole) {
      return res.json({ data: existing.rows[0] });
    }

    // G-27: the role change and the member's projection bump commit
    // together, so the member sees the new role instead of the old one.
    const { rows } = await withTransaction(pool, async (client) => {
      const updated = await client.query(
        `UPDATE business_members
            SET role = $1, role_updated_at = NOW(), role_updated_by = $2
          WHERE id = $3 AND business_id = $4
          RETURNING id, role, member_id, status`,
        [newRole, req.user.id, mid, req.business.id]
      );
      if (updated.rows[0]?.member_id) {
        await bumpProjection(client, updated.rows[0].member_id);
      }
      return updated;
    }, 'business_member_role_change');

    if (rows[0].member_id) {
      permissionsService.invalidateCache(req.business.id, rows[0].member_id);
    }
    await logBusinessAction(req, {
      action: 'business.member.role_changed',
      target_type: 'business_member',
      target_id: mid,
      before_state: { role: existing.rows[0].role },
      after_state:  { role: newRole },
      metadata:     { reason },
    });
    // G5-33 (296): the member hears about the change instead of
    // discovering it through failed actions. Fire-and-forget: a failed
    // send must not fail the role change.
    if (rows[0].member_id) {
      sendNotification({
        userId: rows[0].member_id,
        type: 'member_role_changed',
        data: {
          business_id: req.business.id, membership_id: mid,
          params: { businessName: req.business.business_name, role: newRole },
        },
        action_url: '/vortex#remaining-access',
        idempotencyKey: `member-role-changed:${mid}:${newRole}`,
      }).catch((err) => logger.warn('Role-change notice failed', { businessId: req.business.id, membershipId: mid, error: err.message }));
    }
    res.json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/businesses/:businessId/memberships/:membershipId/overrides
 * Body: { overrides: [{ permission_code, effect, reason?, expires_at? }, ...] }
 * Replaces the override set for that membership.
 *
 * A manager cannot grant overrides above their own privilege level —
 * we enforce that by requiring the granter to ALSO hold the permission
 * being allow-overridden (i.e. you cannot give what you don't have).
 */
exports.setMembershipOverrides = async (req, res, next) => {
  try {
    if ((await workforce.context(req))?.scope?.mode === 'assigned') return sendError(res, 403, 'All-store access is required for business-wide team administration.', 'location_scope_forbidden');
    const mid = parsePositiveInteger(req.params.membershipId);
    if (!Number.isFinite(mid)) {
      return sendError(res, 400, 'Invalid membership id.', 'invalid_membership_id');
    }
    const overrides = Array.isArray(req.body.overrides) ? req.body.overrides : [];
    for (const o of overrides) {
      if (!o || typeof o.permission_code !== 'string' || !o.permission_code || !['allow','deny'].includes(o.effect)) {
        return sendError(res, 400, 'Each override needs permission_code and effect.', 'invalid_override');
      }
      // S-22: an override that is already expired grants/denies nothing and
      // only confuses the audit trail — reject it instead of storing it.
      if (o.expires_at != null && o.expires_at !== '') {
        const expires = new Date(o.expires_at);
        if (Number.isNaN(expires.getTime())) {
          return sendError(res, 400, 'Override expires_at is not a valid date.', 'invalid_override_expiry', { permission: o.permission_code });
        }
        if (expires.getTime() <= Date.now()) {
          return sendError(res, 400, 'Override expires_at is in the past.', 'override_expiry_in_past', { permission: o.permission_code });
        }
      }
    }

    // Granter must have the team.assign_permissions permission OR be owner.
    const isOwner = req.businessRole === 'owner';
    const canAssign = isOwner || (req.permissions && req.permissions.has('team.assign_permissions'));
    if (!canAssign) {
      return sendError(res, 403, 'You cannot assign permissions.', 'permission_denied');
    }

    // S-08: reject unknown permission codes up front. The previous
    // INSERT ... SELECT FROM team_permissions silently dropped codes that
    // are not in the catalog while the API still reported success.
    for (const o of overrides) {
      if (!(await permissionsService.isKnownPermissionCode(o.permission_code))) {
        return sendError(res, 400, `Unknown permission code: ${o.permission_code}`, 'unknown_permission_code', { permission: o.permission_code });
      }
    }


    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const exists = await client.query(
        'SELECT id, member_id, role FROM business_members WHERE id = $1 AND business_id = $2 FOR UPDATE',
        [mid, req.business.id]
      );
      if (exists.rowCount === 0) {
        await client.query('ROLLBACK');
        return sendError(res, 404, 'Membership not found.', 'membership_not_found');
      }
      const target = exists.rows[0];

      // S-09 + S-22 guardrails: nobody rewrites their own overrides, not
      // even an owner (that would let anyone clear a deny placed on them;
      // another owner can make the change), and a non-owner may only touch
      // members ranked below them, so changes to managers are owner-only
      // in practice.
      if (target.member_id && String(target.member_id) === String(req.user.id)) {
        await client.query('ROLLBACK');
        return sendError(res, 403, 'You cannot change your own permission overrides.', 'cannot_edit_own_overrides');
      }
      if (!isOwner && permissionsService.roleRank(target.role) >= permissionsService.roleRank(req.businessRole)) {
        await client.query('ROLLBACK');
        return sendError(res, 403, 'You can only edit permissions for members below your own role.', 'target_rank_too_high', { target_role: target.role });
      }

      // WP-048: recheck the grantor's standing inside the transaction. A
      // manager demoted or removed after the request was authorized (or
      // concurrently) can no longer write overrides.
      if (!isOwner) {
        const standing = await client.query(
          `SELECT role FROM business_members
            WHERE business_id = $1 AND member_id = $2 AND status = 'active'
            FOR SHARE`,
          [req.business.id, req.user.id]
        );
        const role = standing.rows[0] && standing.rows[0].role;
        if (!role || permissionsService.roleRank(role) < permissionsService.roleRank('manager')
            || permissionsService.roleRank(target.role) >= permissionsService.roleRank(role)) {
          await client.query('ROLLBACK');
          return sendError(res, 403, 'Your role in this business changed. Reload and try again.', 'grantor_standing_changed');
        }
      }

      // S-22: capture the before state so the audit row shows what the
      // override set replaced, not only what it became.
      const before = await client.query(
        `SELECT p.code AS permission_code, mpo.effect, mpo.reason, mpo.expires_at, mpo.granted_by_user_id
           FROM membership_permission_overrides mpo
           JOIN team_permissions p ON p.id = mpo.permission_id
          WHERE mpo.membership_id = $1
          ORDER BY mpo.id ASC`,
        [mid]
      );

      // WP-048: delegated administration is scope-bound. A non-owner only
      // administers permissions they hold themselves, and never an override
      // the owner placed. Those overrides are preserved untouched; sending
      // them back unchanged (the UI re-sends the full list) is a no-op, and
      // any attempt to change or drop-and-replace them is refused.
      const ownerId = req.business.owner_id;
      const isProtected = (row) => !isOwner && (
        !(req.permissions && req.permissions.has(row.permission_code))
        || (ownerId && row.granted_by_user_id && String(row.granted_by_user_id) === String(ownerId))
      );
      const protectedRows = before.rows.filter(isProtected);
      const protectedByCode = new Map(protectedRows.map((r) => [r.permission_code, r]));
      const writable = [];
      for (const o of overrides) {
        const kept = protectedByCode.get(o.permission_code);
        if (kept) {
          if (kept.effect !== o.effect) {
            await client.query('ROLLBACK');
            return sendError(res, 403, `This permission override can only be changed by the owner: ${o.permission_code}`, 'override_protected', { permission: o.permission_code });
          }
          continue; // unchanged protected override: keep the stored row
        }
        if (!isOwner && !(req.permissions && req.permissions.has(o.permission_code))) {
          await client.query('ROLLBACK');
          return sendError(res, 403, `You cannot grant a permission you do not hold: ${o.permission_code}`, 'cannot_grant_above_level', { permission: o.permission_code });
        }
        writable.push(o);
      }

      if (protectedRows.length) {
        await client.query(
          `DELETE FROM membership_permission_overrides mpo
            USING team_permissions p
            WHERE p.id = mpo.permission_id AND mpo.membership_id = $1
              AND NOT (p.code = ANY($2::text[]))`,
          [mid, protectedRows.map((r) => r.permission_code)]
        );
      } else {
        await client.query('DELETE FROM membership_permission_overrides WHERE membership_id = $1', [mid]);
      }

      for (const o of writable) {
        const inserted = await client.query(
          `INSERT INTO membership_permission_overrides
             (membership_id, permission_id, effect, reason, granted_by_user_id, expires_at)
           SELECT $1, p.id, $2, $3, $4, $5
             FROM team_permissions p
            WHERE p.code = $6`,
          [mid, o.effect, o.reason ? String(o.reason).slice(0, 500) : null, req.user.id, o.expires_at || null, o.permission_code]
        );
        // Codes were validated above; a miss here means the catalog changed
        // mid-request. Fail the whole write rather than dropping the entry.
        if (inserted.rowCount !== 1) {
          await client.query('ROLLBACK');
          return sendError(res, 400, `Unknown permission code: ${o.permission_code}`, 'unknown_permission_code', { permission: o.permission_code });
        }
      }

      await client.query('COMMIT');

      if (target.member_id) {
        permissionsService.invalidateCache(req.business.id, target.member_id);
      }
      await logBusinessAction(req, {
        action: 'business.member.permissions_updated',
        target_type: 'business_member',
        target_id: mid,
        before_state: { overrides: before.rows },
        after_state: { overrides },
      });
      // G5-33 (296): same notice as a role change — the member's
      // effective access changed, and they should hear it from the
      // business, not from a failed action.
      if (target.member_id) {
        sendNotification({
          userId: target.member_id,
          type: 'member_role_changed',
          data: {
            business_id: req.business.id, membership_id: mid,
            params: { businessName: req.business.business_name, role: target.role },
          },
          action_url: '/vortex#remaining-access',
        }).catch((err) => logger.warn('Permissions-change notice failed', { businessId: req.business.id, membershipId: mid, error: err.message }));
      }

      res.json({ data: { ok: true, count: overrides.length } });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/businesses/:businessId/team/catalog
 * Returns the roles + permission catalog the UI uses to render the
 * override modal and role picker.
 */
exports.getCatalog = async (req, res, next) => {
  try {
    const catalog = await permissionsService.getCatalog();
    res.json({ data: catalog });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/me/businesses
 * One unified payload for the workspace switcher.
 * Returns owned + active memberships + pending invites, with the
 * "last selected" business surfaced.
 */
exports.getMyBusinesses = async (req, res, next) => {
  try {
    if (!req.user || !req.user.id) {
      return sendError(res, 401, 'Authentication required.', 'auth_required');
    }
    const [owned, memberships, contexts] = await Promise.all([
      pool.query(
        `SELECT b.id, b.business_name, b.logo_url, b.is_primary, b.is_active, b.is_listed,
                b.business_kind, b.business_mode, b.setup_status,
                b.currency_code, b.address_country,
                fr.id AS restaurant_id,
                fr.status AS restaurant_status,
                fr.discovery_status AS restaurant_discovery_status,
                fr.accepts_online_orders AS restaurant_accepts_online_orders,
                fr.is_accepting_orders_now AS restaurant_is_accepting_orders_now,
                (SELECT COUNT(*)::int
                   FROM business_members count_members
                  WHERE count_members.business_id = b.id
                    AND count_members.status = 'active') AS member_count
           FROM businesses b
           LEFT JOIN LATERAL (
             SELECT id, status, discovery_status, accepts_online_orders, is_accepting_orders_now
               FROM food_restaurants
              WHERE business_id = b.id
              ORDER BY id
              LIMIT 1
           ) fr ON TRUE
          WHERE b.user_id = $1 AND b.deleted_at IS NULL
          ORDER BY b.is_primary DESC, b.business_name ASC`,
        [req.user.id]
      ),
      pool.query(
        `SELECT bm.id AS membership_id, bm.business_id, bm.role, bm.status,
                b.business_name, b.logo_url, b.is_active, b.is_listed, b.business_kind, b.business_mode,
                b.setup_status, b.currency_code, b.address_country,
                fr.id AS restaurant_id,
                fr.status AS restaurant_status,
                fr.discovery_status AS restaurant_discovery_status,
                fr.accepts_online_orders AS restaurant_accepts_online_orders,
                fr.is_accepting_orders_now AS restaurant_is_accepting_orders_now,
                (SELECT COUNT(*)::int
                   FROM business_members count_members
                  WHERE count_members.business_id = b.id
                    AND count_members.status = 'active') AS member_count
           FROM business_members bm
           JOIN businesses b ON b.id = bm.business_id
           LEFT JOIN LATERAL (
             SELECT id, status, discovery_status, accepts_online_orders, is_accepting_orders_now
               FROM food_restaurants
              WHERE business_id = b.id
              ORDER BY id
              LIMIT 1
           ) fr ON TRUE
          WHERE bm.member_id = $1
            AND bm.status IN ('active','pending')
            AND b.deleted_at IS NULL
          ORDER BY bm.status = 'active' DESC, b.business_name ASC`,
        [req.user.id]
      ),
      pool.query(
        `SELECT business_id, last_selected_at
           FROM user_workspace_contexts
          WHERE user_id = $1
          ORDER BY last_selected_at DESC
          LIMIT 50`,
        [req.user.id]
      ),
    ]);

    const lastSelectedMap = new Map(contexts.rows.map((r) => [r.business_id, r.last_selected_at]));

    const ownedItems = owned.rows.map((r) => ({
      business_id: r.id,
      business_name: r.business_name,
      logo_url: r.logo_url || null,
      role: 'owner',
      status: 'active',
      is_primary: r.is_primary,
      is_owner: true,
      business_kind: r.business_kind || (r.business_mode === 'food' ? 'restaurant' : 'service'),
      business_mode: r.business_mode,
      setup_status: r.setup_status,
      currency_code: r.currency_code,
      address_country: r.address_country,
      is_active: r.is_active,
      is_listed: r.is_listed,
      restaurant_id: r.restaurant_id,
      restaurant_status: r.restaurant_status,
      restaurant_discovery_status: r.restaurant_discovery_status,
      restaurant_accepts_online_orders: r.restaurant_accepts_online_orders,
      restaurant_is_accepting_orders_now: r.restaurant_is_accepting_orders_now,
      permissions: ['*'],
      member_count: r.member_count,
      membership_id: null,
      last_selected_at: lastSelectedMap.get(r.id) || null,
    }));
    const memberItems = memberships.rows.map((r) => ({
      business_id: r.business_id,
      business_name: r.business_name,
      logo_url: r.logo_url || null,
      role: r.role,
      status: r.status,
      is_primary: false,
      is_owner: false,
      business_kind: r.business_kind || (r.business_mode === 'food' ? 'restaurant' : 'service'),
      business_mode: r.business_mode,
      setup_status: r.setup_status,
      currency_code: r.currency_code,
      address_country: r.address_country,
      is_active: r.is_active,
      is_listed: r.is_listed,
      restaurant_id: r.restaurant_id,
      restaurant_status: r.restaurant_status,
      restaurant_discovery_status: r.restaurant_discovery_status,
      restaurant_accepts_online_orders: r.restaurant_accepts_online_orders,
      restaurant_is_accepting_orders_now: r.restaurant_is_accepting_orders_now,
      permissions: [],
      member_count: r.member_count,
      membership_id: r.membership_id,
      last_selected_at: lastSelectedMap.get(r.business_id) || null,
    }));

    await Promise.all(memberItems.map(async (item) => {
      if (item.status !== 'active') return;
      const { permissions } = await permissionsService.getEffectivePermissions({
        businessId: item.business_id,
        userId: req.user.id,
        role: item.role,
        membershipId: item.membership_id,
      });
      item.permissions = [...permissions].sort();
    }));

    const items = [...ownedItems, ...memberItems];
    // Sort by last_selected (DESC, nulls last), then by name
    items.sort((a, b) => {
      const la = a.last_selected_at ? new Date(a.last_selected_at).getTime() : 0;
      const lb = b.last_selected_at ? new Date(b.last_selected_at).getTime() : 0;
      if (lb !== la) return lb - la;
      return String(a.business_name).localeCompare(String(b.business_name));
    });

    res.json({
      data: {
        items,
        last_selected: items.find((x) => x.last_selected_at) || items[0] || null,
        owned_count: ownedItems.length,
        membership_count: memberItems.filter((m) => m.status === 'active').length,
        pending_count: memberItems.filter((m) => m.status === 'pending').length,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/me/workspace-context
 * Body: { business_id }
 * Used by the switcher to record the user's current active workspace
 * so we can auto-select it next time.
 */
exports.setWorkspaceContext = async (req, res, next) => {
  try {
    if (!req.user || !req.user.id) {
      return sendError(res, 401, 'Authentication required.', 'auth_required');
    }
    const businessId = parsePositiveInteger(req.body.business_id);
    const restaurantId = req.body.restaurant_id == null ? null : parsePositiveInteger(req.body.restaurant_id);
    if (businessId == null) {
      return sendError(res, 400, 'Invalid business id.', 'invalid_business_id');
    }
    if (req.body.restaurant_id != null && restaurantId == null) {
      return sendError(res, 400, 'Invalid restaurant id.', 'invalid_restaurant_id');
    }

    // Verify the user actually has access
    const acc = await pool.query(
      `SELECT b.id,
              CASE
                WHEN b.user_id = $2 THEN 'owner'
                ELSE (SELECT role FROM business_members WHERE business_id = b.id AND member_id = $2 AND status = 'active' LIMIT 1)
              END AS effective_role,
              CASE
                WHEN b.user_id = $2 THEN NULL
                ELSE (SELECT id FROM business_members WHERE business_id = b.id AND member_id = $2 AND status = 'active' LIMIT 1)
              END AS membership_id
         FROM businesses b
        WHERE b.id = $1 AND b.deleted_at IS NULL`,
      [businessId, req.user.id]
    );
    if (acc.rowCount === 0 || !acc.rows[0].effective_role) {
      return sendError(res, 404, 'Business not found.', 'business_not_found');
    }
    if (restaurantId != null) {
      const restaurant = await pool.query(
        `SELECT 1 FROM food_restaurants
          WHERE id = $1 AND business_id = $2 AND status = 'active'`,
        [restaurantId, businessId]
      );
      if (restaurant.rowCount === 0) {
        return sendError(res, 404, 'Restaurant not found.', 'restaurant_not_found');
      }
    }

    await pool.query(
      `INSERT INTO user_workspace_contexts (user_id, business_id, membership_id, restaurant_id, last_selected_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, business_id) DO UPDATE
         SET membership_id = EXCLUDED.membership_id,
             restaurant_id = EXCLUDED.restaurant_id,
             last_selected_at = NOW()`,
      [req.user.id, businessId, acc.rows[0].membership_id, restaurantId]
    );
    // G5-32 (D-926): bind the presenting session to this business, so a
    // later removal from this business revokes only this business's
    // sessions. req.csrfSid is the access token's sid, set globally by
    // parseAuthIdentity; it matches sessions.csrf_sid. Without a sid
    // (e.g. an impersonation token) the session stays account-level.
    if (req.csrfSid) {
      await pool.query(
        `UPDATE sessions SET business_id = $1
          WHERE user_id = $2 AND csrf_sid = $3 AND is_valid = TRUE`,
        [businessId, req.user.id, req.csrfSid]
      );
    }
    res.json({ data: { ok: true, business_id: businessId, restaurant_id: restaurantId, role: acc.rows[0].effective_role } });
  } catch (err) {
    next(err);
  }
};
