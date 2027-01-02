'use strict';
const { userContactRead: contactRead, adminPermissionGrantContactRead, adminAuthContactRead } = require('../security/userContactRead');
const { isDeepStrictEqual } = require('node:util');
const GRANT_CONTACTS = [{ alias: 'grantor', prefix: 'grantor', fields: { email: 'grantor_email' }, deleted: 'null' }, { alias: 'grantee', prefix: 'grantee', fields: { email: 'grantee_email' }, deleted: 'null' }];
const db = require('../db');
const { logAdminAction } = require('../services/auditService');
const logger = require('../utils/logger');

// ── Permission scopes catalogue ───────────────────────────────────────────────
const PERMISSION_SCOPES = {
  view_growth_insights: 'View demand maps, clusters, segments and growth suggestions',
  approve_growth_campaigns: 'Approve and send growth campaigns',
  manage_affiliate_partners: 'Manage affiliate partners, feeds and partner revenue records',
  view_financials:       'View revenue, payouts, and financial data',
  manage_financials:     'Create and close treasury records and post journal entries',
  export_data:           'Export platform data (users, jobs, revenue)',
  manage_settings:       'Update platform settings and feature flags',
  view_audit_log:        'View the full admin audit log',
  issue_refunds:         'Issue manual job refunds',
  verify_users:          'Mark users as identity-verified',
  delete_users:          'Hard-delete user accounts',
  delete_jobs:           'Hard-delete job posts',
  view_search_logs:      'View admin search audit log',
  manage_admin_accounts: 'Create and enable/disable admin accounts',
  message_users:         'Send direct admin-to-user messages',
  create_users:          'Create new regular user accounts (customer/helper/broker)',
  // Email-audit batch B3 (D-1010): these two scopes were enforced by
  // routes but missing from the catalog, so createGrant rejected them
  // and no regular admin could ever hold them.
  manage_orders:          'View and manage food orders',
  investigate_conversations: 'Read private conversation threads for investigation (super-admin only; the grant is the second gate)',
  manage_operations:      'Retry queues and webhooks, test and reconnect integrations, manage incidents',
  approve_settings:       'Approve or reject staged platform settings changes',
  view_visitor_analytics: 'View site visitor history and visitor locations',
  manage_profile_visibility: 'Hide or restore public visibility of helper, business, and restaurant profiles',
  manage_site_links: 'Edit the footer social and app-store links',
  manage_users:         'Ban, suspend, flag, edit, and annotate user/helper/business accounts',
  moderate_content:      'Moderate reviews, review queue, user reports, and content flags',
  manage_disputes:       'Run the dispute lifecycle: evidence review and resolutions',
  manage_support:        'Work support tickets, restaurant support cases, and safety/SOS triage',
  manage_marketing:      'Manage discount codes, promotions, and campaigns',
  manage_hiring:         'Run OxSteed HR hiring in Careers: platform openings, applicants, offers, retention rules and EOR',
  moderate_careers:      'Moderate careers openings, fact disputes, fairness reports and the AI-ranking gate',
  review_access_requests: 'Review helper, business, restaurant, consultant, tool and logistics access applications',
  review_investor_access: 'Review investor reporting access applications',
  review_invest_participation: 'Review investor participation applications (entity opportunities, not platform reporting)',
  review_invest_opportunity_publish: 'Publish approved investment opportunities',
  review_invest_close: 'Review and execute investment opportunity closings',
  review_invest_release_proceeds: 'Release entity proceeds after an approved closing',
  review_franchise_access: 'Review franchise operation access',
  review_lender_participation: 'Review lender invitations and participation',
  review_lender_raises: 'Review and open lender raises',
  review_lender_funding: 'Confirm lender proof-of-payment funding',
  review_lender_payouts: 'Approve lender interest and principal payouts',
  review_lender_withdrawals: 'Approve lender withdrawal releases',
};

const VALID_PERMISSIONS = Object.keys(PERMISSION_SCOPES);

