const { userContactRead } = require('../security/userContactRead');
const REPORT_CONTACT = [{alias:'u_reporter',prefix:'content_reporter',fields:{email:'reporter_email'},deleted:'null'}];
const JOB_CONTACT = [{alias:'u',prefix:'job_client',fields:{email:'client_email'},deleted:'null'}];
const BID_CONTACT = [{alias:'u',prefix:'bid_helper',fields:{email:'helper_email'},deleted:'null'}];
const REVIEW_CONTACT = [{alias:'u_r',prefix:'reviewer',fields:{email:'reviewer_email'},deleted:'null'}];
const db          = require('../db');
const { logAdminAction } = require('../services/auditService');
const { sendNotification } = require('../services/notificationService');
const logger = require('../utils/logger');
const { parseBoundedPagination } = require('../utils/pagination');
const { cancelJobTransaction, finalizeJobCancellation } = require('../services/jobCancellationService');
const AppError = require('../utils/appError');
const { openDisputes } = require('../analytics/metricsRegistry');
const { metricScope } = require('../analytics/metricAccess');
const { regionScopedDb } = require('../analytics/regionScope');

// Helper: check if a table exists
async function tableExists(name) {
  try {
    const { rows } = await db.query(
      "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1",
      [name]
    );
    return rows.length > 0;
  } catch { return false; }
}

// ─── Regular Admin Dashboard Stats ───────────────────────────
exports.getDashboardStats = async (req, res) => {
  try {
    const hasJobs = await tableExists('jobs');
    const hasReports = await tableExists('content_reports');
    const hasDisputes = await tableExists('disputes');

    const { rows } = await db.query(`
      SELECT
        ${hasJobs ? "(SELECT COUNT(*) FROM jobs WHERE status = 'published' AND deleted_at IS NULL)" : '0'}
          AS open_jobs,
        ${hasJobs ? "(SELECT COUNT(*) FROM jobs WHERE status = 'in_progress' AND deleted_at IS NULL)" : '0'}
          AS active_jobs,
        ${hasReports ? "(SELECT COUNT(*) FROM content_reports WHERE status = 'pending')" : '0'}
          AS pending_reports,
        (SELECT COUNT(*) FROM users
          WHERE created_at >= now() - interval '7 days'
            AND role NOT IN ('admin','super_admin'))
          AS new_users_7d,
        ${hasJobs ? "(SELECT COUNT(*) FROM jobs WHERE created_at >= now() - interval '7 days' AND deleted_at IS NULL)" : '0'}
          AS new_jobs_7d
    `);
    // Metrics registry parity: the dashboard job cards drill into
    // /admin/jobs (which excludes soft-deleted jobs), so these counts do
    // too — matching migration 170's materialized views.

    // Metrics registry: open_disputes is canonical on the disputes table
    // (status='open'), matching the /admin/disputes drill-through target.
    // Previously counted jobs.status='disputed' here.
    // Region scoping (Option A): the governed open_disputes metric card is
    // scoped by the admin's manage_disputes grants, so this dashboard card
    // must agree with it. A regional admin counts only disputes whose job
    // sits in their regions; an admin with no manage_disputes grant sees 0
    // (fail closed) rather than the platform-wide count; an unresolvable
    // regional territory also yields 0 with a warning, so one card cannot
    // refuse the whole dashboard.
    let open_disputes = 0;
    if (hasDisputes) {
      try {
        const scope = await metricScope(req.user, 'open_disputes');
        if (scope && !scope.unknown) {
          open_disputes = await openDisputes(regionScopedDb(db, scope));
        } else if (scope?.unknown) {
          logger.warn('admin getDashboardStats: open_disputes region unknown, showing 0', { adminId: req.user?.id });
        }
      } catch (_) { /* fail open */ }
    }

    res.json({ stats: { ...rows[0], open_disputes } });
  } catch (err) {
    logger.error('admin getDashboardStats error', { err });
    res.status(500).json({ error: 'Failed to load stats.' });
  }
};

