'use strict';

/**
 * Group 14 Slice 5d (716-720, D-430/D-431): audit-request intake workflow.
 *
 * Self-contained router factory, mounted by the coordinator as e.g.
 *   app.use('/api/audit-requests', require('./routes/auditRequests')());
 *
 * request -> approved evidence -> time-limited share -> follow-up -> receipt.
 *
 * Group 14 Slice 5i (741-745, D-784..D-788) coordinates the review on
 * top of that workflow: accountant invitation (a hashed one-time code;
 * accepting with the invited account mints the 718 share grant),
 * audit scope review (the auditor's explicit acknowledgment),
 * record correction request (auditor asks, owner/admin resolves),
 * internal annotation thread (owner/admin only — auditors get 403),
 * review completion notice (closing notifies the requester and every
 * auditor holding an active grant, after the close commits).
 *
 * Group 14 is READ-ONLY (D-408): nothing here moves money. These endpoints
 * only insert/read coordination rows; they never mutate amounts, journals,
 * holds, transactions, or statement documents.
 *
 * Scope fails closed (fail_closed_money_and_scope skill):
 * - A requester sees only their own requests; an admin sees all; an auditor
 *   sees only a request where they hold an active (unexpired, unrevoked)
 *   grant. A stranger gets 404 on detail and an empty list, never a
 *   distinguishable error — request existence cannot be probed.
 * - Evidence must belong to the requester (credit_statement_documents
 *   customer_id = the request's requested_by); an auditor never sees
 *   proposed/rejected evidence, only approved evidence under an active
 *   grant, and mints a fresh signed link per approved document through
 *   the same signed-link primitive as the archive (TTL 60..3600s).
 * - A receipt is recorded only by the reviewing auditor holding an active
 *   grant — the owner/admin cannot receipt on the reviewer's behalf.
 * - Every permission is checked server-side on every call; the grant is
 *   re-read fresh on every call so expiry or revocation closes access
 *   immediately.
 */

const { userContactRead } = require('../security/userContactRead');
const AUDITOR_CONTACT = [{alias:'u',prefix:'audit_share',fields:{email:'auditor_email'},deleted:'null'}];
function hydrateShare(row) {
  const safe=userContactRead.hydrateJoined(row,AUDITOR_CONTACT);
  return userContactRead.encrypted ? {...safe,auditor_name:safe.auditor_name || safe.auditor_email} : safe;
}
const express = require('express');
const crypto = require('crypto');

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { creditMutationLimiter, strictLimiter } = require('../middleware/rateLimiter');
const { createSignedUrl } = require('../services/statementArtifactService');
const defaultStorage = require('../utils/statementStorage');
const { notifySupportStaff } = require('../services/supportNotificationService');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { withTransaction } = require('../utils/transaction');
const { notifyAuditReviewCompleted, notifyAuditShareGranted, notifyAuditMessageReceived, notifyAuditReceiptRecorded } = require('../services/auditReviewNotifications');
// G14-A5 (D-845): the audit router reuses the archive's own standing
// rules instead of inventing a second scope model — settlement standing
// from the investigation router, restaurant-credit standing from the
// archive router.
const { assertSettlementStanding } = require('./statementInvestigation');
const { assertRestaurantAccountStanding } = require('./statementArchive');

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUDIT_TYPES = new Set(['financial', 'compliance', 'tax', 'operational', 'other']);
const REQUEST_STATUSES = new Set(['open', 'in_review', 'closed']);
// D-431: grant TTL bounds. Default 7 days; at least 1 hour (a grant shorter
// than the signed-link window would be useless) and at most 30 days (the
// house file-expiry default, same shape as D-429).
const GRANT_TTL_DEFAULT_SECONDS = 7 * 24 * 60 * 60;
const GRANT_TTL_MIN_SECONDS = 60 * 60;
const GRANT_TTL_MAX_SECONDS = 30 * 24 * 60 * 60;
const MESSAGE_MAX_LENGTH = 5000;
const NOTE_MAX_LENGTH = 1000;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 20;

// ── 741: accountant invitation ──────────────────────────────────────
// Same HMAC shape as investor invitations: the one-time code is never
// stored, only its hash; verification compares in constant time. A code
// is 8 digits; 5 wrong attempts lock the invitation for 1 hour.
const INVITE_SECRET = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET
  || (process.env.NODE_ENV === 'production' ? null : 'development-only-audit-accountant-invitation-secret');
const INVITE_MAX_ATTEMPTS = 5;

function hashInviteCode(value) {
  if (!INVITE_SECRET) { const e = new Error('Accountant invitations are not configured'); e.statusCode = 503; e.code = 'audit_invite_misconfigured'; throw e; }
  return crypto.createHmac('sha256', INVITE_SECRET)
    .update(`audit-accountant-invite:${String(value)}`).digest('hex');
}

function inviteCode() { return crypto.randomInt(10000000, 100000000).toString(); }

function safeBaseUrl() {
  return String(process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://oxsteed.com').replace(/\/$/, '');
}

function invitationView(row) {
  const now = Date.now();
  const status = row.revoked_at ? 'revoked'
    : row.accepted_by ? 'accepted'
    : new Date(row.expires_at).getTime() <= now ? 'expired' : 'pending';
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    email: row.email,
    status,
    invitedBy: row.invited_by,
    expiresAt: row.expires_at,
    acceptedBy: row.accepted_by,
    acceptedAt: row.accepted_at,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    createdAt: row.created_at,
  };
}

function invitationInvalid() {
  return new AppError('The invitation could not be verified.', 400, 'audit_invitation_invalid');
}

async function bumpInviteAttempts(db, row) {
  // Atomic, lock-aware bump (D-2427): concurrent guesses cannot
  // overwrite each other or extend an active lock. No bump while locked
  // returns the threshold so the caller answers rate-limited.
  const { rows } = await db.query(
    `UPDATE audit_request_invitations SET
       invite_attempts = COALESCE(invite_attempts, 0) + 1,
       locked_until = CASE
         WHEN COALESCE(invite_attempts, 0) + 1 >= $2::int THEN NOW() + interval '1 hour'
         ELSE locked_until END
     WHERE id = $1
       AND (locked_until IS NULL OR locked_until <= NOW())
     RETURNING invite_attempts`,
    [row.id, INVITE_MAX_ATTEMPTS],
  );
  return rows.length ? rows[0].invite_attempts : INVITE_MAX_ATTEMPTS;
}

function inviteAttemptError(row) {
  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
    const err = new AppError('Too many attempts. Try again later.', 429, 'audit_invitation_rate_limited');
    return err;
  }
  if (Number(row.invite_attempts || 0) >= INVITE_MAX_ATTEMPTS) {
    return new AppError('Too many attempts. Try again later.', 429, 'audit_invitation_rate_limited');
  }
  return null;
}

function isAdminRole(role) {
  return role === 'admin' || role === 'super_admin';
}

function notFound() {
  throw new AppError('Audit request not found', 404, 'audit_request_not_found');
}

function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, maxLength);
}

function parsePage(req) {
  const page = Number.parseInt(String(req.query.page ?? '1'), 10);
  const pageSize = Number.parseInt(String(req.query.pageSize ?? String(DEFAULT_PAGE_SIZE)), 10);
  return {
    page: Number.isSafeInteger(page) && page >= 1 ? page : 1,
    pageSize: Number.isSafeInteger(pageSize) && pageSize >= 1
      ? Math.min(pageSize, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE,
  };
}

function requestView(row, extra = {}) {
  return {
    id: row.id,
    title: row.title,
    auditType: row.audit_type,
    scope: row.scope,
    auditorEmail: row.auditor_email,
    status: row.status,
    requestedBy: row.requested_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extra,
  };
}

function countsView(row) {
  return {
    evidenceCount: Number(row.evidence_count || 0),
    approvedCount: Number(row.approved_count || 0),
    shareCount: Number(row.share_count || 0),
    messageCount: Number(row.message_count || 0),
    receiptCount: Number(row.receipt_count || 0),
  };
}

function evidenceView(row) {
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    documentId: row.document_id,
    status: row.status,
    proposedBy: row.proposed_by,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  };
}

