'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const PAYOUT_CONTACT = [{ alias: 'u', prefix: 'contact', fields: { email: 'consultant_email' }, deleted: 'null' }];
/**
 * G10-1 session settlement leg, MANUAL (D-1449, Emile's call 2026-12-07).
 *
 * Session completion creates a real payable record for the consultant's
 * share, but nothing moves automatically: there is no sweeper, no Credit
 * or Stripe attempt, and no auto-correction of any ledger. Settlement is
 * an admin mark-paid under the G10-7 two-approver discipline (see
 * adminConsultingController approveSessionPayoutMarkPaid /
 * markSessionPayoutPaid). The payable is created atomically with the
 * completion inside completeSession's transaction, so a session is never
 * completed without its leg and a leg is never created without the
 * completion.
 *
 * Fail closed: no assigned consultant, no completed payment, or a
 * non-positive computed share creates NO row (null, not an error, not a
 * zero-amount payable). No payable, no mark-paid: the mark-paid UPDATE
 * predicate requires a pending row.
 *
 * The share is gross completed session payments minus the consultant's
 * effective cut (floor-aware, same effectiveCutBps the money path uses).
 * Refunded payments never count: only status 'completed' rows sum.
 */

const db = require('../db');
const logger = require('../utils/logger');
const { formatConsultingMoney } = require('./consultingCurrency');
const { getCutFloorBps, effectiveCutBps, defaultCutBps } = require('./consultantCutService');
const { sendNotification } = require('./notificationService');

const PAYOUT_STATUSES = ['pending', 'paid', 'void'];

