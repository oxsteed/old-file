// Admin dashboard controller for managing consulting requests
const { userContactRead } = require('../security/userContactRead');
const CONSULTANT_CONTACT = [{alias:'u',prefix:'consultant',fields:{email:'email'},deleted:'null'}];
const PURCHASE_CONTACT = [{alias:'u',prefix:'purchase',fields:{email:'email'},deleted:'null'}];
const INVOICE_CONTACT = [{alias:'u',prefix:'invoice',fields:{email:'canonical_email'},deleted:'null'}];
const logger = require('../utils/logger');
const db = require('../db');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { logAdminAction } = require('../services/auditService');
const { csvRow } = require('../utils/csv');
const { nextConsultingInvoiceNumber } = require('../utils/consultingInvoiceNumber');
// G10-26: the manual follow-up email carries a feedback link; the token
// lives on the scheduled row when one exists, otherwise on the session.
const { mintFeedbackToken, recordFollowup } = require('../utils/consultingFeedbackToken');
const { sendNotification } = require('../services/notificationService');
// Group 10 item 520: completing a session whose scheduled start is still
// in the future is refused; the start instant is computed in the row's
// stored zone.
const { sessionStartInstant } = require('../utils/consultingTimezone');
// G10-1 session settlement leg, MANUAL (D-1449): completion creates the
// payable; settlement is a two-approver mark-paid, never automatic.
const {
  createPayoutForCompletedSession,
  backfillSessionPayout,
  listSessionsMissingPayout,
  getSessionPayoutById,
  getSettlementTotals,
  listSessionPayouts,
  notifyConsultantPaid,
  applyCancellationToSessionPayout,
  payoutPayabilityBlock,
} = require('../services/consultantSessionPayoutService');
const { withTransaction } = require('../utils/transaction');
const {
  BASE_CURRENCY,
  parsePriceMap,
  chargeAmountError,
  isChargeableCurrency,
  formatConsultingMoney,
} = require('../services/consultingCurrency');
// G10-3 (Dec 6 slice A, D-1398) + F1b (2026-12-12 audit): every
// assignment write in this controller runs the one shared eligibility
// gate (approved + active profile, paying-client grant in enforce mode).
const {
  checkConsultantEligibility,
  checkLegacyConsultantEligibility,
  isUuid,
} = require('../services/consultantEligibility');

const VALID_CONSULTING_STATUSES = ['pending', 'contacted', 'scheduled', 'in_progress', 'completed', 'cancelled', 'archived'];

// Audit 2026-12-12 Group 10 F9: the generic admin status PATCHes used
// to accept any status from any state, so 'completed' skipped the
// deliverable gate, the start-time check, and the payout leg,
// 'archived' skipped closeout, and a cancelled session could be
// un-cancelled into a phantom booking. The PATCHes now move a session
// only along this allowlist of working states. Every state with a
// gate or a money leg moves only through its dedicated endpoint,
// which the refusal names. This also retires the D-145 dropdown
// archive override: archiving runs the closeout checklist or it does
// not happen.
const SESSION_STATUS_TRANSITIONS = {
  pending: ['contacted', 'scheduled'],
  contacted: ['pending', 'scheduled', 'in_progress'],
  scheduled: ['contacted', 'in_progress'],
  in_progress: ['scheduled'],
};
const SESSION_DEDICATED_STATUS_ENDPOINTS = {
  completed: 'PATCH /consulting/admin/sessions/:id/complete',
  cancelled: 'POST /consulting/admin/sessions/:id/cancel',
  archived: 'POST /consulting/admin/sessions/:id/archive',
  no_show: 'PATCH /consulting/admin/sessions/:id/no-show',
  paused: 'POST /consulting/admin/sessions/:id/pause',
};
// Statuses completeSession may complete from. Paused keeps its own
// refusal; cancelled, archived, no-show, and already-completed are
// terminal for completion and must never mint a payable.
const COMPLETABLE_SESSION_STATUSES = ['pending', 'contacted', 'scheduled', 'in_progress'];

// Returns { status, body } when the PATCH status move is refused, or
// null when it may proceed (including a same-status no-op).
function sessionStatusPatchRefusal(currentStatus, nextStatus) {
  if (!nextStatus || nextStatus === currentStatus) return null;
  const dedicated = SESSION_DEDICATED_STATUS_ENDPOINTS[nextStatus];
  if (dedicated) {
    return {
      status: 409,
      body: {
        error: `A session cannot be set to ${nextStatus} here. Use ${dedicated} so its checks run.`,
        code: 'status_dedicated_endpoint_only',
        dedicated_endpoint: dedicated,
      },
    };
  }
  const allowed = SESSION_STATUS_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    return {
      status: 409,
      body: {
        error: `A ${currentStatus} session cannot move to ${nextStatus}.`,
        code: 'invalid_status_transition',
        allowed_transitions: allowed,
      },
    };
  }
  return null;
}

// Branded, failure-loud consulting notification email. Review P3-844: sendEmail
// resolves { success: false } instead of throwing, so the result is checked
// explicitly; a failed send is logged loudly instead of being dropped
// silently. The shared template supplies the branded HTML and a text part.
// Never throws, so it stays non-blocking for the caller.
async function sendConsultingNotification({ to, subject, title, intro, details, cta, logContext }) {
  if (!to) return;
  try {
    const rendered = renderOxSteedEmail({
      language: 'en',
      preheader: subject,
      eyebrow: 'OXSTEED CONSULTING',
      title,
      intro,
      details,
      cta,
      footerText: 'The OxSteed Consulting Team',
    });
    const delivery = await sendEmail({ to, subject, html: rendered.html, text: rendered.text });
    if (delivery?.success !== true) {
      logger.warn('Consulting notification email failed', { ...(logContext || {}), error: delivery?.error || 'unknown' });
    }
  } catch (err) {
    logger.warn('Consulting notification email failed', { ...(logContext || {}), error: err.message });
  }
}