// ─── Content Reports: List ────────────────────────────────────
exports.getReports = async (req, res) => {
  try {
    if (!(await tableExists('content_reports'))) {
      return res.json({ reports: [], total: 0, page: 1, limit: 25 });
    }
    const { status = 'pending' } = req.query;
    const { page, limit, offset } = parseBoundedPagination(req.query, { defaultLimit: 25, maxLimit: 100 });

    const { rows } = await db.query(`
      SELECT
        cr.*,
        u_reporter.first_name || ' ' || u_reporter.last_name AS reporter_name,
        ${userContactRead.projectJoined(REPORT_CONTACT)},
        u_reviewed.first_name || ' ' || u_reviewed.last_name AS reviewed_by_name
      FROM content_reports cr
      LEFT JOIN users u_reporter ON cr.reporter_id = u_reporter.id
      LEFT JOIN users u_reviewed ON cr.reviewed_by = u_reviewed.id
      WHERE cr.status = $1
      ORDER BY cr.created_at ASC
      LIMIT $2 OFFSET $3
    `, [status, limit, offset]);

    const { rows: countRows } = await db.query(
      `SELECT COUNT(*) FROM content_reports WHERE status = $1`, [status]
    );

    res.json({
      reports: rows.map(row => userContactRead.hydrateJoined(row, REPORT_CONTACT)),
      total: parseInt(countRows[0].count),
      page: parseInt(page),
      limit: parseInt(limit)
    });
  } catch (err) {
    logger.error('getReports error', { err });
    res.status(500).json({ error: 'Failed to fetch reports.' });
  }
};

// ─── Content Reports: Detail (C10, D-1025, P2-10) ───────────────
// The list page had no single-report read, so the detail route had no
// backend leg. Same guard as the review PUT; 404 when the id is unknown.
exports.getReport = async (req, res) => {
  try {
    if (!(await tableExists('content_reports'))) {
      return res.status(400).json({ error: 'Content reports table not available.' });
    }
    const { rows } = await db.query(`
      SELECT
        cr.*,
        u_reporter.first_name || ' ' || u_reporter.last_name AS reporter_name,
        ${userContactRead.projectJoined(REPORT_CONTACT)},
        u_reviewed.first_name || ' ' || u_reviewed.last_name AS reviewed_by_name
      FROM content_reports cr
      LEFT JOIN users u_reporter ON cr.reporter_id = u_reporter.id
      LEFT JOIN users u_reviewed ON cr.reviewed_by = u_reviewed.id
      WHERE cr.id = $1
    `, [req.params.reportId]);
    if (!rows.length) return res.status(404).json({ error: 'Report not found.' });
    res.json({ report: userContactRead.hydrateJoined(rows[0], REPORT_CONTACT) });
  } catch (err) {
    logger.error('getReport error', { err });
    res.status(500).json({ error: 'Failed to fetch report.' });
  }
};