function formatSessionPayout(row) {
  if (!row) return null;
  const approvals =
    (row.mark_paid_first_approver ? 1 : 0) + (row.mark_paid_second_approver ? 1 : 0);
  return {
    id: row.id,
    session_id: Number(row.session_id),
    consulting_payment_id: row.consulting_payment_id == null ? null : Number(row.consulting_payment_id),
    consultant_user_id: row.consultant_user_id,
    gross_cents: Number(row.gross_cents),
    oxsteed_cut_bps: Number(row.oxsteed_cut_bps),
    consultant_share_cents: Number(row.consultant_share_cents),
    currency_code: row.currency_code,
    status: row.status,
    payout_kind: row.payout_kind || 'initial',
    settlement_type: row.settlement_type,
    approvals,
    mark_paid_first_approver: row.mark_paid_first_approver || null,
    mark_paid_first_approved_at: row.mark_paid_first_approved_at || null,
    mark_paid_second_approver: row.mark_paid_second_approver || null,
    mark_paid_second_approved_at: row.mark_paid_second_approved_at || null,
    paid_method: row.paid_method || null,
    paid_reference: row.paid_reference || null,
    paid_by: row.paid_by || null,
    paid_at: row.paid_at || null,
    voided_by: row.voided_by || null,
    voided_at: row.voided_at || null,
    void_reason: row.void_reason || null,
    refund_review_required_at: row.refund_review_required_at || null,
    refund_review_reason: row.refund_review_reason || null,
    created_by: row.created_by || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Create the payable for a session that just transitioned to 'completed'.
 * MUST be called inside the caller's transaction (client is the
 * transaction client) so the row commits atomically with the status
 * change. Returns the created (or pre-existing, on re-completion) row, or
 * null when there is nothing to pay (no consultant assigned, no completed
 * payment, or a non-positive computed share).
 *
 * session: { id, consultant_assigned_id } from the completed session row.
 */
async function createPayoutForCompletedSession(client, { session, adminUserId, onSkip = null }) {
  const sessionId = session?.id;
  // onSkip(reason) lets a caller (the admin backfill) say why no payable
  // was created; the completion path ignores it.
  const skip = (reason) => { if (onSkip) onSkip(reason); return null; };
  let consultantUserId = session?.consultant_assigned_id;
  if (!sessionId) throw new Error('createPayoutForCompletedSession requires the session id');
  if (!adminUserId) {
    throw new Error('createPayoutForCompletedSession requires the completing admin user id');
  }
  // Serialize payable creation per session inside the caller's
  // transaction. The initial row also has a partial unique index, but
  // supplemental creation is a read-then-insert over payment coverage:
  // two concurrent backfills must not both see the same uncovered
  // payment and both create a payable for it.
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext($1))`,
    [`consulting_session_payout:${sessionId}`]
  );
  // The payment gate reads COALESCE(scheduled row, session) for the assigned
  // consultant, so a consultant set only on the scheduled row is still the
  // one being paid. Fall back to it rather than silently creating no payable.
  if (!consultantUserId) {
    const { rows: scheduledRows } = await client.query(
      `SELECT consultant_assigned_id FROM consulting_sessions_scheduled
        WHERE session_id = $1 AND consultant_assigned_id IS NOT NULL
        ORDER BY id DESC LIMIT 1`,
      [sessionId]
    );
    consultantUserId = scheduledRows[0]?.consultant_assigned_id || null;
  }
  if (!consultantUserId) {
    logger.warn('Session completed with no consultant assigned; no payout row created', { sessionId });
    return skip('no_consultant');
  }

  // Existing rows, locked: the initial payable and any supplementals.
  // Item 533 (D-2285): creation no longer stops at "a row exists". A
  // completed payment not covered by a non-void row (an additional fee
  // paid after completion, or a new fee after a void) gets a
  // supplemental payable for its share only, through this same manual
  // path. A payment covered by a pending or paid row is never payable
  // again, so replaying completion or backfill creates nothing.
  const { rows: existingPayouts } = await client.query(
    `SELECT * FROM consulting_session_payouts
      WHERE session_id = $1
      ORDER BY created_at ASC, id ASC
      FOR UPDATE`,
    [sessionId]
  );
  const nonVoidPayouts = existingPayouts.filter((row) => row.status !== 'void');
  const latestPayout = nonVoidPayouts[nonVoidPayouts.length - 1]
    || existingPayouts[existingPayouts.length - 1]
    || null;

  const { rows: coverageRows } = await client.query(
    `SELECT cpp.payout_id, cpp.consulting_payment_id
       FROM consulting_session_payout_payments cpp
       JOIN consulting_session_payouts p ON p.id = cpp.payout_id
      WHERE p.session_id = $1`,
    [sessionId]
  );
  const coverageByPayout = new Map();
  for (const row of coverageRows) {
    const key = String(row.payout_id);
    if (!coverageByPayout.has(key)) coverageByPayout.set(key, new Set());
    coverageByPayout.get(key).add(String(row.consulting_payment_id));
  }
  const coveredPaymentIds = new Set();
  for (const payout of nonVoidPayouts) {
    for (const paymentId of coverageByPayout.get(String(payout.id)) || []) {
      coveredPaymentIds.add(paymentId);
    }
  }
  // A non-void row with no coverage rows is a legacy row the migration
  // could not backfill (its payments were refunded or gone) or one an
  // older binary created during a rolling deploy. Exact coverage is
  // unknowable, so fail closed: payments created at or before such a
  // row are treated as covered by it, and only later payments can
  // become supplemental. This can under-pay, never double-pay.
  const legacyPayouts = nonVoidPayouts.filter(
    (payout) => !(coverageByPayout.get(String(payout.id))?.size > 0)
  );

  // Gross completed payments for this session's scheduled rows.
  // Refunded rows never count (status filter), and a payment that was
  // never completed pays nothing.
  const { rows: paymentRows } = await client.query(
    `SELECT cp.id, cp.amount_cents, cp.currency AS currency_code, cp.created_at
       FROM consulting_payments cp
       JOIN consulting_sessions_scheduled css ON css.id = cp.session_scheduled_id
      WHERE css.session_id = $1 AND cp.status = 'completed'
      ORDER BY cp.created_at DESC, cp.id DESC`,
    [sessionId]
  );
  if (paymentRows.length === 0) {
    logger.warn('Session completed with no completed payment; no payout row created', { sessionId });
    return skip('no_completed_payment');
  }
  const uncoveredPayments = paymentRows.filter((payment) => {
    if (coveredPaymentIds.has(String(payment.id))) return false;
    return !legacyPayouts.some((payout) => {
      if (!payment.created_at || !payout.created_at) return true;
      return new Date(payment.created_at) <= new Date(payout.created_at);
    });
  });
  if (uncoveredPayments.length === 0) {
    // Everything completed is already covered by a pending or paid
    // row: re-completion and backfill replay return that row and
    // create nothing.
    return formatSessionPayout(latestPayout);
  }
  // Fail closed on the ambiguous states an admin must resolve first:
  // a refund review outstanding on an existing row, or the session
  // now assigned to a different consultant than the one the existing
  // payable pays. Creating a supplemental around either could pay
  // the wrong person or route around the hold.
  if (nonVoidPayouts.some((payout) => payout.refund_review_required_at)) {
    logger.warn('Session payout held for refund review; no supplemental created', { sessionId });
    return skip('refund_review_required');
  }
  if (nonVoidPayouts.length > 0
    && String(latestPayout.consultant_user_id) !== String(consultantUserId)) {
    logger.warn('Session consultant changed since the existing payout; no supplemental created', { sessionId });
    return skip('consultant_changed');
  }
  // One payable is one currency, computed over the uncovered payments
  // only. Refuse to add amounts across currencies; an admin settles
  // such a session by hand. A supplemental in a different currency
  // than the initial row is fine: it carries its own currency.
  const currencies = new Set(uncoveredPayments.map((row) => String(row.currency_code || 'USD').toUpperCase()));
  if (currencies.size > 1) {
    logger.error('Uncovered session payments span multiple currencies; no payout row created', { sessionId, currencies: [...currencies] });
    return skip('mixed_currencies');
  }
  const grossCents = uncoveredPayments.reduce((sum, row) => sum + (Number(row.amount_cents) || 0), 0);
  if (grossCents <= 0) return skip('no_positive_amount');
  const currencyCode = [...currencies][0];
  const paymentId = uncoveredPayments[0].id;

  // The consultant's effective cut (floor-aware, same as the money path).
  const { rows: profileRows } = await client.query(
    `SELECT default_oxsteed_cut_bps, cut_below_floor_approved_bps
       FROM consultant_contractor_profiles WHERE user_id = $1`,
    [consultantUserId]
  );
  const profile = profileRows[0] || {};
  const floorBps = await getCutFloorBps();
  const cutBps = effectiveCutBps(
    profile.default_oxsteed_cut_bps ?? defaultCutBps(),
    floorBps,
    profile.cut_below_floor_approved_bps
  );
  const shareCents = Math.round((grossCents * (10000 - cutBps)) / 10000);
  if (shareCents <= 0) return skip('no_positive_share');

  const payoutKind = existingPayouts.length > 0 ? 'supplemental' : 'initial';
  const { rows } = await client.query(
    `INSERT INTO consulting_session_payouts
       (session_id, consulting_payment_id, consultant_user_id,
        gross_cents, oxsteed_cut_bps, consultant_share_cents,
        currency_code, status, settlement_type, created_by, payout_kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', 'manual', $8, $9)
     ON CONFLICT (session_id) WHERE payout_kind = 'initial' DO NOTHING
     RETURNING *`,
    [sessionId, paymentId, consultantUserId, grossCents, cutBps, shareCents, currencyCode, adminUserId, payoutKind]
  );
  if (!rows[0]) {
    // Lost an initial-row race outside the advisory lock's reach:
    // return the row that won, create no coverage of our own.
    const { rows: existing } = await client.query(
      `SELECT * FROM consulting_session_payouts
        WHERE session_id = $1
        ORDER BY (status = 'void') ASC, created_at DESC
        LIMIT 1`,
      [sessionId]
    );
    return formatSessionPayout(existing[0]);
  }
  // Record exactly which payments this row's gross covers, in the
  // same transaction, so no later supplemental can pay them again.
  for (const payment of uncoveredPayments) {
    await client.query(
      `INSERT INTO consulting_session_payout_payments (payout_id, consulting_payment_id)
       VALUES ($1, $2)
       ON CONFLICT (payout_id, consulting_payment_id) DO NOTHING`,
      [rows[0].id, payment.id]
    );
  }
  return formatSessionPayout(rows[0]);
}

/**
 * Admin backfill (D-1451, D-2285): create the missing payable for a
 * session that completed before its payment did, or the supplemental
 * payable for completed payments no non-void row covers (an
 * additional fee paid after completion or after a void). Same
 * computation as completion, with created_by set to the acting admin.
 * Idempotent: when every completed payment is already covered, the
 * existing row returns with created: false and nothing is created.
 * MUST run inside the caller's transaction.
 *
 * Returns { created, payout } or throws an Error with .status/.code.
 */
async function backfillSessionPayout(client, { sessionId, adminUserId }) {
  const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
  if (!adminUserId) throw fail(401, 'auth_required', 'Authentication required');
  const { rows: sessionRows } = await client.query(
    `SELECT id, status, consultant_assigned_id FROM consulting_sessions WHERE id = $1 FOR UPDATE`,
    [sessionId]
  );
  const session = sessionRows[0];
  if (!session) throw fail(404, 'session_not_found', 'Session not found');
  if (session.status !== 'completed') {
    throw fail(409, 'session_not_completed', 'Only a completed session can have its payout backfilled.');
  }
  const { rows: existing } = await client.query(
    `SELECT * FROM consulting_session_payouts
      WHERE session_id = $1
      ORDER BY created_at ASC, id ASC`,
    [sessionId]
  );
  const existingIds = new Set(existing.map((row) => String(row.id)));
  let reason = null;
  const payout = await createPayoutForCompletedSession(client, {
    session: { id: session.id, consultant_assigned_id: session.consultant_assigned_id },
    adminUserId,
    onSkip: (r) => { reason = r; },
  });
  if (!payout) {
    // A session whose only row is void and which has no completed
    // payment left keeps the old idempotent shape: the void row
    // returns with created: false instead of an error.
    if (existing.length > 0 && reason === 'no_completed_payment') {
      const latest = existing.filter((row) => row.status !== 'void').pop()
        || existing[existing.length - 1];
      return { created: false, payout: formatSessionPayout(latest) };
    }
    throw fail(409, `payout_backfill_${reason || 'not_payable'}`, {
      no_consultant: 'No consultant is assigned to this session.',
      no_completed_payment: 'This session has no completed payment yet.',
      mixed_currencies: 'This session was paid in more than one currency; settle it by hand.',
      no_positive_amount: 'This session has no positive completed payment.',
      no_positive_share: "The consultant's share for this session is zero.",
      refund_review_required: 'An existing payout for this session is held for refund review. Resolve the hold before backfilling.',
      consultant_changed: 'The session consultant changed since the existing payout. Settle the additional payment by hand.',
    }[reason] || 'Nothing is payable for this session.');
  }
  return { created: !existingIds.has(String(payout.id)), payout };
}

/**
 * Completed sessions with at least one completed payment no non-void
 * payout row covers: the sessions an admin can backfill (D-1451),
 * including supplemental candidates whose initial row exists but an
 * additional fee landed after it (D-2285). Amounts aggregate the
 * uncovered payments only. Newest completion first.
 */
async function listSessionsMissingPayout({ limit = 100 } = {}) {
  const { rows } = await db.query(
    `SELECT cs.id AS session_id,
            cs.first_name AS client_first_name, cs.last_name AS client_last_name, cs.email AS client_email,
            cs.updated_at AS session_updated_at,
            COALESCE(cs.consultant_assigned_id, (
              SELECT css2.consultant_assigned_id FROM consulting_sessions_scheduled css2
               WHERE css2.session_id = cs.id AND css2.consultant_assigned_id IS NOT NULL
               ORDER BY css2.id DESC LIMIT 1
            )) AS consultant_user_id,
            ARRAY_AGG(DISTINCT cp.currency) AS currencies,
            COALESCE(SUM(cp.amount_cents), 0)::bigint AS gross_cents,
            COUNT(cp.id)::int AS completed_payments,
            MAX(cp.updated_at) AS last_payment_at,
            EXISTS (
              SELECT 1 FROM consulting_session_payouts p
               WHERE p.session_id = cs.id AND p.status <> 'void'
            ) AS has_existing_payout,
            EXISTS (
              SELECT 1 FROM consulting_session_payouts p
               WHERE p.session_id = cs.id AND p.status <> 'void'
                 AND p.refund_review_required_at IS NOT NULL
            ) AS refund_review_required
       FROM consulting_sessions cs
       JOIN consulting_sessions_scheduled css ON css.session_id = cs.id
       JOIN consulting_payments cp ON cp.session_scheduled_id = css.id AND cp.status = 'completed'
      WHERE cs.status = 'completed'
        AND NOT EXISTS (
          SELECT 1
            FROM consulting_session_payout_payments cpp
            JOIN consulting_session_payouts p ON p.id = cpp.payout_id
           WHERE cpp.consulting_payment_id = cp.id AND p.status <> 'void'
        )
        AND NOT EXISTS (
          SELECT 1 FROM consulting_session_payouts p
           WHERE p.session_id = cs.id AND p.status <> 'void'
             AND p.created_at >= cp.created_at
             AND NOT EXISTS (
               SELECT 1 FROM consulting_session_payout_payments cpp
                WHERE cpp.payout_id = p.id
             )
        )
      GROUP BY cs.id
      ORDER BY cs.updated_at DESC
      LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 100, 1), 500)]
  );
  return rows.map((row) => {
    const currencies = (row.currencies || []).filter(Boolean).map((c) => String(c).trim().toUpperCase());
    return {
      session_id: row.session_id,
      client_name: [row.client_first_name, row.client_last_name].filter(Boolean).join(' ') || null,
      client_email: row.client_email || null,
      consultant_user_id: row.consultant_user_id || null,
      currency: currencies.length === 1 ? currencies[0] : null,
      currencies,
      gross_cents: currencies.length === 1 ? Number(row.gross_cents) : null,
      completed_payments: row.completed_payments,
      last_payment_at: row.last_payment_at,
      session_updated_at: row.session_updated_at,
      has_existing_payout: row.has_existing_payout === true,
      refund_review_required: row.refund_review_required === true,
    };
  });
}