exports.getConsultingRequests = async (req, res) => {
  const { status, limit = 50, offset = 0, search } = req.query;
  try {
    const conditions = [];
    const params = [];
    let idx = 1;

    if (status) {
      conditions.push(`cs.status = $${idx++}`);
      params.push(status);
    }

    if (search) {
      conditions.push(`(cs.first_name ILIKE $${idx} OR cs.last_name ILIKE $${idx} OR cs.email ILIKE $${idx})`);
      params.push(`%${search}%`);
      idx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const query = `
      SELECT cs.* FROM consulting_sessions cs
      ${whereClause}
      ORDER BY cs.created_at DESC
      LIMIT $${idx} OFFSET $${idx + 1}
    `;
    params.push(parseInt(limit), parseInt(offset));

    const result = await db.query(query, params);
    const countResult = await db.query(
      `SELECT COUNT(*) FROM consulting_sessions cs ${whereClause}`,
      params.slice(0, idx - 1)
    );

    res.json({
      requests: result.rows,
      total: parseInt(countResult.rows[0].count),
      limit: parseInt(limit),
      offset: parseInt(offset),
    });
  } catch (err) {
    logger.error('Error fetching consulting requests', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch requests' });
  }
};

exports.assignConsultantToRequest = async (req, res) => {
  const { session_id, consultant_id } = req.body;
  try {
    const consultant = await db.query(
      `SELECT c.*
         FROM consultants c
         JOIN users u ON u.id = c.user_id
        WHERE c.id = $1
          AND c.status = 'active'
          AND u.deleted_at IS NULL
          AND u.is_active = TRUE
          AND u.email_verified = TRUE
          AND u.onboarding_completed = TRUE`,
      [consultant_id]
    );
    if (!consultant.rows.length) return res.status(404).json({ error: 'Consultant not found' });

    // G10-3 (Dec 6 slice A, D-1398): the legacy row alone is not
    // eligibility. The consultant's user must hold an approved, active
    // contractor profile (same predicate as the intake addressing check,
    // D-104), and in enforce mode the paying-client grant must allow
    // new referrals (same code as the business-launch assignment).
    const consultantUserId = consultant.rows[0].user_id;
    const eligibility = await checkConsultantEligibility(db, consultantUserId);
    if (!eligibility.eligible) {
      return res.status(409).json({
        error: eligibility.code === 'consultant_profile_not_approved'
          ? 'This consultant does not have an approved profile and cannot be assigned.'
          : 'This consultant is not eligible for a new referral.',
        code: eligibility.code,
      });
    }

    const result = await db.query(
      `UPDATE consulting_sessions SET consultant_id = $1, assigned_at = NOW(), status = 'scheduled'
       WHERE id = $2 RETURNING *`,
      [consultant_id, session_id]
    );

    // Send notification email to consultant

    logger.info('Consultant assigned to session', { session_id, consultant_id });
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error assigning consultant', { error: err.message });
    res.status(500).json({ error: 'Failed to assign consultant' });
  }
};

// F9: the unrouted updateRequestStatus handler that wrote any status
// with no validation is deleted. Status moves go through
// updateSessionDetails / updateRequestStatusById (allowlisted working
// states) or a dedicated endpoint.

exports.getAvailableConsultants = async (req, res) => {
  const { role } = req.query;
  try {
    let query = `SELECT c.*, u.first_name, u.last_name, ${userContactRead.projectJoined(CONSULTANT_CONTACT)},
                 COUNT(cs.id) as active_sessions
                 FROM consultants c
                 JOIN users u ON c.user_id = u.id
                 LEFT JOIN consulting_sessions cs ON c.id = cs.consultant_id AND cs.status IN ('pending', 'scheduled')
                 WHERE c.status = 'active'
                   AND u.deleted_at IS NULL
                   AND u.is_active = TRUE
                   AND u.email_verified = TRUE
                   AND u.onboarding_completed = TRUE
                   AND NOT COALESCE(u.is_banned, FALSE)
                   AND EXISTS (
                     SELECT 1 FROM consultant_contractor_profiles p
                      WHERE p.user_id = c.user_id
                        AND p.approval_status = 'approved'
                        AND p.is_active = TRUE
                        AND p.accepts_new_referrals = TRUE
                   )
                   AND EXISTS (
                     SELECT 1 FROM access_grants ag
                      WHERE ag.user_id = c.user_id
                        AND ag.capability = 'consultant.accept_paying_clients'
                        AND ag.subject_key = 'self' AND ag.status = 'active'
                        AND (ag.expires_at IS NULL OR ag.expires_at > NOW())
                   )`;
    const params = [];

    if (role) {
      query += ` AND c.role = $${params.length + 1}`;
      params.push(role);
    }

    query += ` GROUP BY c.id, u.id ORDER BY active_sessions ASC`;

    const result = await db.query(query, params);
    res.json(result.rows.map(row => userContactRead.hydrateJoined(row,CONSULTANT_CONTACT)));
  } catch (err) {
    logger.error('Error fetching available consultants', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch consultants' });
  }
};

exports.generateInvoice = async (req, res) => {
  const { purchase_id } = req.body;
  try {
    const purchase = await db.query(
      `SELECT cp.*, pkg.name, pkg.tier, ${userContactRead.projectJoined(PURCHASE_CONTACT)}, u.first_name FROM consulting_purchases cp
       JOIN consulting_packages pkg ON cp.package_id = pkg.id
       JOIN users u ON cp.user_id = u.id
       WHERE cp.id = $1`,
      [purchase_id]
    );

    if (!purchase.rows.length) return res.status(404).json({ error: 'Purchase not found' });

    // Duplicate guard: refuse a second invoice for the same purchase.
    const { rows: existingInvoices } = await db.query(
      `SELECT id FROM consulting_invoices
        WHERE purchase_id = $1 AND status IN ('draft', 'sent', 'paid', 'overdue')
        LIMIT 1`,
      [purchase_id]
    );
    if (existingInvoices.length) {
      return res.status(409).json({ error: 'An invoice already exists for this purchase' });
    }

    const p = userContactRead.hydrateJoined(purchase.rows[0],PURCHASE_CONTACT);
    if (userContactRead.encrypted && !p.email) return res.status(409).json({error:'Purchase contact unavailable; review before creating an invoice'});
    const invoiceNumber = await nextConsultingInvoiceNumber(db);

    const result = await db.query(
      `INSERT INTO consulting_invoices (
         purchase_id, user_id, invoice_number, amount_cents, issued_date, due_date, status,
         customer_email, customer_name, service_tier
       )
       VALUES ($1, $2, $3, $4, CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days', 'sent', $5, $6, $7)
       RETURNING *`,
      [
        purchase_id,
        p.user_id,
        invoiceNumber,
        p.total_cost_cents,
        p.email,
        `${p.first_name || ''}`.trim() || p.email,
        p.tier || p.name,
      ]
    );

    logger.info('Invoice generated', { invoice_number: invoiceNumber, purchase_id });
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error generating invoice', { error: err.message });
    res.status(500).json({ error: 'Failed to generate invoice' });
  }
};

exports.getDashboardStats = async (req, res) => {
  try {
    const stats = await db.query(`
      SELECT
        (SELECT COUNT(*) FROM consulting_sessions WHERE status = 'pending') as pending_requests,
        (SELECT COUNT(*) FROM consulting_sessions WHERE status = 'scheduled') as scheduled_sessions,
        (SELECT COUNT(*) FROM consulting_purchases WHERE status = 'completed') as active_packages,
        (SELECT AVG(nps_score) FROM consulting_session_feedback WHERE nps_score IS NOT NULL) as avg_nps, -- registry: consulting_avg_nps (feedback_trends is a rating trend, NOT an NPS source)
        (SELECT COUNT(DISTINCT user_id) FROM consulting_purchases WHERE status = 'completed') as total_clients
    `);

    res.json(stats.rows[0]);
  } catch (err) {
    logger.error('Error fetching dashboard stats', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
};

/**
 * List all consulting sessions with filtering and pagination
 * GET /api/consulting/admin/sessions
 */
exports.listSessions = async (req, res) => {
  const { page = 1, limit = 20, status = '', service_tier = '', search = '', include_archived = '' } = req.query;

  const pageNum = parseInt(page) || 1;
  const limitNum = Math.min(parseInt(limit) || 20, 100);
  const offset = (pageNum - 1) * limitNum;

  try {
    // Build query conditions
    const conditions = [];
    const values = [];
    let paramIndex = 1;

    if (status) {
      conditions.push(`status = $${paramIndex}`);
      values.push(status);
      paramIndex++;
    } else if (String(include_archived).trim().toLowerCase() !== 'true') {
      // G10-27 residual (item 18, D-1420): archived sessions are hidden
      // by default. An explicit status filter still wins (status=archived
      // lists them), and ?include_archived=true opts the whole list in.
      conditions.push(`status <> 'archived'`);
    }

    if (service_tier) {
      conditions.push(`service_tier = $${paramIndex}`);
      values.push(service_tier);
      paramIndex++;
    }

    if (search) {
      conditions.push(`(first_name ILIKE $${paramIndex} OR last_name ILIKE $${paramIndex} OR email ILIKE $${paramIndex})`);
      values.push(`%${search}%`);
      paramIndex++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM consulting_sessions ${whereClause}`;
    const countResult = await db.query(countQuery, values.slice(0, paramIndex - 1));
    const total = parseInt(countResult.rows[0].total);
    const pages = Math.ceil(total / limitNum);

    // Get paginated results
    const query = `
      SELECT * FROM consulting_sessions
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
    `;
    values.push(limitNum, offset);

    const result = await db.query(query, values);

    logger.info('Consulting sessions listed', {
      adminId: req.user?.id,
      count: result.rows.length,
      total,
      filters: { status, service_tier },
    });

    return res.json({
      data: result.rows,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages,
      },
    });
  } catch (err) {
    logger.error('Error listing consulting sessions', { err });
    return res.status(500).json({ error: 'Failed to fetch sessions' });
  }
};

/**
 * Get single consulting session
 * GET /api/consulting/admin/sessions/:id
 */
exports.getSessionDetail = async (req, res) => {
  const { id } = req.params;

  try {
    const result = await db.query(
      'SELECT * FROM consulting_sessions WHERE id = $1',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }

    logger.info('Consulting session retrieved', {
      adminId: req.user?.id,
      sessionId: id,
    });

    return res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error fetching consulting session', { sessionId: id, err });
    return res.status(500).json({ error: 'Failed to fetch session' });
  }
};

/**
 * Update consulting session status and details
 * PATCH /api/consulting/admin/sessions/:id
 */
exports.updateSessionDetails = async (req, res) => {
  const { id } = req.params;
  const { status, consultant_assigned_id, scheduled_at, notes, meeting_url } = req.body;

  // Group 10 Slice E (G10-30 residual, D-1427): the engagement date moves
  // only through an approved engagement-deadline change request. A silent
  // admin edit here used to rewrite scheduled_at with no approval, no
  // notice, and no history row, so it is refused outright. Initial
  // scheduling still lives on PATCH /admin/requests/:id/status (the admin
  // scheduler UI) and on session creation.
  if (scheduled_at !== undefined && scheduled_at !== null) {
    return res.status(400).json({ error: 'Move the engagement date through an approved change request', code: 'scheduled_at_change_request_only' });
  }

  try {
    // Verify session exists
    const sessionCheck = await db.query(
      'SELECT id, status, user_id, email, first_name, consultant_assigned_id FROM consulting_sessions WHERE id = $1',
      [id]
    );

    if (sessionCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }

    // Build update query
    const updates = [];
    const values = [];
    let paramIndex = 1;

    // F9: only working-state moves along the allowlist land here.
    // Completed, cancelled, archived, no-show, and paused each have a
    // dedicated endpoint with its gate; the refusal names it. The old
    // dropdown archive override (D-145) and cancel mirror are retired
    // with this: cancelSession below carries the mirror, the notices,
    // and the D-2066 payable void.
    const currentStatus = sessionCheck.rows[0].status;
    const statusRefusal = sessionStatusPatchRefusal(currentStatus, status);
    if (statusRefusal) {
      return res.status(statusRefusal.status).json(statusRefusal.body);
    }
    const statusChanged = Boolean(status) && status !== currentStatus;
    if (statusChanged) {
      updates.push(`status = $${paramIndex}`);
      values.push(status);
      paramIndex++;
    }

    if (consultant_assigned_id !== undefined) {
      // F1b (2026-12-12 audit): this accepted any consultant_assigned_id
      // with no eligibility check (and the UI fed it the legacy BIGINT
      // consultants.id, which 500s against the UUID column). Clearing
      // the assignment stays allowed; a new assignee must be a UUID
      // user id passing the shared eligibility gate.
      if (consultant_assigned_id !== null && consultant_assigned_id !== '') {
        if (!isUuid(consultant_assigned_id)) {
          return res.status(400).json({
            error: 'consultant_assigned_id must be the consultant user id.',
            code: 'invalid_consultant_assigned_id',
          });
        }
        const eligibility = await checkConsultantEligibility(db, consultant_assigned_id);
        if (!eligibility.eligible) {
          return res.status(409).json({
            error: 'This consultant is not eligible for a new assignment.',
            code: eligibility.code,
          });
        }
      }
      updates.push(`consultant_assigned_id = $${paramIndex}`);
      values.push(consultant_assigned_id || null);
      paramIndex++;

      // Fetch consultant user data for email
      if (consultant_assigned_id) {
        const consultantUser = await db.query(
          `SELECT ${userContactRead.encrypted ? 'u.id, ' : ''}${userContactRead.project(['email'],'u')}, u.first_name FROM users u WHERE u.id = $1${userContactRead.encrypted ? ' AND u.deleted_at IS NULL' : ''}`,
          [consultant_assigned_id]
        );
        if (consultantUser.rows.length) {
          const consultant = userContactRead.hydrate(consultantUser.rows[0],['email']);
          // Email sending is non-blocking - failures are logged but don't fail the request
          await sendConsultingNotification({
            to: consultant.email,
            subject: 'New Consulting Session Assigned',
            title: 'New Consulting Session Assigned',
            intro: `Hi ${consultant.first_name || 'there'}, you have been assigned a new consulting session. Please log in to the admin dashboard to view details and get started.`,
            details: [{ label: 'Session ID', value: String(id) }],
            logContext: { kind: 'consultant_assignment', session_id: id, consultant_id: consultant_assigned_id },
          });
        }
      }
    }

    if (meeting_url !== undefined) {
      updates.push(`meeting_url = $${paramIndex}`);
      values.push(meeting_url);
      paramIndex++;
    }

    if (notes !== undefined) {
      updates.push(`notes = $${paramIndex}`);
      values.push(notes);
      paramIndex++;
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    // Always update the updated_at timestamp
    updates.push(`updated_at = NOW()`);

    values.push(id);
    const query = `
      UPDATE consulting_sessions
      SET ${updates.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING *
    `;

    const result = await db.query(query, values);

    // F9: every status move through this PATCH is audited with its
    // before and after, so a working-state change is never silent.
    if (statusChanged) {
      await logAdminAction({
        adminId: req.user?.id,
        action: 'consulting_session_status_updated',
        targetType: 'consulting_session',
        targetId: String(id),
        description: `Consulting session ${id} status ${currentStatus} to ${status}`,
        before: { status: currentStatus },
        after: { status },
        req,
        throwOnError: true,
      });
    }

    logger.info('Consulting session updated', {
      adminId: req.user?.id,
      sessionId: id,
      updates: { status, consultant_assigned_id },
    });

    return res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error updating consulting session', { sessionId: id, err });
    return res.status(500).json({ error: 'Failed to update session' });
  }
};

/**
 * Cancel a consulting session as an admin.
 * POST /api/consulting/admin/sessions/:id/cancel
 *
 * F9/D-2066: the dedicated cancellation path the status PATCH now
 * refuses to impersonate. One transaction locks the session, moves
 * both rows, withdraws open reschedule proposals, voids or flags the
 * session payable, and writes the audit row. A completed session may
 * be cancelled as a correction, which is exactly when the payable
 * void matters; cancelled, archived, and no-show sessions refuse.
 * The unified scheduling cancel stays the party-facing path when an
 * appointment row exists; this endpoint also covers sessions with no
 * appointment row, which previously fell back to the status PATCH.
 */
exports.cancelSession = async (req, res) => {
  const { id } = req.params;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : null;
  const refundRequested = req.body?.refund_requested === true;
  try {
    const outcome = await withTransaction(db, async (client) => {
      const { rows } = await client.query(
        `SELECT id, status, user_id, email, first_name, consultant_assigned_id
           FROM consulting_sessions WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const session = rows[0];
      if (!session) return { status: 404, body: { error: 'Session not found' } };
      if (session.status === 'cancelled') {
        return { status: 409, body: { error: 'The session is already cancelled', code: 'already_cancelled' } };
      }
      if (session.status === 'archived') {
        return { status: 409, body: { error: 'The engagement is archived. Unarchive it before cancelling.', code: 'engagement_archived' } };
      }
      if (session.status === 'no_show') {
        return { status: 409, body: { error: 'A no-show session cannot be cancelled.', code: 'invalid_status_transition' } };
      }
      const { rows: updatedRows } = await client.query(
        `UPDATE consulting_sessions
            SET status = 'cancelled', paused_at = NULL, paused_by = NULL,
                pause_reason = NULL, status_before_pause = NULL, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [id]
      );
      const mirror = await client.query(
        `UPDATE consulting_sessions_scheduled
            SET status = 'cancelled', cancellation_reason = $1, refund_requested = $2,
                cancelled_by = $3, cancelled_at = NOW(), updated_at = NOW()
          WHERE session_id = $4 AND status <> 'cancelled'
          RETURNING id`,
        [reason, refundRequested, req.user.id, id]
      );
      await client.query(
        `UPDATE consulting_session_reschedules
            SET status = 'withdrawn', decided_by = $1, decided_at = NOW(),
                decision_reason = 'Session cancelled', updated_at = NOW()
          WHERE scheduled_session_id IN (
                  SELECT id FROM consulting_sessions_scheduled WHERE session_id = $2)
            AND status = 'proposed'`,
        [req.user.id, id]
      );
      const payoutOutcome = await applyCancellationToSessionPayout(client, {
        sessionId: id,
        actorUserId: req.user.id,
        reason: reason || 'session_cancelled',
      });
      await logAdminAction({
        adminId: req.user?.id,
        action: 'consulting_session_cancelled',
        targetType: 'consulting_session',
        targetId: String(id),
        description: `Consulting session ${id} cancelled from ${session.status}`,
        before: { status: session.status },
        after: {
          status: 'cancelled',
          reason,
          refund_requested: refundRequested,
          session_payout_action: payoutOutcome.action,
          session_payout_id: payoutOutcome.payout?.id || null,
        },
        req,
        client,
      });
      return {
        status: 200,
        body: {
          ...updatedRows[0],
          scheduled_session_id: mirror.rows[0]?.id || null,
          session_payout_action: payoutOutcome.action,
        },
        session,
        scheduledId: mirror.rows[0]?.id || null,
      };
    }, 'admin_cancel_consulting_session');
    if (outcome.status !== 200) return res.status(outcome.status).json(outcome.body);

    // Notices are best-effort after commit and never unwind the cancel.
    const prev = outcome.session;
    const cancelData = {
      session_id: id,
      scheduled_session_id: outcome.scheduledId,
      refund_requested: refundRequested,
    };
    const cancelKey = outcome.scheduledId || `session-${id}`;
    try {
      if (prev.user_id) {
        await sendNotification({
          userId: prev.user_id,
          type: 'consulting_session_cancelled',
          data: cancelData,
          action_url: '/consulting/portal',
          idempotencyKey: `consulting-session-cancelled:${cancelKey}:client`,
        });
      }
      if (prev.consultant_assigned_id) {
        await sendNotification({
          userId: prev.consultant_assigned_id,
          type: 'consulting_session_cancelled',
          data: cancelData,
          action_url: '/consulting/contractor-dashboard',
          idempotencyKey: `consulting-session-cancelled:${cancelKey}:consultant`,
        });
      }
    } catch (notifyErr) {
      logger.warn('Failed to notify consulting session cancellation', { sessionId: id, error: notifyErr.message });
    }
    if (prev.email) {
      await sendConsultingNotification({
        to: prev.email,
        subject: 'Your consulting session was cancelled',
        title: 'Your consulting session was cancelled',
        intro: `Hi ${prev.first_name || 'there'}, your consulting session was cancelled by an administrator.${refundRequested ? ' A refund was requested and will be reviewed.' : ' If you paid for this session, contact support about a refund.'}`,
        logContext: { kind: 'consultant_session_cancelled', session_id: id },
      });
    }
    if (prev.consultant_assigned_id) {
      try {
      const consultantUser = await db.query(
        `SELECT ${userContactRead.encrypted ? 'id, ' : ''}${userContactRead.project(['email'])}, first_name FROM users WHERE id = $1${userContactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
        [prev.consultant_assigned_id],
      );
      const currentConsultant = userContactRead.hydrate(consultantUser.rows[0],['email']);
      if (currentConsultant?.email) {
        await sendConsultingNotification({
          to: currentConsultant.email,
          subject: 'A consulting session was cancelled',
          title: 'A consulting session was cancelled',
          intro: `Hi ${currentConsultant.first_name || 'there'}, a consulting session assigned to you was cancelled by an administrator.`,
          logContext: { kind: 'consultant_session_cancelled', session_id: id },
        });
      }
      } catch (noticeErr) { logger.warn('Consulting cancellation notice unavailable', { sessionId:id }); }
    }
    return res.json(outcome.body);
  } catch (err) {
    logger.error('Error cancelling consulting session', { sessionId: id, err });
    return res.status(500).json({ error: 'Failed to cancel session' });
  }
};

/**
 * Mark a scheduled consulting session as completed
 * PATCH /api/consulting/admin/sessions/:sessionId/complete
 */
exports.completeSession = async (req, res) => {
  const { sessionId } = req.params;

  try {
    // F9/B-3: the whole completion runs in one transaction under the
    // session row lock. The status guard, the start-time check, and
    // the deliverable checklist are all re-read inside it, so a
    // concurrent cancel, archive, or new milestone cannot slip between
    // the check and the write, and a cancelled, archived, no-show, or
    // already-completed session can never be resurrected into a
    // payable. ADM-012/013: the canonical status lives on
    // consulting_sessions; a scheduled row only exists for
    // scheduler-created sessions, so it cannot be a precondition.
    const outcome = await withTransaction(db, async (client) => {
      const existing = await client.query(
        'SELECT id, status, consultant_assigned_id FROM consulting_sessions WHERE id = $1 FOR UPDATE',
        [sessionId]
      );
      if (existing.rows.length === 0) {
        return { status: 404, body: { error: 'Session not found' } };
      }
      const currentStatus = existing.rows[0].status;

      // Group 10 item 535: a paused engagement cannot be completed
      // without resuming first; resume restores the pre-pause status.
      if (currentStatus === 'paused') {
        return { status: 409, body: { error: 'engagement_paused', message: 'The engagement is paused. Resume it before completing.' } };
      }
      if (!COMPLETABLE_SESSION_STATUSES.includes(currentStatus)) {
        return {
          status: 409,
          body: {
            error: `A ${currentStatus} session cannot be completed.`,
            code: 'session_not_completable',
            status: currentStatus,
          },
        };
      }

      // Group 10 item 520: an admin cannot complete a session whose
      // scheduled start is still in the future. A session with no
      // scheduled row keeps the previous behavior, and the
      // pending_confirmation sentinel (1970-01-01) is always in the
      // past, so it never blocks.
      const scheduled = await client.query(
        `SELECT scheduled_date, scheduled_time, timezone, status
           FROM consulting_sessions_scheduled WHERE session_id = $1`,
        [sessionId],
      );
      if (scheduled.rows.length > 0 && scheduled.rows[0].status === 'confirmed') {
        const row = scheduled.rows[0];
        const start = sessionStartInstant(
          row.scheduled_date instanceof Date ? row.scheduled_date.toISOString().slice(0, 10) : row.scheduled_date,
          row.scheduled_time,
          row.timezone,
        );
        if (start > new Date()) {
          return { status: 409, body: { error: 'session_not_started', message: 'The session has not started yet.' } };
        }
      }

      // Group 10 item 541/542 (G10-16): mirror the closeout checklist's
      // two deliverable keys (all_drafts_delivered +
      // all_milestones_accepted, computed exactly as computeChecklist
      // does in consultantCloseoutController): a pending/in_progress
      // milestone is undelivered, and only 'accepted' counts as
      // accepted. A session with no milestones passes, the same as
      // the checklist, whose detail reads "No milestones on this
      // engagement" with both keys met; that is the decided checklist
      // semantics, not a gap to invent policy over.
      const { rows: deliverables } = await client.query(
        'SELECT status FROM consulting_deliverables WHERE session_id = $1',
        [sessionId],
      );
      const total = deliverables.length;
      const undelivered = deliverables.filter(
        (d) => d.status === 'pending' || d.status === 'in_progress',
      ).length;
      const accepted = deliverables.filter((d) => d.status === 'accepted').length;
      const unmet = [];
      if (undelivered !== 0) unmet.push('all_drafts_delivered');
      if (accepted !== total) unmet.push('all_milestones_accepted');
      if (unmet.length > 0) {
        return {
          status: 409,
          body: {
            error: 'The final deliverable checklist is not complete',
            code: 'checklist_incomplete',
            unmet,
          },
        };
      }

      // G10-1 manual settlement leg (D-1449): completion and the
      // payable commit atomically. The payable itself moves nothing
      // until an admin marks it paid under the two-approver
      // discipline. createPayout returns null when there is nothing
      // to pay (no consultant assigned, no completed payment,
      // non-positive share): fail closed, no row.
      const result = await client.query(
        `UPDATE consulting_sessions
         SET status = 'completed', updated_at = NOW()
         WHERE id = $1 AND status = $2
         RETURNING *`,
        [sessionId, currentStatus]
      );
      if (result.rows.length === 0) {
        return {
          status: 409,
          body: { error: 'The session changed state while completing. Reload and retry.', code: 'session_not_completable' },
        };
      }

      // Keep the scheduler mirror row consistent when one exists.
      await client.query(
        `UPDATE consulting_sessions_scheduled
         SET status = 'completed', updated_at = NOW()
         WHERE session_id = $1 AND status IN ('pending_confirmation', 'confirmed')`,
        [sessionId]
      );

      const payout = await createPayoutForCompletedSession(client, {
        session: existing.rows[0],
        adminUserId: req.user?.id || null,
      });
      return { status: 200, session: result.rows[0], sessionPayout: payout };
    }, 'complete_consulting_session');

    if (outcome.status !== 200) return res.status(outcome.status).json(outcome.body);
    const { session, sessionPayout } = outcome;

    logger.info('Consulting session marked as completed', {
      adminId: req.user?.id,
      sessionId,
      sessionPayoutId: sessionPayout?.id || null,
    });

    return res.json({
      message: 'Session marked as completed. Post-session follow-up email will be sent automatically.',
      session,
      sessionPayout,
    });
  } catch (err) {
    logger.error('Error completing consulting session', { sessionId, err });
    return res.status(500).json({ error: 'Failed to complete session' });
  }
};

/**
 * Mark a scheduled consulting session as no-show
 * PATCH /api/consulting/admin/sessions/:sessionId/no-show
 */
exports.markNoShow = async (req, res) => {
  const { sessionId } = req.params;

  try {
    // ADM-012/013: see completeSession — canonical status lives on
    // consulting_sessions; the mirror table row is optional.
    const existing = await db.query(
      'SELECT id, status FROM consulting_sessions WHERE id = $1',
      [sessionId]
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }

    // Group 10 item 535: a paused engagement cannot be marked no-show
    // without resuming first.
    if (existing.rows[0].status === 'paused') {
      return res.status(409).json({ error: 'engagement_paused', message: 'The engagement is paused. Resume it before marking a no-show.' });
    }
    // F9: no-show is terminal, so only a working-state session can
    // land there. A completed session keeps its payout leg; a
    // cancelled or archived one stays as recorded.
    if (!COMPLETABLE_SESSION_STATUSES.includes(existing.rows[0].status)) {
      return res.status(409).json({
        error: `A ${existing.rows[0].status} session cannot be marked no-show.`,
        code: 'invalid_status_transition',
        status: existing.rows[0].status,
      });
    }

    // Mark session as no-show
    const result = await db.query(
      `UPDATE consulting_sessions
       SET status = 'no_show', updated_at = NOW()
       WHERE id = $1 AND status = $2
       RETURNING *`,
      [sessionId, existing.rows[0].status]
    );
    if (result.rows.length === 0) {
      return res.status(409).json({ error: 'The session changed state. Reload and retry.', code: 'invalid_status_transition' });
    }

    // Keep the scheduler mirror row consistent when one exists.
    await db.query(
      `UPDATE consulting_sessions_scheduled
       SET status = 'no_show', updated_at = NOW()
       WHERE session_id = $1 AND status IN ('pending_confirmation', 'confirmed')`,
      [sessionId]
    );

    await logAdminAction({
      adminId: req.user?.id,
      action: 'consulting_session_no_show',
      targetType: 'consulting_session',
      targetId: String(sessionId),
      before: { status: existing.rows[0].status },
      after: { status: 'no_show' },
      req,
      throwOnError: true,
    });

    logger.info('Consulting session marked as no-show', {
      adminId: req.user?.id,
      sessionId,
    });

    return res.json({
      message: 'Session marked as no-show. Follow-up email will be sent to customer.',
      session: result.rows[0],
    });
  } catch (err) {
    logger.error('Error marking consulting session as no-show', { sessionId, err });
    return res.status(500).json({ error: 'Failed to mark session as no-show' });
  }
};

/**
 * Create a consulting request/session manually (admin-initiated)
 * POST /api/consulting/admin/requests/create
 * POST /api/consulting/admin/sessions/create
 */
// Dates from the admin scheduling controls are instants (ISO timestamps).
// Mirror UTC date/time with an explicit UTC timezone so the appointment's
// canonical slot and the requested instant cannot differ by a local offset.
async function insertInitialScheduledRow(client, sessionId, scheduledDate, consultantUserId, meetingUrl) {
  const iso = scheduledDate.toISOString();
  const result = await client.query(
    `INSERT INTO consulting_sessions_scheduled
       (session_id, scheduled_date, scheduled_time, duration_minutes,
        consultant_assigned_id, meeting_url, status, timezone)
     VALUES ($1, $2::date, $3::time, 120, $4, $5, 'confirmed', 'UTC')
     ON CONFLICT (session_id) DO NOTHING
     RETURNING id`,
    [sessionId, iso.slice(0, 10), iso.slice(11, 19), consultantUserId || null, meetingUrl ?? null],
  );
  if (!result.rows.length) {
    // A concurrent canonical booking wins; roll back the parent change.
    const error = new Error('Move the engagement date through an approved change request');
    error.code = 'scheduled_at_change_request_only';
    throw error;
  }
}

exports.createSessionManually = async (req, res) => {
  const {
    first_name, last_name, email, phone, business_name,
    service_tier = 'initial', description = '', areas_of_help = [],
    consultant_id, scheduled_at, meeting_url, status = 'pending',
  } = req.body;

  if (!email) return res.status(400).json({ error: 'Email is required' });
  if (!['pending', 'contacted', 'scheduled'].includes(status)) {
    return res.status(409).json({ error: 'Create a request before moving it through its existing lifecycle actions', code: 'invalid_initial_status' });
  }
  const scheduledDate = scheduled_at ? new Date(scheduled_at) : null;
  if (scheduled_at && Number.isNaN(scheduledDate.getTime())) {
    return res.status(400).json({ error: 'scheduled_at must be a valid date' });
  }
  if (status === 'scheduled' && !scheduledDate) {
    return res.status(400).json({ error: 'A scheduled session requires a date and time', code: 'scheduled_at_required' });
  }

  try {
    const outcome = await withTransaction(db, async (client) => {
      let consultantUserId = null;
      // consultant_id is the legacy consultants-table BIGINT id, not UUID.
      if (consultant_id) {
        const eligibility = await checkLegacyConsultantEligibility(client, consultant_id);
        if (!eligibility.eligible) {
          if (eligibility.code === 'consultant_not_found') {
            return { refusal: { status: 400, body: { error: 'Invalid consultant_id: no such consultant.' } } };
          }
          return { refusal: { status: 409, body: { error: 'This consultant is not eligible for a new assignment.', code: eligibility.code } } };
        }
        consultantUserId = eligibility.legacy.user_id || null;
      }
      const result = await client.query(
        `INSERT INTO consulting_sessions
           (first_name, last_name, email, phone, business_name, service_tier, description, areas_of_help,
            consultant_id, scheduled_at, meeting_url, status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW(),NOW())
         RETURNING *`,
        [
          first_name || '', last_name || '', email, phone || null, business_name || null,
          service_tier, description, areas_of_help.length ? areas_of_help : null,
          consultant_id || null, scheduledDate?.toISOString() || null, meeting_url || null, status,
        ]
      );
      const session = result.rows[0];
      // A proposed date for a pending request is not a booked appointment.
      // Only explicit initial scheduling creates the scheduler child.
      if (status === 'scheduled') {
        await insertInitialScheduledRow(client, session.id, scheduledDate, consultantUserId, meeting_url);
      }
      return { session };
    }, 'consulting_create_manual_session');
    if (outcome.refusal) return res.status(outcome.refusal.status).json(outcome.refusal.body);
    logger.info('Consulting session created manually', { adminId: req.user?.id, sessionId: outcome.session.id });
    return res.status(201).json(outcome.session);
  } catch (err) {
    logger.error('Error creating consulting session manually', { err });
    return res.status(500).json({ error: 'Failed to create session' });
  }
};

/**
 * Update request status (alias supporting body or param)
 * PATCH /api/consulting/admin/requests/:id/status
 */
exports.updateRequestStatusById = async (req, res) => {
  const { id } = req.params;
  const { status, scheduled_at, meeting_url, consultant_id } = req.body;

  if (!status) return res.status(400).json({ error: 'Status is required' });
  if (!VALID_CONSULTING_STATUSES.includes(status)) {
    return res.status(400).json({
      error: `Invalid status. Must be one of: ${VALID_CONSULTING_STATUSES.join(', ')}`,
    });
  }
  const scheduledDate = scheduled_at ? new Date(scheduled_at) : null;
  if (scheduled_at && Number.isNaN(scheduledDate.getTime())) {
    return res.status(400).json({ error: 'scheduled_at must be a valid date' });
  }
  const dateRefusal = {
    status: 400, body: {
      error: 'Move the engagement date through an approved change request',
      code: 'scheduled_at_change_request_only',
    },
  };

  try {
    const outcome = await withTransaction(db, async (client) => {
      const { rows: existing } = await client.query(
        'SELECT status, consultant_assigned_id FROM consulting_sessions WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!existing.length) return { refusal: { status: 404, body: { error: 'Request not found' } } };
      const previousStatus = existing[0].status;
      const statusRefusal = sessionStatusPatchRefusal(previousStatus, status);
      if (statusRefusal) return { refusal: statusRefusal };

      // The alias is an INITIAL scheduling entry point only. In particular
      // a same-status edit (including terminal status) or a return to
      // contacted cannot silently change an existing child appointment.
      if (scheduledDate) {
        if (status !== 'scheduled' || !['pending', 'contacted'].includes(previousStatus)) {
          return { refusal: dateRefusal };
        }
        const { rows: canonical } = await client.query(
          'SELECT id FROM consulting_sessions_scheduled WHERE session_id = $1 FOR UPDATE',
          [id],
        );
        if (canonical.length) return { refusal: dateRefusal };
      }

      const updates = ['status = $1', 'updated_at = NOW()'];
      const values = [status];
      let idx = 2;
      if (scheduledDate) { updates.push(`scheduled_at = $${idx++}`); values.push(scheduledDate.toISOString()); }
      if (meeting_url !== undefined) { updates.push(`meeting_url = $${idx++}`); values.push(meeting_url); }
      let consultantUserId = existing[0].consultant_assigned_id || null;
      // The legacy consultant ID stays in its BIGINT column, with the
      // eligible actual user UUID passed to the scheduler child.
      if (consultant_id) {
        const eligibility = await checkLegacyConsultantEligibility(client, consultant_id);
        if (!eligibility.eligible) {
          if (eligibility.code === 'consultant_not_found') {
            return { refusal: { status: 400, body: { error: 'Invalid consultant_id: no such consultant.' } } };
          }
          return { refusal: { status: 409, body: { error: 'This consultant is not eligible for a new assignment.', code: eligibility.code } } };
        }
        updates.push(`consultant_id = $${idx++}`); values.push(consultant_id);
        consultantUserId = eligibility.legacy.user_id || null;
      }
      values.push(id);
      const result = await client.query(
        `UPDATE consulting_sessions SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
        values
      );
      if (!result.rows.length) return { refusal: { status: 404, body: { error: 'Request not found' } } };

      // Parent update + new canonical appointment commit together. Never
      // overwrite a child (or its date/zone/meeting/duration) through this alias.
      if (scheduledDate) {
        await insertInitialScheduledRow(client, id, scheduledDate, consultantUserId, meeting_url);
      }
      return { session: result.rows[0], previousStatus };
    }, 'consulting_update_request_status');

    if (outcome.refusal) return res.status(outcome.refusal.status).json(outcome.refusal.body);
    try {
      await logAdminAction({
        adminId: req.user?.id,
        action: 'consulting_request_status_updated',
        targetType: 'consulting_session',
        targetId: String(id),
        before: { status: outcome.previousStatus },
        after: { status },
        req,
      });
    } catch (e) {}
    logger.info('Consulting request status updated', { adminId: req.user?.id, id, status });
    return res.json(outcome.session);
  } catch (err) {
    if (err.code === 'scheduled_at_change_request_only') {
      return res.status(dateRefusal.status).json(dateRefusal.body);
    }
    logger.error('Error updating request status by id', { id, err });
    return res.status(500).json({ error: 'Failed to update status' });
  }
};

/**
 * Enhanced getDashboardStats with more metrics
 */
exports.getEnhancedDashboardStats = async (req, res) => {
  try {
    const stats = await db.query(`
      SELECT
        (SELECT COUNT(*) FROM consulting_sessions WHERE status = 'pending') as pending_requests,
        (SELECT COUNT(*) FROM consulting_sessions WHERE status = 'scheduled') as scheduled_sessions,
        (SELECT COUNT(*) FROM consulting_sessions WHERE status = 'completed') as completed_sessions,
        (SELECT COUNT(*) FROM consulting_sessions WHERE status = 'cancelled') as cancelled_sessions,
        (SELECT COUNT(DISTINCT email) FROM consulting_sessions WHERE status IN ('scheduled','completed')) as total_clients,
        (SELECT AVG(nps_score) FROM consulting_session_feedback WHERE nps_score IS NOT NULL) as avg_nps, -- registry: consulting_avg_nps (feedback_trends is a rating trend, NOT an NPS source)
        (SELECT COALESCE(SUM(amount_cents),0) FROM consulting_payments WHERE status = 'completed' AND currency = 'USD') as total_revenue_cents,
        (SELECT COALESCE(SUM(amount_cents),0) FROM consulting_payments WHERE status IN ('pending','processing') AND currency = 'USD') as pending_revenue_cents,
        (SELECT COALESCE(SUM(amount_cents),0) FROM consulting_payments WHERE status = 'refunded' AND currency = 'USD') as refunded_cents,
        (SELECT COUNT(*) FROM consulting_payments WHERE access_blocked_at IS NOT NULL AND status IN ('pending','processing')) as blocked_payments,
        (SELECT COUNT(*) FROM consulting_purchases WHERE status = 'completed') as active_packages
    `);

    const s = stats.rows[0];
    const total = parseInt(s.completed_sessions) + parseInt(s.cancelled_sessions);
    const cancellationRate = total > 0 ? Math.round((parseInt(s.cancelled_sessions) / total) * 100) : 0;

    // G10-1 manual settlement leg (D-1449): the earnings report stays
    // honest about what is settled vs merely computed. total_revenue_cents
    // is gross client payments; the session-payout totals are consultant
    // shares, split into paid (two admins marked paid) and pending
    // (computed, not yet settled).
    const settlement = await getSettlementTotals();
    // D-1450: the *_cents revenue fields above are USD only (labelled USD in
    // the UI); every currency, USD included, is listed in revenue_by_currency
    // so nothing is summed across currencies.
    const { rows: revenueByCurrency } = await db.query(`
      SELECT currency,
             COALESCE(SUM(amount_cents) FILTER (WHERE status = 'completed'), 0)::bigint AS total_revenue_cents,
             COALESCE(SUM(amount_cents) FILTER (WHERE status IN ('pending','processing')), 0)::bigint AS pending_revenue_cents,
             COALESCE(SUM(amount_cents) FILTER (WHERE status = 'refunded'), 0)::bigint AS refunded_cents
        FROM consulting_payments
       GROUP BY currency
       ORDER BY currency
    `);
    const toInt = (v) => parseInt(v || 0, 10) || 0;
    return res.json({
      ...s,
      revenue_currency: BASE_CURRENCY,
      revenue_by_currency: (revenueByCurrency || []).map((row) => ({
        currency: String(row.currency || BASE_CURRENCY).trim().toUpperCase(),
        total_revenue_cents: toInt(row.total_revenue_cents),
        pending_revenue_cents: toInt(row.pending_revenue_cents),
        refunded_cents: toInt(row.refunded_cents),
      })),
      session_payout_currency: settlement.currency,
      session_payouts_by_currency: settlement.by_currency,
      cancellation_rate: cancellationRate,
      settled_session_payout_cents: settlement.settled_cents,
      settled_session_payout_count: settlement.settled_count,
      pending_session_payout_cents: settlement.pending_cents,
      pending_session_payout_count: settlement.pending_count,
    });
  } catch (err) {
    logger.error('Error fetching enhanced dashboard stats', { err });
    return res.status(500).json({ error: 'Failed to fetch stats' });
  }
};

/**
 * List all admin purchases
 * GET /api/consulting/admin/purchases
 */
exports.listPurchases = async (req, res) => {
  try {
    const result = await db.query(`
      SELECT cp.*, u.first_name, u.last_name, ${userContactRead.projectJoined(PURCHASE_CONTACT)}, pkg.name AS package_name, pkg.tier as package_tier, pkg.tier AS service_tier
      FROM consulting_purchases cp
      LEFT JOIN users u ON cp.user_id = u.id
      LEFT JOIN consulting_packages pkg ON cp.package_id = pkg.id
      ORDER BY cp.created_at DESC
      LIMIT 100
    `);
    return res.json(result.rows.map(row=>userContactRead.hydrateJoined(row,PURCHASE_CONTACT)));
  } catch (err) {
    logger.error('Error listing consulting purchases', { err });
    return res.status(500).json({ error: 'Failed to fetch purchases' });
  }
};

/**
 * List session payments for the admin payments page
 * GET /api/consulting/admin/payments
 * Group 10 Slice E (G10-39 residual, D-1430): POST /consulting/refund
 * existed server-side with no admin UI calling it. The refund action on
 * the payments page needs the consulting_payments rows themselves (the
 * purchases tab lists consulting_purchases, a different table), so this
 * endpoint lists them with the payer attached. Refunds stay on the
 * existing refund endpoint, which requires the issue_refunds grant and
 * refuses anything that is not a completed Stripe payment.
 */
exports.listPayments = async (req, res) => {
  try {
    const result = await db.query(`
      SELECT cp.id, cp.session_scheduled_id, cp.amount_cents, cp.currency, cp.service_tier,
             cp.status, cp.stripe_payment_intent_id, cp.refund_reason,
             cp.refunded_at, cp.created_at,
             cp.access_blocked_at, cp.access_blocked_reason, cp.charge_currency_fallback,
             cs.user_id AS payer_user_id, cs.email AS payer_email,
             cs.first_name AS payer_first_name, cs.last_name AS payer_last_name
        FROM consulting_payments cp
        LEFT JOIN consulting_sessions_scheduled css ON css.id = cp.session_scheduled_id
        LEFT JOIN consulting_sessions cs ON cs.id = css.session_id
       -- D-1452: payments held by the paying-access gate stay listed first
       -- for admin review, however old they are.
       ORDER BY (cp.access_blocked_at IS NOT NULL AND cp.status IN ('pending','processing')) DESC,
                cp.created_at DESC
       LIMIT 100
    `);
    return res.json(result.rows);
  } catch (err) {
    logger.error('Error listing consulting payments', { err });
    return res.status(500).json({ error: 'Failed to fetch payments' });
  }
};

/**
 * List all admin invoices
 * GET /api/consulting/admin/invoices
 */
// Review P3-1070: admins reconcile off-platform payments by marking an
// invoice paid. Linked purchases and scheduled sessions are settled in the
// same transaction so bookings (P3-1069) see the payment.
// G10-7 (D-768): a mark-paid conjures a completed consulting_payments row
// that satisfies the booking payment gate, so it is no longer a single
// admin's act. Two distinct admins must approve it first (maker-checker,
// mirroring the referral-commission approvals), the payment reference is
// required, and the audit write rides inside the transaction so a failed
// audit rolls the mark-paid back instead of being warned away.
const INVOICE_PAID_METHODS = new Set(['bank_transfer', 'check', 'cash', 'card_terminal', 'other']);

// D-2066: nobody approves or marks paid money that pays themselves.
// For an invoice, the interested party is the consultant assigned to
// its session: marking the invoice paid conjures the completed payment
// their session payout is computed from. Returns that consultant's
// user id, or null when the invoice has no session consultant.
async function invoiceSessionConsultantId(client, invoice) {
  if (!invoice?.session_scheduled_id) return null;
  const { rows } = await client.query(
    `SELECT COALESCE(css.consultant_assigned_id, cs.consultant_assigned_id) AS consultant_assigned_id
       FROM consulting_sessions_scheduled css
       LEFT JOIN consulting_sessions cs ON cs.id = css.session_id
      WHERE css.id = $1`,
    [invoice.session_scheduled_id]
  );
  return rows[0]?.consultant_assigned_id || null;
}

/**
 * Record one admin's approval of a mark-paid. The first call records the
 * first approver; the second must be a different admin and completes the
 * approval. A repeat call once both approvals exist replays the state.
 * POST /api/consulting/admin/invoices/:invoiceId/approve-mark-paid
 */
exports.approveMarkPaid = async (req, res) => {
  const invoiceId = Number(req.params.invoiceId);
  const adminId = req.user?.id || null;
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: 'Invalid invoice id' });
  if (!adminId) return res.status(401).json({ error: 'Authentication required' });
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, status, mark_paid_first_approver, mark_paid_second_approver, session_scheduled_id
       FROM consulting_invoices WHERE id = $1 FOR UPDATE`,
      [invoiceId]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Invoice not found' });
    }
    const invoice = rows[0];
    if (String(await invoiceSessionConsultantId(client, invoice)) === String(adminId)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'You cannot approve a mark-paid for your own session.', code: 'self_approval_forbidden' });
    }
    if (!['sent', 'overdue'].includes(invoice.status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Invoice is ${invoice.status}`, code: 'invalid_invoice_status', status: invoice.status });
    }
    if (invoice.mark_paid_first_approver && invoice.mark_paid_second_approver) {
      await client.query('ROLLBACK');
      return res.json({ invoiceId, approvals: 2, status: invoice.status });
    }
    if (!invoice.mark_paid_first_approver) {
      await client.query(
        `UPDATE consulting_invoices SET mark_paid_first_approver = $2, mark_paid_first_approved_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [invoiceId, adminId]
      );
      await logAdminAction({
        adminId, action: 'consulting_invoice_mark_paid_approved', targetType: 'consulting_invoice',
        targetId: String(invoiceId), req, client,
        before: { approvals: 0 }, after: { approvals: 1 },
      });
      await client.query('COMMIT');
      return res.json({ invoiceId, approvals: 1, status: invoice.status });
    }
    if (invoice.mark_paid_first_approver === adminId) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A second, different admin must approve this mark-paid', code: 'second_approver_required', approvals: 1 });
    }
    await client.query(
      `UPDATE consulting_invoices SET mark_paid_second_approver = $2, mark_paid_second_approved_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [invoiceId, adminId]
    );
    await logAdminAction({
      adminId, action: 'consulting_invoice_mark_paid_approved', targetType: 'consulting_invoice',
      targetId: String(invoiceId), req, client,
      before: { approvals: 1 }, after: { approvals: 2 },
    });
    await client.query('COMMIT');
    return res.json({ invoiceId, approvals: 2, status: invoice.status });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    logger.error('approveMarkPaid error', { error: err.message });
    return res.status(500).json({ error: 'Failed to approve mark-paid' });
  } finally {
    if (client) client.release();
  }
};

exports.markInvoicePaid = async (req, res) => {
  const invoiceId = Number(req.params.invoiceId);
  const method = String(req.body?.method || '');
  const reference = req.body?.reference ? String(req.body.reference).trim().slice(0, 200) : null;
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: 'Invalid invoice id' });
  if (!INVOICE_PAID_METHODS.has(method)) return res.status(400).json({ error: 'Invalid payment method', code: 'invalid_method' });
  if (!reference) return res.status(400).json({ error: 'Payment reference is required', code: 'reference_required' });
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE consulting_invoices
       SET status = 'paid', paid_at = NOW(), paid_method = $2, paid_reference = $3, paid_by = $4, updated_at = NOW()
       WHERE id = $1 AND status IN ('sent', 'overdue')
         AND mark_paid_first_approver IS NOT NULL
         AND mark_paid_second_approver IS NOT NULL
         AND mark_paid_first_approver <> mark_paid_second_approver
         AND NOT EXISTS (
           SELECT 1 FROM consulting_sessions_scheduled css
           LEFT JOIN consulting_sessions cs ON cs.id = css.session_id
           WHERE css.id = consulting_invoices.session_scheduled_id
             AND COALESCE(css.consultant_assigned_id, cs.consultant_assigned_id)
                 IN ($4, mark_paid_first_approver, mark_paid_second_approver)
         )
       RETURNING *`,
      [invoiceId, method, reference, req.user?.id || null]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      const { rows: cur } = await db.query('SELECT status, mark_paid_first_approver, mark_paid_second_approver, session_scheduled_id FROM consulting_invoices WHERE id = $1', [invoiceId]);
      if (!cur.length) return res.status(404).json({ error: 'Invoice not found' });
      const invoiceConsultantId = await invoiceSessionConsultantId(db, cur[0]);
      if (invoiceConsultantId && [req.user?.id, cur[0].mark_paid_first_approver, cur[0].mark_paid_second_approver]
        .some((actorId) => String(actorId) === String(invoiceConsultantId))) {
        return res.status(409).json({ error: 'You cannot mark paid an invoice for your own session, and neither approver may be the session consultant.', code: 'self_approval_forbidden' });
      }
      if (['sent', 'overdue'].includes(cur[0].status)) {
        const approvals = (cur[0].mark_paid_first_approver ? 1 : 0) + (cur[0].mark_paid_second_approver ? 1 : 0);
        return res.status(409).json({ error: 'Two distinct admins must approve this mark-paid first', code: 'mark_paid_not_approved', approvals });
      }
      return res.status(409).json({ error: `Invoice is ${cur[0].status}`, code: 'invalid_invoice_status', status: cur[0].status });
    }
    const invoice = rows[0];
    if (invoice.purchase_id) {
      await client.query(
        `UPDATE consulting_purchases SET status = 'completed', updated_at = NOW()
         WHERE id = $1 AND status = 'pending'`,
        [invoice.purchase_id]
      );
    }
    if (invoice.session_scheduled_id && !invoice.consulting_payment_id) {
      // G10-C3 (item 20, D-1422) / D-1450: off-platform invoice payments
      // are recorded in the invoice's own currency; written explicitly so
      // the row carries its own currency.
      const { rows: pay } = await client.query(
        `INSERT INTO consulting_payments (session_scheduled_id, amount_cents, service_tier, status, payment_method, currency)
         VALUES ($1, $2, COALESCE($3, 'off_platform'), 'completed', $4, $5)
         RETURNING id`,
        [invoice.session_scheduled_id, invoice.amount_cents, invoice.service_tier, `off_platform_${method}`,
          String(invoice.currency || BASE_CURRENCY).trim().toUpperCase()]
      );
      await client.query('UPDATE consulting_invoices SET consulting_payment_id = $2 WHERE id = $1', [invoice.id, pay[0].id]);
      invoice.consulting_payment_id = pay[0].id;
    }
    await logAdminAction({
      adminId: req.user?.id,
      action: 'consulting_invoice_marked_paid',
      targetType: 'consulting_invoice',
      targetId: String(invoice.id),
      req, client,
      before: { status: 'sent' },
      after: { status: 'paid', method, reference },
    });
    await client.query('COMMIT');
    return res.json(invoice);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    logger.error('markInvoicePaid error', { error: err.message });
    return res.status(500).json({ error: 'Failed to mark invoice paid' });
  } finally {
    if (client) client.release();
  }
};

/**
 * List session payout legs for the admin payments page
 * GET /api/consulting/admin/session-payouts
 * G10-1 manual settlement leg (D-1449): the payable created at session
 * completion, settled only by a two-approver mark-paid. No sweeper, no
 * rail attempt, no auto-correction touches these rows.
 */
exports.listSessionPayouts = async (req, res) => {
  try {
    const rows = await listSessionPayouts({ status: req.query?.status, consultantId: req.query?.consultantId });
    return res.json(rows);
  } catch (err) {
    logger.error('Error listing consulting session payouts', { err });
    return res.status(500).json({ error: 'Failed to fetch session payouts' });
  }
};

/**
 * D-1451: completed sessions that have a completed payment but no payout
 * row (the payment completed after the session did).
 * GET /api/consulting/admin/session-payouts/missing
 */
exports.listMissingSessionPayouts = async (req, res) => {
  try {
    return res.json(await listSessionsMissingPayout({ limit: req.query?.limit }));
  } catch (err) {
    logger.error('Error listing sessions missing a payout', { err });
    return res.status(500).json({ error: 'Failed to fetch sessions missing a payout' });
  }
};

/**
 * D-1451: admin backfill of a missing session payout. Creates the payable
 * with created_by = the acting admin, in one transaction with its audit row.
 * Idempotent: a session that already has a payout returns it (200,
 * created: false). Nothing is paid here; settlement stays the two-approver
 * mark-paid (D-1449).
 * POST /api/consulting/admin/sessions/:sessionId/payout-backfill
 */
exports.backfillSessionPayout = async (req, res) => {
  const sessionId = String(req.params.sessionId || '');
  const adminId = req.user?.id || null;
  if (!/^\d{1,18}$/.test(sessionId)) return res.status(400).json({ error: 'Invalid session id' });
  if (!adminId) return res.status(401).json({ error: 'Authentication required' });
  try {
    const result = await withTransaction(db, async (client) => {
      const outcome = await backfillSessionPayout(client, { sessionId, adminUserId: adminId });
      if (outcome.created) {
        await logAdminAction({
          adminId,
          action: 'consulting_session_payout_backfilled',
          targetType: 'consulting_session_payout',
          targetId: String(outcome.payout.id),
          description: `Backfilled the missing payout for consulting session ${sessionId}`,
          before: { payout: null },
          after: {
            session_id: outcome.payout.session_id,
            consultant_user_id: outcome.payout.consultant_user_id,
            gross_cents: outcome.payout.gross_cents,
            consultant_share_cents: outcome.payout.consultant_share_cents,
            currency_code: outcome.payout.currency_code,
            status: outcome.payout.status,
            payout_kind: outcome.payout.payout_kind || 'initial',
          },
          req,
          client,
        });
      }
      return outcome;
    }, 'backfill_consulting_session_payout');
    return res.status(result.created ? 201 : 200).json(result);
  } catch (err) {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    logger.error('Error backfilling consulting session payout', { sessionId, err });
    return res.status(500).json({ error: 'Failed to backfill the session payout' });
  }
};

/**
 * Record one admin's approval of a session-payout mark-paid. Mirrors
 * approveMarkPaid (G10-7) exactly: first call records the first
 * approver, the second must be a different admin and completes the
 * approval, a repeat call once both exist replays the state.
 * POST /api/consulting/admin/session-payouts/:payoutId/approve-mark-paid
 */
exports.approveSessionPayoutMarkPaid = async (req, res) => {
  const payoutId = String(req.params.payoutId || '');
  const adminId = req.user?.id || null;
  if (!payoutId) return res.status(400).json({ error: 'Invalid payout id' });
  if (!adminId) return res.status(401).json({ error: 'Authentication required' });
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM consulting_session_payouts WHERE id = $1 FOR UPDATE`,
      [payoutId]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Session payout not found' });
    }
    const payout = rows[0];
    if (payout.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Session payout is ${payout.status}`, code: 'invalid_payout_status', status: payout.status });
    }
    // D-2066: the recipient never approves their own payout, and the
    // session, payment, and refund-review state are rechecked here so
    // an approval cannot be banked against a refunded payment.
    if (String(payout.consultant_user_id) === String(adminId)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'You cannot approve your own payout.', code: 'self_approval_forbidden' });
    }
    const approveBlock = await payoutPayabilityBlock(client, payout);
    if (approveBlock) {
      await client.query('ROLLBACK');
      return res.status(409).json(approveBlock);
    }
    if (payout.mark_paid_first_approver && payout.mark_paid_second_approver) {
      await client.query('ROLLBACK');
      return res.json({ payoutId, approvals: 2, status: payout.status });
    }
    if (!payout.mark_paid_first_approver) {
      await client.query(
        `UPDATE consulting_session_payouts SET mark_paid_first_approver = $2, mark_paid_first_approved_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [payoutId, adminId]
      );
      await logAdminAction({
        adminId, action: 'consulting_session_payout_mark_paid_approved', targetType: 'consulting_session_payout',
        targetId: String(payoutId), req, client,
        before: { approvals: 0 }, after: { approvals: 1 },
      });
      await client.query('COMMIT');
      return res.json({ payoutId, approvals: 1, status: payout.status });
    }
    if (payout.mark_paid_first_approver === adminId) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A second, different admin must approve this mark-paid', code: 'second_approver_required', approvals: 1 });
    }
    await client.query(
      `UPDATE consulting_session_payouts SET mark_paid_second_approver = $2, mark_paid_second_approved_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [payoutId, adminId]
    );
    await logAdminAction({
      adminId, action: 'consulting_session_payout_mark_paid_approved', targetType: 'consulting_session_payout',
      targetId: String(payoutId), req, client,
      before: { approvals: 1 }, after: { approvals: 2 },
    });
    await client.query('COMMIT');
    return res.json({ payoutId, approvals: 2, status: payout.status });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    logger.error('approveSessionPayoutMarkPaid error', { error: err.message });
    return res.status(500).json({ error: 'Failed to approve mark-paid' });
  } finally {
    if (client) client.release();
  }
};

/**
 * Mark a session payout paid. Mirrors markInvoicePaid (G10-7): the
 * UPDATE predicate requires the row pending AND both approvers present
 * and different, so a single admin can never conjure a completed
 * payment; the reference is required; the method is allowlisted; the
 * audit write rides inside the transaction. Nothing moves money: this
 * records an off-platform settlement the admin performed elsewhere.
 * PATCH /api/consulting/admin/session-payouts/:payoutId/mark-paid
 */
exports.markSessionPayoutPaid = async (req, res) => {
  const payoutId = String(req.params.payoutId || '');
  const method = String(req.body?.method || '');
  const reference = req.body?.reference ? String(req.body.reference).trim().slice(0, 200) : null;
  if (!payoutId) return res.status(400).json({ error: 'Invalid payout id' });
  if (!INVOICE_PAID_METHODS.has(method)) return res.status(400).json({ error: 'Invalid payment method', code: 'invalid_method' });
  if (!reference) return res.status(400).json({ error: 'Payment reference is required', code: 'reference_required' });
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    // D-2066: lock and recheck before settling. The recipient cannot
    // mark their own payout paid, neither approver may be the
    // recipient (approvals banked before this rule do not count), and
    // the session, linked payment, and refund-review state must still
    // allow settlement. The UPDATE predicate repeats the approver
    // rules so the write itself fails closed.
    const { rows: lockedRows } = await client.query(
      `SELECT * FROM consulting_session_payouts WHERE id = $1 FOR UPDATE`,
      [payoutId]
    );
    if (!lockedRows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Session payout not found' });
    }
    const locked = lockedRows[0];
    if (locked.status === 'pending') {
      if (String(locked.consultant_user_id) === String(req.user?.id)
        || String(locked.mark_paid_first_approver) === String(locked.consultant_user_id)
        || String(locked.mark_paid_second_approver) === String(locked.consultant_user_id)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'You cannot mark your own payout paid, and neither approver may be the recipient.', code: 'self_approval_forbidden' });
      }
      const markBlock = await payoutPayabilityBlock(client, locked);
      if (markBlock) {
        await client.query('ROLLBACK');
        return res.status(409).json(markBlock);
      }
    }
    const { rows } = await client.query(
      `UPDATE consulting_session_payouts
       SET status = 'paid', paid_at = NOW(), paid_method = $2, paid_reference = $3, paid_by = $4, updated_at = NOW()
       WHERE id = $1 AND status = 'pending'
         AND mark_paid_first_approver IS NOT NULL
         AND mark_paid_second_approver IS NOT NULL
         AND mark_paid_first_approver <> mark_paid_second_approver
         AND mark_paid_first_approver <> consultant_user_id
         AND mark_paid_second_approver <> consultant_user_id
         AND $4 <> consultant_user_id
         AND refund_review_required_at IS NULL
       RETURNING *`,
      [payoutId, method, reference, req.user?.id || null]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      const payout = await getSessionPayoutById(payoutId);
      if (!payout) return res.status(404).json({ error: 'Session payout not found' });
      if (payout.status === 'pending') {
        return res.status(409).json({ error: 'Two distinct admins must approve this mark-paid first', code: 'mark_paid_not_approved', approvals: payout.approvals });
      }
      return res.status(409).json({ error: `Session payout is ${payout.status}`, code: 'invalid_payout_status', status: payout.status });
    }
    const payout = rows[0];
    await logAdminAction({
      adminId: req.user?.id,
      action: 'consulting_session_payout_marked_paid',
      targetType: 'consulting_session_payout',
      targetId: String(payout.id),
      req, client,
      before: { status: 'pending' },
      after: { status: 'paid', method, reference, consultant_share_cents: payout.consultant_share_cents },
    });
    await client.query('COMMIT');
    await notifyConsultantPaid(payout);
    return res.json(payout);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    logger.error('markSessionPayoutPaid error', { error: err.message });
    return res.status(500).json({ error: 'Failed to mark session payout paid' });
  } finally {
    if (client) client.release();
  }
};

