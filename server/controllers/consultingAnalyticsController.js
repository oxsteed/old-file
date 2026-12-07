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

// Get revenue and stats for a consultant
// G10-14 residual (item 16, D-1418): this used to COUNT(*) sessions
// only and call the counts "revenue". It now SUMs consulting_payments
// joined through the scheduled session the consultant owns, with the
// same completed/pending/refunded split the consultant's own earnings
// report uses. Currency comes from the payment rows themselves: a
// single distinct currency is reported as `currency`, mixed currencies
// report `currency: null` plus the `currencies` list, never a silently
// assumed USD.
exports.getConsultantRevenue = async (req, res) => {
  try {
    const { consultantId } = req.params;

    // Count sessions by tier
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

    // Get historical revenue (if payments table exists)
    // G10-1 (D-1449): the scheduled row has no completed_at column; the
    // month groups on updated_at, which completeSession sets when it marks
    // the session completed.
    const { rows: monthlyRevenue } = await db.query(
      `SELECT
        DATE_TRUNC('month', css.updated_at)::DATE as month,
        COUNT(*) as sessions_count,
        cs.service_tier,
        COALESCE(SUM(cp.amount_cents) FILTER (WHERE cp.status = 'completed'), 0)::bigint AS gross_cents
       FROM consulting_sessions_scheduled css
       JOIN consulting_sessions cs ON css.session_id = cs.id
       LEFT JOIN consulting_payments cp ON cp.session_scheduled_id = css.id
       WHERE css.consultant_assigned_id = $1 AND css.status = 'completed'
       GROUP BY DATE_TRUNC('month', css.updated_at)::DATE, cs.service_tier
       ORDER BY month DESC`,
      [consultantId]
    );

    // Revenue totals over the consultant's payments.
    const { rows: totalsRows } = await db.query(
      `SELECT
        COUNT(*) FILTER (WHERE cp.status = 'completed')::int AS completed_payments,
        COALESCE(SUM(cp.amount_cents) FILTER (WHERE cp.status = 'completed'), 0)::bigint AS total_revenue_cents,
        COUNT(*) FILTER (WHERE cp.status IN ('pending', 'processing'))::int AS pending_payments,
        COALESCE(SUM(cp.amount_cents) FILTER (WHERE cp.status IN ('pending', 'processing')), 0)::bigint AS pending_revenue_cents,
        COUNT(*) FILTER (WHERE cp.status = 'refunded')::int AS refunded_payments,
        COALESCE(SUM(cp.amount_cents) FILTER (WHERE cp.status = 'refunded'), 0)::bigint AS refunded_revenue_cents,
        ARRAY_AGG(DISTINCT cp.currency) FILTER (WHERE cp.status = 'completed' AND cp.currency IS NOT NULL) AS currencies
       FROM consulting_payments cp
       JOIN consulting_sessions_scheduled css ON css.id = cp.session_scheduled_id
       WHERE css.consultant_assigned_id = $1`,
      [consultantId]
    );
    const totals = totalsRows[0] || {};
    const currencies = (totals.currencies || []).filter(Boolean);
    const cents = (value) => parseInt(value || 0, 10) || 0;

    // G10-1 manual settlement leg (D-1449): the earnings report stays
    // honest about what is settled vs merely computed. totals above are
    // gross client payments; settlement below is the consultant's share,
    // split into paid (two admins marked paid) and pending (computed,
    // not yet settled). A pending share is not earnings.
    const settlement = await getSettlementTotals({ consultantId });

    res.json({
      consultant_id: consultantId,
      tier_breakdown: tierBreakdown,
      monthly_revenue: monthlyRevenue.map((row) => ({
        ...row,
        gross_cents: cents(row.gross_cents),
      })),
      totals: {
        completed_payments: totals.completed_payments || 0,
        total_revenue_cents: cents(totals.total_revenue_cents),
        pending_payments: totals.pending_payments || 0,
        pending_revenue_cents: cents(totals.pending_revenue_cents),
        refunded_payments: totals.refunded_payments || 0,
        refunded_revenue_cents: cents(totals.refunded_revenue_cents),
      },
      settlement,
      currency: currencies.length === 1 ? currencies[0] : null,
      currencies,
    });
  } catch (err) {
    logger.error('Failed to get consultant revenue', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch revenue data' });
  }
};