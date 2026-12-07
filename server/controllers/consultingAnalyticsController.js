const db = require('../db');
const logger = require('../utils/logger');

// Group 10 Slice E (G10-39 residual, D-1430): the dead analytics legs
// are deleted — getConsultantPerformance, getServiceTierAnalytics,
// getConsultantsList, and getConsultantRevenue had zero UI callers (the
// admin dashboard calls the four live endpoints with raw api.get; the
// only wrappers lived in the deleted client/src/api/consultingAnalytics.js).
// What remains is the live dashboard set: platform-stats, top consultants,
// conversion funnel, and feedback trends.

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