/**
 * Send a draft invoice (B-1). An additional-fee draft is linked to its
 * engagement's scheduled row and restored to the fee's agreed currency
 * (legacy drafts were labelled with the column default) in the same
 * transaction, so the two-approver mark-paid settles it into
 * consulting_payments. A fee invoice whose engagement has no scheduled
 * row fails closed: sending it unlinked would collect money that can
 * never enter earnings. Non-fee drafts simply send.
 * POST /api/consulting/admin/invoices/:invoiceId/send
 */
exports.sendDraftInvoice = async (req, res) => {
  const invoiceId = Number(req.params.invoiceId);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: 'Invalid invoice id' });
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM consulting_invoices WHERE id = $1 FOR UPDATE`,
      [invoiceId]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Invoice not found' });
    }
    const invoice = rows[0];
    if (invoice.status !== 'draft') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Invoice is ${invoice.status}`, code: 'invalid_invoice_status', status: invoice.status });
    }
    const { rows: feeRows } = await client.query(
      `SELECT cr.session_id, cr.currency, css.id AS scheduled_id
         FROM consulting_change_requests cr
         LEFT JOIN consulting_sessions_scheduled css ON css.session_id = cr.session_id
        WHERE cr.invoice_id = $1 AND cr.request_type = 'additional_fee'
        LIMIT 1`,
      [invoiceId]
    );
    const fee = feeRows[0] || null;
    let scheduledId = invoice.session_scheduled_id || null;
    let currency = String(invoice.currency || BASE_CURRENCY).trim().toUpperCase();
    if (fee) {
      if (!fee.scheduled_id && !scheduledId) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'This additional-fee invoice cannot be sent until the engagement is scheduled, so the payment can settle to the consultant.',
          code: 'invoice_session_not_scheduled',
          sessionId: fee.session_id == null ? null : String(fee.session_id),
        });
      }
      scheduledId = scheduledId || fee.scheduled_id;
      currency = String(fee.currency || currency).trim().toUpperCase();
      if (!isChargeableCurrency(currency) || chargeAmountError(invoice.amount_cents, currency)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This fee cannot be invoiced in its currency', code: 'invalid_currency' });
      }
    }
    const { rows: updated } = await client.query(
      `UPDATE consulting_invoices
          SET status = 'sent', session_scheduled_id = $2, currency = $3, updated_at = NOW()
        WHERE id = $1 AND status = 'draft'
        RETURNING *`,
      [invoiceId, scheduledId, currency]
    );
    if (!updated.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Invoice is no longer a draft', code: 'invalid_invoice_status' });
    }
    await logAdminAction({
      adminId: req.user?.id,
      action: 'consulting_invoice_sent',
      targetType: 'consulting_invoice',
      targetId: String(invoiceId),
      req, client,
      before: { status: 'draft', currency: invoice.currency, session_scheduled_id: invoice.session_scheduled_id || null },
      after: { status: 'sent', currency, session_scheduled_id: scheduledId },
    });
    await client.query('COMMIT');
    return res.json(updated[0]);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    logger.error('sendDraftInvoice error', { error: err.message });
    return res.status(500).json({ error: 'Failed to send invoice' });
  } finally {
    if (client) client.release();
  }
};

