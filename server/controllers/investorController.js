/**
 * investorController.js
 *
 * Platform KPI aggregation for the investor dashboard.
 * Pulls from the same underlying tables as the super-admin dashboard
 * but is scoped to the 'investor' role (plus admin / super_admin).
 *
 * Queries still fail open to empty or zero values so the dashboard
 * never hard-errors on a fresh or partial deployment, but a missing
 * or skipped reporting source is no longer silent: each aggregation
 * records it and returns a freshness stamp (computedAt, state current or partial,
 * unavailableSources; G14, D-1928/D-1929), and the client warns that
 * zeros in a partial read may not be real values.
 *
 * Routes (all under /api/investor):
 *   GET /kpis          — platform health snapshot + period deltas
 *   GET /revenue-chart — time-series revenue by source type
 *   GET /franchise     — franchise application pipeline stages
 *   GET /supply-demand — helper/customer ratio, bid depth, completion rate
 */

const pool   = require('../db');
const logger = require('../utils/logger');
const metricsRegistry = require('../analytics/metricsRegistry');
const { jobCompletionRate, jobCompletionRateAllTime } = require('../analytics/operationalMetrics');

// ── Period map: canonical, owned by the metrics registry ─────────────────
// ('1y' = '1 year'; previously '365 days' here — normalized to the registry.)
const PERIODS = metricsRegistry.PERIOD_INTERVAL;