async function getSessionPayoutById(payoutId) {
  const { rows } = await db.query(
    `SELECT * FROM consulting_session_payouts WHERE id = $1`,
    [payoutId]
  );
  return formatSessionPayout(rows[0]);
}

async function getSessionPayoutBySessionId(sessionId) {
  // A session can hold an initial row plus supplementals (D-2285);
  // the representative row is the newest non-void one.
  const { rows } = await db.query(
    `SELECT * FROM consulting_session_payouts
      WHERE session_id = $1
      ORDER BY (status = 'void') ASC, created_at DESC
      LIMIT 1`,
    [sessionId]
  );
  return formatSessionPayout(rows[0]);
}

async function listSessionPayouts({ status, consultantId, limit = 100 } = {}) {
  const conditions = [];
  const params = [];
  if (status && PAYOUT_STATUSES.includes(status)) {
    params.push(status);
    conditions.push(`p.status = $${params.length}`);
  }
  if (consultantId) {
    params.push(consultantId);
    conditions.push(`p.consultant_user_id = $${params.length}`);
  }
  params.push(Math.max(1, Math.min(200, Number(limit) || 100)));
  const { rows } = await db.query(
    `SELECT p.*,
            cs.user_id AS client_user_id, cs.email AS client_email,
            cs.first_name AS client_first_name, cs.last_name AS client_last_name,
            cs.service_tier AS session_service_tier,
            u.first_name AS consultant_first_name, u.last_name AS consultant_last_name,
            ${contactRead.encrypted ? contactRead.projectJoined(PAYOUT_CONTACT) : 'u.email AS consultant_email'}
       FROM consulting_session_payouts p
       LEFT JOIN consulting_sessions cs ON cs.id = p.session_id
       LEFT JOIN users u ON u.id = p.consultant_user_id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY p.created_at DESC
      LIMIT $${params.length}`,
    params
  );
  return rows.map(row => contactRead.hydrateJoined(row, PAYOUT_CONTACT)).map((row) => ({
    ...formatSessionPayout(row),
    client_name: [row.client_first_name, row.client_last_name].filter(Boolean).join(' ') || null,
    client_email: row.client_email || null,
    consultant_name:
      [row.consultant_first_name, row.consultant_last_name].filter(Boolean).join(' ') || null,
    consultant_email: row.consultant_email || null,
    session_service_tier: row.session_service_tier || null,
  }));
}