/**
 * Void a pending session payout.
 * POST /api/consulting/admin/session-payouts/:payoutId/void
 *
 * D-2066: the manual leg of the refund/cancel policy. A pending
 * payable that should never settle (refunded client, cancelled
 * session, wrong amount) is voided with a required reason and an
 * audit row in the same transaction. A paid payable cannot be
 * voided: settled money is flagged for review, never clawed back by
 * a status flip. The recipient cannot void their own payable, so a
 * consultant-admin cannot quietly erase the record.
 */
exports.voidSessionPayout = async (req, res) => {
  const payoutId = String(req.params.payoutId || '');
  const adminId = req.user?.id || null;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
  if (!payoutId) return res.status(400).json({ error: 'Invalid payout id' });
  if (!adminId) return res.status(401).json({ error: 'Authentication required' });
  if (!reason) return res.status(400).json({ error: 'A reason is required to void a payout', code: 'reason_required' });
  try {
    const outcome = await withTransaction(db, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM consulting_session_payouts WHERE id = $1 FOR UPDATE`,
        [payoutId]
      );
      const payout = rows[0];
      if (!payout) return { status: 404, body: { error: 'Session payout not found' } };
      if (String(payout.consultant_user_id) === String(adminId)) {
        return { status: 409, body: { error: 'You cannot void your own payout.', code: 'self_approval_forbidden' } };
      }
      if (payout.status !== 'pending') {
        return {
          status: 409,
          body: {
            error: `A ${payout.status} payout cannot be voided.`,
            code: 'invalid_payout_status',
            status: payout.status,
          },
        };
      }
      const { rows: voidedRows } = await client.query(
        `UPDATE consulting_session_payouts
            SET status = 'void', voided_by = $3, voided_at = NOW(),
                void_reason = $2, refund_review_required_at = NULL,
                refund_review_reason = NULL, updated_at = NOW()
          WHERE id = $1 AND status = 'pending' RETURNING *`,
        [payoutId, reason, adminId]
      );
      await logAdminAction({
        adminId,
        action: 'consulting_session_payout_voided',
        targetType: 'consulting_session_payout',
        targetId: String(payoutId),
        description: `Voided session payout ${payoutId}: ${reason}`,
        before: { status: 'pending', consultant_share_cents: payout.consultant_share_cents, currency_code: payout.currency_code },
        after: { status: 'void', reason },
        req,
        client,
      });
      return { status: 200, body: voidedRows[0] };
    }, 'void_consulting_session_payout');
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    logger.error('voidSessionPayout error', { error: err.message });
    return res.status(500).json({ error: 'Failed to void session payout' });
  }
};

/**
 * Clear a refund-review hold or flag after admin review.
 * POST /api/consulting/admin/session-payouts/:payoutId/clear-refund-review
 *
 * D-2066: a partial refund holds a pending payable and any refund
 * flags a paid one. Clearing is the reviewed decision that the
 * payable may settle (pending) or that the paid flag needs no further
 * action; it takes a required reason, is audited, and the recipient
 * cannot clear their own hold.
 */
exports.clearSessionPayoutRefundReview = async (req, res) => {
  const payoutId = String(req.params.payoutId || '');
  const adminId = req.user?.id || null;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
  if (!payoutId) return res.status(400).json({ error: 'Invalid payout id' });
  if (!adminId) return res.status(401).json({ error: 'Authentication required' });
  if (!reason) return res.status(400).json({ error: 'A reason is required to clear a refund review', code: 'reason_required' });
  try {
    const outcome = await withTransaction(db, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM consulting_session_payouts WHERE id = $1 FOR UPDATE`,
        [payoutId]
      );
      const payout = rows[0];
      if (!payout) return { status: 404, body: { error: 'Session payout not found' } };
      if (String(payout.consultant_user_id) === String(adminId)) {
        return { status: 409, body: { error: 'You cannot clear the refund review on your own payout.', code: 'self_approval_forbidden' } };
      }
      if (!payout.refund_review_required_at) {
        return { status: 409, body: { error: 'This payout has no refund review outstanding.', code: 'no_refund_review' } };
      }
      const { rows: clearedRows } = await client.query(
        `UPDATE consulting_session_payouts
            SET refund_review_required_at = NULL, refund_review_reason = NULL,
                updated_at = NOW()
          WHERE id = $1 AND refund_review_required_at IS NOT NULL RETURNING *`,
        [payoutId]
      );
      await logAdminAction({
        adminId,
        action: 'consulting_session_payout_refund_review_cleared',
        targetType: 'consulting_session_payout',
        targetId: String(payoutId),
        description: `Cleared refund review on session payout ${payoutId}: ${reason}`,
        before: { refund_review_reason: payout.refund_review_reason || null, status: payout.status },
        after: { refund_review_required_at: null, reason },
        req,
        client,
      });
      return { status: 200, body: clearedRows[0] };
    }, 'clear_consulting_session_payout_refund_review');
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    logger.error('clearSessionPayoutRefundReview error', { error: err.message });
    return res.status(500).json({ error: 'Failed to clear refund review' });
  }
};