// ─── Content Reports: Review ──────────────────────────────────
exports.reviewReport = async (req, res, next) => {
  if (!(await tableExists('content_reports'))) {
    return res.status(400).json({ error: 'Content reports table not available.' });
  }
  const { reportId } = req.params;
  const { action, action_taken } = req.body;
  const adminId = req.user.id;
  const allowed = ['dismiss','warn_user','remove_content','escalate'];
  if (!allowed.includes(action)) {
    return res.status(400).json({ error: 'Invalid action.' });
  }

  const dbClient = await db.connect();
  try {
    await dbClient.query('BEGIN');

    const { rows: reportRows } = await dbClient.query(
      `SELECT * FROM content_reports WHERE id = $1 FOR UPDATE`, [reportId]
    );
    if (!reportRows.length) {
      await dbClient.query('ROLLBACK');
      return res.status(404).json({ error: 'Report not found.' });
    }
    const report = reportRows[0];
    const reportStatus = String(report.status || '').toLowerCase();
    const closingEscalatedGuest = report.target_type === 'guest_inquiry'
      && reportStatus === 'escalated' && action === 'dismiss';
    if (closingEscalatedGuest) {
      // Escalated guest cases can only be closed by a super-admin who
      // investigated this precise inquiry after escalation. A logged reason
      // for closure remains on the durable moderation row and audit action.
      if (req.isSuper !== true || req.user.role !== 'super_admin') {
        await dbClient.query('ROLLBACK');
        return res.status(403).json({ error: 'Only a super administrator may close an escalated guest report.', code: 'guest_report_super_admin_required' });
      }
      if (typeof action_taken !== 'string' || action_taken.trim().length < 10 || action_taken.trim().length > 2000) {
        await dbClient.query('ROLLBACK');
        return res.status(400).json({ error: 'A closure reason of 10–2000 characters is required.', code: 'guest_report_closure_reason_required' });
      }
      const { rows: [investigation] } = await dbClient.query(
        `SELECT 1 FROM admin_conversation_access_log l JOIN content_reports r ON r.id=$3
          WHERE l.admin_id=$1 AND l.guest_session_id=$2
            AND l.created_at >= r.reviewed_at LIMIT 1`, [adminId, report.target_id, reportId]
      );
      if (!investigation) {
        await dbClient.query('ROLLBACK');
        return res.status(409).json({ error: 'Open the guest conversation with an audited investigation reason before closing this report.', code: 'guest_report_investigation_required' });
      }
    }
    if (!closingEscalatedGuest && !['pending', 'open'].includes(reportStatus)) {
      await dbClient.query('ROLLBACK');
      return res.status(409).json({
        error: 'This report has already been reviewed.',
        code: 'report_already_reviewed',
      });
    }

    // Guest conversations are not user accounts. Reporting one never
    // authorizes a warning, content deletion, or a block. Escalation hands
    // it to the existing audited guest inquiry investigation workflow.
    if (report.target_type === 'guest_inquiry' && !['dismiss', 'escalate'].includes(action)) {
      await dbClient.query('ROLLBACK');
      return res.status(400).json({ error: 'Guest conversation reports may be dismissed or escalated for investigation.', code: 'unsupported_guest_report_action' });
    }

    if (action === 'remove_content' && !['job', 'review'].includes(report.target_type)) {
      await dbClient.query('ROLLBACK');
      return res.status(400).json({
        error: 'This report target cannot be removed through the moderation workflow.',
        code: 'unsupported_removal_target',
      });
    }

    await dbClient.query(`
      UPDATE content_reports
      SET status = $1,
          reviewed_by = $2,
          reviewed_at = now(),
          action_taken = $3
      WHERE id = $4
    `, [
      action === 'escalate' ? 'escalated' : action === 'dismiss' ? 'dismissed' : 'reviewed',
      adminId,
      closingEscalatedGuest ? action_taken.trim() : action_taken || action,
      reportId
    ]);

    let moderationCancelResult = null;
    if (action === 'remove_content') {
      if (report.target_type === 'job' && await tableExists('jobs')) {
        // RV1(b): moderation removals cancel through the shared cancellation
        // service so escrow blocks, bid cleanup, appointment release, and
        // audit are handled exactly like every other cancellation path. A
        // service failure rolls the whole review back below (fail closed).
        const { rows: targetRows } = await dbClient.query(
          'SELECT status FROM jobs WHERE id = $1', [report.target_id]
        );
        if (!targetRows.length) {
          await dbClient.query('ROLLBACK');
          return res.status(404).json({ error: 'Reported job not found.', code: 'job_not_found' });
        }
        if (targetRows[0].status !== 'cancelled') {
          moderationCancelResult = await cancelJobTransaction({
            jobId: report.target_id,
            actorId: adminId,
            actorKind: 'admin',
            reason: 'Removed by moderation',
            req,
          });
        }
      }
      if (report.target_type === 'review' && await tableExists('reviews')) {
        await dbClient.query(`
          UPDATE reviews
          SET is_public = false, updated_at = now()
          WHERE id = $1
        `, [report.target_id]);
      }
    }

    let notificationSent = false;
    if (action === 'warn_user' && report.target_id) {
      try {
        let offendingUserId = null;

        // Use db pool (not dbClient) for these read-only lookups so a failed
        // query cannot abort the surrounding transaction.
        switch (report.target_type) {
          case 'user':
            offendingUserId = report.target_id;
            break;
          case 'job': {
            const { rows } = await db.query(
              'SELECT client_id FROM jobs WHERE id = $1', [report.target_id]
            );
            offendingUserId = rows[0]?.client_id || null;
            break;
          }
          case 'review': {
            const { rows } = await db.query(
              'SELECT reviewer_id FROM reviews WHERE id = $1', [report.target_id]
            );
            offendingUserId = rows[0]?.reviewer_id || null;
            break;
          }
          case 'bid': {
            const { rows } = await db.query(
              'SELECT helper_id FROM bids WHERE id = $1', [report.target_id]
            );
            offendingUserId = rows[0]?.helper_id || null;
            break;
          }
          default:
            logger.warn(`reviewReport: unknown target_type "${report.target_type}" for report ${report.id}, skipping notification`);
        }

        if (offendingUserId) {
          await sendNotification({
            userId: offendingUserId,
            type: 'content_warning',
            title: 'Content warning issued',
            body: 'A warning has been added to your account regarding reported content.',
          });
          notificationSent = true;
        }
      } catch (e) {
        logger.warn('reviewReport: failed to send warn_user notification', { err: e });
        // Do not re-throw - notification failure must not abort the report review.
      }
    }

    await dbClient.query('COMMIT');

    // Post-commit cancellation side effects (socket notifications to both
    // parties). Guarded internally; never throws.
    if (moderationCancelResult) {
      await finalizeJobCancellation(moderationCancelResult);
    }

    try {
      await logAdminAction({
        adminId,
        action: `report_${action}`,
        targetType: report.target_type,
        targetId: report.target_id,
        description: action_taken || null,
        req
      });
    } catch(e) {}

    if (action === 'warn_user') {
      return res.json({
        message: notificationSent
          ? 'Report reviewed and warning notification sent.'
          : 'Report reviewed. Warning notification could not be sent - content may have been deleted or the user was not found.',
        notificationSent,
      });
    }
    res.json({ message: `Report ${action} successfully.` });
  } catch (err) {
    await dbClient.query('ROLLBACK');
    if (err instanceof AppError) return next(err);
    logger.error('reviewReport error', { err });
    res.status(500).json({ error: 'Failed to process report.' });
  } finally {
    dbClient.release();
  }
};

