const db = require('../db');
const logger = require('../utils/logger');
const { singleAggregateCurrency } = require('../utils/toolRentalCurrency');

const PUBLIC_EVENT_TYPES = new Set(['view', 'favorite', 'inquire', 'book', 'review']);

const trackEvent = async (req, res) => {
  try {
    const { toolId, eventType, metadata } = req.body || {};
    const userId = req.user?.id || null;
    if (!toolId || !eventType) {
      return res.status(400).json({ error: 'toolId and eventType are required' });
    }
    const parsedToolId = Number(toolId);
    if (!Number.isInteger(parsedToolId) || parsedToolId < 1 || !PUBLIC_EVENT_TYPES.has(String(eventType))) {
      return res.status(400).json({ error: 'Invalid analytics event' });
    }
    if (metadata !== undefined && metadata !== null && (typeof metadata !== 'object' || Array.isArray(metadata))) {
      return res.status(400).json({ error: 'metadata must be an object' });
    }
    const serializedMetadata = metadata == null ? null : JSON.stringify(metadata);
    if (serializedMetadata && Buffer.byteLength(serializedMetadata, 'utf8') > 4096) {
      return res.status(400).json({ error: 'metadata is too large' });
    }

    const tool = await db.query(
      'SELECT 1 FROM tool_rentals WHERE id = $1 AND is_available = TRUE',
      [parsedToolId]
    );
    if (!tool.rows.length) return res.status(404).json({ error: 'Tool not found' });

    await db.query(
      `INSERT INTO tool_rentals_analytics (user_id, tool_id, event_type, metadata)
       VALUES ($1, $2, $3, $4)`,
      [userId, parsedToolId, eventType, serializedMetadata]
    );

    res.json({ success: true });
  } catch (err) {
    logger.error('trackEvent error', { err });
    res.status(500).json({ error: 'Failed to track event' });
  }
};

const getAnalytics = async (req, res) => {
  try {
    const { toolId } = req.params;
    // G11R-B15: counts are owner-scoped; a stranger (or another owner)
    // gets the same 404 as a missing tool.
    const owned = await db.query(
      'SELECT id FROM tool_rentals WHERE id = $1 AND user_id = $2',
      [toolId, req.user.id],
    );
    if (!owned.rows.length) return res.status(404).json({ error: 'Tool not found' });
    const result = await db.query(
      `SELECT event_type, COUNT(*) as count
       FROM tool_rentals_analytics
       WHERE tool_id = $1 AND event_type <> 'book'
       GROUP BY event_type`,
      [toolId]
    );
    res.json(result.rows);
  } catch (err) {
    logger.error('getAnalytics error', { err });
    res.status(500).json({ error: 'Failed to load analytics' });
  }
};

const getTopTools = async (req, res) => {
  try {
    // G11R-B15: top tools are scoped to the caller's own listings.
    const result = await db.query(
      `SELECT a.tool_id, COUNT(*) as event_count
       FROM tool_rentals_analytics a
       JOIN tool_rentals t ON t.id = a.tool_id AND t.user_id = $1
       WHERE a.created_at > NOW() - INTERVAL '30 days'
         AND a.event_type <> 'book'
       GROUP BY a.tool_id
       ORDER BY event_count DESC
       LIMIT 10`,
      [req.user.id],
    );
    res.json(result.rows);
  } catch (err) {
    logger.error('getTopTools error', { err });
    res.status(500).json({ error: 'Failed to load top tools' });
  }
};

