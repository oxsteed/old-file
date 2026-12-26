const db = require('../db');
const logger = require('../utils/logger');
// G10-1 manual settlement leg (D-1449): the revenue report splits the
// consultant's share into settled vs computed-but-unsettled.
const { getSettlementTotals } = require('../services/consultantSessionPayoutService');

// Group 10 Slice E (G10-39 residual, D-1430): the dead analytics legs
// are deleted — getConsultantPerformance, getServiceTierAnalytics, and
// getConsultantsList had zero UI callers (the admin dashboard calls the
// four live endpoints with raw api.get; the only wrappers lived in the
// deleted client/src/api/consultingAnalytics.js). getConsultantRevenue
// was deleted with them, then restored by the Group 10 slice-D merge
// (D-1418): it now SUMs payments and has its first UI caller, the
// "View revenue" action in ConsultingAnalyticsDashboard.jsx.
// What remains is the live dashboard set: platform-stats, top consultants,
// conversion funnel, feedback trends, and per-consultant revenue.

exports.getConversionFunnel = async (req, res) => {
  try {
    const { days = 90 } = req.query;

    const { rows } = await db.query(
      `SELECT
        date,
        intake_forms,
        scheduled_sessions,
        completed_sessions,
        scheduling_rate,
        completion_rate
       FROM conversion_funnel
       WHERE date >= NOW()::DATE - INTERVAL '1 day' * $1
       ORDER BY date DESC`,
      [parseInt(days)]
    );

    res.json(rows);
  } catch (err) {
    logger.error('Failed to get conversion funnel', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch conversion funnel' });
  }
};

// Get feedback trends
exports.getFeedbackTrends = async (req, res) => {
  try {
    const { weeks = 12 } = req.query;

    const { rows } = await db.query(
      `SELECT
        week_start,
        total_feedback,
        avg_rating,
        positive_count,
        negative_count
       FROM feedback_trends
       WHERE week_start >= NOW()::DATE - INTERVAL '1 week' * $1
       ORDER BY week_start DESC`,
      [parseInt(weeks)]
    );

    res.json(rows);
  } catch (err) {
    logger.error('Failed to get feedback trends', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch feedback trends' });
  }
};

// Get top performing consultants
exports.getTopConsultants = async (req, res) => {
  try {
    const { limit = 10, minSessions = 5 } = req.query;

    const { rows } = await db.query(
      `SELECT
        consultant_id,
        first_name,
        last_name,
        total_sessions,
        completed_sessions,
        avg_rating,
        feedback_count,
        completion_rate
       FROM consultant_performance
       WHERE total_sessions >= $1 AND avg_rating IS NOT NULL
       ORDER BY avg_rating DESC, feedback_count DESC
       LIMIT $2`,
      [parseInt(minSessions), parseInt(limit)]
    );

    res.json(rows);
  } catch (err) {
    logger.error('Failed to get top consultants', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch top consultants' });
  }
};

// Get consulting platform summary stats
exports.getPlatformStats = async (req, res) => {
  try {
    // Get all time stats
    const { rows: allTimeStats } = await db.query(
      `SELECT
        COUNT(DISTINCT id) as total_intake_forms,
        COUNT(DISTINCT CASE WHEN (SELECT COUNT(*) FROM consulting_sessions_scheduled WHERE session_id = cs.id) > 0 THEN cs.id END) as scheduled_forms,
        COUNT(DISTINCT CASE WHEN (SELECT COUNT(*) FROM consulting_sessions_scheduled css WHERE css.session_id = cs.id AND css.status = 'completed') > 0 THEN cs.id END) as completed_forms
       FROM consulting_sessions cs`
    );

    // Get this month stats
    const { rows: thisMonthStats } = await db.query(
      `SELECT
        COUNT(DISTINCT cs.id) as intake_forms,
        COUNT(DISTINCT css.id) as scheduled_sessions,
        COUNT(DISTINCT CASE WHEN css.status = 'completed' THEN css.id END) as completed_sessions
       FROM consulting_sessions cs
       LEFT JOIN consulting_sessions_scheduled css ON cs.id = css.session_id
       WHERE DATE_TRUNC('month', cs.created_at) = DATE_TRUNC('month', NOW())`
    );

    // Get average rating
    const { rows: ratingStats } = await db.query(
      `SELECT
        ROUND(AVG(feedback_rating)::numeric, 2) as platform_avg_rating,
        COUNT(*) as total_feedback,
        COUNT(CASE WHEN feedback_rating >= 4 THEN 1 END) as positive_count
       FROM consulting_session_followups
       WHERE feedback_rating IS NOT NULL`
    );

    res.json({
      allTime: allTimeStats[0],
      thisMonth: thisMonthStats[0],
      ratings: ratingStats[0]
    });
  } catch (err) {
    logger.error('Failed to get platform stats', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch platform stats' });
  }
};

// Gross client payments are minor units in their stored denomination, not
// a platform-wide USD amount. Keep safe numeric JSON values for existing
// clients and return larger exact integer strings rather than rounding.
function exactMinor(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return null;
  const integer = BigInt(value);
  const limit = BigInt(Number.MAX_SAFE_INTEGER);
  return integer >= -limit && integer <= limit ? Number(integer) : integer.toString();
}

function countsOf(row) {
  return {
    completed_payments: row.completed_payments || 0,
    pending_payments: row.pending_payments || 0,
    refunded_payments: row.refunded_payments || 0,
  };
}

function addCounts(total, row) {
  const counts = countsOf(row);
  for (const key of Object.keys(counts)) total[key] += counts[key];
  return total;
}

exports.getConsultantRevenue = async (req, res) => {
  try {
    const { consultantId } = req.params;

    const { rows: tierBreakdown } = await db.query(
      `SELECT
        cs.service_tier,
        COUNT(*) as count
       FROM consulting_sessions cs
       JOIN consulting_sessions_scheduled css ON cs.id = css.session_id
       WHERE css.consultant_assigned_id = $1 AND css.status = 'completed'
       GROUP BY cs.service_tier`,
      [consultantId]
    );

    // Group completed sessions independently of the one-to-many payment
    // rows. A session with supplemental payments still counts only once.
    // A completed session without a completed payment has no reported
    // gross denomination. Preserve monthly/tier counts and separate money.
    const { rows: monthlyRevenue } = await db.query(
      `WITH completed_sessions AS (
          SELECT css.id, DATE_TRUNC('month', css.updated_at)::DATE AS month,
                 cs.service_tier
          FROM consulting_sessions_scheduled css
          JOIN consulting_sessions cs ON css.session_id = cs.id
          WHERE css.consultant_assigned_id = $1 AND css.status = 'completed'
        ), month_counts AS (
          SELECT month, service_tier, COUNT(*)::int AS sessions_count
          FROM completed_sessions
          GROUP BY month, service_tier
        ), payments_by_currency AS (
          SELECT s.month, s.service_tier,
            CASE WHEN UPPER(BTRIM(cp.currency)) ~ '^[A-Z]{3}$'
                 THEN UPPER(BTRIM(cp.currency)) ELSE NULL END AS currency,
            COUNT(*)::int AS completed_payments,
            SUM(cp.amount_cents::numeric)::text AS gross_cents
          FROM completed_sessions s
          JOIN consulting_payments cp ON cp.session_scheduled_id = s.id
          WHERE cp.status = 'completed'
          GROUP BY s.month, s.service_tier, 3
        )
        SELECT m.month, m.service_tier, m.sessions_count,
          COALESCE(JSON_AGG(JSON_BUILD_OBJECT(
            'currency', c.currency, 'completed_payments', c.completed_payments,
            'gross_cents', CASE WHEN c.currency IS NOT NULL THEN c.gross_cents ELSE NULL END
          ) ORDER BY c.currency NULLS LAST)
            FILTER (WHERE c.completed_payments IS NOT NULL), '[]'::json) AS by_currency
        FROM month_counts m
        LEFT JOIN payments_by_currency c
          ON c.month IS NOT DISTINCT FROM m.month
          AND c.service_tier IS NOT DISTINCT FROM m.service_tier
        GROUP BY m.month, m.service_tier, m.sessions_count
        ORDER BY m.month DESC, m.service_tier`,
      [consultantId]
    );

    // Only actual amounts in one denomination may be combined. This
    // includes pending and refunded payments, not just completed ones.
    // Malformed/absent stored codes contribute counts, never money.
    const { rows: currencyRows } = await db.query(
      `WITH scoped_payments AS (
          SELECT cp.status, cp.amount_cents,
            CASE WHEN UPPER(BTRIM(cp.currency)) ~ '^[A-Z]{3}$'
                 THEN UPPER(BTRIM(cp.currency)) ELSE NULL END AS currency
          FROM consulting_payments cp
          JOIN consulting_sessions_scheduled css ON css.id = cp.session_scheduled_id
          WHERE css.consultant_assigned_id = $1
            AND cp.status IN ('completed', 'pending', 'processing', 'refunded')
        )
        SELECT currency,
          COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_payments,
          CASE WHEN currency IS NOT NULL THEN
            COALESCE(SUM(amount_cents::numeric) FILTER (WHERE status = 'completed'), 0)::text
          END AS total_revenue_cents,
          COUNT(*) FILTER (WHERE status IN ('pending', 'processing'))::int AS pending_payments,
          CASE WHEN currency IS NOT NULL THEN
            COALESCE(SUM(amount_cents::numeric) FILTER (WHERE status IN ('pending', 'processing')), 0)::text
          END AS pending_revenue_cents,
          COUNT(*) FILTER (WHERE status = 'refunded')::int AS refunded_payments,
          CASE WHEN currency IS NOT NULL THEN
            COALESCE(SUM(amount_cents::numeric) FILTER (WHERE status = 'refunded'), 0)::text
          END AS refunded_revenue_cents
        FROM scoped_payments
        GROUP BY currency
        ORDER BY currency NULLS LAST`,
      [consultantId]
    );

    const known = currencyRows.filter(row => row.currency != null);
    const unknown = currencyRows.filter(row => row.currency == null);
    const allCounts = currencyRows.reduce(addCounts, countsOf({}));
    const unknownCounts = unknown.reduce(addCounts, countsOf({}));
    const byCurrency = known.map(row => ({
      currency: row.currency,
      ...countsOf(row),
      total_revenue_cents: exactMinor(row.total_revenue_cents),
      pending_revenue_cents: exactMinor(row.pending_revenue_cents),
      refunded_revenue_cents: exactMinor(row.refunded_revenue_cents),
    }));
    const common = byCurrency.length === 1 && unknown.length === 0 ? byCurrency[0] : null;

    const monthlyByCurrency = [];
    const monthly = monthlyRevenue.map(row => {
      const buckets = Array.isArray(row.by_currency) ? row.by_currency : [];
      const knownBuckets = buckets.filter(bucket => bucket.currency != null);
      const unknownPayments = buckets.filter(bucket => bucket.currency == null)
        .reduce((sum, bucket) => sum + (bucket.completed_payments || 0), 0);
      for (const bucket of knownBuckets) {
        monthlyByCurrency.push({
          month: row.month, service_tier: row.service_tier,
          currency: bucket.currency, completed_payments: bucket.completed_payments,
          gross_cents: exactMinor(bucket.gross_cents),
        });
      }
      const single = knownBuckets.length === 1 && unknownPayments === 0 ? knownBuckets[0] : null;
      return {
        month: row.month, service_tier: row.service_tier, sessions_count: row.sessions_count,
        currency: single?.currency ?? null,
        gross_cents: single ? exactMinor(single.gross_cents) : null,
        unknown_currency_payments: unknownPayments,
      };
    });

    // Gross client payments above are distinct from the existing consultant
    // payable's settled/pending contract. Never alter settlement behavior.
    const settlement = await getSettlementTotals({ consultantId });

    res.json({
      consultant_id: consultantId,
      tier_breakdown: tierBreakdown,
      monthly_revenue: monthly,
      monthly_revenue_by_currency: monthlyByCurrency,
      totals: {
        ...allCounts,
        total_revenue_cents: common?.total_revenue_cents ?? null,
        pending_revenue_cents: common?.pending_revenue_cents ?? null,
        refunded_revenue_cents: common?.refunded_revenue_cents ?? null,
      },
      by_currency: byCurrency,
      unknown_currency_counts: unknownCounts,
      settlement,
      currency: common?.currency ?? null,
      currencies: byCurrency.map(row => row.currency),
    });
  } catch (err) {
    logger.error('Failed to get consultant revenue', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch revenue data' });
  }
};