// ─── Jobs: moderation list ────────────────────────────────────
exports.getModerationQueue = async (req, res) => {
  try {
    if (!(await tableExists('jobs')) || !(await tableExists('content_reports')) || !(await tableExists('categories'))) {
      return res.json({ queue: [] });
    }
    const { rows } = await db.query(`
      SELECT
        j.id, j.title, j.description, j.status,
        j.created_at, j.media_urls,
        (j.metadata->>'admin_flagged') = 'true' AS admin_flagged,
        c.name AS category_name,
        u.first_name || ' ' || u.last_name AS client_name,
        ${userContactRead.projectJoined(JOB_CONTACT)},
        COUNT(cr.id) AS report_count
      FROM jobs j
      JOIN users u ON j.client_id = u.id
      JOIN categories c ON j.category_id = c.id
      LEFT JOIN content_reports cr
        ON cr.target_type = 'job'
        AND cr.target_id = j.id
        AND cr.status = 'pending'
      WHERE j.status != 'cancelled'
        AND (
          j.metadata->>'admin_flagged' = 'true'
          OR EXISTS (
            SELECT 1 FROM content_reports cr2
            WHERE cr2.target_type = 'job'
              AND cr2.target_id = j.id
              AND cr2.status = 'pending'
          )
        )
      GROUP BY j.id, c.name, ${userContactRead.encrypted ? 'u.id' : 'u.first_name, u.last_name, u.email'}
      ORDER BY report_count DESC, j.created_at ASC
    `);
    res.json({ queue: rows.map(row => userContactRead.hydrateJoined(row, JOB_CONTACT)) });
  } catch (err) {
    logger.error('getModerationQueue error', { err });
    res.status(500).json({ error: 'Failed to fetch moderation queue.' });
  }
};

// -- Market Zip Code Management ----------------------------
exports.getMarkets = async (req, res) => {
  try {
    if (!(await tableExists('markets'))) {
      return res.json({ markets: [] });
    }
    const { rows } = await db.query(
      'SELECT id, name, state, zip_codes, is_active, launched_at FROM markets ORDER BY name'
    );
    res.json({ markets: rows });
  } catch (err) {
    logger.error('getMarkets error', { err });
    res.status(500).json({ error: 'Failed to fetch markets.' });
  }
};