// ── Fail-open helpers ────────────────────────────────────────────────────
// G14 (D-1928/D-1929): safeQuery still fails open to [] so the dashboard
// never hard-errors on a fresh or partial deployment — but a skipped query
// used to be indistinguishable from a real zero. Callers that feed a KPI
// pass an onError so the failure is recorded against its source instead;
// getKpis reports those sources in the freshness stamp, and the client
// warns instead of presenting the zeros as real values.
const safeInt   = (v) => parseInt(v  ?? 0, 10)  || 0;
const safeFlt   = (v) => parseFloat(v ?? 0)     || 0;
const safeQuery = async (sql, params = [], onError) => {
  try {
    const { rows } = await pool.query(sql, params);
    return rows;
  } catch (e) {
    logger.warn('[investor] query skipped', { msg: e.message });
    if (typeof onError === 'function') onError(e);
    return [];
  }
};
const tableExists = async (name) => {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1 LIMIT 1`,
    [name],
  ).catch(() => ({ rows: [] }));
  return rows.length > 0;
};

// ── G-45: investor reporting scope ───────────────────────────────────────
// The audience row carries explicit position scope (entity_ids /
// opportunity_ids). The franchise dataset is the only one attributable to
// an entity (franchise_applications.linked_business_id), so it is filtered
// to the caller's positions. KPIs, revenue, supply/demand, and evidence are
// platform aggregates with no per-entity attribution in the underlying
// tables (platform_ledger / jobs), so they are returned as platform totals
// and labeled platform-wide in the response instead of being presented as
// position reporting. Admins and legacy investor roles reach these routes
// without an audience (routes/investor.js allowInvestor); they see the
// platform-wide picture, labeled as such.
function reportingScope(req) {
  const audience = req.investorAudience;
  if (!audience) return { type: 'platform_wide' };
  const entityIds = (Array.isArray(audience.entity_ids) ? audience.entity_ids : []).map(Number).filter((n) => Number.isFinite(n));
  const opportunityIds = Array.isArray(audience.opportunity_ids) ? audience.opportunity_ids : [];
  return { type: 'position', entityIds, opportunityIds };
}

const PLATFORM_WIDE_SCOPE = Object.freeze({ type: 'platform_wide' });

// Keep the established KPI freshness shape on the other aggregate reads.
// An unavailable source means an existing fail-open value is provisional,
// not that activity in the authorized scope was proven to be zero.
function reportFreshness(computedAt, unavailableSources) {
  return {
    computedAt,
    state: unavailableSources.size === 0 ? 'current' : 'partial',
    unavailableSources: [...unavailableSources],
  };
}

// G-45 (D-1320): the position-scoped KPI keys — every number that can be
// attributed to the caller's position entities (businesses). The rest
// (users, helpers) has no per-entity attribution in the underlying
// tables and stays platform-wide, labeled as such in the scope object.
const POSITION_SCOPED_KPI_KEYS = Object.freeze([
  'open_jobs', 'active_jobs', 'completed_jobs', 'cancelled_jobs',
  'new_jobs_cur', 'new_jobs_prev', 'new_jobs_delta',
  'avg_bids_per_job', 'completion_rate', 'completion_rate_all_time',
  'revenue_total_cents', 'revenue_cur_cents', 'revenue_prev_cents',
  'revenue_mtd_cents', 'sub_revenue_cur_cents', 'refunds_cur_cents',
  'revenue_delta_cents', 'active_subscriptions', 'pending_payouts_cents',
  'gmv_cents', 'take_rate_pct',
]);
const PLATFORM_WIDE_KPI_KEYS = Object.freeze([
  'total_users', 'total_customers', 'total_helpers',
  'new_users_cur', 'new_users_prev', 'new_users_delta',
  'verified_users', 'verified_helpers', 'avg_helper_rating',
]);

// G-45 (D-1320): resolve a position's owner user ids. A position entity
// is a business (investment_opportunities.business_id); the business's
// marketplace activity is the activity of its owner account — jobs the
// owner posts as a customer, ledger rows tied to that user or those
// jobs, subscriptions and payouts of that user.
async function positionOwnerIds(entityIds, onError) {
  if (!entityIds.length) return [];
  const rows = await safeQuery(
    `SELECT user_id FROM businesses WHERE id = ANY($1::int[]) AND user_id IS NOT NULL`,
    [entityIds],
    onError,
  );
  return rows.map((r) => String(r.user_id)).filter(Boolean);
}

// G-45 (D-1320): the scoped completion rate, mirroring the shared
// job_completion_rate_pct definition (operationalMetrics) with the
// client filter added. interval null means the all-time cohort.
async function scopedCompletionRate(ownerIds, interval) {
  const windowSql = interval
    ? `AND j.created_at >= NOW() - $1::interval AND j.created_at < NOW()`
    : `AND j.created_at < NOW()`;
  const params = interval ? [interval, ownerIds] : [ownerIds];
  const clientParam = interval ? '$2' : '$1';
  const [row] = await safeQuery(
    `SELECT COUNT(*) FILTER (WHERE j.status IN ('completed','cancelled'))::INT AS decided,
            COUNT(*) FILTER (WHERE j.status='completed')::INT AS completed,
            ROUND(100.0*COUNT(*) FILTER (WHERE j.status='completed')
              /NULLIF(COUNT(*) FILTER (WHERE j.status IN ('completed','cancelled')),0),2)::FLOAT AS completion_rate_pct
       FROM jobs j WHERE j.deleted_at IS NULL ${windowSql}
         AND j.client_id = ANY(${clientParam}::uuid[])`,
    params,
  );
  return row?.completion_rate_pct == null ? null : Math.round(Number(row.completion_rate_pct));
}

// G-45 (D-1320): the scoped GMV, mirroring the investor_gmv_cents
// definition (financialMetrics): completed, non-deleted jobs' recorded
// final prices, USD slice, restricted to the position owners' jobs.
async function scopedGmvCents(ownerIds, onError) {
  const [row] = await safeQuery(
    `SELECT COALESCE(SUM(final_price_cents),0)::BIGINT AS gmv_cents
       FROM jobs WHERE status='completed' AND deleted_at IS NULL
         AND UPPER(currency_code) = 'USD' AND client_id = ANY($1::uuid[])`,
    [ownerIds],
    onError,
  );
  return safeInt(row?.gmv_cents);
}

// G-45 (D-1320): the scoped take rate, mirroring the
// investor_take_rate_pct definition: all-time job_fee take over the
// recorded value of the same completed-job cohort, restricted to the
// position owners' jobs. NULL when the scoped GMV is 0.
async function scopedTakeRatePct(ownerIds) {
  const [row] = await safeQuery(
    `WITH cohort AS (
        SELECT id, UPPER(currency_code) AS currency_code, final_price_cents
        FROM jobs WHERE status='completed' AND deleted_at IS NULL AND final_price_cents IS NOT NULL
          AND client_id = ANY($1::uuid[])
      ), gmv AS (
        SELECT currency_code, SUM(final_price_cents)::BIGINT AS gmv_cents FROM cohort GROUP BY 1
      ), fees AS (
        SELECT UPPER(l.currency) AS currency_code, SUM(l.amount_cents)::BIGINT AS fee_cents
        FROM platform_ledger l JOIN cohort j ON j.id = l.job_id AND j.currency_code = UPPER(l.currency)
        WHERE l.source_type = 'job_fee' AND l.amount_cents > 0 GROUP BY 1
      ) SELECT g.currency_code, g.gmv_cents, COALESCE(f.fee_cents, 0)::BIGINT AS fee_cents,
        ROUND(100.0 * COALESCE(f.fee_cents, 0) / NULLIF(g.gmv_cents, 0), 2)::FLOAT AS take_rate_pct
      FROM gmv g LEFT JOIN fees f USING (currency_code) WHERE g.currency_code = 'USD'`,
    [ownerIds],
  );
  return row?.take_rate_pct == null ? null : Number(row.take_rate_pct);
}

exports.getKpis = async (req, res) => {
  try {
    const period = PERIODS[req.query.period] ? req.query.period : '30d';
    const { interval: cur, prev: prevInterval } = PERIODS[period];
    // G-45 (D-1320): a position-scoped caller sees their positions'
    // numbers where attribution exists; platform-wide callers (admins,
    // legacy investor roles with no audience) keep the platform totals.
    const scope = reportingScope(req);
    const scoped = scope.type === 'position';
    // G14 (D-1928/D-1929): the freshness stamp for this KPI read. A
    // source is unavailable when its table is missing or its query was
    // skipped; the stamp says when the numbers were computed and which
    // sources are behind them, so the client can warn instead of showing
    // fail-open zeros as real values. The users query has no tableExists
    // guard (the table is assumed present), so its failure is tracked
    // through safeQuery instead.
    const computedAt = new Date().toISOString();
    const unavailableSources = new Set();
    const noteUnavailable = (source) => () => { unavailableSources.add(source); };
    // Every scoped number is computed from the position owners; if owner
    // resolution itself fails, all of them read as scoped zeros.
    const noteOwnersUnavailable = () => {
      for (const source of ['jobs', 'platform_ledger', 'subscriptions', 'payouts']) unavailableSources.add(source);
    };
    const ownerIds = scoped ? await positionOwnerIds(scope.entityIds, noteOwnersUnavailable) : null;

    const [hasLedger, hasSubs, hasJobs, hasHP, hasPayouts] = await Promise.all([
      tableExists('platform_ledger'),
      tableExists('subscriptions'),
      tableExists('jobs'),
      tableExists('helper_profiles'),
      tableExists('payouts'),
    ]);
    if (!hasLedger) unavailableSources.add('platform_ledger');
    if (!hasSubs) unavailableSources.add('subscriptions');
    if (!hasJobs) unavailableSources.add('jobs');
    if (!hasHP) unavailableSources.add('helper_profiles');
    if (!hasPayouts) unavailableSources.add('payouts');

    // ── Users ──────────────────────────────────────────────────────────
    const [userRows] = await safeQuery(`
      SELECT
        COUNT(*) FILTER (WHERE role NOT IN ('admin','super_admin'))                                                AS total_users,
        COUNT(*) FILTER (WHERE role = 'customer')                                                                  AS total_customers,
        COUNT(*) FILTER (WHERE role IN ('helper','helper_pro'))                                                    AS total_helpers,
        COUNT(*) FILTER (WHERE role NOT IN ('admin','super_admin') AND created_at >= now() - $1::interval)         AS new_users_cur,
        COUNT(*) FILTER (WHERE role NOT IN ('admin','super_admin') AND created_at >= now() - $2::interval
                           AND created_at <  now() - $1::interval)                                                 AS new_users_prev,
        COUNT(*) FILTER (WHERE role NOT IN ('admin','super_admin') AND email_verified = TRUE)                      AS verified_users
      FROM users
    `, [cur, prevInterval], noteUnavailable('users'));

    // ── Helper quality ─────────────────────────────────────────────────
    let verified_helpers = 0, avg_helper_rating = null;
    if (hasHP) {
      const [hpRow] = await safeQuery(`
        SELECT
          COUNT(*) FILTER (WHERE is_identity_verified = TRUE OR is_background_checked = TRUE) AS verified,
          ROUND(AVG(avg_rating) FILTER (WHERE total_reviews >= 3), 2)                         AS avg_rating
        FROM helper_profiles
      `, undefined, noteUnavailable('helper_profiles'));
      verified_helpers  = safeInt(hpRow?.verified);
      avg_helper_rating = hpRow?.avg_rating ? safeFlt(hpRow.avg_rating) : null;
    }

    // ── Jobs ───────────────────────────────────────────────────────────
    // G-45 (D-1320): scoped to the position owners' jobs when the caller
    // is position-scoped; platform-wide otherwise.
    let open_jobs = 0, active_jobs = 0, completed_jobs = 0, cancelled_jobs = 0,
        new_jobs_cur = 0, new_jobs_prev = 0, avg_bids = null, completion_rate = null,
        completion_rate_all_time = null;
    if (hasJobs) {
      const jobParams = scoped ? [cur, prevInterval, ownerIds] : [cur, prevInterval];
      const jobFilter = scoped ? `AND client_id = ANY($3::uuid[])` : '';
      const [jr] = await safeQuery(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'published')                                                              AS open_jobs,
          COUNT(*) FILTER (WHERE status = 'in_progress')                                                            AS active_jobs,
          COUNT(*) FILTER (WHERE status = 'completed')                                                              AS completed_jobs,
          COUNT(*) FILTER (WHERE status = 'cancelled')                                                              AS cancelled_jobs,
          COUNT(*) FILTER (WHERE created_at >= now() - $1::interval)                                                AS new_jobs_cur,
          COUNT(*) FILTER (WHERE created_at >= now() - $2::interval AND created_at < now() - $1::interval)          AS new_jobs_prev,
          ROUND(AVG(bid_count) FILTER (WHERE bid_count > 0 AND created_at >= now() - $1::interval), 1)              AS avg_bids
        FROM jobs
        -- Soft-deleted jobs are excluded, matching the super-admin dashboard
        -- and the metrics registry.
        WHERE deleted_at IS NULL ${jobFilter}
      `, jobParams, noteUnavailable('jobs'));
      open_jobs       = safeInt(jr?.open_jobs);
      active_jobs     = safeInt(jr?.active_jobs);
      completed_jobs  = safeInt(jr?.completed_jobs);
      cancelled_jobs  = safeInt(jr?.cancelled_jobs);
      new_jobs_cur    = safeInt(jr?.new_jobs_cur);
      new_jobs_prev   = safeInt(jr?.new_jobs_prev);
      avg_bids        = jr?.avg_bids != null ? safeFlt(jr.avg_bids) : null;
      // Registry metric job_completion_rate_pct over the selected period:
      // the same cohort the super-admin dashboard shows under the same name
      // (previously an all-time cohort here).
      try {
        if (scoped) {
          completion_rate = await scopedCompletionRate(ownerIds, cur);
        } else {
          const rate = await jobCompletionRate(pool, cur);
          completion_rate = rate.completion_rate_pct == null ? null : Math.round(rate.completion_rate_pct);
        }
      } catch (rateErr) { logger.warn('investor overview: completion rate failed', { err: rateErr.message }); }
      // Same cohort without the window, shown next to the period figure.
      try {
        if (scoped) {
          completion_rate_all_time = await scopedCompletionRate(ownerIds, null);
        } else {
          const all = await jobCompletionRateAllTime(pool);
          completion_rate_all_time = all.completion_rate_pct == null ? null : Math.round(all.completion_rate_pct);
        }
      } catch (rateErr) { logger.warn('investor overview: all-time completion rate failed', { err: rateErr.message }); }
    }

    // ── Revenue ────────────────────────────────────────────────────────
    let revenue_total = 0, revenue_cur = 0, revenue_prev = 0,
        revenue_mtd = 0, sub_revenue_cur = 0, refunds_cur = 0;
    if (hasLedger) {
      // G-45 (D-1320): scoped to ledger rows tied to the position owners
      // or their jobs; the canonical take list stays the registry's.
      const rv = await metricsRegistry.platformRevenue(pool, cur, 'USD', scoped ? { userIds: ownerIds } : {});
      revenue_total = rv.total_cents;
      revenue_cur = rv.period_cents;
      revenue_prev = rv.prev_cents;
      revenue_mtd = rv.mtd_cents;
      sub_revenue_cur = rv.subscription_period_cents;
      refunds_cur = rv.refunds_period_cents;
    }

    // ── Subscriptions ──────────────────────────────────────────────────
    let active_subs = 0;
    if (hasSubs) {
      const subParams = scoped ? [ownerIds] : [];
      const subFilter = scoped ? `AND user_id = ANY($1::uuid[])` : '';
      const [sr] = await safeQuery(`SELECT COUNT(*) AS cnt FROM subscriptions WHERE status = 'active' ${subFilter}`, subParams, noteUnavailable('subscriptions'));
      active_subs = safeInt(sr?.cnt);
    }

    // ── GMV (Gross Merchandise Value) from completed jobs ─────────────
    // Recorded final service prices for completed jobs in USD; budgets excluded.
    let gmv_cents = 0;
    if (hasJobs) {
      // G-45 (D-1320): the position owners' completed jobs only.
      gmv_cents = scoped
        ? await scopedGmvCents(ownerIds, noteUnavailable('jobs'))
        : await metricsRegistry.investorGmvCents(pool, 'USD');
    }

    // ── Investor take-rate (metrics registry) ──────────────────────────
    // Canonical: completed-job fees / recorded service value for the same jobs and currency. The old
    // formula divided all-time take INCLUDING subscriptions by budget GMV
    // and could exceed 100% by construction.
    let take_rate_pct = null;
    if (hasLedger && hasJobs) {
      try {
        take_rate_pct = scoped
          ? await scopedTakeRatePct(ownerIds)
          : await metricsRegistry.investorTakeRatePct(pool);
      } catch (e) {
        logger.warn('[investor] take-rate skipped', { msg: e.message });
      }
    }

    // ── Pending payouts ────────────────────────────────────────────────
    let pending_payouts_cents = 0;
    if (hasPayouts) {
      const payoutParams = scoped ? [ownerIds] : [];
      const payoutFilter = scoped ? `AND user_id = ANY($1::uuid[])` : '';
      const [pr] = await safeQuery(`
        SELECT COALESCE(SUM(CASE WHEN amount_cents IS NOT NULL THEN amount_cents
                                 ELSE CAST(amount * 100 AS BIGINT) END), 0) AS total
        FROM payouts WHERE status = 'pending' ${payoutFilter}
      `, payoutParams, noteUnavailable('payouts'));
      pending_payouts_cents = safeInt(pr?.total);
    }

    res.json({
      period,
      kpis: {
        // Users
        total_users:         safeInt(userRows?.total_users),
        total_customers:     safeInt(userRows?.total_customers),
        total_helpers:       safeInt(userRows?.total_helpers),
        new_users_cur:      safeInt(userRows?.new_users_cur),
        new_users_prev:      safeInt(userRows?.new_users_prev),
        new_users_delta:     safeInt(userRows?.new_users_cur) - safeInt(userRows?.new_users_prev ?? 0),
        verified_users:      safeInt(userRows?.verified_users),
        verified_helpers,
        avg_helper_rating,

        // Jobs
        open_jobs, active_jobs, completed_jobs, cancelled_jobs,
        new_jobs_cur, new_jobs_prev,
        new_jobs_delta:      new_jobs_cur - new_jobs_prev,
        avg_bids_per_job:    avg_bids,
        completion_rate,            // selected period (job_completion_rate_pct)
        completion_rate_all_time,   // same cohort, all time

        // Revenue (cents)
        revenue_total_cents:   revenue_total,
        revenue_cur_cents:     revenue_cur,
        revenue_prev_cents:    revenue_prev,
        revenue_mtd_cents:     revenue_mtd,
        sub_revenue_cur_cents: sub_revenue_cur,
        refunds_cur_cents:     refunds_cur,
        revenue_delta_cents:   revenue_cur - revenue_prev,

        // Subscriptions & payouts
        active_subscriptions: active_subs,
        pending_payouts_cents,

        // Derived
        gmv_cents,
        take_rate_pct,
      },
      // G-45 (D-1320): a position-scoped caller gets their positions'
      // numbers where attribution exists, and the platform-wide label
      // only for the keys that truly have no scope (users, helpers).
      // Platform-wide callers keep the single platform-wide scope.
      scope: scoped
        ? {
            type: 'position',
            entityIds: scope.entityIds,
            opportunityIds: scope.opportunityIds,
            scoped: [...POSITION_SCOPED_KPI_KEYS],
            platformWide: [...PLATFORM_WIDE_KPI_KEYS],
          }
        : PLATFORM_WIDE_SCOPE,
      // G14 (D-1928/D-1929): the freshness stamp for this read. `current`
      // means every source table was present and every KPI query ran, so
      // the numbers are live as of computedAt. `partial` means at least
      // one source was missing or skipped, so a zero in the payload may
      // be a missing source, not a real value; the client warns instead
      // of presenting the figures as complete.
      freshness: {
        computedAt,
        state: unavailableSources.size === 0 ? 'current' : 'partial',
        unavailableSources: [...unavailableSources],
      },
    });
  } catch (err) {
    logger.error('[investor] getKpis error', { err: err.message });
    res.status(500).json({ error: 'Failed to load investor KPIs' });
  }
};