function shareView(row) {
  const active = !row.revoked_at && new Date(row.expires_at).getTime() > Date.now();
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    auditorUserId: row.auditor_user_id,
    // G14-A1 (D-848): the list names the auditor — a bare UUID tells
    // the owner nothing about whose grant this is. Null when the
    // auditor's user row is gone (the id is still the authority).
    auditorName: row.auditor_name || null,
    auditorEmail: row.auditor_email || null,
    createdBy: row.created_by,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    createdAt: row.created_at,
    active,
  };
}

// The auditor's display name/email for a share row, joined from users.
// The join is LEFT: a deleted auditor still lists under their id.
const SHARE_AUDITOR_JOIN = `
  SELECT s.*, ${userContactRead.projectJoined(AUDITOR_CONTACT)},
         COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), ${userContactRead.encrypted ? 'NULL' : 'u.email'}) AS auditor_name
    FROM audit_request_shares s
    LEFT JOIN users u ON u.id = s.auditor_user_id`; 

function messageView(row) {
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    authorId: row.author_id,
    authorRole: row.author_role,
    message: row.message,
    createdAt: row.created_at,
  };
}

function receiptView(row) {
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    receivedBy: row.received_by,
    package: row.package,
    note: row.note,
    createdAt: row.created_at,
  };
}

function scopeReviewView(row) {
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    reviewerId: row.reviewer_id,
    decision: row.decision,
    note: row.note,
    createdAt: row.created_at,
  };
}

function correctionView(row) {
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    requestedBy: row.requested_by,
    evidenceId: row.evidence_id,
    recordRef: row.record_ref,
    detail: row.detail,
    status: row.status,
    resolutionNote: row.resolution_note,
    resolvedBy: row.resolved_by,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
  };
}

function annotationView(row) {
  return {
    id: row.id,
    auditRequestId: row.audit_request_id,
    authorId: row.author_id,
    authorRole: row.author_role,
    note: row.note,
    createdAt: row.created_at,
  };
}

const REQUEST_COUNTS = `
  (SELECT COUNT(*)::int FROM audit_request_evidence e WHERE e.audit_request_id = r.id) AS evidence_count,
  (SELECT COUNT(*)::int FROM audit_request_evidence e WHERE e.audit_request_id = r.id AND e.status = 'approved') AS approved_count,
  (SELECT COUNT(*)::int FROM audit_request_shares s WHERE s.audit_request_id = r.id AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS share_count,
  (SELECT COUNT(*)::int FROM audit_request_messages m WHERE m.audit_request_id = r.id) AS message_count,
  (SELECT COUNT(*)::int FROM audit_request_receipts p WHERE p.audit_request_id = r.id) AS receipt_count`;

// An auditor's standing on a request is a live, active grant — re-read on
// every call so expiry or revocation closes access immediately.
async function getActiveGrant(client, requestId, userId) {
  const { rows } = await client.query(
    `SELECT expires_at FROM audit_request_shares
      WHERE audit_request_id = $1 AND auditor_user_id = $2
        AND revoked_at IS NULL AND expires_at > NOW()
      ORDER BY expires_at DESC LIMIT 1`,
    [requestId, userId],
  );
  return rows[0] || null;
}

// Load the request and enforce viewer standing. 404 for unknown, malformed,
// and unauthorized ids alike — existence cannot be probed.
async function loadRequestForViewer(requestId, user) {
  if (!UUID_RE.test(String(requestId || ''))) notFound();
  const { rows: [row] } = await pool.query(
    `SELECT r.*, ${REQUEST_COUNTS} FROM audit_requests r WHERE r.id = $1`,
    [String(requestId).toLowerCase()],
  );
  if (!row) notFound();
  if (isAdminRole(user.role)) return { request: row, access: 'admin' };
  if (String(row.requested_by) === String(user.id)) return { request: row, access: 'owner' };
  const grant = await getActiveGrant(pool, row.id, user.id);
  if (grant) return { request: row, access: 'auditor', grantExpiresAt: grant.expires_at };
  notFound();
  return null;
}

async function loadRequestForOwnerOrAdmin(requestId, user) {
  const { request, access } = await loadRequestForViewer(requestId, user);
  if (access !== 'owner' && access !== 'admin') {
    throw new AppError('Only the requester or an admin can do that', 403, 'audit_request_forbidden');
  }
  return request;
}