exports.listInvoices = async (req, res) => {
  try {
    const result = await db.query(`
      SELECT ci.*,
             COALESCE(ci.customer_name, TRIM(CONCAT(u.first_name, ' ', u.last_name))) AS client_name,
             ${userContactRead.encrypted ? userContactRead.projectJoined(INVOICE_CONTACT) : 'COALESCE(ci.customer_email, u.email) AS client_email'},
             pkg.name AS package_name,
             COALESCE(ci.service_tier, pkg.tier) AS service_tier,
             fee_cr.session_id AS fee_session_id,
             (fee_sched.id IS NOT NULL) AS fee_session_scheduled
      FROM consulting_invoices ci
      LEFT JOIN consulting_purchases cp ON ci.purchase_id = cp.id
      LEFT JOIN users u ON ci.user_id = u.id
      LEFT JOIN consulting_packages pkg ON cp.package_id = pkg.id
      LEFT JOIN consulting_change_requests fee_cr
        ON fee_cr.invoice_id = ci.id AND fee_cr.request_type = 'additional_fee'
      LEFT JOIN consulting_sessions_scheduled fee_sched
        ON fee_sched.session_id = fee_cr.session_id
      ORDER BY ci.issued_date DESC, ci.id DESC
      LIMIT 200
    `);
    return res.json(result.rows.map(row => {
      if (!userContactRead.encrypted) return row;
      const {canonical_email, ...safe}=userContactRead.hydrateJoined(row,INVOICE_CONTACT);
      return {...safe,client_email:safe.customer_email ?? canonical_email};
    }));
  } catch (err) {
    logger.error('Error listing consulting invoices', { err });
    return res.status(500).json({ error: 'Failed to fetch invoices' });
  }
};