// ── GET /api/investor/revenue-chart ─────────────────────────────────────
exports.getRevenueChart = async (req, res) => {
  try {
    const currency = String(req.query.currency || 'USD').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'Invalid currency. Use a 3-letter ISO code.' });
    const period = PERIODS[req.query.period] ? req.query.period : '30d';
    const { interval, trunc } = PERIODS[period];

    const computedAt = new Date().toISOString();
    const unavailableSources = new Set();
    const hasLedger = await tableExists('platform_ledger');
    if (!hasLedger) {
      unavailableSources.add('platform_ledger');
      return res.json({ chart: [], period, currency, freshness: reportFreshness(computedAt, unavailableSources) });
    }

    // Per-bucket revenue comes from the registry (platformRevenueByPeriod),
    // sharing the canonical take list with platformRevenue, so this chart
    // cannot silently diverge from the dashboard headline if that list
    // ever gains a type. Fail-open like the old safeQuery call: a ledger
    // error yields an empty chart, not a 500.
    let rows = [];
    try {
      rows = await metricsRegistry.platformRevenueByPeriod(pool, interval, trunc, currency);
    } catch (e) {
      logger.warn('[investor] revenue chart query skipped', { msg: e.message });
      unavailableSources.add('platform_ledger');
    }

    const totals = rows.reduce((acc, r) => ({
      job_fee:      acc.job_fee      + safeInt(r.job_fee_cents),
      subscription: acc.subscription + safeInt(r.subscription_cents),
      refunds:      acc.refunds      + safeInt(r.refunds_cents),
    }), { job_fee: 0, subscription: 0, refunds: 0 });

    // G-45: platform totals with no per-entity attribution; labeled as such.
    res.json({ chart: rows, totals, period, currency, scope: PLATFORM_WIDE_SCOPE, freshness: reportFreshness(computedAt, unavailableSources) });
  } catch (err) {
    logger.error('[investor] getRevenueChart error', { err: err.message });
    res.status(500).json({ error: 'Failed to load revenue chart' });
  }
};