exports.addZipCodes = async (req, res) => {
  try {
    if (!(await tableExists('markets'))) {
      return res.status(400).json({ error: 'Markets table not available.' });
    }
    const { marketId } = req.params;
    const { zipCodes } = req.body;

    if (!Array.isArray(zipCodes) || zipCodes.length === 0) {
      return res.status(400).json({ error: 'zipCodes must be a non-empty array.' });
    }
    const invalidZips = zipCodes.filter(z => !/^\d{5}$/.test(z));
    if (invalidZips.length > 0) {
      return res.status(400).json({ error: `Invalid zip codes: ${invalidZips.join(', ')}` });
    }

    const { rows } = await db.query(
      `UPDATE markets
       SET zip_codes = (
         SELECT ARRAY(SELECT DISTINCT unnest(zip_codes || $1::text[]))
       ),
       updated_at = NOW()
       WHERE id = $2
       RETURNING id, name, state, zip_codes, is_active`,
      [zipCodes, marketId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Market not found.' });
    }

    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'add_zip_codes',
        targetType: 'market',
        targetId: marketId,
        description: `Added ${zipCodes.length} zip codes`,
        req
      });
    } catch(e) {}

    res.json({ market: rows[0] });
  } catch (err) {
    logger.error('addZipCodes error', { err });
    res.status(500).json({ error: 'Failed to add zip codes.' });
  }
};

exports.removeZipCodes = async (req, res) => {
  try {
    if (!(await tableExists('markets'))) {
      return res.status(400).json({ error: 'Markets table not available.' });
    }
    const { marketId } = req.params;
    const { zipCodes } = req.body;

    if (!Array.isArray(zipCodes) || zipCodes.length === 0) {
      return res.status(400).json({ error: 'zipCodes must be a non-empty array.' });
    }

    const { rows } = await db.query(
      `UPDATE markets
       SET zip_codes = (
         SELECT ARRAY(SELECT unnest(zip_codes) EXCEPT SELECT unnest($1::text[]))
       ),
       updated_at = NOW()
       WHERE id = $2
       RETURNING id, name, state, zip_codes, is_active`,
      [zipCodes, marketId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Market not found.' });
    }

    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'remove_zip_codes',
        targetType: 'market',
        targetId: marketId,
        description: `Removed ${zipCodes.length} zip codes`,
        req
      });
    } catch(e) {}

    res.json({ market: rows[0] });
  } catch (err) {
    logger.error('removeZipCodes error', { err });
    res.status(500).json({ error: 'Failed to remove zip codes.' });
  }
};

// ─── Content Management ───────────────────────────────────────
// GET /admin/content?type=bids|reviews&page=1&limit=25&search=
exports.getContent = async (req, res) => {
  try {
    const { type = 'bids', search = '', status = '' } = req.query;
    const { page, limit, offset } = parseBoundedPagination(req.query, { defaultLimit: 25, maxLimit: 100 });

    if (type === 'bids') {
      if (!(await tableExists('bids'))) return res.json({ items: [], total: 0 });
      const params = []; let paramIdx = 1; let conditions = [];
      if (search) { conditions.push(`(b.message ILIKE $${paramIdx} OR j.title ILIKE $${paramIdx})`); params.push(`%${search}%`); paramIdx++; }
      if (status) { conditions.push(`b.status = $${paramIdx++}`); params.push(status); }
      const wc = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await db.query(`
        SELECT b.id, b.job_id, b.amount, b.message, b.status, b.created_at,
               j.title AS job_title,
               u.first_name || ' ' || u.last_name AS helper_name, ${userContactRead.projectJoined(BID_CONTACT)}
        FROM bids b
        JOIN jobs j ON b.job_id = j.id
        JOIN users u ON b.helper_id = u.id
        ${wc}
        ORDER BY b.created_at DESC
        LIMIT $${paramIdx++} OFFSET $${paramIdx++}
      `, [...params, limit, offset]);
      const { rows: countRows } = await db.query(`SELECT COUNT(*) FROM bids b JOIN jobs j ON b.job_id = j.id ${wc}`, params);
      return res.json({ items: rows.map(row => userContactRead.hydrateJoined(row, BID_CONTACT)), total: parseInt(countRows[0].count), type: 'bids' });
    }

    if (type === 'reviews') {
      if (!(await tableExists('reviews'))) return res.json({ items: [], total: 0 });
      const params = []; let paramIdx = 1; let conditions = [];
      if (search) { conditions.push(`(r.comment ILIKE $${paramIdx} OR j.title ILIKE $${paramIdx})`); params.push(`%${search}%`); paramIdx++; }
      if (status === 'hidden') conditions.push(`r.is_public = false`);
      else if (status === 'visible') conditions.push(`r.is_public = true`);
      const wc = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await db.query(`
        SELECT r.id, r.job_id, r.rating, r.comment, r.is_public, r.created_at,
               j.title AS job_title,
               u_r.first_name || ' ' || u_r.last_name AS reviewer_name, ${userContactRead.projectJoined(REVIEW_CONTACT)},
               u_e.first_name || ' ' || u_e.last_name AS reviewee_name
        FROM reviews r
        JOIN jobs j ON r.job_id = j.id
        JOIN users u_r ON r.reviewer_id = u_r.id
        JOIN users u_e ON r.reviewee_id = u_e.id
        ${wc}
        ORDER BY r.created_at DESC
        LIMIT $${paramIdx++} OFFSET $${paramIdx++}
      `, [...params, limit, offset]);
      const { rows: countRows } = await db.query(`SELECT COUNT(*) FROM reviews r JOIN jobs j ON r.job_id = j.id ${wc}`, params);
      return res.json({ items: rows.map(row => userContactRead.hydrateJoined(row, REVIEW_CONTACT)), total: parseInt(countRows[0].count), type: 'reviews' });
    }

    res.status(400).json({ error: 'type must be bids or reviews' });
  } catch (err) {
    logger.error('getContent error', { err });
    res.status(500).json({ error: 'Failed to fetch content.' });
  }
};

