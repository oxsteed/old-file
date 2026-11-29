'use strict';

// Group 15 Slice 6d (D-830): earnings adjustment history (767), derived
// on read over the real stored records. No adjustment table, no new
// writes: every entry below is an event the system already recorded.
//
// Sources, each with the timestamp the event actually carries:
// - commission_voided: a claimed commission voided by a refund (or
//   de-duplicated by migration 771). There is no voided_at column, so
//   the event time is the succeeded refund's created_at; a void with no
//   refund on the order is a duplicate void with no event time (null,
//   sorts last). Amount is the signed delta: -commission_cents, before
//   the stored cents, after 0. Actor is the refund's actor, else system.
// - payout_failed: a payout row in status failed. No money is lost here
//   (its commissions re-queue to pending), so the amount is null; the
//   entry carries the stored failed_reason and the payout id.
// - attribution_reversed: a referral attribution reversed with a stored
//   reason. Referral "earned" is informational (never money owed to the
//   owner), so the amount is null; the reason renders as stored.
// - correction_decided: a referral correction request decided by an
//   admin. Amount null; the outcome (approved/declined) and the decision
//   note render as stored.
//
// A voided commission is never double-counted: the payout-total change
// the void causes is the same event as the void itself, so there is no
// separate payout_total_adjusted entry.
const ADJUSTMENT_KINDS = new Set([
  'commission_voided',
  'payout_failed',
  'attribution_reversed',
  'correction_decided',
]);

function unionSql() {
  return `
    SELECT
      'void:' || ac.id AS id,
      'commission_voided' AS kind,
      r.created_at::timestamptz AS occurred_at,
      (-ac.commission_cents)::bigint AS amount_cents,
      ac.commission_cents::bigint AS before_cents,
      0::bigint AS after_cents,
      CASE WHEN r.id IS NULL THEN 'duplicate_voided' ELSE 'order_refunded' END AS reason_code,
      NULL::text AS reason_text,
      NULL::text AS outcome,
      ru.first_name AS actor_name,
      ac.payout_id AS payout_id,
      ac.order_id AS order_id,
      NULL::bigint AS attribution_id
      FROM affiliate_commissions ac
      LEFT JOIN LATERAL (
        SELECT rr.id, rr.created_at, rr.actor_user_id
          FROM marketplace_transaction_refunds rr
         WHERE rr.order_id = ac.order_id AND rr.status = 'succeeded'
         ORDER BY rr.created_at DESC LIMIT 1
      ) r ON true
      LEFT JOIN users ru ON ru.id = r.actor_user_id
     WHERE ac.affiliate_program_id = $1 AND ac.status = 'void'
    UNION ALL
    SELECT
      'payout-failed:' || ap.id AS id,
      'payout_failed' AS kind,
      ap.updated_at AS occurred_at,
      NULL::bigint AS amount_cents,
      NULL::bigint AS before_cents,
      NULL::bigint AS after_cents,
      ap.failed_reason AS reason_code,
      NULL::text AS reason_text,
      NULL::text AS outcome,
      NULL::text AS actor_name,
      ap.id AS payout_id,
      NULL::bigint AS order_id,
      NULL::bigint AS attribution_id
      FROM affiliate_payouts ap
     WHERE ap.affiliate_program_id = $1 AND ap.status = 'failed'
    UNION ALL
    SELECT
      'attribution-reversed:' || a.id AS id,
      'attribution_reversed' AS kind,
      a.reversed_at AS occurred_at,
      NULL::bigint AS amount_cents,
      NULL::bigint AS before_cents,
      NULL::bigint AS after_cents,
      NULL::text AS reason_code,
      a.reversal_reason AS reason_text,
      NULL::text AS outcome,
      u.first_name AS actor_name,
      NULL::bigint AS payout_id,
      NULL::bigint AS order_id,
      a.id AS attribution_id
      FROM affiliate_referral_attributions a
      JOIN affiliate_referral_links l ON l.id = a.referral_link_id
      LEFT JOIN users u ON u.id = a.reversed_by
     WHERE l.affiliate_program_id = $1 AND a.status = 'reversed'
    UNION ALL
    SELECT
      'correction-decided:' || r.id AS id,
      'correction_decided' AS kind,
      r.decided_at AS occurred_at,
      NULL::bigint AS amount_cents,
      NULL::bigint AS before_cents,
      NULL::bigint AS after_cents,
      NULL::text AS reason_code,
      COALESCE(r.decision_note, r.reason) AS reason_text,
      r.status AS outcome,
      u.first_name AS actor_name,
      NULL::bigint AS payout_id,
      NULL::bigint AS order_id,
      r.attribution_id AS attribution_id
      FROM affiliate_referral_correction_requests r
      LEFT JOIN users u ON u.id = r.decided_by
     WHERE r.affiliate_program_id = $1 AND r.status IN ('approved', 'declined')
  `;
}

async function listEarningsAdjustments(db, programId, { kind, limit = 50, offset = 0 } = {}) {
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const parsedOffset = Math.max(parseInt(offset, 10) || 0, 0);
  const union = unionSql();
  const params = [programId];
  let kindFilter = '';
  if (kind) {
    params.push(kind);
    kindFilter = ` WHERE kind = $${params.length}`;
  }
  const { rows } = await db.query(
    `SELECT * FROM (${union}) AS adjustments${kindFilter}
      ORDER BY occurred_at DESC NULLS LAST, id ASC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, parsedLimit, parsedOffset]
  );
  const { rows: [countRow] } = await db.query(
    `SELECT COUNT(*)::int AS total FROM (${union}) AS adjustments${kindFilter}`,
    params
  );
  return {
    entries: rows.map((row) => ({
      ...row,
      amount_cents: row.amount_cents == null ? null : Number(row.amount_cents),
      before_cents: row.before_cents == null ? null : Number(row.before_cents),
      after_cents: row.after_cents == null ? null : Number(row.after_cents),
    })),
    pagination: { limit: parsedLimit, offset: parsedOffset, total: countRow ? countRow.total : rows.length },
  };
}

module.exports = { ADJUSTMENT_KINDS, listEarningsAdjustments };