// ── GET /api/investor/franchise ──────────────────────────────────────────
exports.getFranchisePipeline = async (req, res) => {
  try {
    const computedAt = new Date().toISOString();
    const unavailableSources = new Set();
    const hasTable = await tableExists('franchise_applications');
    if (!hasTable) {
      unavailableSources.add('franchise_applications');
      return res.json({ pipeline: [], total: 0, freshness: reportFreshness(computedAt, unavailableSources) });
    }

    // G-45: the franchise dataset IS attributable to an entity
    // (franchise_applications.linked_business_id), so an audience holder
    // sees only the pipeline for their own position entities. An investor
    // with no positions sees an empty pipeline, not the platform's.
    const scope = reportingScope(req);
    if (scope.type === 'position' && !scope.entityIds.length) {
      return res.json({ pipeline: [], total: 0, scope, freshness: reportFreshness(computedAt, unavailableSources) });
    }
    const where = scope.type === 'position' ? 'WHERE linked_business_id = ANY($1::bigint[])' : '';
    const params = scope.type === 'position' ? [scope.entityIds] : [];
    const rows = await safeQuery(`
      SELECT
        status,
        COUNT(*)                                                    AS count,
        MIN(created_at)                                             AS oldest,
        MAX(updated_at)                                             AS latest_activity
      FROM franchise_applications
      ${where}
      GROUP BY status
      ORDER BY
        CASE status
          WHEN 'inquiry'            THEN 1
          WHEN 'screening'          THEN 2
          WHEN 'application_review' THEN 3
          WHEN 'diligence'          THEN 4
          WHEN 'agreement_pending'  THEN 5
          WHEN 'approved'           THEN 6
          WHEN 'launched'           THEN 7
          WHEN 'rejected'           THEN 8
          WHEN 'archived'           THEN 9
          ELSE 10
        END
    `, params, () => unavailableSources.add('franchise_applications'));

    const total = rows.reduce((s, r) => s + safeInt(r.count), 0);
    res.json({ pipeline: rows, total, scope, freshness: reportFreshness(computedAt, unavailableSources) });
  } catch (err) {
    logger.error('[investor] getFranchisePipeline error', { err: err.message });
    res.status(500).json({ error: 'Failed to load franchise pipeline' });
  }
};