// AD-P2-11: staff role templates. Each template is a named permission bundle
// with a short default expiry so standing access is the exception; a grant
// created from a template still caps at one year like any other grant.
const ROLE_TEMPLATES = {
  support_agent: {
    permissions: ['manage_support', 'message_users'],
    defaultExpiryDays: 14,
  },
  trust_safety_reviewer: {
    permissions: ['moderate_content', 'manage_profile_visibility', 'manage_disputes'],
    defaultExpiryDays: 14,
  },
  operations_dispatcher: {
    permissions: ['manage_orders', 'manage_operations'],
    defaultExpiryDays: 7,
  },
  access_reviewer: {
    permissions: ['review_access_requests'],
    defaultExpiryDays: 30,
  },
};
exports.ROLE_TEMPLATES = ROLE_TEMPLATES;

// Shared by workforce delegation validation so a delegation can never mint
// an arbitrary permission string that no route understands.
exports.PERMISSION_SCOPES = PERMISSION_SCOPES;

// ── List the current admin's own active grants (self-lookup) ─────────────────
// Used by the admin app's client-side GrantGuard to learn which permission
// scopes the signed-in admin holds. No grant check: it only ever returns the
// caller's own grants, never anyone else's. Super-admins hold every
// permission implicitly (see requirePermission in adminAuth.js) and the
// client bypasses the grant lookup for them entirely.

exports.listMyGrants = async (req, res) => {
  try {
    const { rows: directRows } = await db.query(`
      SELECT
        g.id,
        g.permissions,
        g.expires_at,
        g.notes,
        g.created_at,
        g.region_id
      FROM admin_permission_grants g
      WHERE g.grantee_id = $1
        AND g.revoked_at IS NULL
        AND g.expires_at > NOW()
      ORDER BY g.created_at DESC
      LIMIT 50
    `, [req.user.id]);

    // Keep the client-side grant view aligned with requirePermission: a
    // delegated scope is usable only when its grantor is an active admin and
    // either a super-admin or holds the same global direct scope.
    const { rows: delegatedRows } = await db.query(`
      SELECT
        d.id,
        ARRAY(
          SELECT delegated_scope.scope
          FROM unnest(d.scopes) AS delegated_scope(scope)
          WHERE grantor.role = 'super_admin'
             OR EXISTS (
               SELECT 1
               FROM admin_permission_grants grantor_scope
               WHERE grantor_scope.grantee_id = d.grantor_admin_id
                 AND grantor_scope.permissions ? delegated_scope.scope
                 AND grantor_scope.expires_at > NOW()
                 AND grantor_scope.revoked_at IS NULL
                 AND grantor_scope.region_id IS NULL
             )
        ) AS permissions,
        d.expires_at,
        d.reason AS notes,
        d.created_at,
        NULL::uuid AS region_id,
        'delegated' AS grant_source
      FROM delegation_grants d
      JOIN users grantor ON grantor.id = d.grantor_admin_id
      WHERE d.grantee_admin_id = $1
        AND d.status = 'active'
        AND d.expires_at > NOW()
        AND grantor.is_active = TRUE
        AND grantor.deleted_at IS NULL
        AND grantor.role IN ('admin', 'super_admin')
        AND (
          grantor.role = 'super_admin'
          OR EXISTS (
            SELECT 1
            FROM admin_permission_grants grantor_grant
            WHERE grantor_grant.grantee_id = d.grantor_admin_id
              AND grantor_grant.permissions ?| d.scopes
              AND grantor_grant.expires_at > NOW()
              AND grantor_grant.revoked_at IS NULL
              AND grantor_grant.region_id IS NULL
          )
        )
      ORDER BY d.created_at DESC
      LIMIT 50
    `, [req.user.id]);

    const grants = [...directRows, ...delegatedRows];
    const scopes = [...new Set(grants.flatMap(g => g.permissions || []))];
    res.json({ grants, scopes });
  } catch (err) {
    logger.error('listMyGrants error:', { err: err });
    res.status(500).json({ error: 'Failed to fetch your permission grants.' });
  }
};

