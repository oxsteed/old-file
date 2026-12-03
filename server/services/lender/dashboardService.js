'use strict';

const pool = require('../../db');

async function getDashboard(userId) {
  const { rows: positions } = await pool.query(
    `SELECT c.id AS commitment_id,
            r.id AS raise_id,
            r.title AS raise_title,
            c.amount_cents,
            c.status,
            c.payout_interval_months,
            c.interest_starts_at,
            r.annual_rate_bps,
            r.term_months
       FROM lender_commitments c
       JOIN lender_raises r ON r.id = c.raise_id
      WHERE c.lender_user_id = $1
      ORDER BY c.created_at DESC`,
    [userId],
  );

  const { rows: nextPayout } = await pool.query(
    `SELECT sp.*
       FROM lender_scheduled_payouts sp
       JOIN lender_commitments c ON c.id = sp.commitment_id
      WHERE c.lender_user_id = $1 AND sp.status IN ('scheduled', 'pending_release')
      ORDER BY sp.due_date ASC
      LIMIT 1`,
    [userId],
  );

  const { rows: payoutHistory } = await pool.query(
    `SELECT sp.*
       FROM lender_scheduled_payouts sp
       JOIN lender_commitments c ON c.id = sp.commitment_id
      WHERE c.lender_user_id = $1
      ORDER BY sp.due_date DESC, sp.sequence DESC
      LIMIT 200`,
    [userId],
  );

  const { rows: withdrawals } = await pool.query(
    `SELECT id, commitment_id, kind, amount_cents, status, notice_started_at,
            earliest_release_at, released_at, created_at
       FROM lender_withdrawal_requests
      WHERE lender_user_id = $1
      ORDER BY created_at DESC
      LIMIT 50`,
    [userId],
  );

  const { rows: taxStatements } = await pool.query(
    `SELECT id, tax_year, total_interest_cents, total_principal_returned_cents, generated_at
       FROM lender_tax_statements
      WHERE lender_user_id = $1
      ORDER BY tax_year DESC`,
    [userId],
  );

  const { rows: profileRows } = await pool.query(
    `SELECT status, agreement_version, agreement_signed_at, bank_account_linked_at, bank_account_last_four
       FROM lender_profiles WHERE user_id = $1`,
    [userId],
  );

  const activeCents = positions
    .filter((p) => p.status === 'active')
    .reduce((sum, p) => sum + Number(p.amount_cents || 0), 0);

  return {
    profile: profileRows[0] || null,
    positions,
    activeBalanceCents: activeCents,
    nextPayout: nextPayout[0] || null,
    payoutHistory,
    withdrawals,
    taxStatements,
  };
}

async function getTaxStatementForYear({ userId, taxYear }) {
  const { rows: interestRows } = await pool.query(
    `SELECT COALESCE(SUM(sp.amount_cents), 0)::bigint AS total_interest_cents
       FROM lender_scheduled_payouts sp
       JOIN lender_commitments c ON c.id = sp.commitment_id
       JOIN lender_payout_releases pr ON pr.scheduled_payout_id = sp.id AND pr.status = 'released'
      WHERE c.lender_user_id = $1 AND sp.kind = 'interest'
        AND EXTRACT(YEAR FROM COALESCE(pr.released_at, sp.due_date)) = $2`,
    [userId, taxYear],
  );
  const { rows: principalRows } = await pool.query(
    `SELECT COALESCE(SUM(w.amount_cents), 0)::bigint AS total_principal_returned_cents
       FROM lender_withdrawal_requests w
      WHERE w.lender_user_id = $1
        AND w.status = 'released'
        AND EXTRACT(YEAR FROM w.released_at) = $2`,
    [userId, taxYear],
  );
  const interestCents = Number(interestRows[0].total_interest_cents || 0);
  const principalReturnedCents = Number(principalRows[0].total_principal_returned_cents || 0);
  return {
    tax_year: taxYear,
    total_interest_cents: interestCents,
    total_principal_returned_cents: principalReturnedCents,
    generated_at: new Date().toISOString(),
    payload_json: {
      taxYear,
      interestCents,
      principalReturnedCents,
      basis: 'released_at',
    },
  };
}

module.exports = { getDashboard, getTaxStatementForYear };