// server/controllers/vortexController.js
// Vortex token system: helpers generate single-use 64-char tokens so
// representatives can self-onboard to a business without email invite.

const { userContactRead } = require('../security/userContactRead');
const REDEEMER_CONTACT = [{alias:'u',prefix:'redeemer',fields:{email:'canonical_email'},deleted:'null'}];
const memberWage = require('../security/businessMemberWage');
const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');
const pool   = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');

// P1-b: token failures return the same generic 404 as access codes — never
// leak whether a token exists, is expired, was used, or was revoked.
const TOKEN_UNAVAILABLE = 'This token is not valid or is no longer available.';

// ── ownership guard ───────────────────────────────────────────────────────────
async function ownedBusiness(userId, bizId) {
  const { rows } = await pool.query(
    'SELECT id, business_name, user_id FROM businesses WHERE id = $1 AND user_id = $2 AND is_active = TRUE',
    [bizId, userId]
  );
  return rows[0] || null;
}

// ── ownership OR manager guard ───────────────────────────────────────────────
// Returns the business row; b.user_id is always the real business owner.
async function ownedOrManagedBusiness(userId, bizId) {
  const owned = await ownedBusiness(userId, bizId);
  if (owned) return owned;
  const { rows } = await pool.query(
    `SELECT b.id, b.business_name, b.user_id FROM businesses b
     JOIN business_members bm ON bm.business_id = b.id
     WHERE b.id = $1 AND b.is_active = TRUE
       AND bm.member_id = $2 AND bm.role = 'manager' AND bm.status = 'active'`,
    [bizId, userId]
  );
  return rows[0] || null;
}

// ── POST /api/businesses/:id/vortex-tokens ────────────────────────────────────
// Owner or manager generates a new single-use Vortex token.
// Privilege restriction: only the real business owner may issue manager-role
// tokens. A manager is silently capped to 'representative' regardless of the
// role value they supply - preventing privilege self-replication.
async function generateToken(req, res) {
  try {
    const biz = await ownedOrManagedBusiness(req.user.id, req.params.id);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const isOwner = biz.user_id === req.user.id;

    const { role: requestedRole = 'representative', expires_in = '7d' } = req.body;

    if (!['manager', 'representative'].includes(requestedRole)) {
      return res.status(400).json({ error: 'Role must be manager or representative' });
    }

    // Managers may only issue representative-level tokens.
    // If a manager passes role:'manager', cap it to 'representative'.
    const role = (!isOwner && requestedRole === 'manager') ? 'representative' : requestedRole;

    const EXPIRY_MAP = { '24h': 24, '7d': 168, '30d': 720, '60d': 1440 };
    const hours = EXPIRY_MAP[expires_in];
    if (!hours) {
      return res.status(400).json({ error: 'expires_in must be 24h, 7d, 30d, or 60d' });
    }
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);

    const { token, stored: storedToken } = issueBearerToken(); // shown once, hash stored (D-2640)

    // owner_id      = real business owner (biz.user_id) - for redemption guard & notifications
    // created_by_id = actual requester (may be a manager) - for listTokens visibility
    const { rows: [record] } = await pool.query(
      `INSERT INTO business_invite_tokens
         (business_id, owner_id, created_by_id, token, role, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, role, expires_at, created_at, created_by_id`,
      [biz.id, biz.user_id, req.user.id, storedToken, role, expiresAt]
    );

    return res.status(201).json({ token: { ...record, token } });
  } catch (err) {
    logger.error('generateToken error', { err: err.message });
    return res.status(500).json({ error: 'Failed to generate token' });
  }
}