// Group 11 item 597: utilization per tool — booked days vs available days
// over a selectable period. Booked days are the days covered by live
// (non-cancelled) bookings overlapping the period; available days are the
// days in the period (the listing carries no availability history, so the
// period itself is the available window). Defaults to the last 30 days;
// the period caps at 365 days.
const getUtilization = async (req, res) => {
  try {
    const userId = req.user.id;
    const { parseDateOnlyUTC } = require('../utils/dateOnly');
    let end = parseDateOnlyUTC(req.query?.endDate);
    let start = parseDateOnlyUTC(req.query?.startDate);
    const today = new Date();
    const todayText = today.toISOString().slice(0, 10);
    if (!end) end = parseDateOnlyUTC(todayText);
    if (!start) {
      const d = new Date(end);
      d.setUTCDate(d.getUTCDate() - 29);
      start = d;
    }
    if (!start || !end || end < start || (end - start) / 86400000 > 364) {
      return res.status(400).json({
        error: 'Invalid utilization period',
        code: 'validation_failed',
        fields: { startDate: 'Invalid period', endDate: 'Period must be at most 365 days, ending on or after the start' },
      });
    }
    const startText = start.toISOString().slice(0, 10);
    const endText = end.toISOString().slice(0, 10);
    const availableDays = Math.round((end - start) / 86400000) + 1;
    const toolsResult = await db.query(
      'SELECT id, name FROM tool_rentals WHERE user_id = $1 ORDER BY name',
      [userId]
    );
    const { rows } = await db.query(
      `SELECT tool_id,
              COALESCE(SUM(
                (LEAST(end_date, $3::date) - GREATEST(start_date, $2::date)) + 1
              ), 0) AS booked_days
         FROM tool_rentals_bookings
        WHERE owner_id = $1
          AND status IN ('pending', 'invoice_sent', 'payment_confirmed', 'returned', 'completed')
          AND start_date <= $3::date
          AND end_date >= $2::date
        GROUP BY tool_id`,
      [userId, startText, endText]
    );
    // tool_rentals_bookings.tool_id is a bigint, which node-postgres
    // returns as a string, while tool_rentals.id comes back a number:
    // normalize both sides of the lookup or every tool reads 0 days.
    const bookedByTool = new Map(rows.map((r) => [Number(r.tool_id), Number(r.booked_days)]));
    let totalBooked = 0;
    const tools = toolsResult.rows.map((tool) => {
      const bookedDays = bookedByTool.get(tool.id) || 0;
      totalBooked += bookedDays;
      return {
        tool_id: tool.id,
        name: tool.name,
        booked_days: bookedDays,
        available_days: availableDays,
        utilization: availableDays > 0 ? Math.round((bookedDays / availableDays) * 1000) / 1000 : 0,
      };
    });
    const totalAvailable = availableDays * tools.length;
    res.json({
      start_date: startText,
      end_date: endText,
      available_days: availableDays,
      tools,
      total_booked_days: totalBooked,
      total_available_days: totalAvailable,
      overall_utilization: totalAvailable > 0 ? Math.round((totalBooked / totalAvailable) * 1000) / 1000 : 0,
    });
  } catch (err) {
    logger.error('getUtilization error', { err });
    res.status(500).json({ error: 'Failed to load utilization' });
  }
};