async function listSessionPayoutsForConsultant(consultantUserId, { limit = 50 } = {}) {
  const { rows } = await db.query(
    `SELECT p.*,
            cs.first_name AS client_first_name, cs.last_name AS client_last_name,
            cs.service_tier AS session_service_tier, cs.scheduled_at AS session_scheduled_at
       FROM consulting_session_payouts p
       LEFT JOIN consulting_sessions cs ON cs.id = p.session_id
      WHERE p.consultant_user_id = $1
      ORDER BY p.created_at DESC
      LIMIT $2`,
    [consultantUserId, Math.max(1, Math.min(100, Number(limit) || 50))]
  );
  return rows.map((row) => ({
    ...formatSessionPayout(row),
    client_name: [row.client_first_name, row.client_last_name].filter(Boolean).join(' ') || null,
    session_service_tier: row.session_service_tier || null,
    session_scheduled_at: row.session_scheduled_at || null,
  }));
}

/**
 * Settled vs computed totals. The earnings report must never present a
 * computed share as earnings: settled is what two admins marked paid,
 * pending is computed but unsettled. Both are consultant-share cents.
 */
async function getSettlementTotals({ consultantId } = {}) {
  const params = [];
  const where = consultantId ? `WHERE consultant_user_id = $1` : '';
  if (consultantId) params.push(consultantId);
  // D-1450: payouts are per currency and never summed across currencies.
  const { rows } = await db.query(
    `SELECT
        currency_code,
        COUNT(*) FILTER (WHERE status = 'paid')::int AS settled_count,
        COALESCE(SUM(consultant_share_cents) FILTER (WHERE status = 'paid'), 0)::bigint AS settled_cents,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
        COALESCE(SUM(consultant_share_cents) FILTER (WHERE status = 'pending'), 0)::bigint AS pending_cents
       FROM consulting_session_payouts ${where}
      GROUP BY currency_code
      ORDER BY currency_code`,
    params
  );
  const cents = (value) => parseInt(value || 0, 10) || 0;
  const byCurrency = (rows || []).map((row) => ({
    currency: String(row.currency_code || 'USD').trim().toUpperCase(),
    settled_count: row.settled_count || 0,
    settled_cents: cents(row.settled_cents),
    pending_count: row.pending_count || 0,
    pending_cents: cents(row.pending_cents),
  }));
  const counts = byCurrency.reduce((acc, row) => ({
    settled_count: acc.settled_count + row.settled_count,
    pending_count: acc.pending_count + row.pending_count,
  }), { settled_count: 0, pending_count: 0 });
  // One currency (or none): the amount fields are that currency's totals.
  // Several: the amount fields are null and by_currency carries the totals,
  // so no caller can render a cross-currency sum under one symbol.
  const single = byCurrency.length <= 1;
  return {
    ...counts,
    currency: single ? (byCurrency[0]?.currency || 'USD') : null,
    settled_cents: single ? (byCurrency[0]?.settled_cents || 0) : null,
    pending_cents: single ? (byCurrency[0]?.pending_cents || 0) : null,
    by_currency: byCurrency,
  };
}