// ── GET /api/businesses/:id/vortex-tokens ─────────────────────────────────────
// Owner or manager lists tokens for a business.
//
// Secret visibility rules (D-2640): only the hash is stored, so the
// secret is NEVER returned here (NULL) in any state. The full token
// string is shown exactly once, at creation time (generateToken).
//
// The redeemer's email is masked (first char + '@' + domain) to limit PII
// exposure in the list view.
async function listTokens(req, res) {
  try {
    const biz = await ownedOrManagedBusiness(req.user.id, req.params.id);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const { rows } = await pool.query(
      `SELECT
         t.id,
         NULL AS token,
         t.role,
         t.expires_at,
         t.used_at,
         t.is_revoked,
         t.created_at,
         t.created_by_id,
         creator.first_name AS created_by_first,
         creator.last_name  AS created_by_last,
         u.first_name AS used_by_first,
         u.last_name  AS used_by_last,
         ${userContactRead.encrypted ? userContactRead.projectJoined(REDEEMER_CONTACT) : `CASE
           WHEN u.email IS NULL THEN NULL
           ELSE LEFT(u.email, 1) || '@' || SPLIT_PART(u.email, '@', 2)
         END AS used_by_email`},
         CASE
           WHEN t.is_revoked         THEN 'revoked'
           WHEN t.used_at IS NOT NULL THEN 'used'
           WHEN t.expires_at < NOW()  THEN 'expired'
           ELSE                            'active'
         END AS status
       FROM business_invite_tokens t
       LEFT JOIN users u       ON u.id = t.used_by_id
       LEFT JOIN users creator ON creator.id = t.created_by_id
       WHERE t.business_id = $1
       ORDER BY t.created_at DESC`,
      [biz.id]
    );

    return res.json({ tokens: rows.map(row => {
      if (!userContactRead.encrypted) return row;
      const {canonical_email: email, ...safe} = userContactRead.hydrateJoined(row, REDEEMER_CONTACT);
      return {...safe, used_by_email: email ? Array.from(email)[0] + '@' + (email.split('@')[1] || '') : null};
    }) });
  } catch (err) {
    logger.error('listTokens error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load tokens' });
  }
}

// ── DELETE /api/businesses/:id/vortex-tokens/:tokenId ─────────────────────────
// Owner or manager revokes a token before it has been used.
//
// Authorization rules (mirror listTokens visibility):
//   • Owner   → may revoke any active token for the business
//   • Manager → may only revoke tokens they personally created
//               (created_by_id = req.user.id)
//
// A manager cannot revoke a token whose secret they cannot see - keeping
// revoke permissions consistent with listTokens visibility.
async function revokeToken(req, res) {
  try {
    const biz = await ownedOrManagedBusiness(req.user.id, req.params.id);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const isOwner = biz.user_id === req.user.id;

    // Owners may revoke any token for the business.
    // Managers may only revoke tokens they created themselves.
    const { rowCount } = await pool.query(
      `UPDATE business_invite_tokens
       SET is_revoked = TRUE
       WHERE id          = $1
         AND business_id = $2
         AND used_at IS NULL
         AND is_revoked  = FALSE
         AND ($3 OR created_by_id = $4)`,
      [req.params.tokenId, biz.id, isOwner, req.user.id]
    );

    if (!rowCount) return res.status(404).json({ error: 'Token not found or already used/revoked' });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('revokeToken error', { err: err.message });
    return res.status(500).json({ error: 'Failed to revoke token' });
  }
}

