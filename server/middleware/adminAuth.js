const { adminAuthContactRead: contactRead } = require('../security/userContactRead');
const { verifyToken } = require('../services/authService');
const crypto          = require('crypto');
const db              = require('../db');
const logger          = require('../utils/logger');
const tokenRevocationService = require('../services/tokenRevocationService');
const { isAccessTokenPayload } = require('../utils/accessToken');
const { isPracticeMode } = require('../practice/runtime');

// Strict admin identity cannot inherit the optional/global identity or a prior
// impersonation context. CSRF-only identity remains separate.
function clearAdminIdentity(req) {
  if (!contactRead.encrypted) return;
  delete req.user;
  delete req.isImpersonated;
  delete req.impersonatedBy;
  delete req.impersonationJti;
  req.isSuper = false;
  req.isAdmin = false;
  req.isSuperAdmin = false;
}

function rejectStrictAdminCredential(decoded, res) {
  if (!contactRead.encrypted) return false;
  // Impersonation only authorizes an eligible non-admin target. A target
  // promoted after issuance must never gain platform-admin authority. Even
  // a genuinely consumed/unended exchange does not make it an admin login.
  // Practice personas have no platform-admin identity.
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (typeof decoded.id !== 'string' || !uuid.test(decoded.id) ||
      (decoded.impersonation !== undefined && decoded.impersonation !== false) ||
      (decoded.isImpersonated !== undefined && decoded.isImpersonated !== false) ||
      decoded.impersonated_by != null || decoded.practice_world_id != null ||
      decoded.practice_persona != null || isPracticeMode()) {
    res.status(401).json({ error: 'Invalid or expired token.' });
    return true;
  }
  return false;
}

// A restricted ordinary user may later be promoted by the existing
// account-request service. Active/TOTP alone must not turn that retained
// restriction (or erasure state) into platform-admin authority. Align the
// scoped actor read with self-profile/Didit current eligibility. Legacy
// OFF behavior and existing timed-suspension semantics remain unchanged.
const STRICT_ADMIN_ACTOR_ELIGIBILITY = ` AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
       AND is_restricted IS NOT TRUE
       AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until <= NOW()))`;

function strictSubjectMatches(rows, decoded) {
  return !contactRead.encrypted || (rows.length === 1 && rows[0].id === decoded.id && rows[0].is_active === true);
}

function hydrateAdminIdentity(rows, decoded) {
  return contactRead.encrypted
    ? contactRead.hydrate(rows[0], ['email'], { rowId: decoded.id })
    : contactRead.hydrate(rows[0], ['email']);
}

function rejectWrongTokenType(decoded, res) {
  if (decoded?.isMfaToken) {
    res.status(401).json({ error: 'MFA token cannot be used for admin access.' });
    return true;
  }
  if (decoded?.type === 'refresh') {
    res.status(401).json({ error: 'Refresh token cannot be used for admin access.' });
    return true;
  }
  // Security review F-16: allow-list. Only a real access token (typ
  // 'access' with a session id, or a minted impersonation token) may reach
  // an admin route; passkey-challenge, internal-access and any future
  // token kind signed with the same secret are refused.
  if (!isAccessTokenPayload(decoded)) {
    res.status(401).json({ error: 'Invalid or expired token.' });
    return true;
  }
  return false;
}

async function rejectRevokedToken(token, decoded, res) {
  const tokenId = crypto.createHash('sha256').update(token).digest('hex');
  const isRevoked = await tokenRevocationService.isRevoked(tokenId, decoded.id, decoded.iat);
  if (isRevoked) {
    res.status(401).json({ error: 'Token has been revoked.' });
    return true;
  }
  return false;
}

function rejectAdminWithout2FA(user, res) {
  if (['admin', 'super_admin'].includes(user.role) && !user.totp_enabled) {
    res.status(403).json({
      error: 'Two-factor authentication is required for admin accounts.',
      code: 'admin_2fa_required',
      redirect: '/admin/2fa-setup',
    });
    return true;
  }
  return false;
}