/**
 * Generate a manual invoice for a client not in the system
 * POST /api/consulting/admin/invoices/generate-manual
 */
exports.generateManualInvoice = async (req, res) => {
  const { client_email, client_name, package_tier, amount_cents, notes, idempotency_key, currency: rawCurrency } = req.body;
  // D-1450: a manual invoice may be priced in any chargeable consulting
  // currency (default USD); amount_cents is in that currency's minor units.
  const invoiceCurrency = String(rawCurrency || BASE_CURRENCY).trim().toUpperCase();
  if (!isChargeableCurrency(invoiceCurrency)) {
    return res.status(400).json({ error: `${invoiceCurrency} cannot be used for a consulting invoice` });
  }
  if (!client_email || !client_name) {
    return res.status(400).json({ error: 'Client email and name required' });
  }
  // Strict amount validation: no `|| 0` coercion, reject negative/non-numeric.
  if (amount_cents === undefined || amount_cents === null || typeof amount_cents !== 'number' ||
      !Number.isInteger(amount_cents) || amount_cents < 0) {
    return res.status(400).json({ error: 'amount_cents must be a non-negative integer' });
  }
  if (amount_cents > 0 && chargeAmountError(amount_cents, invoiceCurrency)) {
    return res.status(400).json({ error: `Invalid ${invoiceCurrency} amount (${chargeAmountError(amount_cents, invoiceCurrency)})` });
  }
  try {
    // Idempotency guard: a repeated request with the same key returns the
    // original invoice instead of creating a duplicate.
    const idempotencyKey = idempotency_key ? String(idempotency_key) : null;
    if (idempotencyKey) {
      const { rows: dup } = await db.query(
        'SELECT * FROM consulting_invoices WHERE idempotency_key = $1 LIMIT 1',
        [idempotencyKey]
      );
      if (dup.length) {
        return res.json({ ...dup[0], client_email, client_name, duplicate: true });
      }
    }

    const invoiceNumber = await nextConsultingInvoiceNumber(db);
    const { rows: linkedUsers } = await db.query(
      userContactRead.encrypted
        ? `SELECT id, ${userContactRead.project(['email'])} FROM users WHERE ${userContactRead.emailLookup(client_email).where} AND is_active = TRUE LIMIT 1`
        : 'SELECT id FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND is_active = TRUE AND deleted_at IS NULL LIMIT 1',
      userContactRead.encrypted ? userContactRead.emailLookup(client_email).params : [client_email]
    );
    const linked = userContactRead.encrypted ? userContactRead.hydrate(linkedUsers[0],['email'],{matchedEmail:client_email}) : linkedUsers[0];
    const linkedUserId = linked?.id || null;

    const result = await db.query(
      `INSERT INTO consulting_invoices (
         user_id, invoice_number, amount_cents, status, issued_date, due_date,
         notes, idempotency_key, customer_email, customer_name, service_tier, currency
       )
       VALUES ($1, $2, $3, 'sent', CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days', $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        linkedUserId,
        invoiceNumber,
        amount_cents,
        notes || null,
        idempotencyKey,
        client_email.trim(),
        client_name.trim(),
        package_tier || null,
        invoiceCurrency,
      ]
    );

    // The branded template escapes interpolated values, so admin-supplied
    // input is safe here without a manual escaper.
    await sendConsultingNotification({
      to: client_email,
      subject: `Invoice ${invoiceNumber} - OxSteed Consulting`,
      title: `Invoice ${invoiceNumber}`,
      intro: `Dear ${client_name}, please find your invoice for consulting services attached. Please contact us if you have any questions.`,
      details: [
        { label: 'Invoice #', value: invoiceNumber },
        { label: 'Amount', value: formatConsultingMoney(amount_cents, invoiceCurrency, 'en') },
      ],
      logContext: { kind: 'manual_invoice', invoice_number: invoiceNumber },
    });

    try {
      await logAdminAction({
        adminId: req.user?.id,
        action: 'consulting_manual_invoice_generated',
        targetType: 'consulting_invoice',
        targetId: String(result.rows[0].id),
        description: `Manual consulting invoice ${invoiceNumber} for ${client_email}`,
        after: { invoice_number: invoiceNumber, amount_cents, client_email },
        req,
      });
    } catch (e) {}

    logger.info('Manual invoice generated', { invoiceNumber, adminId: req.user?.id, client_email });
    return res.status(201).json({ ...result.rows[0], client_email, client_name });
  } catch (err) {
    logger.error('Error generating manual invoice', { err });
    return res.status(500).json({ error: 'Failed to generate invoice' });
  }
};

/**
 * Download an invoice as CSV (admin)
 * GET /api/consulting/admin/invoices/:invoiceId/download
 */
exports.downloadInvoice = async (req, res) => {
  const { invoiceId } = req.params;
  try {
    const result = await db.query(
      `SELECT ci.id, ci.purchase_id, ci.user_id, ci.invoice_number, ci.amount_cents, ci.currency, ci.issued_date, ci.due_date, ci.status, ci.notes, ci.created_at,
              pkg.name AS package_name, ${userContactRead.projectJoined(PURCHASE_CONTACT)}, u.first_name, u.last_name
       FROM consulting_invoices ci
       LEFT JOIN consulting_purchases cp ON cp.id = ci.purchase_id
       LEFT JOIN consulting_packages pkg ON pkg.id = cp.package_id
       LEFT JOIN users u ON u.id = ci.user_id
       WHERE ci.id = $1`,
      [invoiceId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const invoice = userContactRead.hydrateJoined(result.rows[0],PURCHASE_CONTACT);
    const invoiceName = `consulting-invoice-${invoice.invoice_number || invoice.id}.csv`;
    // ADM-152: every cell goes through csvRow so formula-injection prefixes
    // (=, +, -, @) in admin-supplied notes/name fields are neutralized.
    const csv = [
      csvRow(['invoice_id', 'invoice_number', 'amount_cents', 'currency', 'issued_date', 'due_date', 'status', 'package_name', 'customer_name', 'customer_email', 'notes', 'created_at']),
      csvRow([
        invoice.id,
        invoice.invoice_number || '',
        invoice.amount_cents || 0,
        String(invoice.currency || BASE_CURRENCY).trim().toUpperCase(),
        invoice.issued_date ? new Date(invoice.issued_date).toISOString() : '',
        invoice.due_date ? new Date(invoice.due_date).toISOString() : '',
        invoice.status || '',
        invoice.package_name || '',
        `${invoice.first_name || ''} ${invoice.last_name || ''}`.trim(),
        invoice.email || '',
        invoice.notes || '',
        new Date(invoice.created_at).toISOString(),
      ]),
    ].join('\n');

    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${invoiceName}"`,
      'Cache-Control': 'no-store',
    });
    return res.status(200).send(csv);
  } catch (err) {
    logger.error('Error downloading consulting invoice', { invoiceId, err });
    return res.status(500).json({ error: 'Failed to download invoice' });
  }
};