// POST /admin/bids/:bidId/remove
exports.removeBid = async (req, res) => {
  try {
    if (!(await tableExists('bids'))) return res.status(400).json({ error: 'Bids table not available.' });
    const { bidId } = req.params;
    const { reason } = req.body;
    if (!reason?.trim()) return res.status(400).json({ error: 'Removal reason is required.' });

    // Fetch bid details outside transaction for validation
    const { rows: before } = await db.query('SELECT b.*, j.title AS job_title FROM bids b JOIN jobs j ON b.job_id = j.id WHERE b.id = $1', [bidId]);
    if (!before.length) return res.status(404).json({ error: 'Bid not found.' });
    if (before[0].status === 'removed') return res.status(400).json({ error: 'Bid already removed.' });
    // ADM-026: removing an accepted bid leaves the job with no accepted bid,
    // which makes the job uncancellable (jobCancellationService throws
    // 'No accepted bid found'). Refuse outright: the admin must cancel the
    // job through the cancellation flow instead.
    if (before[0].status === 'accepted') {
      return res.status(409).json({
        error: 'Cannot remove an accepted bid. Cancel the job instead so it stays cancellable.',
        code: 'bid_accepted_remove_blocked',
      });
    }

    // Update bid and log admin action atomically
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      // Update bid with status check to prevent race conditions. The accepted
      // guard is mirrored here so a bid accepted between the pre-check and
      // the UPDATE cannot slip through.
      const { rows: updateRows } = await client.query(
        `UPDATE bids SET status = 'removed', updated_at = NOW() WHERE id = $1 AND status NOT IN ('removed', 'accepted') RETURNING *`,
        [bidId]
      );

      if (!updateRows.length) {
        const { rows: fresh } = await client.query('SELECT status FROM bids WHERE id = $1', [bidId]);
        await client.query('ROLLBACK');
        if (fresh[0]?.status === 'accepted') {
          return res.status(409).json({
            error: 'Cannot remove an accepted bid. Cancel the job instead so it stays cancellable.',
            code: 'bid_accepted_remove_blocked',
          });
        }
        return res.status(409).json({ error: 'Bid was already removed by another admin.', code: 'bid_remove_race' });
      }

      // Log admin action (audit fix, finding 35: stamp impersonated_by so
      // an impersonated moderation action is not attributed to the victim
      // alone; NULL for direct admin sessions).
      await client.query(`
        INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, details, created_at, impersonated_by)
        VALUES ($1, 'bid_removed', 'bid', $2, $3, NOW(), $4)
      `, [req.user.id, bidId, JSON.stringify({
        reason: reason.trim(),
        before_status: before[0].status,
        job_title: before[0].job_title,
        helper_id: before[0].helper_id
      }), req.impersonatedBy || null]);

      await client.query('COMMIT');

      logger.info('Bid removed by admin', {
        bidId,
        adminId: req.user.id,
        reason: reason.trim(),
        beforeStatus: before[0].status,
        jobTitle: before[0].job_title
      });

      res.json({ message: 'Bid removed successfully.' });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('Remove bid error', { bidId: req.params?.bidId, adminId: req.user?.id, error: err.message });
    res.status(500).json({ error: 'Failed to remove bid.' });
  }
};