// ── GET /api/investor/supply-demand ─────────────────────────────────────
exports.getSupplyDemand = async (req, res) => {
  try {
    const computedAt = new Date().toISOString();
    const unavailableSources = new Set();
    const hasJobs = await tableExists('jobs');
    const hasHP   = await tableExists('helper_profiles');
    if (!hasJobs) unavailableSources.add('jobs');
    if (!hasHP) unavailableSources.add('helper_profiles');

    // Weekly job posting trend (last 8 weeks)
    let weekly = [];
    if (hasJobs) {
      weekly = await safeQuery(`
        SELECT
          date_trunc('week', created_at) AS week,
          COUNT(*) FILTER (WHERE status != 'cancelled')  AS jobs_posted,
          COUNT(*) FILTER (WHERE status = 'completed')   AS jobs_completed
        FROM jobs
        WHERE created_at >= now() - interval '8 weeks'
        GROUP BY 1
        ORDER BY 1 ASC
      `, [], () => unavailableSources.add('jobs'));
    }

    // Category breakdown
    let categories = [];
    if (hasJobs) {
      categories = await safeQuery(`
        SELECT
          COALESCE(category_name, 'Uncategorised') AS category,
          COUNT(*)                                  AS total,
          COUNT(*) FILTER (WHERE status = 'completed') AS completed,
          ROUND(AVG(bid_count) FILTER (WHERE bid_count > 0), 1) AS avg_bids
        FROM jobs
        WHERE created_at >= now() - interval '90 days'
        GROUP BY 1
        ORDER BY total DESC
        LIMIT 10
      `, [], () => unavailableSources.add('jobs'));
    }

    // Helper availability
    let helpers_available = 0, helpers_listed = 0;
    if (hasHP) {
      const [hr] = await safeQuery(`
        SELECT
          COUNT(*) FILTER (WHERE is_available_now = TRUE)     AS available_now,
          COUNT(*) FILTER (WHERE COALESCE(is_listed, TRUE))   AS listed
        FROM helper_profiles
      `, [], () => unavailableSources.add('helper_profiles'));
      helpers_available = safeInt(hr?.available_now);
      helpers_listed    = safeInt(hr?.listed);
    }

    // G-45: platform totals with no per-entity attribution; labeled as such.
    res.json({ weekly, categories, helpers_available, helpers_listed, scope: PLATFORM_WIDE_SCOPE, freshness: reportFreshness(computedAt, unavailableSources) });
  } catch (err) {
    logger.error('[investor] getSupplyDemand error', { err: err.message });
    res.status(500).json({ error: 'Failed to load supply/demand data' });
  }
};

// ── GET /api/investor/evidence/:metric ──────────────────────────────────
// Aggregate-only drill-through for investor KPIs (no records, no PII; small
// buckets suppressed). See analytics/investorEvidence.js.
exports.getEvidence = async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const period = PERIODS[req.query.period] ? req.query.period : '30d';
    const { investorEvidence } = require('../analytics/investorEvidence');
  // G-45: evidence metrics are platform aggregates; labeled as such.
    res.json({ ...(await investorEvidence(pool, String(req.params.metric || ''), period)), scope: PLATFORM_WIDE_SCOPE });
  } catch (err) {
    if (err.statusCode === 404 || err.status === 404) return res.status(404).json({ error: 'Unknown metric' });
    logger.error('[investor] getEvidence error', { err: err.message });
    res.status(500).json({ error: 'Failed to load evidence' });
  }
};
