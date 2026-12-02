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
    `SELECT *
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

async function generateTaxStatement({ userId, taxYear }) {
  const { rows: interestRows } = await pool.query(
    `SELECT COALESCE(SUM(sp.amount_cents), 0)::bigint AS total_interest_cents
       FROM lender_scheduled_payouts sp
       JOIN lender_commitments c ON c.id = sp.commitment_id
      WHERE c.lender_user_id = $1 AND sp.kind = 'interest' AND sp.status = 'released'
        AND EXTRACT(YEAR FROM sp.due_date) = $2`,
    [userId, taxYear],
  );
  const { rows: principalRows } = await pool.query(
    `SELECT COALESCE(SUM(sp.amount_cents), 0)::bigint AS total_principal_returned_cents
       FROM lender_scheduled_payouts sp
       JOIN lender_commitments c ON c.id = sp.commitment_id
      WHERE c.lender_user_id = $1 AND sp.kind = 'principal' AND sp.status = 'released'
        AND EXTRACT(YEAR FROM sp.due_date) = $2`,
    [userId, taxYear],
  );
  const payload = {
    taxYear,
    generatedAt: new Date().toISOString(),
    interestCents: Number(interestRows[0].total_interest_cents || 0),
    principalReturnedCents: Number(principalRows[0].total_principal_returned_cents || 0),
  };
  const { rows } = await pool.query(
    `INSERT INTO lender_tax_statements (
       lender_user_id, tax_year, total_interest_cents, total_principal_returned_cents, payload_json
     ) VALUES ($1, $2, $3, $4, $5::jsonb)
     ON CONFLICT (lender_user_id, tax_year) DO UPDATE
       SET total_interest_cents = EXCLUDED.total_interest_cents,
           total_principal_returned_cents = EXCLUDED.total_principal_returned_cents,
           payload_json = EXCLUDED.payload_json,
           generated_at = NOW()
     RETURNING *`,
    [userId, taxYear, payload.interestCents, payload.principalReturnedCents, JSON.stringify(payload)],
  );
  return rows[0];
}

module.exports = { getDashboard, generateTaxStatement };