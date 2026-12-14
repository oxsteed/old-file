'use strict';
const AppError = require('../utils/appError');
const {
  derivedRailSql, effectiveCurrencySql, payoutDerivationJoinSql,
} = require('../services/jobPayoutState');

const integer = value => {
  if (value == null) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : String(value);
};

async function helperEarnings(db, userId, { currencyCode, offset = 0, limit = 20 } = {}) {
  offset = Number(offset); limit = Number(limit);
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new AppError('Invalid earnings page', 400, 'invalid_page');
  }
  const requested = currencyCode == null ? null : String(currencyCode).trim().toUpperCase();
  if (requested != null && !/^[A-Z]{3}$/.test(requested)) throw new AppError('Invalid currency', 400, 'invalid_currency');
  const client = await db.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    // G4R2-B5: accounts group by the job's effective settlement
    // currency (settlement_currency, then the Credit settlement
    // record, then currency_code, then the fiat payment), so a Credit
    // job with a null or different currency_code is visible here
    // exactly as on the per-job and payout surfaces.
    const { rows: accounts } = await client.query(`SELECT ${effectiveCurrencySql('j')} AS currency_code,COUNT(*)::INT AS jobs
      FROM jobs j WHERE j.assigned_helper_id=$1 AND j.status='completed' AND j.deleted_at IS NULL
      GROUP BY 1 ORDER BY COUNT(*) DESC,1 NULLS LAST`, [userId]);
    // G4R-B5: currency from the helper's own completed jobs (the currency
    // they earn most in), then their stored preference. No USD preference
    // and no USD literal default (global-first). A null-currency account
    // stays selectable: the scope below matches it with IS NOT DISTINCT
    // FROM instead of dropping it.
    let currency = requested || accounts[0]?.currency_code || null;
    if (!currency && !accounts.length) {
      const { rows: [user] } = await client.query(
        'SELECT UPPER(preferred_currency) AS currency_code FROM users WHERE id=$1', [userId]);
      currency = user?.currency_code || null;
    }
    const join = payoutDerivationJoinSql('j', 'pd');
    const scope = `j.assigned_helper_id=$1 AND j.status='completed' AND j.deleted_at IS NULL
      AND pd.currency_code IS NOT DISTINCT FROM $2`;
    const params = [userId, currency];
    // G4R-B1 + G4R2-B2/B5 + G4-10: one amount/refund-aware derivation
    // (jobPayoutState) for every total. Lifetime/week/month exclude
    // failed/reversed/cancelled jobs and the refunded share; available
    // is the earned residual minus pending payout requests in this
    // currency, matching what requestPayout will accept; pending
    // includes those requests, matching the payout summary.
    const requestedCents = `(SELECT COALESCE(SUM(amount_cents) FILTER (
        WHERE status IN ('pending', 'processing')), 0)
      FROM main_app_payout_requests
      WHERE user_id = $1 AND UPPER(currency_code) IS NOT DISTINCT FROM $2)`;
    const lifetimeAmount = `GREATEST(pd.target_cents - pd.refunded_cents, 0)`;
    const notTerminal = `pd.status NOT IN ('failed', 'reversed', 'cancelled')`;
    const { rows: [r] } = await client.query(`SELECT COUNT(*)::INT AS count,
      COUNT(*) FILTER (WHERE pd.target_cents = 0)::INT AS unpriced,
      COALESCE(SUM(${lifetimeAmount}) FILTER (WHERE ${notTerminal}),0)::BIGINT AS lifetime,
      COALESCE(SUM(${lifetimeAmount}) FILTER (WHERE ${notTerminal} AND j.completed_at>=date_trunc('week',NOW())),0)::BIGINT AS week,
      COALESCE(SUM(${lifetimeAmount}) FILTER (WHERE ${notTerminal} AND j.completed_at>=date_trunc('month',NOW())),0)::BIGINT AS month,
      GREATEST(COALESCE(SUM(pd.earned_cents),0) - ${requestedCents}, 0)::BIGINT AS available,
      (COALESCE(SUM(pd.pending_cents),0) + ${requestedCents})::BIGINT AS pending,
      COALESCE(SUM(pd.paid_cents),0)::BIGINT AS paid,
      ${requestedCents}::BIGINT AS requested
      FROM jobs j ${join} WHERE ${scope}`, params);
    const { rows: jobs } = await client.query(`SELECT j.id,j.title,j.completed_at,
        pd.target_cents AS amount_cents,pd.currency_code,
        pd.status AS payout_status, ${derivedRailSql('j')} AS rail,
        pd.paid_cents,pd.pending_cents,pd.earned_cents,pd.refunded_cents
      FROM jobs j ${join} WHERE ${scope}
      ORDER BY j.completed_at DESC NULLS LAST,j.id DESC LIMIT $3 OFFSET $4`,
    [...params, limit, offset]);
    const series = async unit => (await client.query(`SELECT date_trunc('${unit}',j.completed_at)::date AS period,
      COALESCE(SUM(${lifetimeAmount}) FILTER (WHERE ${notTerminal}),0)::BIGINT AS amount_cents
      FROM jobs j ${join} WHERE ${scope}
      AND j.completed_at>=NOW()-INTERVAL '12 ${unit}s' GROUP BY 1 ORDER BY 1 DESC`, params)).rows
      .map(row => ({ period: row.period, amountCents: integer(row.amount_cents) }));
    const weekly = await series('week'), monthly = await series('month');
    await client.query('COMMIT');
    return {
      contract: { version: 'main-helper-earnings-v2', generatedAt: new Date().toISOString(), dataSource: 'production' },
      accounts: accounts.map(a => ({ currencyCode: a.currency_code, completedJobs: a.jobs })),
      summary: { currencyCode: currency, completedJobs: r.count, unpricedJobs: r.unpriced,
        lifetimeCents: integer(r.lifetime), weekCents: integer(r.week), monthCents: integer(r.month),
        availableCents: integer(r.available), pendingCents: integer(r.pending), paidCents: integer(r.paid),
        requestedCents: integer(r.requested) },
      jobs: jobs.map(job => ({ id: String(job.id), title: job.title, completedAt: job.completed_at,
        amountCents: integer(job.amount_cents), currencyCode: job.currency_code, payoutStatus: job.payout_status || 'not_ready', rail: job.rail || null,
        paidCents: integer(job.paid_cents), pendingCents: integer(job.pending_cents),
        earnedCents: integer(job.earned_cents), refundedCents: integer(job.refunded_cents) })),
      weekly, monthly, pagination: { offset, limit, total: r.count, hasMore: offset + jobs.length < r.count },
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

module.exports = { helperEarnings };
