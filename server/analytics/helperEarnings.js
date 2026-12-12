'use strict';
const AppError = require('../utils/appError');
const { derivedPayoutStatusSql, derivedRailSql } = require('../services/jobPayoutState');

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
    const { rows: accounts } = await client.query(`SELECT UPPER(currency_code) AS currency_code,COUNT(*)::INT AS jobs
      FROM jobs WHERE assigned_helper_id=$1 AND status='completed' AND deleted_at IS NULL
      GROUP BY 1 ORDER BY COUNT(*) DESC,1`, [userId]);
    // G4R-B5: currency from the helper's own completed jobs (the currency
    // they earn most in), then their stored preference. No USD preference
    // and no USD literal default (global-first).
    let currency = requested || accounts[0]?.currency_code || null;
    if (!currency) {
      const { rows: [user] } = await client.query(
        'SELECT UPPER(preferred_currency) AS currency_code FROM users WHERE id=$1', [userId]);
      currency = user?.currency_code || null;
    }
    const scope = `j.assigned_helper_id=$1 AND j.status='completed' AND j.deleted_at IS NULL AND UPPER(j.currency_code)=$2`;
    // G4R-B1: available/pending/paid derive from rail settlement records
    // (jobPayoutState), the same derivation the payout summary uses, so a
    // settled job is paid here too and never counts as available.
    const derived = derivedPayoutStatusSql('j');
    const params = [userId, currency];
    const { rows: [r] } = await client.query(`SELECT COUNT(*)::INT AS count,
      COUNT(*) FILTER (WHERE j.helper_payout_cents IS NULL)::INT AS unpriced,
      COALESCE(SUM(j.helper_payout_cents),0)::BIGINT AS lifetime,
      COALESCE(SUM(j.helper_payout_cents) FILTER (WHERE j.completed_at>=date_trunc('week',NOW())),0)::BIGINT AS week,
      COALESCE(SUM(j.helper_payout_cents) FILTER (WHERE j.completed_at>=date_trunc('month',NOW())),0)::BIGINT AS month,
      COALESCE(SUM(j.helper_payout_cents) FILTER (WHERE ${derived}='earned'),0)::BIGINT AS available,
      COALESCE(SUM(j.helper_payout_cents) FILTER (WHERE ${derived} IN ('pending','processing')),0)::BIGINT AS pending,
      COALESCE(SUM(j.helper_payout_cents) FILTER (WHERE ${derived}='paid'),0)::BIGINT AS paid
      FROM jobs j WHERE ${scope}`, params);
    const { rows: jobs } = await client.query(`SELECT j.id,j.title,j.completed_at,j.helper_payout_cents AS amount_cents,j.currency_code,
        ${derived} AS payout_status, ${derivedRailSql('j')} AS rail
      FROM jobs j WHERE ${scope} ORDER BY j.completed_at DESC NULLS LAST,j.id DESC LIMIT $3 OFFSET $4`, [...params, limit, offset]);
    const series = async unit => (await client.query(`SELECT date_trunc('${unit}',j.completed_at)::date AS period,
      COALESCE(SUM(j.helper_payout_cents),0)::BIGINT AS amount_cents FROM jobs j WHERE ${scope}
      AND j.completed_at>=NOW()-INTERVAL '12 ${unit}s' GROUP BY 1 ORDER BY 1 DESC`, params)).rows
      .map(row => ({ period: row.period, amountCents: integer(row.amount_cents) }));
    const weekly = await series('week'), monthly = await series('month');
    await client.query('COMMIT');
    return {
      contract: { version: 'main-helper-earnings-v2', generatedAt: new Date().toISOString(), dataSource: 'production' },
      accounts: accounts.map(a => ({ currencyCode: a.currency_code, completedJobs: a.jobs })),
      summary: { currencyCode: currency, completedJobs: r.count, unpricedJobs: r.unpriced,
        lifetimeCents: integer(r.lifetime), weekCents: integer(r.week), monthCents: integer(r.month),
        availableCents: integer(r.available), pendingCents: integer(r.pending), paidCents: integer(r.paid) },
      jobs: jobs.map(job => ({ id: String(job.id), title: job.title, completedAt: job.completed_at,
        amountCents: integer(job.amount_cents), currencyCode: job.currency_code, payoutStatus: job.payout_status || 'not_ready', rail: job.rail || null })),
      weekly, monthly, pagination: { offset, limit, total: r.count, hasMore: offset + jobs.length < r.count },
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

module.exports = { helperEarnings };