// ── List grants (super-admin sees all; manage_admin_accounts grant required) ─
// Super-admins bypass the grant check in requirePermission. Regular admins
// need the manage_admin_accounts grant; admins checking only their own
// grants should use listMyGrants instead.

// Independent scoped contact reader: never changes grant creation/revocation
// or the self-lookup. Recheck the same current global grant authority in a
// read-only snapshot before revealing either joined owner's contact.
async function currentGrantListActor(client, req) {
  const id = req.user?.id;
  if (!adminAuthContactRead.encrypted || req.isAdmin !== true ||
      typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) ||
      req.isImpersonated || req.impersonatedBy != null || req.impersonationJti != null ||
      !['admin', 'super_admin'].includes(req.user.role) ||
      req.isSuper !== (req.user.role === 'super_admin')) return false;
  const { rows } = await client.query(
    `SELECT id, role FROM users WHERE id=$1 AND deleted_at IS NULL AND is_active IS TRUE
       AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
       AND role IN ('admin','super_admin') AND totp_enabled IS TRUE
       AND is_restricted IS NOT TRUE
       AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until <= NOW()))`, [id]);
  if (rows.length !== 1 || rows[0].id !== id || rows[0].role !== req.user.role) return false;
  if (req.isSuper) return true;
  const { lookupGrants } = require('../middleware/adminAuth');
  return (await lookupGrants(id, 'manage_admin_accounts', client)).some(grant => grant.region_id == null);
}

// Erased/finalized/pseudonymized rows may still be represented in retained
// grant history, but their contact must never be projected or decrypted.
const strictGrantOwner = `(SELECT id, first_name, last_name, role,
    COALESCE(deleted_at,pseudonymized_at,deletion_finalized_at) AS deleted_at,
    CASE WHEN deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL THEN email_encrypted END AS email_encrypted,
    CASE WHEN deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL THEN email_blind_index END AS email_blind_index
    FROM users)`;

exports.listGrants = async (req, res) => {
  const reader = adminPermissionGrantContactRead;
  let client, transaction = false;
  try {
    if (reader.encrypted) {
      client = await db.connect();
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      transaction = true;
      if (!await currentGrantListActor(client, req)) {
        await client.query('ROLLBACK'); transaction = false;
        return res.status(403).json({ error: 'Grant access denied.' });
      }
    }
    const { grantee_id, include_expired } = req.query;

    const conditions = [];
    const params = [];

    if (!req.isSuper) {
      // Regular admins can only see their own grants
      params.push(req.user.id);
      conditions.push(`g.grantee_id = $${params.length}`);
    } else if (grantee_id) {
      params.push(grantee_id);
      conditions.push(`g.grantee_id = $${params.length}`);
    }

    if (!include_expired || include_expired === 'false') {
      conditions.push(`g.revoked_at IS NULL`);
      conditions.push(`g.expires_at > NOW()`);
    }

    const query = `
      SELECT
        g.id,
        g.permissions,
        g.expires_at,
        g.notes,
        g.created_at,
        g.revoked_at,
        g.region_id,
        r.name AS region_name,
        grantor.first_name || ' ' || grantor.last_name AS grantor_name,
        ${reader.projectJoined(GRANT_CONTACTS)},
        grantee.id AS grantee_id,
        grantee.first_name || ' ' || grantee.last_name AS grantee_name,
        grantee.role AS grantee_role
      FROM admin_permission_grants g
      JOIN ${reader.encrypted ? strictGrantOwner : 'users'} grantor ON grantor.id = g.grantor_id
      JOIN ${reader.encrypted ? strictGrantOwner : 'users'} grantee ON grantee.id = g.grantee_id
      LEFT JOIN admin_regions r ON r.id = g.region_id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY g.created_at DESC${reader.encrypted ? ', g.id DESC' : ''}
      LIMIT 200
    `;
    const { rows } = await (client || db).query(query, params);
    if (transaction) {
      await client.query('COMMIT'); transaction = false;
      // Recheck authority and the exact bounded roster and both owner
      // tuples after the snapshot, before authenticating either contact.
      // A concurrently erased/rotated owner or changed grant must never
      // disclose a stale email. Retained lifecycle masking applies again.
      if (!await currentGrantListActor(client, req)) return res.status(403).json({ error: 'Grant access denied.' });
      const current = await client.query(query, params);
      if (!isDeepStrictEqual(current.rows, rows)) return res.status(409).json({ error: 'Grant list changed. Try again.' });
      res.set('Cache-Control', 'private, no-store');
    }
    const grants = rows.map(row => reader.hydrateJoined(row, GRANT_CONTACTS));
    res.json({ grants });
  } catch (err) {
    if (transaction) { try { await client.query('ROLLBACK'); } catch (_) { /* release broken connection */ } transaction = false; }
    if (reader.encrypted) logger.error('Scoped grant contact read unavailable');
    else logger.error('listGrants error:', { err: err });
    res.status(500).json({ error: 'Failed to fetch grants.' });
  } finally { if (client) client.release(); }
};

