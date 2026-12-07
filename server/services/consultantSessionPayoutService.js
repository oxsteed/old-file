'use strict';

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
const { getCutFloorBps, effectiveCutBps } = require('./consultantCutService');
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
async function createPayoutForCompletedSession(client, { session, adminUserId }) {
  const sessionId = session?.id;
  let consultantUserId = session?.consultant_assigned_id;
  if (!sessionId) throw new Error('createPayoutForCompletedSession requires the session id');
  if (!adminUserId) {
    throw new Error('createPayoutForCompletedSession requires the completing admin user id');
  }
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
    return null;
  }

  // Gross completed payments for this session's scheduled rows, in the
  // currency of the most recent completed payment. Refunded rows never
  // count (status filter), and a payment that was never completed pays
  // nothing.
  const { rows: paymentRows } = await client.query(
    `SELECT cp.id, cp.amount_cents, cp.currency AS currency_code
       FROM consulting_payments cp
       JOIN consulting_sessions_scheduled css ON css.id = cp.session_scheduled_id
      WHERE css.session_id = $1 AND cp.status = 'completed'
      ORDER BY cp.created_at DESC`,
    [sessionId]
  );
  if (paymentRows.length === 0) {
    logger.warn('Session completed with no completed payment; no payout row created', { sessionId });
    return null;
  }
  // One payable is one currency. Refuse to add amounts across currencies
  // (the old code summed them and labelled the total with the newest
  // payment's currency); an admin settles such a session by hand.
  const currencies = new Set(paymentRows.map((row) => String(row.currency_code || 'USD').toUpperCase()));
  if (currencies.size > 1) {
    logger.error('Session payments span multiple currencies; no payout row created', { sessionId, currencies: [...currencies] });
    return null;
  }
  const grossCents = paymentRows.reduce((sum, row) => sum + (Number(row.amount_cents) || 0), 0);
  if (grossCents <= 0) return null;
  const currencyCode = [...currencies][0];
  const paymentId = paymentRows[0].id;

  // The consultant's effective cut (floor-aware, same as the money path).
  const { rows: profileRows } = await client.query(
    `SELECT default_oxsteed_cut_bps, cut_below_floor_approved_bps
       FROM consultant_contractor_profiles WHERE user_id = $1`,
    [consultantUserId]
  );
  const profile = profileRows[0] || {};
  const floorBps = await getCutFloorBps();
  const cutBps = effectiveCutBps(
    profile.default_oxsteed_cut_bps ?? 2000,
    floorBps,
    profile.cut_below_floor_approved_bps
  );
  const shareCents = Math.round((grossCents * (10000 - cutBps)) / 10000);
  if (shareCents <= 0) return null;

  const { rows } = await client.query(
    `INSERT INTO consulting_session_payouts
       (session_id, consulting_payment_id, consultant_user_id,
        gross_cents, oxsteed_cut_bps, consultant_share_cents,
        currency_code, status, settlement_type, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', 'manual', $8)
     ON CONFLICT (session_id) DO NOTHING
     RETURNING *`,
    [sessionId, paymentId, consultantUserId, grossCents, cutBps, shareCents, currencyCode, adminUserId]
  );
  if (rows[0]) return formatSessionPayout(rows[0]);
  const { rows: existing } = await client.query(
    `SELECT * FROM consulting_session_payouts WHERE session_id = $1`,
    [sessionId]
  );
  return formatSessionPayout(existing[0]);
}

async function getSessionPayoutById(payoutId) {
  const { rows } = await db.query(
    `SELECT * FROM consulting_session_payouts WHERE id = $1`,
    [payoutId]
  );
  return formatSessionPayout(rows[0]);
}

async function getSessionPayoutBySessionId(sessionId) {
  const { rows } = await db.query(
    `SELECT * FROM consulting_session_payouts WHERE session_id = $1`,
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
            u.email AS consultant_email
       FROM consulting_session_payouts p
       LEFT JOIN consulting_sessions cs ON cs.id = p.session_id
       LEFT JOIN users u ON u.id = p.consultant_user_id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY p.created_at DESC
      LIMIT $${params.length}`,
    params
  );
  return rows.map((row) => ({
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
  const { rows } = await db.query(
    `SELECT
        COUNT(*) FILTER (WHERE status = 'paid')::int AS settled_count,
        COALESCE(SUM(consultant_share_cents) FILTER (WHERE status = 'paid'), 0)::bigint AS settled_cents,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
        COALESCE(SUM(consultant_share_cents) FILTER (WHERE status = 'pending'), 0)::bigint AS pending_cents
       FROM consulting_session_payouts ${where}`,
    params
  );
  const row = rows[0] || {};
  const cents = (value) => parseInt(value || 0, 10) || 0;
  return {
    settled_count: row.settled_count || 0,
    settled_cents: cents(row.settled_cents),
    pending_count: row.pending_count || 0,
    pending_cents: cents(row.pending_cents),
  };
}

// Amount text in the payout's own currency (not a hardcoded dollar sign).
function formatPayoutAmount(cents, currencyCode) {
  const value = Number(cents || 0) / 100;
  const code = String(currencyCode || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(value);
  } catch (_err) {
    return `${value.toFixed(2)} ${code}`;
  }
}

async function notifyConsultantPaid(payout) {
  const amount = formatPayoutAmount(payout.consultant_share_cents, payout.currency_code);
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
  getSessionPayoutById,
  getSessionPayoutBySessionId,
  listSessionPayouts,
  listSessionPayoutsForConsultant,
  getSettlementTotals,
  formatPayoutAmount,
  notifyConsultantPaid,
};