// ── POST /api/businesses/vortex/redeem ────────────────────────────────────────
// Any authenticated user enters a 64-char token to join a business as a rep.
// Token is single-use: marked used_at + used_by_id immediately on success.
//
// Everything below runs inside one transaction: the token row is locked FIRST
// (SELECT ... FOR UPDATE) so all validation, the already-member check, the
// token burn, and the membership insert are atomic. Two concurrent
// redemptions (same token or two different tokens by the same user) cannot
// both succeed, and a failed membership insert never burns the token.
async function redeemToken(req, res) {
  const client = await pool.connect();
  try {
    const { token } = req.body;
    if (!token || token.length !== 64) {
      return res.status(400).json({ error: 'Invalid token format - must be exactly 64 characters' });
    }

    // ── Begin atomic transaction ──────────────────────────────────────────────
    await client.query('BEGIN');

    // 1. Lock the token row FIRST. A concurrent redemption of the same token
    //    blocks here, then sees used_at NOT NULL and fails below.
    const { rows: [record] } = await client.query(
      `SELECT t.id, t.business_id, t.owner_id, t.role, t.expires_at,
              b.business_name, b.is_active
       FROM business_invite_tokens t
       JOIN businesses b ON b.id = t.business_id
       WHERE t.token       = ANY($1::text[])
         AND t.used_at    IS NULL
         AND t.is_revoked  = FALSE
       LIMIT 1
       FOR UPDATE`,
      [bearerTokenCandidates(token.trim())]
    );

    if (!record) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: TOKEN_UNAVAILABLE, code: 'token_unavailable' });
    }

    if (new Date(record.expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: TOKEN_UNAVAILABLE, code: 'token_unavailable' });
    }

    if (!record.is_active) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: TOKEN_UNAVAILABLE, code: 'token_unavailable' });
    }

    if (record.owner_id === req.user.id) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'You cannot redeem your own token' });
    }

    // 2. Membership check INSIDE the transaction, locking the existing active
    //    membership row when one exists. Two concurrent redemptions of
    //    DIFFERENT tokens by the same user serialize here instead of
    //    double-inserting.
    const { rows: [lockedMember] } = await client.query(
      `SELECT id FROM business_members
       WHERE business_id = $1 AND member_id = $2 AND status = 'active'
       LIMIT 1
       FOR UPDATE`,
      [record.business_id, req.user.id]
    );
    if (lockedMember) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `You are already an active member of "${record.business_name}"` });
    }

    // 3. Mark the token consumed (prevents concurrent redemption)
    const { rowCount } = await client.query(
      `UPDATE business_invite_tokens
       SET used_at = NOW(), used_by_id = $1
       WHERE id = $2 AND used_at IS NULL AND is_revoked = FALSE`,
      [req.user.id, record.id]
    );

    if (!rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Token was just used by someone else' });
    }

    // 4. DELETE stale pending invite BEFORE inserting the active membership.
    //    If a pending row exists for the same (business_id, invite_email) unique
    //    constraint, the INSERT below would silently do nothing (ON CONFLICT DO
    //    NOTHING), and a subsequent DELETE would remove the only row - leaving
    //    the user with no membership while the token is already consumed.
    if (req.user.email) {
      await client.query(
        `DELETE FROM business_members
         WHERE business_id = $1
           AND LOWER(invite_email) = LOWER($2)
           AND status = 'pending'`,
        [record.business_id, req.user.email]
      );
    }

    // 5. Insert the active membership - pending row is already gone so the
    //    unique constraint will not block this insert. Capture the result: if
    //    a racing redemption slipped past the lock check, ON CONFLICT yields
    //    rowCount 0 - roll back so the token is NOT burned for a membership
    //    that was never created.
    memberWage.mode.preflight();
    const insertRes = await client.query(
      `INSERT INTO business_members
         (business_id, owner_id, member_id, role, invite_email, status, accepted_at)
       VALUES ($1, $2, $3, $4, $5, 'active', NOW())
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [record.business_id, record.owner_id, req.user.id, record.role, req.user.email || '']
    );

    if (insertRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A membership already exists - the token was not consumed' });
    }

    if(memberWage.mode.dualWrite)await memberWage.writeActual(client,insertRes.rows[0].id,record.business_id);
    // 6. Notify the business owner — captured for post-COMMIT
    // sendNotification. (The old direct INSERT sat inside this
    // transaction, bypassed every preference, and a failure here used to
    // roll back the whole redemption, S-01.)
    const pendingNotification = {
      userId: record.owner_id,
      type: 'vortex_redeemed',
      title: `${req.user.first_name || 'Someone'} joined "${record.business_name}"`,
      body: `${req.user.first_name || 'A new member'} ${req.user.last_name || ''} has joined "${record.business_name}" as a ${record.role} via Vortex.`,
      data: {
        business_id: record.business_id,
        business_name: record.business_name,
        member_id: req.user.id,
        role: record.role,
      },
      idempotencyKey: `vortex-redeemed:${record.business_id}:${req.user.id}:${insertRes.rows[0]?.id || 'membership'}`,
    };

    // Member roles (manager/representative) are not schema enum values;
    // the grant itself is a business role addition.
    await require('../growth/emit').emitDomainEvent(client, 'account.role_added', { role: 'business' }, { userId: req.user.id, req });

    await client.query('COMMIT');
    // ── End transaction ───────────────────────────────────────────────────────
    try {
      await sendNotification(pendingNotification);
    } catch (notifyErr) {
      logger.warn('Vortex redemption notification failed (non-critical)', { error: notifyErr.message });
    }

    return res.json({
      ok: true,
      business_id: record.business_id,
      business_name: record.business_name,
      role: record.role,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('redeemToken error', { err: err.message });
    return res.status(500).json({ error: 'Failed to redeem token' });
  } finally {
    client.release();
  }
}

module.exports = { generateToken, listTokens, revokeToken, redeemToken };