// Amount text in the payout's own currency, precision and the recipient's
// language (D-1450): JPY renders with no decimals, KWD with three.
function formatPayoutAmount(cents, currencyCode, language = 'en') {
  return formatConsultingMoney(cents, String(currencyCode || 'USD').toUpperCase(), language);
}

/**
 * D-2066: what a refund does to the session payables, inside the
 * refund transaction. Fail closed, never a clawback. With
 * supplemental rows (D-2285) every non-void row for the session is
 * treated the same way, because the refund path does not prove which
 * row's coverage the refunded payment sat in:
 * - pending payable and no completed payment remains for the session:
 *   the payable is voided, so it can never be marked paid.
 * - pending payable but other completed payments remain: the payable
 *   amount may overstate the share, so it is held for admin review
 *   (approve and mark-paid refuse while the flag stands). An admin
 *   voids it or clears the hold with a reason.
 * - paid payable: flagged for admin review only. Money already settled
 *   off-platform is never reversed automatically.
 * Returns { action, payout, payouts } where action is the strongest
 * outcome ('voided' over 'held' over 'flagged_paid') and payout is
 * the first row that outcome touched, preserving the single-row
 * shape callers audit.
 */
async function applyRefundToSessionPayout(client, { sessionId, actorUserId, reason }) {
  if (!sessionId) return { action: 'none', payout: null, payouts: [] };
  const { rows } = await client.query(
    `SELECT * FROM consulting_session_payouts
      WHERE session_id = $1
      ORDER BY created_at ASC, id ASC
      FOR UPDATE`,
    [sessionId]
  );
  const nonVoid = rows.filter((row) => row.status !== 'void');
  if (nonVoid.length === 0) {
    return { action: 'none', payout: formatSessionPayout(rows[rows.length - 1]), payouts: [] };
  }
  const reviewReason = String(reason || 'payment_refunded').slice(0, 500);
  const { rows: remainingRows } = await client.query(
    `SELECT COALESCE(SUM(cp.amount_cents), 0)::bigint AS remaining_cents
       FROM consulting_payments cp
       JOIN consulting_sessions_scheduled css ON css.id = cp.session_scheduled_id
      WHERE css.session_id = $1 AND cp.status = 'completed'`,
    [sessionId]
  );
  const remainingCents = Number(remainingRows[0]?.remaining_cents) || 0;
  const affected = [];
  for (const payout of nonVoid) {
    if (payout.status === 'paid' || remainingCents > 0) {
      const { rows: flagged } = await client.query(
        `UPDATE consulting_session_payouts
            SET refund_review_required_at = NOW(), refund_review_reason = $2, updated_at = NOW()
          WHERE id = $1 AND status = $3 RETURNING *`,
        [payout.id, reviewReason, payout.status]
      );
      affected.push({
        action: payout.status === 'paid' ? 'flagged_paid' : 'held',
        payout: formatSessionPayout(flagged[0] || payout),
      });
    } else {
      const { rows: voided } = await client.query(
        `UPDATE consulting_session_payouts
            SET status = 'void', voided_by = $2, voided_at = NOW(),
                void_reason = $3, refund_review_required_at = NULL,
                refund_review_reason = NULL, updated_at = NOW()
          WHERE id = $1 AND status = 'pending' RETURNING *`,
        [payout.id, actorUserId || null, reviewReason]
      );
      affected.push({ action: 'voided', payout: formatSessionPayout(voided[0] || payout) });
    }
  }
  const strongest = ['voided', 'held', 'flagged_paid']
    .map((action) => affected.find((entry) => entry.action === action))
    .find(Boolean);
  return {
    action: strongest.action,
    payout: strongest.payout,
    payouts: affected.map((entry) => entry.payout),
  };
}