// Resolve the access token for admin routes. Prefer an explicit Bearer
// token (API clients, impersonation sessions) and fall back to the
// httpOnly oxsteed_access session cookie that the web admin SPA uses
// since raw tokens were removed from web login responses (P1-114).
// Without the cookie fallback every admin API call from the browser 401s.
function getRequestToken(req) {
  const header = req.headers.authorization;
  if (contactRead.encrypted) {
    // A deliberately presented malformed/ambiguous Authorization field
    // must not select a different user's ambient cookie. Node exposes
    // duplicate raw fields even when its parsed headers discard duplicates.
    const raw = Array.isArray(req.rawHeaders) ? req.rawHeaders : [];
    let explicitFields = 0;
    for (let i = 0; i < raw.length; i += 2) {
      if (String(raw[i]).toLowerCase() === 'authorization') explicitFields++;
    }
    if (explicitFields > 1) return null;
    if (header !== undefined || explicitFields) {
      if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
      const bearer = header.slice('Bearer '.length);
      if (!bearer || /\s/.test(bearer)) return null;
      return bearer;
    }
  }
  if (header?.startsWith('Bearer ')) {
    const bearer = header.split(' ')[1];
    if (bearer) return bearer;
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const match = cookieHeader.match(/(?:^|;\s*)oxsteed_access=([^;]+)/);
    if (match) {
      try { return decodeURIComponent(match[1]); } catch { return match[1]; }
    }
  }
  return null;
}

// ── Core admin authentication ─────────────────────────────────────────────────