/**
 * Update consulting package (admin)
 * PATCH /api/consulting/admin/packages/:id
 */
exports.updatePackage = async (req, res) => {
  const { id } = req.params;
  const { name, description, base_price, session_count, is_active, prices } = req.body;
  try {
    // D-1450: per-currency prices, in each currency's minor units. A
    // non-USD consultant's session is charged in their currency only when
    // the package has a price in it; nothing is converted.
    let priceEntries = null;
    if (prices !== undefined) {
      const parsed = parsePriceMap(prices);
      if (parsed.error) return res.status(400).json({ error: parsed.error, code: 'invalid_package_prices' });
      priceEntries = parsed.entries;
    }
    const updates = [];
    const values = [];
    let idx = 1;

    // Both name columns are kept in step: listings and invoices read
    // consulting_packages.name, newer checkout code reads package_name.
    if (name !== undefined) { updates.push(`name = $${idx}`, `package_name = $${idx}`); values.push(name); idx++; }
    if (description !== undefined) { updates.push(`description = $${idx++}`); values.push(description); }
    if (base_price !== undefined) { updates.push(`base_price = $${idx++}`); values.push(base_price); }
    if (session_count !== undefined) { updates.push(`duration_hours = $${idx++}`); values.push(session_count); }
    if (is_active !== undefined) { updates.push(`is_active = $${idx++}`); values.push(is_active); }

    if (updates.length === 0 && !priceEntries) return res.status(400).json({ error: 'No fields to update' });

    values.push(id);
    if (!priceEntries) {
      const result = await db.query(
        `UPDATE consulting_packages SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
        values
      );

      if (result.rows.length === 0) return res.status(404).json({ error: 'Package not found' });
      return res.json(result.rows[0]);
    }

    const updated = await withTransaction(db, async (client) => {
      const locked = await client.query('SELECT * FROM consulting_packages WHERE id = $1 FOR UPDATE', [id]);
      if (!locked.rows.length) return null;
      let pkgRow = locked.rows[0];
      if (updates.length) {
        const result = await client.query(
          `UPDATE consulting_packages SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
          values
        );
        pkgRow = result.rows[0];
      }
      const { rows: beforePrices } = await client.query(
        'SELECT currency, amount_minor FROM consulting_package_prices WHERE package_id = $1 ORDER BY currency',
        [id]
      );
      for (const entry of priceEntries) {
        if (entry.amountMinor === null) {
          await client.query('DELETE FROM consulting_package_prices WHERE package_id = $1 AND currency = $2', [id, entry.currency]);
        } else {
          await client.query(
            `INSERT INTO consulting_package_prices (package_id, currency, amount_minor, updated_by)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (package_id, currency)
             DO UPDATE SET amount_minor = EXCLUDED.amount_minor, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
            [id, entry.currency, entry.amountMinor, req.user?.id || null]
          );
        }
      }
      const { rows: afterPrices } = await client.query(
        'SELECT currency, amount_minor FROM consulting_package_prices WHERE package_id = $1 ORDER BY currency',
        [id]
      );
      await logAdminAction({
        adminId: req.user?.id,
        action: 'consulting_package_prices_updated',
        targetType: 'consulting_package',
        targetId: String(id),
        description: `Consulting package ${id} currency prices updated`,
        before: { prices: beforePrices },
        after: { prices: afterPrices },
        req,
        client,
      });
      return { ...pkgRow, prices: afterPrices.map((p) => ({ currency: p.currency, amount_minor: Number(p.amount_minor) })) };
    }, 'update_consulting_package_prices');

    if (!updated) return res.status(404).json({ error: 'Package not found' });
    return res.json(updated);
  } catch (err) {
    logger.error('Error updating consulting package', { id, err });
    return res.status(500).json({ error: 'Failed to update package' });
  }
};

/**
 * Send session reminder email
 * POST /api/consulting/admin/sessions/:id/send-reminder
 */
exports.sendSessionReminder = async (req, res) => {
  const { id } = req.params;
  try {
    const result = await db.query(
      'SELECT * FROM consulting_sessions WHERE id = $1',
      [id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

    const session = result.rows[0];
    if (session.email) {
      const rendered = renderOxSteedEmail({
        language: 'en',
        preheader: 'Reminder: Your Consulting Session',
        eyebrow: 'OXSTEED CONSULTING',
        title: 'Consulting session reminder',
        intro: `Hi ${session.first_name || 'there'}, this is a reminder about your upcoming consulting session${session.scheduled_at ? ` on ${new Date(session.scheduled_at).toLocaleString()}` : ''}. Please reach out if you need to reschedule.`,
        ...(session.meeting_url ? { cta: { url: session.meeting_url, label: 'Join the session' } } : {}),
        footerText: 'The OxSteed Consulting Team',
      });
      // Review P3-844: sendEmail resolves { success: false } instead of
      // throwing, so the delivery result is checked before reporting success.
      const delivery = await sendEmail({
        to: session.email,
        subject: 'Reminder: Your Consulting Session',
        html: rendered.html,
        text: rendered.text,
      });
      if (delivery?.success !== true) {
        logger.error('Error sending session reminder', { id, error: delivery?.error || 'unknown' });
        return res.status(500).json({ error: 'Failed to send reminder' });
      }
    }

    await db.query('UPDATE consulting_sessions SET updated_at = NOW() WHERE id = $1', [id]);
    return res.json({ message: 'Reminder sent' });
  } catch (err) {
    logger.error('Error sending session reminder', { id, err });
    return res.status(500).json({ error: 'Failed to send reminder' });
  }
};

/**
 * Send follow-up email after session
 * POST /api/consulting/admin/sessions/:id/send-followup
 *
 * G10-26: the manual follow-up used to carry no feedback link at all.
 * It now mints a feedback token (on the scheduled row when one exists,
 * otherwise on the session itself) and links it, so the client can leave
 * feedback from the email just as they can from the cron's post-session
 * email. The send is recorded so the 18:00 cron does not email the same
 * session a second time: 'post_session' when the session is already
 * completed, 'custom' otherwise (a pre-completion manual send must not
 * suppress the post-session email that is still owed).
 */
exports.sendSessionFollowUp = async (req, res) => {
  const { id } = req.params;
  try {
    const result = await db.query('SELECT * FROM consulting_sessions WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

    const session = result.rows[0];
    if (session.email) {
      const minted = await mintFeedbackToken(db, session.id);
      const feedbackUrl = minted?.url || null;
      const feedbackLine = feedbackUrl
        ? `We would love to hear about your experience. Please share your feedback here (takes less than 2 minutes): ${feedbackUrl}`
        : 'We would love to hear about your experience. Reply to this email with any feedback.';
      const rendered = renderOxSteedEmail({
        language: 'en',
        preheader: 'Thank You - Consulting Session Follow-up',
        eyebrow: 'OXSTEED CONSULTING',
        title: 'Thank you for your session',
        intro: `Hi ${session.first_name || 'there'}, thank you for your consulting session with OxSteed. We hope it was valuable. Please review your action items and reach out if you have any questions about next steps. We look forward to supporting your business journey. ${feedbackLine}`,
        cta: feedbackUrl ? { url: feedbackUrl, label: 'Share your feedback' } : undefined,
        footerText: 'The OxSteed Consulting Team',
      });
      // Review P3-844: sendEmail resolves { success: false } instead of
      // throwing, so the delivery result is checked before reporting success.
      const delivery = await sendEmail({
        to: session.email,
        subject: 'Thank You - Consulting Session Follow-up',
        html: rendered.html,
        text: rendered.text,
      });
      if (delivery?.success !== true) {
        logger.error('Error sending follow-up email', { id, error: delivery?.error || 'unknown' });
        return res.status(500).json({ error: 'Failed to send follow-up' });
      }
      // Record the send so the cron does not repeat it for a completed
      // session; a manual send on a not-yet-completed session records as
      // 'custom' so the post-session email is still owed at completion.
      await recordFollowup(db, {
        scheduledId: minted?.scheduledId || null,
        sessionId: session.id,
        followupType: session.status === 'completed' ? 'post_session' : 'custom',
      }).catch((err) => logger.warn('Failed to record manual follow-up', { id, error: err.message }));
    }

    return res.json({ message: 'Follow-up email sent' });
  } catch (err) {
    logger.error('Error sending follow-up email', { id, err });
    return res.status(500).json({ error: 'Failed to send follow-up' });
  }
};