/**
 * D-2066: what a cancellation does to the session payables, inside
 * the cancellation transaction. Every pending payable (initial and
 * supplemental, D-2285) is voided, since the session will not happen
 * and no share is owed; a paid payable is flagged for admin review,
 * never clawed back automatically.
 */
async function applyCancellationToSessionPayout(client, { sessionId, actorUserId, reason }) {
  if (!sessionId) return { action: 'none', payout: null, payouts: [] };
  const { rows } = await client.query(
    `SELECT * FROM consulting_session_payouts
      WHERE session_id = $1
      ORDER BY created_at ASC, id ASC
      FOR UPDATE`,
    [sessionId]
  );
  const nonVoid = rows.filter((row) => row.status !== 'void');
  if (nonVoid.length === 0) {
    return { action: 'none', payout: formatSessionPayout(rows[rows.length - 1]), payouts: [] };
  }
  const reviewReason = String(reason || 'session_cancelled').slice(0, 500);
  const affected = [];
  for (const payout of nonVoid) {
    if (payout.status === 'paid') {
      const { rows: flagged } = await client.query(
        `UPDATE consulting_session_payouts
            SET refund_review_required_at = NOW(), refund_review_reason = $2, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [payout.id, reviewReason]
      );
      affected.push({ action: 'flagged_paid', payout: formatSessionPayout(flagged[0] || payout) });
    } else {
      const { rows: voided } = await client.query(
        `UPDATE consulting_session_payouts
            SET status = 'void', voided_by = $2, voided_at = NOW(),
                void_reason = $3, refund_review_required_at = NULL,
                refund_review_reason = NULL, updated_at = NOW()
          WHERE id = $1 AND status = 'pending' RETURNING *`,
        [payout.id, actorUserId || null, reviewReason]
      );
      affected.push({ action: 'voided', payout: formatSessionPayout(voided[0] || payout) });
    }
  }
  const strongest = ['voided', 'flagged_paid']
    .map((action) => affected.find((entry) => entry.action === action))
    .find(Boolean);
  return {
    action: strongest.action,
    payout: strongest.payout,
    payouts: affected.map((entry) => entry.payout),
  };
}

/**
 * D-2066 recheck before an approve or mark-paid: the session must still
 * be completed (an archived engagement that completed first still
 * counts), every payment this row covers must still be completed
 * (D-2285: the linked payment alone is only the newest covered one,
 * so a refunded covered payment must block settlement too), and no
 * refund review may be outstanding. Returns { code, error } or null.
 */
async function payoutPayabilityBlock(client, payout) {
  if (payout.refund_review_required_at) {
    return {
      code: 'payout_refund_review_required',
      error: 'This payout is held for refund review. Void it or clear the hold before settling.',
    };
  }
  const { rows: sessionRows } = await client.query(
    `SELECT id, status, status_before_archive FROM consulting_sessions WHERE id = $1`,
    [payout.session_id]
  );
  const session = sessionRows[0];
  const sessionCompleted = session && (
    session.status === 'completed'
    || (session.status === 'archived' && session.status_before_archive === 'completed')
  );
  if (!sessionCompleted) {
    return {
      code: 'payout_session_not_completed',
      error: 'The session is not completed, so this payout cannot be settled.',
    };
  }
  const { rows: coveredRows } = await client.query(
    `SELECT cp.id, cp.status
       FROM consulting_session_payout_payments cpp
       JOIN consulting_payments cp ON cp.id = cpp.consulting_payment_id
      WHERE cpp.payout_id = $1`,
    [payout.id]
  );
  if (coveredRows.length > 0) {
    if (coveredRows.some((row) => row.status !== 'completed')) {
      return {
        code: 'payout_payment_not_completed',
        error: 'A payment behind this payout is not completed, so it cannot be settled.',
      };
    }
    return null;
  }
  if (payout.consulting_payment_id) {
    const { rows: paymentRows } = await client.query(
      `SELECT id, status FROM consulting_payments WHERE id = $1`,
      [payout.consulting_payment_id]
    );
    if (!paymentRows[0] || paymentRows[0].status !== 'completed') {
      return {
        code: 'payout_payment_not_completed',
        error: 'The payment behind this payout is not completed, so it cannot be settled.',
      };
    }
  }
  return null;
}

async function notifyConsultantPaid(payout) {
  let language = 'en';
  try {
    const { rows } = await db.query('SELECT preferred_language FROM users WHERE id = $1', [payout.consultant_user_id]);
    language = rows[0]?.preferred_language || 'en';
  } catch (_err) {
    language = 'en';
  }
  const amount = formatPayoutAmount(payout.consultant_share_cents, payout.currency_code, language);
  try {
    await sendNotification({
      userId: payout.consultant_user_id,
      type: 'consultant_session_payout_paid',
      data: {
        reference_id: String(payout.id),
        session_id: String(payout.session_id),
        consultant_share_cents: Number(payout.consultant_share_cents),
        currency_code: payout.currency_code,
        payout_status: 'paid',
        paid_method: payout.paid_method || null,
        paid_reference: payout.paid_reference || null,
        params: { amount },
      },
      action_url: '/consulting/contractor-dashboard',
      idempotencyKey: `consultant-session-payout-paid:${payout.id}`,
    });
  } catch (err) {
    // A failed notification must never unwind a completed mark-paid.
    logger.warn('Failed to send consultant session payout notification', {
      payoutId: payout.id,
      err: err.message,
    });
  }
}

module.exports = {
  PAYOUT_STATUSES,
  formatSessionPayout,
  createPayoutForCompletedSession,
  backfillSessionPayout,
  listSessionsMissingPayout,
  getSessionPayoutById,
  getSessionPayoutBySessionId,
  listSessionPayouts,
  listSessionPayoutsForConsultant,
  getSettlementTotals,
  formatPayoutAmount,
  notifyConsultantPaid,
  applyRefundToSessionPayout,
  applyCancellationToSessionPayout,
  payoutPayabilityBlock,
};