function createAuditRequestsRouter({ storage = defaultStorage, notifyStaff = notifySupportStaff } = {}) {
  const router = express.Router();

  // ── 741: invitation verification is public (the id + email + code
  // triple is the secret) and must sit before the authenticate
  // middleware below. It reveals nothing about the request: only
  // whether the code is valid, and the invitation expiry.
  // The attempt bump runs on the pool, not inside a transaction: a
  // withTransaction rollback would undo the bump and the lockout would
  // never trigger.
  router.post('/invitations/verify', strictLimiter, async (req, res, next) => {
    try {
      const normalized = String(req.body?.email || '').trim().toLowerCase();
      const code = String(req.body?.code || req.body?.inviteCode || '');
      const invitationId = req.body?.invitationId ?? req.body?.invitation_id;
      if (!EMAIL_RE.test(normalized) || !code) throw invitationInvalid();
      const { rows } = invitationId && UUID_RE.test(String(invitationId))
        ? await pool.query(
          'SELECT * FROM audit_request_invitations WHERE id = $1',
          [String(invitationId).toLowerCase()],
        )
        : await pool.query(
          `SELECT * FROM audit_request_invitations
            WHERE email = $1 AND revoked_at IS NULL AND accepted_by IS NULL
            ORDER BY created_at DESC LIMIT 1`,
          [normalized],
        );
      const row = rows[0];
      // A wrong email, a revoked/accepted/expired row, or a locked row
      // all answer the same generic error: invitation state cannot be
      // probed without the code.
      const limiter = row && row.email === normalized && !row.revoked_at && !row.accepted_by
        ? inviteAttemptError(row) : null;
      if (!row || row.email !== normalized || row.revoked_at || row.accepted_by
        || new Date(row.expires_at).getTime() <= Date.now() || limiter) {
        if (row && row.email === normalized && !row.revoked_at && !row.accepted_by) {
          await bumpInviteAttempts(pool, row);
        }
        throw limiter || invitationInvalid();
      }
      const presented = hashInviteCode(code);
      const ok = crypto.timingSafeEqual(
        Buffer.from(presented), Buffer.from(row.token_hash),
      );
      if (!ok) {
        const attempts = await bumpInviteAttempts(pool, row);
        throw attempts >= INVITE_MAX_ATTEMPTS
          ? new AppError('Too many attempts. Try again later.', 429, 'audit_invitation_rate_limited')
          : invitationInvalid();
      }
      res.json({
        invitationId: row.id,
        email: row.email,
        expiresAt: row.expires_at,
      });
    } catch (error) { next(error); }
  });

  router.use(authenticate, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });

  // ── 716: audit request intake ──────────────────────────────────────
  // POST / — create a request. The request is the entity 717-720 hang off.
  router.post('/', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const rawTitle = req.body?.title;
      if (typeof rawTitle !== 'string' || !rawTitle.trim()) {
        throw new AppError('A title is required', 400, 'audit_request_title_required');
      }
      if (rawTitle.length > 200) {
        throw new AppError('The title is too long', 400, 'audit_request_title_too_long');
      }
      const title = sanitizeText(rawTitle, 200);
      if (!title) throw new AppError('A title is required', 400, 'audit_request_title_required');
      const auditType = String(req.body?.auditType || req.body?.audit_type || '');
      if (!AUDIT_TYPES.has(auditType)) {
        throw new AppError('Unsupported audit type', 400, 'audit_request_type_invalid');
      }
      const rawScope = req.body?.scope;
      if (typeof rawScope !== 'string' || !rawScope.trim()) {
        throw new AppError('A scope is required', 400, 'audit_request_scope_required');
      }
      if (rawScope.length > 2000) {
        throw new AppError('The scope is too long', 400, 'audit_request_scope_too_long');
      }
      const scope = sanitizeText(rawScope, 2000);
      if (!scope) throw new AppError('A scope is required', 400, 'audit_request_scope_required');
      let auditorEmail = null;
      const rawAuditorEmail = req.body?.auditorEmail ?? req.body?.auditor_email;
      if (rawAuditorEmail !== undefined && rawAuditorEmail !== null && String(rawAuditorEmail).trim() !== '') {
        if (typeof rawAuditorEmail !== 'string' || !EMAIL_RE.test(rawAuditorEmail.trim())) {
          throw new AppError('Invalid auditor email', 400, 'audit_request_auditor_email_invalid');
        }
        auditorEmail = rawAuditorEmail.trim().toLowerCase();
      }
      const { rows: [row] } = await pool.query(
        `INSERT INTO audit_requests (requested_by, title, audit_type, scope, auditor_email)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [req.user.id, title, auditType, scope, auditorEmail],
      );
      // After the insert commits, never inside it: tell the bookkeeper /
      // admin queue, best-effort. A notification failure never fails the
      // intake itself — the request is already stored and queued.
      try {
        await notifyStaff({
          type: 'audit_request_received',
          title: 'New audit request',
          body: `A new ${auditType} audit request was filed: ${title}`,
          data: { auditRequestId: row.id, title, auditType },
          action_url: '/admin/super/oxsteed-credit/audit-requests',
          idempotencyKeyPrefix: `audit-request-${row.id}`,
        });
      } catch (error) {
        logger.warn('Failed to notify staff of audit request', { auditRequestId: row.id, error: error.message });
      }
      res.status(201).json({ request: requestView(row, { ...countsView({}), access: 'owner' }) });
    } catch (error) { next(error); }
  });

  // GET / — the queue. Admins see all requests; anyone else sees their own
  // plus requests where they hold an active grant. A stranger sees an
  // empty list.
  router.get('/', async (req, res, next) => {
    try {
      const { page, pageSize } = parsePage(req);
      const offset = (page - 1) * pageSize;
      const admin = isAdminRole(req.user.role);
      const where = admin
        ? ''
        : `WHERE r.requested_by = $1 OR EXISTS (
             SELECT 1 FROM audit_request_shares s
              WHERE s.audit_request_id = r.id AND s.auditor_user_id = $1
                AND s.revoked_at IS NULL AND s.expires_at > NOW())`;
      const params = admin ? [] : [req.user.id];
      const { rows: [totalRow] } = await pool.query(
        `SELECT COUNT(*)::int AS total FROM audit_requests r ${where}`, params);
      const { rows } = await pool.query(
        `SELECT r.*, ${REQUEST_COUNTS},
                CASE WHEN r.requested_by = $${params.length + 1} THEN FALSE
                     ELSE EXISTS (
                       SELECT 1 FROM audit_request_shares s
                        WHERE s.audit_request_id = r.id AND s.auditor_user_id = $${params.length + 1}
                          AND s.revoked_at IS NULL AND s.expires_at > NOW())
                END AS via_grant
           FROM audit_requests r ${where}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT $${params.length + 2} OFFSET $${params.length + 3}`,
        [...params, req.user.id, pageSize, offset],
      );
      res.json({
        requests: rows.map((row) => requestView(row, {
          ...countsView(row),
          access: admin ? 'admin' : (String(row.requested_by) === String(req.user.id) ? 'owner' : 'auditor'),
          viaGrant: Boolean(row.via_grant),
        })),
        page,
        pageSize,
        total: totalRow.total,
      });
    } catch (error) { next(error); }
  });

  // GET /:id — detail. Same standing as the list; a stranger gets 404.
  router.get('/:id', async (req, res, next) => {
    try {
      const { request, access } = await loadRequestForViewer(req.params.id, req.user);
      res.json({ request: requestView(request, { ...countsView(request), access }) });
    } catch (error) { next(error); }
  });

  // PATCH /:id/status — open -> in_review -> closed; closed is terminal.
  // Owner or admin only.
  router.patch('/:id/status', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      const status = String(req.body?.status || '');
      if (!REQUEST_STATUSES.has(status)) {
        throw new AppError('Unsupported status', 400, 'audit_request_status_invalid');
      }
      const allowed = { open: ['in_review', 'closed'], in_review: ['closed'], closed: [] }[request.status];
      if (!allowed.includes(status)) {
        throw new AppError(`Cannot move an audit request from ${request.status} to ${status}`, 409, 'audit_request_status_transition');
      }
      const { rows: [row] } = await pool.query(
        `UPDATE audit_requests SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [request.id, status],
      );
      if (row.status === 'closed') {
        // 745 (D-788): the close commits here (single-statement update),
        // so the notice fires after the commit, never inside it. The
        // recipients are the requester plus every auditor holding an
        // active grant; a revoked or expired grant hears nothing. The
        // helper never throws, so a notice failure cannot roll back
        // the close.
        const { rows: grantRows } = await pool.query(
          `SELECT DISTINCT auditor_user_id FROM audit_request_shares
            WHERE audit_request_id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
          [row.id],
        );
        const recipients = new Set([
          String(row.requested_by),
          ...grantRows.map((grant) => String(grant.auditor_user_id)),
        ]);
        for (const userId of recipients) {
          await notifyAuditReviewCompleted({ userId, auditRequestId: row.id, title: row.title });
        }
      }
      res.json({ request: requestView(row, { ...countsView(request) }) });
    } catch (error) { next(error); }
  });

  // ── 717: approved evidence selection ───────────────────────────────
  // G14-A5 (D-845): evidence is any statement the REQUESTER can read in
  // the archive — not just a credit document they own. The standing
  // checked is the requester's (requested_by), never the acting
  // proposer's: an admin proposing on the requester's behalf attaches
  // the requester's statements, and the requester must be able to read
  // the document they are putting in front of an auditor. Credit: owner,
  // or restaurant-product archive standing (wallet customer, business /
  // restaurant owner, active finance member, live delegated
  // statements.view override — the archive's own rule). Settlement:
  // the investigation router's standing (helper self-only; restaurant /
  // business owner or active manager with finance read). Non-restaurant
  // credit stays owner-only: there is no archive scope for a non-owner
  // to hold on those. Unknown ids and unverifiable standing are the
  // same 404 as the archive, so scope existence cannot be probed.
  async function loadProposableDocument(request, documentId) {
    if (!UUID_RE.test(String(documentId || ''))) {
      throw new AppError('Statement document not found', 404, 'statement_document_not_found');
    }
    const id = String(documentId).toLowerCase();
    const { rows: [credit] } = await pool.query(
      `SELECT id, customer_id, product, account_id FROM credit_statement_documents WHERE id = $1`,
      [id],
    );
    if (credit) {
      if (String(credit.customer_id) === String(request.requested_by)) return credit;
      if (credit.product === 'restaurant') {
        await assertRestaurantAccountStanding(request.requested_by, credit.account_id);
        return credit;
      }
      throw new AppError('Statement document not found', 404, 'statement_document_not_found');
    }
    const { rows: [settlement] } = await pool.query(
      `SELECT id, product, scope_restaurant_id, scope_business_id, scope_helper_user_id
         FROM settlement_statement_documents WHERE id = $1`,
      [id],
    );
    if (settlement) {
      await assertSettlementStanding(pool, request.requested_by, settlement.product, {
        restaurantId: settlement.scope_restaurant_id === null ? null : Number(settlement.scope_restaurant_id),
        businessId: settlement.scope_business_id === null ? null : Number(settlement.scope_business_id),
        helperId: settlement.scope_helper_user_id === null ? null : String(settlement.scope_helper_user_id),
      });
      return settlement;
    }
    throw new AppError('Statement document not found', 404, 'statement_document_not_found');
  }

  // POST /:id/evidence — propose a document (owner/admin). Re-proposing
  // the same document replays the existing row instead of duplicating it.
  router.post('/:id/evidence', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      await loadProposableDocument(request, req.body?.documentId ?? req.body?.document_id);
      const documentId = String(req.body.documentId || req.body.document_id).toLowerCase();
      const { rows } = await pool.query(
        `INSERT INTO audit_request_evidence (audit_request_id, document_id, proposed_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (audit_request_id, document_id) DO NOTHING
         RETURNING *`,
        [request.id, documentId, req.user.id],
      );
      if (rows[0]) return res.status(201).json({ evidence: evidenceView(rows[0]), replayed: false });
      const { rows: [existing] } = await pool.query(
        `SELECT * FROM audit_request_evidence WHERE audit_request_id = $1 AND document_id = $2`,
        [request.id, documentId],
      );
      res.json({ evidence: evidenceView(existing), replayed: true });
    } catch (error) { next(error); }
  });

  // GET /:id/evidence — owner/admin see every row; an auditor under an
  // active grant sees approved evidence only (the audit-scoped selection).
  router.get('/:id/evidence', async (req, res, next) => {
    try {
      const { request, access } = await loadRequestForViewer(req.params.id, req.user);
      const { rows } = await pool.query(
        `SELECT * FROM audit_request_evidence
          WHERE audit_request_id = $1 ${access === 'auditor' ? `AND status = 'approved'` : ''}
          ORDER BY created_at ASC, id ASC`,
        [request.id],
      );
      res.json({ evidence: rows.map(evidenceView), access });
    } catch (error) { next(error); }
  });

  async function decideEvidence(req, res, next, status) {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      if (!UUID_RE.test(String(req.params.evidenceId || ''))) {
        throw new AppError('Evidence not found', 404, 'audit_evidence_not_found');
      }
      const { rows: [row] } = await pool.query(
        `UPDATE audit_request_evidence
            SET status = $3, decided_by = $4, decided_at = NOW()
          WHERE id = $1 AND audit_request_id = $2 AND status = 'proposed'
          RETURNING *`,
        [String(req.params.evidenceId).toLowerCase(), request.id, status, req.user.id],
      );
      if (!row) {
        const { rows: [existing] } = await pool.query(
          `SELECT id FROM audit_request_evidence WHERE id = $1 AND audit_request_id = $2`,
          [String(req.params.evidenceId).toLowerCase(), request.id],
        );
        if (!existing) throw new AppError('Evidence not found', 404, 'audit_evidence_not_found');
      throw new AppError('Evidence is already decided', 409, 'audit_evidence_already_decided');
      }
      res.json({ evidence: evidenceView(row) });
    } catch (error) { next(error); }
  }

  // POST /:id/evidence/:evidenceId/approve — mark evidence approved-for-audit.
  router.post('/:id/evidence/:evidenceId/approve', rejectImpersonated, creditMutationLimiter, (req, res, next) => decideEvidence(req, res, next, 'approved'));
  // POST /:id/evidence/:evidenceId/reject — mark evidence rejected.
  router.post('/:id/evidence/:evidenceId/reject', rejectImpersonated, creditMutationLimiter, (req, res, next) => decideEvidence(req, res, next, 'rejected'));

  // ── 718: time-limited evidence share ───────────────────────────────
  // POST /:id/shares — grant an auditor time-limited access (owner/admin).
  // The grant IS the D-410 auditor-share grant: who the auditor is, what
  // evidence (the request's approved set), expiry, revocation.
  router.post('/:id/shares', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      const auditorUserId = req.body?.auditorUserId ?? req.body?.auditor_user_id;
      if (!UUID_RE.test(String(auditorUserId || ''))) {
        throw new AppError('A valid auditor is required', 400, 'audit_share_auditor_invalid');
      }
      if (String(auditorUserId).toLowerCase() === String(request.requested_by)) {
        throw new AppError('The requester cannot be their own auditor', 400, 'audit_share_auditor_self');
      }
      const { rows: [auditor] } = await pool.query(
        `SELECT id FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
        [String(auditorUserId).toLowerCase()],
      );
      if (!auditor) throw new AppError('Auditor not found', 404, 'audit_share_auditor_not_found');
      const rawTtl = req.body?.expiresInSeconds ?? req.body?.expires_in_seconds;
      const ttl = rawTtl === undefined || rawTtl === null ? GRANT_TTL_DEFAULT_SECONDS : Number(rawTtl);
      if (!Number.isSafeInteger(ttl) || ttl < GRANT_TTL_MIN_SECONDS || ttl > GRANT_TTL_MAX_SECONDS) {
        throw new AppError(
          `Share expiry must be between ${GRANT_TTL_MIN_SECONDS} and ${GRANT_TTL_MAX_SECONDS} seconds`,
          400, 'audit_share_ttl_invalid',
        );
      }
      let row;
      try {
        ({ rows: [row] } = await pool.query(
          `INSERT INTO audit_request_shares (audit_request_id, auditor_user_id, created_by, expires_at)
           VALUES ($1, $2, $3, NOW() + ($4 || ' seconds')::interval)
           RETURNING *`,
          [request.id, String(auditorUserId).toLowerCase(), req.user.id, String(ttl)],
        ));
      } catch (error) {
        if (error.code === '23505') {
          throw new AppError('This auditor already holds an active share for this request', 409, 'audit_share_active_exists');
        }
        throw error;
      }
      // G14-A2 (D-847): the grant commits above (single-statement
      // insert), so the auditor is told after the commit, never inside
      // it. A notice failure cannot roll the grant back.
      await notifyAuditShareGranted({ userId: auditorUserId, auditRequestId: request.id, shareId: row.id, title: request.title });
      const { rows: [joined] } = await pool.query(
        `${SHARE_AUDITOR_JOIN} WHERE s.id = $1`,
        [row.id],
      );
      res.status(201).json({ share: shareView(joined ? hydrateShare(joined) : row) });
    } catch (error) { next(error); }
  });

  // GET /:id/auditor-candidates — G14-A1 (D-848): the auditor picker
  // behind the share-grant form. Owner/admin only, scoped to this
  // request: a caller who cannot manage the request cannot enumerate
  // users at all. A query shorter than 3 characters returns nothing
  // (never a list); at most 8 active users, the requester excluded
  // (they cannot be their own auditor), exact-email match first.
  // Returns id + display name + email only — never roles, status, or
  // anything else about the user.
  router.get('/:id/auditor-candidates', async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      const q = String(req.query.q || '').trim();
      if (q.length < 3) return res.json({ candidates: [] });
      const like = `%${q.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
      const params = [like,request.requested_by];
      const exact = userContactRead.exactSearch(q,{param:3,fields:['email']});
      const clauses = ['first_name ILIKE $1','last_name ILIKE $1',"(first_name || ' ' || last_name) ILIKE $1"];
      if (userContactRead.encrypted) { clauses.push(...exact.clauses);params.push(...exact.params); }
      else { clauses.unshift('email ILIKE $1');params.push(q); }
      const sort = userContactRead.encrypted
        ? (exact.clauses.length ? `CASE WHEN (${exact.clauses.join(' OR ')}) THEN 0 ELSE 1 END, ` : '')+'LOWER(first_name), LOWER(last_name), id'
        : 'CASE WHEN lower(email) = lower($3) THEN 0 ELSE 1 END, email ASC';
      const { rows } = await pool.query(
        `SELECT id, first_name, last_name, ${userContactRead.project(['email'])} FROM users
          WHERE is_active = TRUE AND deleted_at IS NULL AND id <> $2
            AND (${clauses.join(' OR ')})
          ORDER BY ${sort}
          LIMIT 8`,params);
      res.json({
        candidates: rows.map(row=>userContactRead.hydrate(row,['email'])).map((row) => ({
          id: row.id,
          name: [row.first_name, row.last_name].filter(Boolean).join(' ') || row.email,
          email: row.email,
        })),
      });
    } catch (error) { next(error); }
  });

  // GET /:id/shares — owner/admin only (an auditor must not enumerate
  // other auditors' grants).
  router.get('/:id/shares', async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      const { rows } = await pool.query(
        `${SHARE_AUDITOR_JOIN} WHERE s.audit_request_id = $1 ORDER BY s.created_at DESC, s.id DESC`,
        [request.id],
      );
      res.json({ shares: rows.map(row => shareView(hydrateShare(row))) });
    } catch (error) { next(error); }
  });

  // POST /:id/shares/:shareId/revoke — revocation closes the grant
  // immediately; the auditor's next call re-reads the grant and fails.
  router.post('/:id/shares/:shareId/revoke', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      if (!UUID_RE.test(String(req.params.shareId || ''))) {
        throw new AppError('Share not found', 404, 'audit_share_not_found');
      }
      const { rows: [row] } = await pool.query(
        `UPDATE audit_request_shares
            SET revoked_at = NOW(), revoked_by = $3
          WHERE id = $1 AND audit_request_id = $2 AND revoked_at IS NULL
          RETURNING *`,
        [String(req.params.shareId).toLowerCase(), request.id, req.user.id],
      );
      if (!row) {
        const { rows: [existing] } = await pool.query(
          `SELECT id FROM audit_request_shares WHERE id = $1 AND audit_request_id = $2`,
          [String(req.params.shareId).toLowerCase(), request.id],
        );
        if (!existing) throw new AppError('Share not found', 404, 'audit_share_not_found');
        throw new AppError('Share is already revoked', 409, 'audit_share_already_revoked');
      }
      res.json({ share: shareView(row) });
    } catch (error) { next(error); }
  });

  // ── 741: accountant invitation ───────────────────────────────────
  // POST /:id/invitations — invite an external accountant by email
  // (owner/admin). The code is emailed; the invitation itself grants
  // nothing until the accountant accepts it with a signed-in account,
  // which mints the 718 share grant. A delivery failure revokes the
  // invitation and answers 503, mirroring investor invitations.
  router.post('/:id/invitations', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      if (request.status === 'closed') {
        throw new AppError('A closed audit request cannot invite an accountant', 409, 'audit_request_closed');
      }
      const rawEmail = req.body?.email;
      if (typeof rawEmail !== 'string' || !EMAIL_RE.test(rawEmail.trim())) {
        throw new AppError('A valid email address is required', 400, 'audit_invitation_email_invalid');
      }
      const email = rawEmail.trim().toLowerCase();
      const rawTtl = req.body?.expiresInSeconds ?? req.body?.expires_in_seconds;
      const ttl = rawTtl === undefined || rawTtl === null ? GRANT_TTL_DEFAULT_SECONDS : Number(rawTtl);
      if (!Number.isSafeInteger(ttl) || ttl < GRANT_TTL_MIN_SECONDS || ttl > GRANT_TTL_MAX_SECONDS) {
        throw new AppError(
          `Invitation expiry must be between ${GRANT_TTL_MIN_SECONDS} and ${GRANT_TTL_MAX_SECONDS} seconds`,
          400, 'audit_invitation_ttl_invalid',
        );
      }
      const code = inviteCode();
      const { rows: [row] } = await pool.query(
        `INSERT INTO audit_request_invitations
           (audit_request_id, email, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + ($5 || ' seconds')::interval)
         RETURNING *`,
        [request.id, email, hashInviteCode(code), req.user.id, String(ttl)],
      );
      const link = `${safeBaseUrl()}/statements/audit-requests/invite?id=${encodeURIComponent(row.id)}`;
      // Dec 2 audit batch (B6): the one-time code stays in this email BY
      // DESIGN. The invitee is an external accountant with no OxSteed
      // account, so there is no in-app delivery for the code; the email
      // is its only channel, and the link alone (a public invitation id)
      // must not be enough to accept. Mitigations: single-use, 7-day
      // default expiry (1h-30d range), hash-stored code, revocation on
      // delivery failure.
      const inviteRendered = renderOxSteedEmail({
        title: 'Your OxSteed audit invitation',
        intro: 'You have been invited to review an OxSteed audit request.',
        codeBlocks: [{ label: 'One-time code', code, note: `This invitation expires ${new Date(row.expires_at).toISOString()}.` }],
        cta: { label: 'Open your invitation', url: link },
      });
      const delivery = await sendEmail({
        to: email,
        subject: 'Your OxSteed audit invitation',
        text: `You have been invited to review an OxSteed audit request. Open ${link} and enter this one-time code: ${code}. This invitation expires ${new Date(row.expires_at).toISOString()}.`,
        html: inviteRendered.html,
        idempotencyKey: `audit-accountant-invite:${row.id}`,
      });
      if (!delivery || delivery.success === false) {
        await pool.query(
          'UPDATE audit_request_invitations SET revoked_at = NOW(), revoked_by = $2 WHERE id = $1',
          [row.id, req.user.id],
        ).catch(() => {});
        throw new AppError('Unable to deliver the invitation.', 503, 'audit_invitation_delivery_failed');
      }
      res.status(201).json({ invitation: invitationView(row) });
    } catch (error) { next(error); }
  });

  // GET /:id/invitations — owner/admin only; an auditor must not
  // enumerate other invitees.
  router.get('/:id/invitations', async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      const { rows } = await pool.query(
        `SELECT * FROM audit_request_invitations
          WHERE audit_request_id = $1 ORDER BY created_at DESC, id DESC`,
        [request.id],
      );
      res.json({ invitations: rows.map(invitationView) });
    } catch (error) { next(error); }
  });

  // POST /:id/invitations/:invitationId/revoke — owner/admin. Only a
  // pending (unaccepted, unrevoked) invitation can be revoked; an
  // accepted invitation is already a grant, revoke the share instead.
  router.post('/:id/invitations/:invitationId/revoke', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      if (!UUID_RE.test(String(req.params.invitationId || ''))) {
        throw new AppError('Invitation not found', 404, 'audit_invitation_not_found');
      }
      const { rows: [row] } = await pool.query(
        `UPDATE audit_request_invitations
            SET revoked_at = NOW(), revoked_by = $3
          WHERE id = $1 AND audit_request_id = $2
            AND accepted_by IS NULL AND revoked_at IS NULL
          RETURNING *`,
        [String(req.params.invitationId).toLowerCase(), request.id, req.user.id],
      );
      if (!row) {
        const { rows: [existing] } = await pool.query(
          'SELECT id, accepted_by FROM audit_request_invitations WHERE id = $1 AND audit_request_id = $2',
          [String(req.params.invitationId).toLowerCase(), request.id],
        );
        if (!existing) throw new AppError('Invitation not found', 404, 'audit_invitation_not_found');
        if (existing.accepted_by) {
          throw new AppError('This invitation was already accepted; revoke the auditor share instead', 409, 'audit_invitation_already_accepted');
        }
        throw new AppError('Invitation is already revoked', 409, 'audit_invitation_already_revoked');
      }
      res.json({ invitation: invitationView(row) });
    } catch (error) { next(error); }
  });

  // POST /invitations/accept — the invited accountant accepts with a
  // signed-in account. The code proves the invitation; the account must
  // own the invited email. Accepting marks the invitation accepted and
  // mints the 718 share grant for the invitation's remaining lifetime,
  // so the accountant becomes an auditor on the request. A closed
  // request refuses the accept; an already-active share replays.
  router.post('/invitations/accept', strictLimiter, async (req, res, next) => {
    try {
      const normalized = String(req.body?.email || '').trim().toLowerCase();
      const code = String(req.body?.code || req.body?.inviteCode || '');
      const invitationId = req.body?.invitationId ?? req.body?.invitation_id;
      if (!EMAIL_RE.test(normalized) || !code) throw invitationInvalid();
      // The code is proven on the pool first: the attempt bump must not
      // sit inside the mutation transaction, or a rollback would undo it
      // and the lockout would never trigger. The token hash never changes
      // after insert, so a code proven here stays proven; the mutation
      // below re-reads the row FOR UPDATE and re-checks every other
      // condition (accepted, revoked, expired, closed request, email
      // match) inside the transaction.
      const { rows: [candidate] } = invitationId && UUID_RE.test(String(invitationId))
        ? await pool.query(
          'SELECT * FROM audit_request_invitations WHERE id = $1',
          [String(invitationId).toLowerCase()],
        )
        : await pool.query(
          `SELECT * FROM audit_request_invitations
            WHERE email = $1 AND revoked_at IS NULL AND accepted_by IS NULL
            ORDER BY created_at DESC LIMIT 1`,
          [normalized],
        );
      const limiter = candidate && candidate.email === normalized && !candidate.revoked_at && !candidate.accepted_by
        ? inviteAttemptError(candidate) : null;
      if (!candidate || candidate.email !== normalized || candidate.revoked_at || candidate.accepted_by
        || new Date(candidate.expires_at).getTime() <= Date.now() || limiter) {
        if (candidate && candidate.email === normalized && !candidate.revoked_at && !candidate.accepted_by) {
          await bumpInviteAttempts(pool, candidate);
        }
        throw limiter || invitationInvalid();
      }
      const presented = hashInviteCode(code);
      const ok = crypto.timingSafeEqual(
        Buffer.from(presented), Buffer.from(candidate.token_hash),
      );
      if (!ok) {
        const attempts = await bumpInviteAttempts(pool, candidate);
        throw attempts >= INVITE_MAX_ATTEMPTS
          ? new AppError('Too many attempts. Try again later.', 429, 'audit_invitation_rate_limited')
          : invitationInvalid();
      }
      const result = await withTransaction(pool, async (client) => {
        const { rows: [row] } = await client.query(
          'SELECT * FROM audit_request_invitations WHERE id = $1 FOR UPDATE',
          [candidate.id],
        );
        if (!row || row.revoked_at || row.accepted_by
          || (userContactRead.encrypted && (row.email !== normalized || row.token_hash !== candidate.token_hash))
          || new Date(row.expires_at).getTime() <= Date.now()) {
          throw invitationInvalid();
        }
        const { rows: [account] } = await client.query(
          `SELECT id, ${userContactRead.project(['email'])}, is_active FROM users WHERE id = $1 AND deleted_at IS NULL${userContactRead.encrypted ? ' FOR SHARE' : ''}`,
          [req.user.id],
        );
        if (!account || !account.is_active) {
          throw new AppError('The signed-in account is not active', 403, 'audit_invitation_account_inactive');
        }
        if (String(userContactRead.hydrate(account,['email']).email).toLowerCase() !== normalized) {
          throw new AppError(
            'Sign in with the invited email address to accept this invitation',
            403, 'audit_invitation_email_mismatch',
          );
        }
        const { rows: [request] } = await client.query(
          'SELECT id, status FROM audit_requests WHERE id = $1 FOR UPDATE',
          [row.audit_request_id],
        );
        if (!request) throw invitationInvalid();
        if (request.status === 'closed') {
          throw new AppError('This audit request is closed', 409, 'audit_request_closed');
        }
        const { rows: [accepted] } = await client.query(
          `UPDATE audit_request_invitations
              SET accepted_by = $2, accepted_at = NOW()
            WHERE id = $1 RETURNING *`,
          [row.id, req.user.id],
        );
        let share;
        let shareReplayed = false;
        // G14-B14 (D-859): the share runs for the invitation's full
        // window FROM acceptance — not the invitation's remaining
        // lifetime. An accountant accepting on day 6 of a 7-day
        // invitation used to get 1 day of auditor access with no warning;
        // the direct-grant path already mints from acceptance (NOW()+ttl).
        // The invitation expiry itself is untouched: it still bounds
        // when the code can be accepted.
        const inviteTtlMs = new Date(row.expires_at).getTime()
          - new Date(row.created_at || row.expires_at).getTime();
        const shareExpiresAt = Number.isFinite(inviteTtlMs) && inviteTtlMs > 0
          ? new Date(Date.now() + inviteTtlMs)
          : new Date(row.expires_at);
        // A unique violation aborts the whole transaction in Postgres,
        // so the insert runs under a SAVEPOINT: on conflict, roll back
        // to the savepoint and read the existing active share instead.
        await client.query('SAVEPOINT mint_audit_share');
        try {
          ({ rows: [share] } = await client.query(
            `INSERT INTO audit_request_shares (audit_request_id, auditor_user_id, created_by, expires_at)
             VALUES ($1, $2, $3, $4) RETURNING *`,
            [row.audit_request_id, req.user.id, row.invited_by, shareExpiresAt],
          ));
        } catch (error) {
          if (error.code !== '23505') throw error;
          await client.query('ROLLBACK TO SAVEPOINT mint_audit_share');
          ({ rows: [share] } = await client.query(
            `SELECT * FROM audit_request_shares
              WHERE audit_request_id = $1 AND auditor_user_id = $2 AND revoked_at IS NULL
              ORDER BY created_at DESC LIMIT 1`,
            [row.audit_request_id, req.user.id],
          ));
          shareReplayed = true;
        }
        await client.query('RELEASE SAVEPOINT mint_audit_share');
        return { invitation: accepted, share, shareReplayed };
      }, 'accept_audit_accountant_invitation');
      res.json({
        invitation: invitationView(result.invitation),
        share: shareView(result.share),
        shareReplayed: result.shareReplayed,
      });
    } catch (error) { next(error); }
  });

  // GET /:id/evidence/:documentId/link — mint a fresh signed link for an
  // approved document. The caller must be the owner, an admin, or an
  // auditor holding an active grant; the document must be approved
  // evidence on this request; only a ready original artifact is served.
  // G14-A6 (D-2095): for an auditor the link TTL is capped at the grant's
  // remaining life, so a minted link never outlives the grant that
  // authorized it; an expired or revoked grant mints nothing (the grant
  // is re-read on this call, and the cap is re-checked at signing).
  // Owner/admin standing is not grant-bound and keeps the plain TTL.
  router.get('/:id/evidence/:documentId/link', async (req, res, next) => {
    try {
      const { request, access, grantExpiresAt } = await loadRequestForViewer(req.params.id, req.user);
      if (access === 'auditor'
        && !(grantExpiresAt && new Date(grantExpiresAt).getTime() > Date.now())) {
        notFound();
      }
      if (!UUID_RE.test(String(req.params.documentId || ''))) {
        throw new AppError('Statement document not found', 404, 'statement_document_not_found');
      }
      const documentId = String(req.params.documentId).toLowerCase();
      const { rows: [evidence] } = await pool.query(
        `SELECT id FROM audit_request_evidence
          WHERE audit_request_id = $1 AND document_id = $2 AND status = 'approved'`,
        [request.id, documentId],
      );
      if (!evidence) {
        throw new AppError('Approved evidence not found', 404, 'audit_evidence_not_found');
      }
      const { rows: [artifact] } = await pool.query(
        `SELECT id FROM statement_artifacts
          WHERE document_id = $1 AND kind = 'original' AND state = 'ready'
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [documentId],
      );
      if (!artifact) {
        throw new AppError(
          'This statement file is not ready for download yet.',
          409, 'statement_artifact_not_ready',
        );
      }
      const requestedTtl = req.query.ttlSeconds === undefined ? undefined : Number(req.query.ttlSeconds);
      const signed = await createSignedUrl({
        artifactId: artifact.id,
        actor: req.user,
        ...(requestedTtl === undefined ? {} : { ttlSeconds: requestedTtl }),
        ...(access === 'auditor' ? { maxExpiresAt: grantExpiresAt } : {}),
        storage,
      });
      res.json({
        url: signed.url,
        ttlSeconds: signed.ttlSeconds,
        expiresAt: signed.expiresAt,
        documentId,
        note: `This download link expires at ${signed.expiresAt} and must not be stored or shared.`,
      });
    } catch (error) { next(error); }
  });

  // ── 719: reviewer follow-up ────────────────────────────────────────
  // A message thread on the request itself. Participants: the requester,
  // admins, and auditors holding an active grant. Mirrors the dispute
  // message pattern: idempotency key, 5000-char cap, author role recorded.
  router.get('/:id/messages', async (req, res, next) => {
    try {
      const { request } = await loadRequestForViewer(req.params.id, req.user);
      const { rows } = await pool.query(
        `SELECT * FROM audit_request_messages
          WHERE audit_request_id = $1 ORDER BY created_at ASC, id ASC`,
        [request.id],
      );
      res.json({ messages: rows.map(messageView) });
    } catch (error) { next(error); }
  });

  router.post('/:id/messages', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const { request } = await loadRequestForViewer(req.params.id, req.user);
      const rawMessage = req.body?.message;
      if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
        throw new AppError('A message is required', 400, 'audit_message_required');
      }
      if (rawMessage.length > MESSAGE_MAX_LENGTH) {
        throw new AppError('The message is too long', 400, 'audit_message_too_long');
      }
      const message = sanitizeText(rawMessage, MESSAGE_MAX_LENGTH);
      if (!message) throw new AppError('A message is required', 400, 'audit_message_required');
      const rawKey = req.body?.idempotencyKey ?? req.body?.idempotency_key;
      if (typeof rawKey !== 'string' || !UUID_RE.test(rawKey.trim())) {
        throw new AppError('A valid idempotency key is required', 400, 'audit_message_idempotency_key_invalid');
      }
      const idempotencyKey = rawKey.trim().toLowerCase();
      const authorRole = req.user.role === 'super_admin' ? 'admin' : String(req.user.role);
      const { rows } = await pool.query(
        `INSERT INTO audit_request_messages (audit_request_id, author_id, author_role, message, idempotency_key)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (audit_request_id, idempotency_key) DO NOTHING
         RETURNING *`,
        [request.id, req.user.id, authorRole, message, idempotencyKey],
      );
      if (rows[0]) {
        // G14-A2 (D-847): a fresh message reaches the other participants
        // — the requester and every auditor holding an active grant —
        // after the insert commits. An idempotent replay below sends
        // nothing: it is not a new message.
        const { rows: grantRows } = await pool.query(
          `SELECT DISTINCT auditor_user_id FROM audit_request_shares
            WHERE audit_request_id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
          [request.id],
        );
        const recipients = new Set([
          String(request.requested_by),
          ...grantRows.map((grant) => String(grant.auditor_user_id)),
        ]);
        recipients.delete(String(req.user.id));
        for (const userId of recipients) {
          await notifyAuditMessageReceived({ userId, auditRequestId: request.id, messageId: rows[0].id, title: request.title });
        }
        return res.status(201).json({ message: messageView(rows[0]), replayed: false });
      }
      const { rows: [existing] } = await pool.query(
        `SELECT * FROM audit_request_messages WHERE audit_request_id = $1 AND idempotency_key = $2`,
        [request.id, idempotencyKey],
      );
      if (!existing
        || String(existing.author_id) !== String(req.user.id)
        || existing.message !== message) {
        throw new AppError('Idempotency key was already used for different details', 409, 'audit_message_idempotency_conflict');
      }
      res.json({ message: messageView(existing), replayed: true });
    } catch (error) { next(error); }
  });

  // ── 720: evidence package receipt ──────────────────────────────────
  // POST /:id/receipts — the reviewing auditor acknowledges receipt of
  // the approved-evidence package. Auditor with an active grant ONLY;
  // the package is a snapshot of the approved document ids at receipt
  // time. Append-only: every receipt is a separate acknowledgment event.
  router.post('/:id/receipts', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const { request, access } = await loadRequestForViewer(req.params.id, req.user);
      if (access !== 'auditor') {
        throw new AppError('Only the reviewing auditor can record receipt', 403, 'audit_receipt_forbidden');
      }
      let note = null;
      const rawNote = req.body?.note;
      if (rawNote !== undefined && rawNote !== null && String(rawNote).trim() !== '') {
        if (typeof rawNote !== 'string') {
          throw new AppError('Invalid note', 400, 'audit_receipt_note_invalid');
        }
        if (rawNote.length > NOTE_MAX_LENGTH) {
          throw new AppError('The note is too long', 400, 'audit_receipt_note_too_long');
        }
        note = sanitizeText(rawNote, NOTE_MAX_LENGTH) || null;
      }
      const { rows: [approved] } = await pool.query(
        `SELECT COALESCE(json_agg(document_id ORDER BY created_at ASC, id ASC), '[]'::json) AS package
           FROM audit_request_evidence WHERE audit_request_id = $1 AND status = 'approved'`,
        [request.id],
      );
      const { rows: [row] } = await pool.query(
        `INSERT INTO audit_request_receipts (audit_request_id, received_by, package, note)
         VALUES ($1, $2, $3::jsonb, $4) RETURNING *`,
        [request.id, req.user.id, JSON.stringify(approved.package), note],
      );
      // G14-A2 (D-847): the receipt commits above, so the requester is
      // told after the commit, never inside it.
      await notifyAuditReceiptRecorded({ userId: request.requested_by, auditRequestId: request.id, receiptId: row.id, title: request.title });
      res.status(201).json({ receipt: receiptView(row) });
    } catch (error) { next(error); }
  });

  // GET /:id/receipts — requester, admins, and auditors with an active
  // grant can read the receipt record.
  router.get('/:id/receipts', async (req, res, next) => {
    try {
      const { request } = await loadRequestForViewer(req.params.id, req.user);
      const { rows } = await pool.query(
        `SELECT * FROM audit_request_receipts WHERE audit_request_id = $1 ORDER BY created_at DESC, id DESC`,
        [request.id],
      );
      res.json({ receipts: rows.map(receiptView) });
    } catch (error) { next(error); }
  });

  // ── 742: audit scope review ──────────────────────────────────────
  // POST /:id/scope-review — the reviewing auditor records an explicit
  // acknowledgment of the request scope. Auditor with an active grant
  // ONLY: the scope review is the reviewer's word, not the owner's.
  // Append-only; the latest row is the current position. A closed
  // request refuses new reviews.
  router.post('/:id/scope-review', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const { request, access } = await loadRequestForViewer(req.params.id, req.user);
      if (access !== 'auditor') {
        throw new AppError('Only the reviewing auditor can review the scope', 403, 'audit_scope_review_forbidden');
      }
      if (request.status === 'closed') {
        throw new AppError('A closed audit request cannot take a scope review', 409, 'audit_request_closed');
      }
      const decision = String(req.body?.decision || '');
      if (decision !== 'acknowledged' && decision !== 'needs_clarification') {
        throw new AppError('Unsupported scope decision', 400, 'audit_scope_review_decision_invalid');
      }
      let note = null;
      const rawNote = req.body?.note;
      if (rawNote !== undefined && rawNote !== null && String(rawNote).trim() !== '') {
        if (typeof rawNote !== 'string') {
          throw new AppError('Invalid note', 400, 'audit_scope_review_note_invalid');
        }
        if (rawNote.length > NOTE_MAX_LENGTH) {
          throw new AppError('The note is too long', 400, 'audit_scope_review_note_too_long');
        }
        note = sanitizeText(rawNote, NOTE_MAX_LENGTH) || null;
      }
      const { rows: [row] } = await pool.query(
        `INSERT INTO audit_request_scope_reviews (audit_request_id, reviewer_id, decision, note)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [request.id, req.user.id, decision, note],
      );
      res.status(201).json({ scopeReview: scopeReviewView(row) });
    } catch (error) { next(error); }
  });

  // GET /:id/scope-review — any viewer of the request reads the review
  // history, oldest first.
  router.get('/:id/scope-review', async (req, res, next) => {
    try {
      const { request } = await loadRequestForViewer(req.params.id, req.user);
      const { rows } = await pool.query(
        `SELECT * FROM audit_request_scope_reviews
          WHERE audit_request_id = $1 ORDER BY created_at ASC, id ASC`,
        [request.id],
      );
      res.json({ scopeReviews: rows.map(scopeReviewView) });
    } catch (error) { next(error); }
  });

  // ── 743: record correction request ───────────────────────────────
  // POST /:id/corrections — the reviewing auditor asks for a correction
  // to a record: either an approved evidence document on the request, or
  // a free-text reference when no evidence row applies. Auditor with an
  // active grant ONLY. A closed request refuses new corrections.
  router.post('/:id/corrections', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const { request, access } = await loadRequestForViewer(req.params.id, req.user);
      if (access !== 'auditor') {
        throw new AppError('Only the reviewing auditor can request a correction', 403, 'audit_correction_forbidden');
      }
      if (request.status === 'closed') {
        throw new AppError('A closed audit request cannot take a correction request', 409, 'audit_request_closed');
      }
      const rawDetail = req.body?.detail;
      if (typeof rawDetail !== 'string' || !rawDetail.trim()) {
        throw new AppError('A correction detail is required', 400, 'audit_correction_detail_required');
      }
      if (rawDetail.length > 2000) {
        throw new AppError('The correction detail is too long', 400, 'audit_correction_detail_too_long');
      }
      const detail = sanitizeText(rawDetail, 2000);
      if (!detail) throw new AppError('A correction detail is required', 400, 'audit_correction_detail_required');
      const rawEvidenceId = req.body?.evidenceId ?? req.body?.evidence_id;
      const rawRecordRef = req.body?.recordRef ?? req.body?.record_ref;
      let evidenceId = null;
      let recordRef = null;
      if (rawEvidenceId !== undefined && rawEvidenceId !== null && String(rawEvidenceId).trim() !== '') {
        if (!UUID_RE.test(String(rawEvidenceId))) {
          throw new AppError('Evidence not found', 404, 'audit_evidence_not_found');
        }
        // The auditor can only correct what they can see: approved
        // evidence. A proposed or rejected row answers 404, same as the
        // archive.
        const { rows: [evidence] } = await pool.query(
          `SELECT id FROM audit_request_evidence
            WHERE id = $1 AND audit_request_id = $2 AND status = 'approved'`,
          [String(rawEvidenceId).toLowerCase(), request.id],
        );
        if (!evidence) throw new AppError('Evidence not found', 404, 'audit_evidence_not_found');
        evidenceId = evidence.id;
      } else if (rawRecordRef !== undefined && rawRecordRef !== null && String(rawRecordRef).trim() !== '') {
        if (typeof rawRecordRef !== 'string') {
          throw new AppError('Invalid record reference', 400, 'audit_correction_record_ref_invalid');
        }
        if (rawRecordRef.length > 200) {
          throw new AppError('The record reference is too long', 400, 'audit_correction_record_ref_too_long');
        }
        recordRef = sanitizeText(rawRecordRef, 200) || null;
        if (!recordRef) throw new AppError('A record reference is required', 400, 'audit_correction_record_ref_invalid');
      } else {
        throw new AppError('A correction needs an evidence document or a record reference', 400, 'audit_correction_target_required');
      }
      const { rows: [row] } = await pool.query(
        `INSERT INTO audit_request_corrections
           (audit_request_id, requested_by, evidence_id, record_ref, detail)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [request.id, req.user.id, evidenceId, recordRef, detail],
      );
      res.status(201).json({ correction: correctionView(row) });
    } catch (error) { next(error); }
  });

  // GET /:id/corrections — any viewer of the request reads the
  // correction queue, oldest first.
  router.get('/:id/corrections', async (req, res, next) => {
    try {
      const { request } = await loadRequestForViewer(req.params.id, req.user);
      const { rows } = await pool.query(
        `SELECT * FROM audit_request_corrections
          WHERE audit_request_id = $1 ORDER BY created_at ASC, id ASC`,
        [request.id],
      );
      res.json({ corrections: rows.map(correctionView) });
    } catch (error) { next(error); }
  });

  // POST /:id/corrections/:correctionId/resolve — the owner/admin marks
  // a requested correction addressed or declined, with an optional
  // resolution note. Only a requested correction can be resolved.
  router.post('/:id/corrections/:correctionId/resolve', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      if (!UUID_RE.test(String(req.params.correctionId || ''))) {
        throw new AppError('Correction not found', 404, 'audit_correction_not_found');
      }
      const status = String(req.body?.status || '');
      if (status !== 'addressed' && status !== 'declined') {
        throw new AppError('Unsupported resolution', 400, 'audit_correction_resolution_invalid');
      }
      let resolutionNote = null;
      const rawNote = req.body?.resolutionNote ?? req.body?.resolution_note;
      if (rawNote !== undefined && rawNote !== null && String(rawNote).trim() !== '') {
        if (typeof rawNote !== 'string') {
          throw new AppError('Invalid resolution note', 400, 'audit_correction_resolution_note_invalid');
        }
        if (rawNote.length > NOTE_MAX_LENGTH) {
          throw new AppError('The resolution note is too long', 400, 'audit_correction_resolution_note_too_long');
        }
        resolutionNote = sanitizeText(rawNote, NOTE_MAX_LENGTH) || null;
      }
      const { rows: [row] } = await pool.query(
        `UPDATE audit_request_corrections
            SET status = $3, resolution_note = $4, resolved_by = $5, resolved_at = NOW()
          WHERE id = $1 AND audit_request_id = $2 AND status = 'requested'
          RETURNING *`,
        [String(req.params.correctionId).toLowerCase(), request.id, status, resolutionNote, req.user.id],
      );
      if (!row) {
        const { rows: [existing] } = await pool.query(
          'SELECT id FROM audit_request_corrections WHERE id = $1 AND audit_request_id = $2',
          [String(req.params.correctionId).toLowerCase(), request.id],
        );
        if (!existing) throw new AppError('Correction not found', 404, 'audit_correction_not_found');
        throw new AppError('Correction is already resolved', 409, 'audit_correction_already_resolved');
      }
      res.json({ correction: correctionView(row) });
    } catch (error) { next(error); }
  });

  // ── 744: internal annotation thread ──────────────────────────────
  // POST /:id/annotations — an owner/admin-only note on the request.
  // Auditors never see these rows: both endpoints go through
  // loadRequestForOwnerOrAdmin, so an auditor gets 403 and a stranger
  // gets 404. Append-only; a closed request still takes annotations
  // (post-review notes belong here, not in the shared follow-up).
  router.post('/:id/annotations', rejectImpersonated, creditMutationLimiter, async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      const rawNote = req.body?.note;
      if (typeof rawNote !== 'string' || !rawNote.trim()) {
        throw new AppError('A note is required', 400, 'audit_annotation_required');
      }
      if (rawNote.length > 2000) {
        throw new AppError('The note is too long', 400, 'audit_annotation_too_long');
      }
      const note = sanitizeText(rawNote, 2000);
      if (!note) throw new AppError('A note is required', 400, 'audit_annotation_required');
      const authorRole = req.user.role === 'super_admin' ? 'admin' : String(req.user.role);
      const { rows: [row] } = await pool.query(
        `INSERT INTO audit_request_annotations (audit_request_id, author_id, author_role, note)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [request.id, req.user.id, authorRole, note],
      );
      res.status(201).json({ annotation: annotationView(row) });
    } catch (error) { next(error); }
  });

  // GET /:id/annotations — owner/admin only, oldest first.
  router.get('/:id/annotations', async (req, res, next) => {
    try {
      const request = await loadRequestForOwnerOrAdmin(req.params.id, req.user);
      const { rows } = await pool.query(
        `SELECT * FROM audit_request_annotations
          WHERE audit_request_id = $1 ORDER BY created_at ASC, id ASC`,
        [request.id],
      );
      res.json({ annotations: rows.map(annotationView) });
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = createAuditRequestsRouter;
module.exports.createAuditRequestsRouter = createAuditRequestsRouter;
module.exports.GRANT_TTL_DEFAULT_SECONDS = GRANT_TTL_DEFAULT_SECONDS;
module.exports.GRANT_TTL_MIN_SECONDS = GRANT_TTL_MIN_SECONDS;
module.exports.GRANT_TTL_MAX_SECONDS = GRANT_TTL_MAX_SECONDS;