// POST /admin/reviews/:reviewId/remove
exports.removeReview = async (req, res) => {
  try {
    if (!(await tableExists('reviews'))) return res.status(400).json({ error: 'Reviews table not available.' });
    const { reviewId } = req.params;
    const { reason } = req.body;
    if (!reason?.trim()) return res.status(400).json({ error: 'Removal reason is required.' });

    // Fetch review details outside transaction for validation
    const { rows: before } = await db.query('SELECT r.*, j.title AS job_title FROM reviews r JOIN jobs j ON r.job_id = j.id WHERE r.id = $1', [reviewId]);
    if (!before.length) return res.status(404).json({ error: 'Review not found.' });
    if (!before[0].is_public) return res.status(400).json({ error: 'Review is already hidden.' });

    // Update review and log admin action atomically
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      // Update review with is_public check to prevent race conditions
      const { rows: updateRows } = await client.query(
        `UPDATE reviews SET is_public = false, updated_at = NOW() WHERE id = $1 AND is_public = true RETURNING *`,
        [reviewId]
      );

      if (!updateRows.length) {
        throw new Error('Review visibility status changed during removal - already hidden by another admin');
      }

      // Log admin action (audit fix, finding 35: stamp impersonated_by;
      // NULL for direct admin sessions).
      await client.query(`
        INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, details, created_at, impersonated_by)
        VALUES ($1, 'review_hidden', 'review', $2, $3, NOW(), $4)
      `, [req.user.id, reviewId, JSON.stringify({
        reason: reason.trim(),
        rating: before[0].rating,
        job_title: before[0].job_title,
        reviewer_id: before[0].reviewer_id
      }), req.impersonatedBy || null]);

      await client.query('COMMIT');

      logger.info('Review hidden by admin', {
        reviewId,
        adminId: req.user.id,
        reason: reason.trim(),
        rating: before[0].rating,
        jobTitle: before[0].job_title
      });

      res.json({ message: 'Review hidden successfully.' });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('Remove review error', { reviewId: req.params?.reviewId, adminId: req.user?.id, error: err.message });
    res.status(500).json({ error: 'Failed to hide review.' });
  }
};

// POST /admin/reviews/:reviewId/restore  (undo a hide)
exports.restoreReview = async (req, res) => {
  try {
    if (!(await tableExists('reviews'))) return res.status(400).json({ error: 'Reviews table not available.' });
    const { reviewId } = req.params;

    // Fetch review details outside transaction for validation
    const { rows: before } = await db.query('SELECT id, is_public, rating, reviewer_id FROM reviews WHERE id = $1', [reviewId]);
    if (!before.length) return res.status(404).json({ error: 'Review not found.' });
    if (before[0].is_public) return res.status(400).json({ error: 'Review is already visible.' });

    // Update review and log admin action atomically
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      // Update review with is_public check to prevent race conditions
      const { rows: updateRows } = await client.query(
        `UPDATE reviews SET is_public = true, updated_at = NOW() WHERE id = $1 AND is_public = false RETURNING *`,
        [reviewId]
      );

      if (!updateRows.length) {
        throw new Error('Review visibility status changed during restoration - already restored by another admin');
      }

      // Log admin action (audit fix, finding 35: stamp impersonated_by;
      // NULL for direct admin sessions).
      await client.query(`
        INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, details, created_at, impersonated_by)
        VALUES ($1, 'review_restored', 'review', $2, $3, NOW(), $4)
      `, [req.user.id, reviewId, JSON.stringify({
        rating: before[0].rating,
        reviewer_id: before[0].reviewer_id
      }), req.impersonatedBy || null]);

      await client.query('COMMIT');

      logger.info('Review restored by admin', {
        reviewId,
        adminId: req.user.id,
        rating: before[0].rating
      });

      res.json({ message: 'Review restored.' });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('Restore review error', { reviewId: req.params?.reviewId, adminId: req.user?.id, error: err.message });
    res.status(500).json({ error: 'Failed to restore review.' });
  }
};
