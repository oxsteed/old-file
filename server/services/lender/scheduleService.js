'use strict';

const { computeLenderInterestOnlyReturn } = require('../../validation/lenderInterestOnlyReturn');

async function seedScheduleForCommitment(client, { commitment, annualRateBps, termMonths }) {
  const when = commitment.interest_starts_at ? new Date(commitment.interest_starts_at) : new Date();
  const start = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(when);
  const result = computeLenderInterestOnlyReturn({
    principalCents: Number(commitment.amount_cents),
    annualRateBps: Number(annualRateBps),
    termMonths: Number(termMonths),
    payoutIntervalMonths: Number(commitment.payout_interval_months),
    interestStartDate: start,
  });
  if (!result.ok) {
    const err = new Error('Unable to build payout schedule.');
    err.statusCode = 500;
    err.code = 'lender_schedule_invalid';
    throw err;
  }
  for (const row of result.schedule.payouts) {
    // eslint-disable-next-line no-await-in-loop
    await client.query(
      `INSERT INTO lender_scheduled_payouts (
         commitment_id, sequence, kind, period_months, due_date, amount_cents, status
       ) VALUES ($1, $2, $3, $4, $5, $6, 'scheduled')
       ON CONFLICT (commitment_id, sequence) DO NOTHING`,
      [
        commitment.id,
        row.sequence,
        row.kind,
        row.periodMonths,
        row.paymentDate,
        row.amountCents,
      ],
    );
  }
}

module.exports = { seedScheduleForCommitment };