exports.requireAdmin = async (req, res, next) => {
  clearAdminIdentity(req);
  try {
    const token = getRequestToken(req);
    if (!token) return res.status(401).json({ error: 'Unauthorized.' });

    const decoded = verifyToken(token);
    if (rejectWrongTokenType(decoded, res)) return;
    if (rejectStrictAdminCredential(decoded, res)) return;
    if (await rejectRevokedToken(token, decoded, res)) return;

    // ADM-040: flag impersonation sessions on the admin auth path too. The
    // user authenticate middleware sets req.isImpersonated, but admin routes
    // behind requireAdmin never saw the flag, so rejectImpersonated mounted
    // on admin money routes was a no-op. (Impersonation tokens carry the
    // target user's id and fail the admin-role check below, but the flag
    // keeps every downstream money guard consistent.)
    if (decoded && (decoded.impersonation || decoded.impersonated_by || decoded.isImpersonated)) {
      req.isImpersonated = true;
      req.impersonatedBy = decoded.impersonated_by || null;
    }

    const { rows } = await db.query(
      `SELECT id, role, is_active, first_name, last_name, ${contactRead.project(['email'])}, COALESCE(totp_enabled, FALSE) AS totp_enabled
       FROM users WHERE id = $1 AND deleted_at IS NULL${contactRead.encrypted ? STRICT_ADMIN_ACTOR_ELIGIBILITY : ''}`,
      [decoded.id]
    );

    if (!strictSubjectMatches(rows, decoded) || !rows.length || !rows[0].is_active) {
      return res.status(401).json({ error: 'Account not found or inactive.' });
    }

    // The strict path does not decrypt a non-admin's contact to reject access.
    if (contactRead.encrypted && !['admin', 'super_admin'].includes(rows[0].role)) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    if (contactRead.encrypted && rejectAdminWithout2FA(rows[0], res)) return;
    const user = hydrateAdminIdentity(rows, decoded);

    if (!['admin', 'super_admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    if (!contactRead.encrypted && rejectAdminWithout2FA(user, res)) return;

    req.user    = user;
    req.isSuper = user.role === 'super_admin';
    if (contactRead.encrypted) { req.isAdmin = true; req.isSuperAdmin = req.isSuper; }
    next();
  } catch (err) {
    if (err?.code === 'token_revocation_unavailable') {
      return res.status(503).json({
        error: 'Authentication temporarily unavailable.',
        code: 'token_revocation_unavailable',
        retryable: true,
      });
    }
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
};

exports.requireSuperAdmin = async (req, res, next) => {
  clearAdminIdentity(req);
  try {
    const token = getRequestToken(req);
    if (!token) return res.status(401).json({ error: 'Unauthorized.' });

    const decoded = verifyToken(token);
    if (rejectWrongTokenType(decoded, res)) return;
    if (rejectStrictAdminCredential(decoded, res)) return;
    if (await rejectRevokedToken(token, decoded, res)) return;

    // ADM-040: same impersonation flag as requireAdmin, so money guards
    // behind requireSuperAdmin see a consistent req.isImpersonated.
    if (decoded && (decoded.impersonation || decoded.impersonated_by || decoded.isImpersonated)) {
      req.isImpersonated = true;
      req.impersonatedBy = decoded.impersonated_by || null;
    }

    const { rows } = await db.query(
      `SELECT id, role, is_active, first_name, last_name, ${contactRead.project(['email'])}, COALESCE(totp_enabled, FALSE) AS totp_enabled
       FROM users WHERE id = $1 AND deleted_at IS NULL${contactRead.encrypted ? STRICT_ADMIN_ACTOR_ELIGIBILITY : ''}`,
      [decoded.id]
    );

    if (!strictSubjectMatches(rows, decoded) || !rows.length || rows[0].role !== 'super_admin' || !rows[0].is_active) {
      return res.status(403).json({ error: 'Super Admin access required.' });
    }
    if (rejectAdminWithout2FA(rows[0], res)) return;

    req.user    = hydrateAdminIdentity(rows, decoded);
    req.isSuper = true;
    if (contactRead.encrypted) { req.isAdmin = true; req.isSuperAdmin = true; }
    next();
  } catch (err) {
    if (err?.code === 'token_revocation_unavailable') {
      return res.status(503).json({
        error: 'Authentication temporarily unavailable.',
        code: 'token_revocation_unavailable',
        retryable: true,
      });
    }
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
};

// ── Permission-grant middleware factory ───────────────────────────────────────
// Usage:  router.get('/route', requireAdmin, requirePermission('view_financials'), ctrl)
//
// Super-admins pass unconditionally.
// Regular admins must have an active (non-expired, non-revoked) grant that
// includes the requested permission scope.

const GRANT_LOOKUP_SQL = `
      SELECT id, region_id, 'direct' AS grant_source
        FROM admin_permission_grants
       WHERE grantee_id = $1
         AND permissions ? $2
         AND expires_at  > NOW()
         AND revoked_at IS NULL
      UNION ALL
      SELECT d.id, NULL AS region_id, 'delegated' AS grant_source
        FROM delegation_grants d
        JOIN users grantor ON grantor.id = d.grantor_admin_id
        LEFT JOIN admin_permission_grants grantor_grant
          ON grantor_grant.grantee_id = d.grantor_admin_id
         AND grantor_grant.permissions ? $2
         AND grantor_grant.expires_at > NOW()
         AND grantor_grant.revoked_at IS NULL
         AND grantor_grant.region_id IS NULL
       WHERE d.grantee_admin_id = $1
         AND d.scopes @> ARRAY[$2]::text[]
         AND d.status = 'active'
         AND d.expires_at > NOW()
         AND grantor.is_active = TRUE
         AND grantor.deleted_at IS NULL
         AND grantor.role IN ('admin', 'super_admin')
         AND (grantor.role = 'super_admin' OR grantor_grant.id IS NOT NULL)
      ORDER BY region_id NULLS FIRST
      LIMIT 1
    `;

async function lookupGrants(userId, permission, dbClient = db) {
  const { rows } = await dbClient.query(GRANT_LOOKUP_SQL, [userId, permission]);
  return rows;
}
// Exported for connectorAuth.requireConnectorGrant, which must mirror these
// exact semantics (audit fix, finding 30): direct grants PLUS delegation
// grants with grantor-authority verification.
exports.lookupGrants = lookupGrants;

/**
 * Shared predicate behind requirePermission: true when the admin holds an
 * active, non-revoked, non-expired global (region-free) grant containing the
 * permission. Super-admins bypass via the caller (mirrors requirePermission).
 * Exported so controllers that must apply the same staff gate inside a
 * non-admin route can reuse the exact grant semantics instead of duplicating
 * the query.
 */
async function hasGlobalGrant(userId, permission) {
  const rows = await lookupGrants(userId, permission);
  return rows.some((row) => row.region_id == null);
}
exports.hasGlobalGrant = hasGlobalGrant;

/**
 * Shared predicate behind requireAdmin's MFA requirement: true when the
 * admin account has TOTP enabled. Exported for the same reuse as
 * hasGlobalGrant.
 */
async function adminTotpEnabled(userId) {
  const { rows } = await db.query(
    'SELECT COALESCE(totp_enabled, FALSE) AS totp_enabled FROM users WHERE id = $1 AND deleted_at IS NULL',
    [userId]
  );
  return rows.length > 0 && rows[0].totp_enabled === true;
}
exports.adminTotpEnabled = adminTotpEnabled;

/**
 * ADM-006 / ADM-037: TOTP hard-block for admin-role sessions on routes that
 * sit behind plain `authenticate` (+ requireRole) instead of requireAdmin.
 *
 * requireAdmin/requireSuperAdmin enforce the TOTP mandate themselves, but
 * `authenticate` does not populate totp_enabled on req.user, so surfaces
 * like /api/admin/logistics, PUT /api/config/pricing, and the HomeDepot
 * product sync let a TOTP-less admin session straight through. This
 * middleware re-reads the live totp_enabled flag and 403s admin-role
 * callers without TOTP (same code/redirect contract as requireAdmin).
 * Non-admin roles (e.g. internal logistics workspace operators) pass
 * through untouched.
 *
 * Usage: router.use(authenticate, requireAdminTotp, ...) or mount
 * router-level after authenticate.
 */
exports.requireAdminTotp = async (req, res, next) => {
  try {
    const role = req.user?.role;
    if (role !== 'admin' && role !== 'super_admin') return next();
    if (await adminTotpEnabled(req.user.id)) return next();
    return res.status(403).json({
      error: 'Two-factor authentication is required for admin accounts.',
      code: 'admin_2fa_required',
      redirect: '/admin/2fa-setup',
    });
  } catch (err) {
    logger.error('Admin TOTP enforcement check failed', {
      adminId: req.user?.id,
      error: err.message,
    });
    return res.status(503).json({
      error: 'Authentication temporarily unavailable.',
      code: 'totp_check_unavailable',
      retryable: true,
    });
  }
};

function permissionMiddleware(permission, { globalOnly = true } = {}) {
  return async (req, res, next) => {
  // requireAdmin must run before this - req.user and req.isSuper are already set.
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  // Super-admins always pass
  if (req.isSuper) return next();

  try {
    const rows = await lookupGrants(req.user.id, permission);

    const grant = rows.find((row) => !globalOnly || row.region_id == null);
    if (grant) {
      req.grantedPermission = permission; // useful for downstream controllers
      req.delegatedPermission = grant.grant_source === 'delegated';
      return next();
    }

    if (rows.length && globalOnly) {
      return res.status(403).json({
        error: `Permission '${permission}' is limited to a region and cannot authorize this global action.`,
        code: 'global_permission_required',
        required: permission,
      });
    }

    return res.status(403).json({
      error: `Permission '${permission}' required. Contact a super-admin to request access.`,
    });
  } catch (err) {
    logger.error('Permission check failed', { adminId: req.user?.id, permission, error: err.message });
    return res.status(500).json({ error: 'Permission check failed.' });
  }
  };
}

// All current delegated admin endpoints operate on platform-wide data. A
// regional grant must not accidentally authorize one of them.
exports.requirePermission = (permission) => permissionMiddleware(permission, { globalOnly: true });

/**
 * Opt-in middleware for a future endpoint that resolves and verifies the
 * target record's region before allowing a regional grant.
 */
exports.requireRegionalPermission = (permission) => permissionMiddleware(permission, { globalOnly: false });

/**
 * Require an unscoped grant for an endpoint whose data or mutation is global.
 * Region-scoped grants must be paired with an explicit record-region check;
 * silently treating them as platform-wide access would bypass that boundary.
 */
exports.requireGlobalPermission = (permission) => permissionMiddleware(permission, { globalOnly: true });

/** Super-admin bypasses; otherwise same grant check as requirePermission. */
exports.requireSuperAdminOrPermission = (permission) => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  if (req.isSuper) return next();
  return exports.requirePermission(permission)(req, res, next);
};

// Route scope guard (scope report Area 4): platform-admin gates grant the
// global admin scope, so tenant-id routes behind them are scoped by role.
for (const name of ['requireAdmin', 'requireSuperAdmin']) {
  Object.defineProperty(exports[name], 'scopeGate', {
    value: Object.freeze({ kind: 'platform-admin', detail: name }),
    enumerable: false,
  });
}