const getOwnerDashboard = async (req, res) => {
  try {
    const userId = req.user.id;

    // Fetch owner's tools
    const toolsResult = await db.query(
      `SELECT id, name, daily_rate, currency FROM tool_rentals WHERE user_id = $1`,
      [userId]
    );
    const tools = toolsResult.rows;
    const toolIds = tools.map(t => t.id);

    if (toolIds.length === 0) {
      return res.json({
        tools: [],
        totalViews: 0,
        totalFavorites: 0,
        totalBookings: 0,
        completedBookings: 0,
        totalRevenue: 0,
        totalInvoiced: 0,
        revenueCurrency: null,
        invoicedCurrency: null,
        revenueByCurrency: [],
        invoicedByCurrency: [],
        averageRating: 0,
        monthlyRevenue: [],
        toolMetrics: []
      });
    }

    // Get analytics events (views, favorites, inquiries)
    const analyticsResult = await db.query(
      `SELECT event_type, COUNT(*) as count
       FROM tool_rentals_analytics
       WHERE tool_id = ANY($1)
         AND event_type <> 'book'
       GROUP BY event_type`,
      [toolIds]
    );

    const eventCounts = {};
    analyticsResult.rows.forEach(row => {
      eventCounts[row.event_type] = row.count;
    });

    // Get booking statistics. Wave 3 (599, D-574): revenue is permitted
    // earnings only. G11R-B5: 'returned' is post-payment by construction,
    // so it stays in revenue instead of vanishing until completion.
    // An invoice_sent
    // booking is money the renter has not paid yet, so it counts as
    // invoiced, not revenue, and is reported separately.
    const bookingsResult = await db.query(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
         SUM(CASE WHEN status IN ('payment_confirmed', 'returned', 'completed') THEN total_price ELSE 0 END) as revenue,
         SUM(CASE WHEN status = 'invoice_sent' THEN total_price ELSE 0 END) as invoiced,
         -- G11R-A2/B4: an aggregate may wear a currency label only when
         -- every counted booking shares one stamped currency.
         ARRAY_AGG(DISTINCT currency) FILTER (WHERE status IN ('payment_confirmed', 'returned', 'completed')) as revenue_currencies,
         COUNT(*) FILTER (WHERE status IN ('payment_confirmed', 'returned', 'completed') AND currency IS NULL) as revenue_unstamped,
         ARRAY_AGG(DISTINCT currency) FILTER (WHERE status = 'invoice_sent') as invoiced_currencies,
         COUNT(*) FILTER (WHERE status = 'invoice_sent' AND currency IS NULL) as invoiced_unstamped
       FROM tool_rentals_bookings
       WHERE tool_id = ANY($1)`,
      [toolIds]
    );

    const bookingStats = bookingsResult.rows[0] || {};

    // Get monthly revenue. G11-B16: bucket by the month the money
    // arrived, not the month the booking was created.
    // payment_confirmed_at is stamped when the owner confirms receipt;
    // a payment_confirmed/completed booking without the stamp falls
    // back to created_at so it stays in the series instead of
    // vanishing. invoice_sent rows have no stamp and keep their
    // creation month, which is where the invoiced amount belongs.
    // Revenue counts payment_confirmed/returned/completed (G11R-B5).
    // G11S-B1 (D-2453): earnings aggregates are per stamped currency.
    // A cross-currency sum is not a number an owner can act on, so the
    // monthly series and the totals breakdown group by currency and
    // never add unlike currencies together. Unstamped legacy bookings
    // group under currency null, labeled as such, never guessed.
    const monthlyResult = await db.query(
      `SELECT
         DATE_TRUNC('month', COALESCE(payment_confirmed_at, created_at))::date as month,
         currency,
         SUM(CASE WHEN status IN ('payment_confirmed', 'returned', 'completed') THEN total_price ELSE 0 END) as revenue,
         SUM(CASE WHEN status = 'invoice_sent' THEN total_price ELSE 0 END) as invoiced,
         COUNT(*) as bookings
       FROM tool_rentals_bookings
       WHERE tool_id = ANY($1) AND status IN ('invoice_sent', 'payment_confirmed', 'returned', 'completed')
       GROUP BY DATE_TRUNC('month', COALESCE(payment_confirmed_at, created_at)), currency
       ORDER BY month DESC, currency ASC NULLS LAST
       LIMIT 60`,
      [toolIds]
    );
    const byCurrencyResult = await db.query(
      `SELECT currency,
         COALESCE(SUM(total_price) FILTER (WHERE status IN ('payment_confirmed', 'returned', 'completed')), 0) as revenue,
         COALESCE(SUM(total_price) FILTER (WHERE status = 'invoice_sent'), 0) as invoiced
       FROM tool_rentals_bookings
       WHERE tool_id = ANY($1)
         AND status IN ('invoice_sent', 'payment_confirmed', 'returned', 'completed')
       GROUP BY currency
       ORDER BY currency ASC NULLS LAST`,
      [toolIds]
    );
    const revenueByCurrency = byCurrencyResult.rows
      .filter((row) => Number(row.revenue) !== 0)
      .map((row) => ({ currency: row.currency || null, amount: parseFloat(row.revenue) || 0 }));
    const invoicedByCurrency = byCurrencyResult.rows
      .filter((row) => Number(row.invoiced) !== 0)
      .map((row) => ({ currency: row.currency || null, amount: parseFloat(row.invoiced) || 0 }));

    // Get per-tool metrics
    const toolMetricsResult = await db.query(
      `WITH analytics AS (
         SELECT tool_id,
                COUNT(*) FILTER (WHERE event_type = 'view') AS views,
                COUNT(*) FILTER (WHERE event_type = 'favorite') AS favorites
           FROM tool_rentals_analytics
          WHERE tool_id = ANY($1)
            AND event_type <> 'book'
          GROUP BY tool_id
       ),
       bookings AS (
         SELECT tool_id,
                COUNT(*) AS inquiries,
                COUNT(*) FILTER (WHERE status = 'completed') AS completed_bookings,
                COALESCE(SUM(total_price) FILTER (WHERE status IN ('payment_confirmed', 'returned', 'completed')), 0) AS total_revenue,
                COALESCE(SUM(total_price) FILTER (WHERE status = 'invoice_sent'), 0) AS total_invoiced,
                ARRAY_AGG(DISTINCT currency) FILTER (WHERE status IN ('payment_confirmed', 'returned', 'completed')) AS revenue_currencies,
                COUNT(*) FILTER (WHERE status IN ('payment_confirmed', 'returned', 'completed') AND currency IS NULL) AS revenue_unstamped,
                ARRAY_AGG(DISTINCT currency) FILTER (WHERE status = 'invoice_sent') AS invoiced_currencies,
                COUNT(*) FILTER (WHERE status = 'invoice_sent' AND currency IS NULL) AS invoiced_unstamped
           FROM tool_rentals_bookings
          WHERE tool_id = ANY($1)
          GROUP BY tool_id
       ),
       reviews AS (
         SELECT tool_id, COALESCE(AVG(rating), 0) AS avg_rating
           FROM tool_reviews
          WHERE tool_id = ANY($1)
          GROUP BY tool_id
       )
       SELECT tr.id,
              tr.name,
              tr.currency,
              COALESCE(a.views, 0) AS views,
              COALESCE(a.favorites, 0) AS favorites,
              COALESCE(b.inquiries, 0) AS inquiries,
              COALESCE(b.completed_bookings, 0) AS completed_bookings,
              COALESCE(b.total_revenue, 0) AS total_revenue,
              COALESCE(b.total_invoiced, 0) AS total_invoiced,
              b.revenue_currencies, b.revenue_unstamped,
              b.invoiced_currencies, b.invoiced_unstamped,
              COALESCE(r.avg_rating, 0) AS avg_rating
         FROM tool_rentals tr
         LEFT JOIN analytics a ON tr.id = a.tool_id
         LEFT JOIN bookings b ON tr.id = b.tool_id
         LEFT JOIN reviews r ON tr.id = r.tool_id
        WHERE tr.id = ANY($1)
        ORDER BY total_revenue DESC`,
      [toolIds]
    );

    res.json({
      tools,
      totalViews: eventCounts.view || 0,
      totalFavorites: eventCounts.favorite || 0,
      totalBookings: parseInt(bookingStats.total) || 0,
      completedBookings: parseInt(bookingStats.completed) || 0,
      totalRevenue: parseFloat(bookingStats.revenue) || 0,
      totalInvoiced: parseFloat(bookingStats.invoiced) || 0,
      revenueCurrency: Number(bookingStats.revenue_unstamped) > 0
        ? null
        : singleAggregateCurrency(bookingStats.revenue_currencies || []),
      invoicedCurrency: Number(bookingStats.invoiced_unstamped) > 0
        ? null
        : singleAggregateCurrency(bookingStats.invoiced_currencies || []),
      revenueByCurrency,
      invoicedByCurrency,
      monthlyRevenue: monthlyResult.rows.map((row) => ({
        month: row.month,
        currency: row.currency || null,
        revenue: parseFloat(row.revenue) || 0,
        invoiced: parseFloat(row.invoiced) || 0,
        bookings: parseInt(row.bookings, 10) || 0,
      })),
      toolMetrics: toolMetricsResult.rows.map((row) => ({
        ...row,
        revenue_currency: Number(row.revenue_unstamped) > 0
          ? null
          : singleAggregateCurrency(row.revenue_currencies || []),
        invoiced_currency: Number(row.invoiced_unstamped) > 0
          ? null
          : singleAggregateCurrency(row.invoiced_currencies || []),
        revenue_currencies: undefined,
        revenue_unstamped: undefined,
        invoiced_currencies: undefined,
        invoiced_unstamped: undefined,
      }))
    });
  } catch (err) {
    logger.error('getOwnerDashboard error', { err });
    res.status(500).json({ error: 'Failed to load dashboard' });
  }
};

module.exports = { trackEvent, getAnalytics, getTopTools, getOwnerDashboard, getUtilization };