// ── Create a grant (super-admin only) ────────────────────────────────────────

exports.createGrant = async (req, res) => {
  try {
    const grantorId = req.user.id;
    const { grantee_id, notes, region_id = null, template = null } = req.body;
    let { permissions, expires_at } = req.body;

    let roleTemplate = null;
    if (template != null && template !== '') {
      roleTemplate = Object.prototype.hasOwnProperty.call(ROLE_TEMPLATES, template)
        ? ROLE_TEMPLATES[template]
        : null;
      if (!roleTemplate) return res.status(400).json({ error: 'Unknown role template.' });
      if (!permissions?.length) permissions = roleTemplate.permissions;
      if (!expires_at) {
        expires_at = new Date(Date.now() + roleTemplate.defaultExpiryDays * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    if (!grantee_id)           return res.status(400).json({ error: 'grantee_id is required.' });
    if (!Array.isArray(permissions) || !permissions.length) return res.status(400).json({ error: 'At least one permission is required.' });
    if (!expires_at)           return res.status(400).json({ error: 'expires_at is required.' });

    // Validate permissions
    const invalid = permissions.filter(p => !VALID_PERMISSIONS.includes(p));
    if (invalid.length) {
      return res.status(400).json({
        error: `Unknown permission(s): ${invalid.join(', ')}. Valid: ${VALID_PERMISSIONS.join(', ')}`,
      });
    }

    // Validate expiry (must be in the future, max 1 year)
    const expiresAt = new Date(expires_at);
    const now = new Date();
    const oneYear = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    if (isNaN(expiresAt.getTime()) || expiresAt <= now) {
      return res.status(400).json({ error: 'expires_at must be a future date/time.' });
    }
    if (expiresAt > oneYear) {
      return res.status(400).json({ error: 'Grant duration cannot exceed 1 year.' });
    }

    // Verify grantee is an admin (not super_admin, not regular user)
    const { rows: granteeRows } = await db.query(
      `SELECT id, role, first_name, last_name${contactRead.encrypted ? '' : ', email'}
         FROM users
        WHERE id = $1 AND is_active = true AND deleted_at IS NULL`,
      [grantee_id]
    );
    if (!granteeRows.length) {
      return res.status(404).json({ error: 'Admin user not found.' });
    }
    if (granteeRows[0].role !== 'admin') {
      return res.status(400).json({ error: 'Grants can only be issued to regular admins.' });
    }

    // Optional region scoping
    let regionRow = null;
    if (region_id != null) {
      const { rows: rr } = await db.query(
        'SELECT id, name FROM admin_regions WHERE id = $1', [region_id]
      );
      if (!rr.length) return res.status(400).json({ error: 'region_id does not exist.' });
      regionRow = rr[0];
    }

    const { rows } = await db.query(`
      INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at, notes, region_id)
      VALUES ($1, $2, $3::jsonb, $4, $5, $6)
      RETURNING *
    `, [grantorId, grantee_id, JSON.stringify(permissions), expiresAt, notes || null, region_id]);

    // Audit log
    await logAdminAction({
      adminId: req.user.id,
      action: 'permission_grant_create',
      targetType: 'admin_permission_grant',
      targetId: grantee_id,
      description: `Granted [${permissions.join(', ')}]${roleTemplate ? ` (template ${template})` : ''} to ${contactRead.encrypted ? granteeRows[0].id : granteeRows[0].email}${regionRow ? ` for region "${regionRow.name}"` : ''} until ${expiresAt.toISOString()}`,
      after: { grant_id: rows[0].id, permissions, expires_at: expiresAt, region_id: region_id || null, template: roleTemplate ? template : null },
      req,
    });

    // G18-B8 (D-1957): tell the grantee, best-effort after the grant and
    // its audit row land; a notice failure never fails the grant.
    await require('../services/adminGrantNotifications').notifyGrantChange({
      event: 'created',
      granteeId: grantee_id,
      grantId: rows[0].id,
      permissions,
      expiresAt,
      actorId: req.user.id,
    });

    res.status(201).json({ grant: rows[0] });
  } catch (err) {
    logger.error('createGrant error:', { err: err });
    res.status(500).json({ error: 'Failed to create grant.' });
  }
};

// ── Revoke a grant (super-admin only) ────────────────────────────────────────

exports.revokeGrant = async (req, res) => {
  try {
    const { id } = req.params;

    const { rows: existing } = await db.query(
      `SELECT g.*${contactRead.encrypted ? '' : ', u.email AS grantee_email'}
       FROM admin_permission_grants g
       JOIN users u ON u.id = g.grantee_id
       WHERE g.id = $1`,
      [id]
    );
    if (!existing.length) return res.status(404).json({ error: 'Grant not found.' });
    if (existing[0].revoked_at) return res.status(400).json({ error: 'Grant already revoked.' });

    await db.query(
      `UPDATE admin_permission_grants
       SET revoked_at = NOW(), revoked_by = $2
       WHERE id = $1`,
      [id, req.user.id]
    );

    await logAdminAction({
      adminId: req.user.id,
      action: 'permission_grant_revoke',
      targetType: 'admin_permission_grant',
      targetId: existing[0].grantee_id,
      description: `Revoked grant #${id} from ${contactRead.encrypted ? existing[0].grantee_id : existing[0].grantee_email}`,
      before: { permissions: existing[0].permissions, expires_at: existing[0].expires_at },
      req,
    });

    // G18-B8 (D-1957): tell the grantee, best-effort after the revoke and
    // its audit row land; a notice failure never fails the revoke.
    await require('../services/adminGrantNotifications').notifyGrantChange({
      event: 'revoked',
      granteeId: existing[0].grantee_id,
      grantId: existing[0].id,
      permissions: existing[0].permissions,
      expiresAt: existing[0].expires_at,
      actorId: req.user.id,
    });

    res.json({ message: 'Grant revoked.' });
  } catch (err) {
    logger.error('revokeGrant error:', { err: err });
    res.status(500).json({ error: 'Failed to revoke grant.' });
  }
};

// ── Get permission scopes catalogue ──────────────────────────────────────────

exports.getScopes = (req, res) => {
  const scopes = Object.entries(PERMISSION_SCOPES).map(([key, description]) => ({
    key,
    description,
  }));
  const templates = Object.entries(ROLE_TEMPLATES).map(([key, tpl]) => ({
    key,
    permissions: tpl.permissions,
    defaultExpiryDays: tpl.defaultExpiryDays,
  }));
  res.json({ scopes, templates });
};
