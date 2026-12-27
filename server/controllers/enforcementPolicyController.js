/**
 * enforcementPolicyController.js
 * Public enforcement policies, user status checks, and appeal management
 */

const { userContactRead } = require('../security/userContactRead');
const APPEAL_CONTACT = [{alias:'u',prefix:'appeal',fields:{email:'user_email'},deleted:'null'}];
const pool = require('../db');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const { logAdminAction } = require('../services/auditService');
const { listAdminsWithGlobalGrant } = require('../services/adminGrantFanout');

/**
 * Public endpoint: Get enforcement policy thresholds
 * GET /api/enforcement-policy
 *
 * Returns the public enforcement policy so users know when they'll be restricted
 */
exports.getEnforcementPolicy = async (req, res) => {
  try {
    res.json({
      success: true,
      data: {
        cancellationPolicy: {
          description: 'Users with high cancellation rates may face restrictions',
          thresholds: [
            {
              level: 'caution',
              cancellationRate: '5-15%',
              message: 'Elevated cancellation rate; consider why cancellations are frequent',
              action: 'none'
            },
            {
              level: 'warning',
              cancellationRate: '15-50%',
              message: 'Significant cancellation history; you may face restrictions soon',
              action: 'none'
            },
            {
              level: 'restricted',
              cancellationRate: '>50%',
              message: 'Your account is restricted due to excessive cancellations',
              action: 'posting_restricted' // customers: cannot post jobs
              // OR: bidding_restricted (helpers: cannot bid)
            }
          ]
        },
        helperLateNicancePolicy: {
          description: 'Helpers who cancel last-minute may face bidding restrictions',
          lateWindow: '< 24 hours before scheduled start',
          restrictions: {
            oneLateCancel: 'Recorded on profile',
            threeLateIn30Days: 'May face bidding restrictions',
            fiveOrMoreLate: 'Bidding restricted for 30 days'
          }
        },
        disputePolicy: {
          description: 'False disputes may result in warnings or restrictions',
          submissionWindow: '3 days after job completion',
          resolutionTime: '5 business days for admin review',
          falseDespute: 'Multiple false disputes may result in warnings or restrictions'
        },
        reviewAbusePolicy: {
          description: 'Vindictive or false reviews may be removed or reported',
          reportProcess: 'Click "Report Review" on any review you believe is false',
          adminAction: 'Admins can remove, hide, or flag reviews for abuse'
        },
        appeals: {
          description: 'If you believe a restriction is unfair, you can appeal',
          window: '30 days from restriction date',
          process: 'Submit your appeal with evidence of why the restriction should be lifted',
          responseTime: '5-10 business days'
        }
      }
    });
  } catch (err) {
    logger.error('Error fetching enforcement policy', { error: err.message });
    res.status(500).json({ success: false, error: 'Failed to fetch policy' });
  }
};

/**
 * Authenticated endpoint: Check user's current enforcement status
 * GET /api/my-enforcement-status
 *
 * Returns user's current stats vs. thresholds
 */
exports.getMyEnforcementStatus = async (req, res, next) => {
  try {
    const userId = req.user.id;

    // Get user's reputation
    const { rows: repRows } = await pool.query(`
      SELECT
        user_id,
        total_jobs,
        cancelled_jobs,
        cancellation_rate,
        reliability_score,
        caution_level,
        last_calculated_at
      FROM user_reputation_scores
      WHERE user_id = $1
    `, [userId]);

    const reputation = repRows.length > 0 ? repRows[0] : {
      total_jobs: 0,
      cancelled_jobs: 0,
      cancellation_rate: 0,
      reliability_score: 100,
      caution_level: 'none'
    };

    // Get active enforcement actions
    const { rows: enforcementRows } = await pool.query(`
      SELECT
        id,
        action_type,
        reason,
        description,
        restrictions,
        effective_at,
        expires_at,
        is_active
      FROM enforcement_actions
      WHERE user_id = $1 AND is_active = true
      ORDER BY created_at DESC
    `, [userId]);

    // Determine warning status
    let warningStatus = 'clear';
    let nextThreshold = null;

    if (reputation.cancellation_rate > 50) {
      warningStatus = 'restricted';
    } else if (reputation.cancellation_rate > 25) {
      warningStatus = 'caution';
      nextThreshold = {
        threshold: 50,
        current: reputation.cancellation_rate,
        message: 'If you reach 50% cancellations, you may face restrictions'
      };
    } else if (reputation.cancellation_rate > 5) {
      warningStatus = 'watch';
      nextThreshold = {
        threshold: 25,
        current: reputation.cancellation_rate,
        message: 'You are approaching a caution level'
      };
    }

    res.json({
      success: true,
      data: {
        userId,
        overallStatus: warningStatus,
        reputation: {
          totalJobs: reputation.total_jobs,
          cancelledJobs: reputation.cancelled_jobs,
          cancellationRate: `${reputation.cancellation_rate}%`,
          reliabilityScore: reputation.reliability_score,
          cautionLevel: reputation.caution_level,
          lastCalculated: reputation.last_calculated_at
        },
        nextThreshold,
        activeRestrictions: enforcementRows.map(row => ({
          id: row.id,
          type: row.action_type,
          reason: row.reason,
          description: row.description,
          restrictions: row.restrictions,
          effectiveAt: row.effective_at,
          expiresAt: row.expires_at,
          canAppeal: row.expires_at == null || new Date(row.expires_at) > new Date()
        })),
        recommendations: warningStatus === 'restricted' ?
          ['Your account is restricted. Consider appealing this decision if you believe it is unfair.'] :
          warningStatus === 'caution' ?
          ['Your cancellation rate is high. Try to complete more jobs to improve your standing.'] :
          []
      }
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Submit an appeal of an enforcement restriction
 * POST /api/enforcement-appeals
 *
 * Body:
 * {
 *   enforcementId: enforcement_actions.id,
 *   appeal Text: 'Why this restriction is unfair...',
 *   evidence: [
 *     { type: 'text', content: '...' },
 *     { type: 'document_url', url: '...' }
 *   ]
 * }
 */
exports.submitAppeal = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { enforcementId, appealText, evidence = [] } = req.body;

    if (!appealText || appealText.trim().length < 50) {
      throw new AppError('Appeal must be at least 50 characters', 400, 'validation_failed', {
        appealText: 'Please provide a detailed explanation'
      });
    }

    // Verify enforcement action exists and belongs to user
    const { rows: enfRows } = await pool.query(`
      SELECT id, action_type, reason, expires_at
      FROM enforcement_actions
      WHERE id = $1 AND user_id = $2
    `, [enforcementId, userId]);

    if (!enfRows.length) {
      throw new AppError('Enforcement action not found', 404, 'enforcement_not_found');
    }

    const enforcement = enfRows[0];

    // Check if already appealed (prevent duplicate appeals)
    const { rows: existingAppeal } = await pool.query(`
      SELECT id FROM enforcement_appeals
      WHERE enforcement_id = $1 AND status IN ('pending', 'under_review')
    `, [enforcementId]);

    if (existingAppeal.length > 0) {
      throw new AppError('You already have a pending appeal for this restriction', 409, 'appeal_exists');
    }

    // G18-B3 (D-1953): the 30-day resubmit rule the decision notice and
    // getMyAppeals.canResubmit have always promised is enforced here, not
    // just displayed. A denied appeal blocks a fresh appeal on the same
    // enforcement action until 30 days after it was reviewed.
    const { rows: recentDenied } = await pool.query(`
      SELECT reviewed_at FROM enforcement_appeals
      WHERE enforcement_id = $1 AND status = 'denied'
        AND reviewed_at >= NOW() - INTERVAL '30 days'
      ORDER BY reviewed_at DESC
      LIMIT 1
    `, [enforcementId]);
    if (recentDenied.length > 0) {
      const resubmitAfter = new Date(new Date(recentDenied[0].reviewed_at).getTime() + 30 * 24 * 60 * 60 * 1000);
      throw new AppError(
        'Your last appeal for this restriction was denied. You can resubmit 30 days after that decision.',
        409,
        'appeal_resubmit_too_soon',
        { resubmitAfter: resubmitAfter.toISOString() }
      );
    }

    // Create appeal
    const { rows: appealRows } = await pool.query(`
      INSERT INTO enforcement_appeals (
        enforcement_id, user_id, appeal_text, evidence, status, submitted_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, 'pending', NOW(), NOW(), NOW())
      RETURNING *
    `, [enforcementId, userId, appealText.trim(), JSON.stringify(evidence)]);

    const appeal = appealRows[0];

    // Notify admins
    try {
      // G18R-B2 (D-1952): grant predicate inside the SQL; every eligible
      // admin is notified, not an arbitrary pre-filter sample. The
      // helper pages internally (no oldest-100 starvation); sends go
      // out in bounded-concurrency chunks.
      const eligibleAdminRows = await listAdminsWithGlobalGrant('manage_disputes');
      if (eligibleAdminRows.truncated) {
        logger.warn('Enforcement appeal fan-out truncated at safety ceiling', { appealId: appeal.id });
      }

      const { sendNotification } = require('../services/notificationService');

      for (let i = 0; i < eligibleAdminRows.length; i += 20) {
        await Promise.allSettled(
          eligibleAdminRows.slice(i, i + 20).map(admin =>
            sendNotification({
              userId: admin.id,
              type: 'enforcement_appeal_submitted',
              title: 'New Enforcement Appeal',
              body: `${req.user.first_name} ${req.user.last_name} has appealed their ${enforcement.action_type} restriction`,
              data: { appealId: appeal.id, enforcementId },
              // P3-2-F13: link to the real Appeals tab on /admin/enforcement;
              // the old /admin/enforcement-appeals/:id route never existed.
              action_url: `/admin/enforcement?tab=appeals&appealId=${appeal.id}`
            })
          )
        );
      }
    } catch (notifyErr) {
      logger.warn('Failed to notify admins of appeal', { appealId: appeal.id, error: notifyErr.message });
    }

    res.status(201).json({
      success: true,
      data: appeal,
      message: 'Appeal submitted. Admin review typically takes 5-10 business days.'
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Get user's appeals
 * GET /api/my-enforcement-appeals
 */
exports.getMyAppeals = async (req, res, next) => {
  try {
    const userId = req.user.id;

    const { rows: appeals } = await pool.query(`
      SELECT
        a.*,
        e.action_type,
        e.reason,
        u_admin.first_name || ' ' || u_admin.last_name AS reviewed_by_name
      FROM enforcement_appeals a
      JOIN enforcement_actions e ON a.enforcement_id = e.id
      LEFT JOIN users u_admin ON a.reviewed_by = u_admin.id
      WHERE a.user_id = $1
      ORDER BY a.submitted_at DESC
    `, [userId]);

    res.json({
      success: true,
      data: appeals.map(appeal => ({
        ...appeal,
        canResubmit: appeal.status === 'denied' &&
          (Date.now() - new Date(appeal.reviewed_at)) > (30 * 24 * 60 * 60 * 1000) // 30 days
      }))
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Admin endpoint: list enforcement appeals
 * GET /api/enforcement-policy/admin/appeals?status=pending
 *
 * P3-2-F13: appeals previously had no admin UI; the admin notification
 * linked to a client route that does not exist. This endpoint backs the
 * Appeals tab on /admin/enforcement.
 */
exports.listAppeals = async (req, res, next) => {
  try {
    const status = String(req.query.status || 'pending').trim().toLowerCase();
    const allowed = ['pending', 'under_review', 'approved', 'denied', 'all'];
    if (!allowed.includes(status)) {
      throw new AppError('Unsupported appeal status', 400, 'validation_failed');
    }
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const where = status === 'all' ? '' : 'WHERE a.status = $1';
    // G18-B2 (D-1952): can_decide lets the UI hide decide controls for the
    // admin who issued the action without exposing the issuer identity.
    const params = status === 'all' ? [limit, offset, req.user.id] : [status, limit, offset, req.user.id];
    const { rows } = await pool.query(`
      SELECT a.*, e.action_type, e.reason AS enforcement_reason,
             (e.issued_by IS NULL OR e.issued_by <> $${params.length}::uuid) AS can_decide,
             u.first_name || ' ' || u.last_name AS user_name, ${userContactRead.projectJoined(APPEAL_CONTACT)},
             r.first_name || ' ' || r.last_name AS reviewed_by_name
        FROM enforcement_appeals a
        JOIN enforcement_actions e ON a.enforcement_id = e.id
        JOIN users u ON a.user_id = u.id
        LEFT JOIN users r ON a.reviewed_by = r.id
        ${where}
        ORDER BY a.submitted_at DESC
        LIMIT $${params.length - 2} OFFSET $${params.length - 1}
    `, params);
    res.json({ success: true, data: rows.map(row => userContactRead.hydrateJoined(row, APPEAL_CONTACT)) });
  } catch (err) {
    next(err);
  }
};

/**
 * Admin endpoint: Review and respond to an appeal
 * PUT /api/admin/enforcement-appeals/:appealId/review
 *
 * Body:
 * {
 *   decision: 'approved' | 'denied',
 *   adminNotes: 'Explanation...',
 *   actionIfApproved: 'lift_restriction' (will deactivate enforcement_action)
 * }
 */
exports.reviewAppeal = async (req, res, next) => {
  try {
    const { appealId } = req.params;
    const { decision, adminNotes } = req.body;

    if (!['approved', 'denied'].includes(decision)) {
      throw new AppError('Decision must be approved or denied', 400, 'validation_failed');
    }

    // Review in transaction
    const result = await withTransaction(pool, async (client) => {
      // Fetch and lock appeal
      const { rows: appealRows } = await client.query(`
        SELECT a.*, e.issued_by AS enforcement_issued_by
          FROM enforcement_appeals a
          JOIN enforcement_actions e ON e.id = a.enforcement_id
         WHERE a.id = $1
         FOR UPDATE OF a
      `, [appealId]);

      if (!appealRows.length) {
        throw new AppError('Appeal not found', 404, 'appeal_not_found');
      }

      const appeal = appealRows[0];

      // G18R-B1 (D-1952): a decided appeal is final. Without this check a
      // second review silently flipped approved to denied (or the reverse)
      // and re-ran the lift path.
      if (!['pending', 'under_review'].includes(appeal.status)) {
        throw new AppError(
          `Appeal has already been decided (${appeal.status}).`,
          409,
          'appeal_already_decided'
        );
      }

      // G18-B2 (D-1952): independent reviewer, copying the dispute appeal
      // pattern. The admin who issued the enforcement action cannot decide
      // the appeal of their own action.
      if (appeal.enforcement_issued_by
        && String(appeal.enforcement_issued_by) === String(req.user.id)) {
        throw new AppError(
          'The admin who issued this enforcement action cannot decide its appeal. Another admin must decide it.',
          409,
          'appeal_self_decision_forbidden'
        );
      }

      // Update appeal
      const { rows: updatedAppealRows } = await client.query(`
        UPDATE enforcement_appeals
        SET
          status = $1,
          admin_notes = $2,
          reviewed_by = $3,
          reviewed_at = NOW(),
          updated_at = NOW()
        WHERE id = $4
        RETURNING *
      `, [decision === 'approved' ? 'approved' : 'denied', adminNotes || null, req.user.id, appealId]);

      const updatedAppeal = updatedAppealRows[0];

      // If approved, lift the restriction
      if (decision === 'approved') {
        await client.query(`
          UPDATE enforcement_actions
          SET is_active = false, updated_at = NOW()
          WHERE id = $1
        `, [appeal.enforcement_id]);

        // ADM-046: approving an appeal must also clear the restriction
        // records and the account suspension the action created. Mirror the
        // expiry path in enforcementController.js: only clear the suspension
        // when no OTHER active suspension enforcement remains, so an appeal
        // against one action cannot silently lift an unrelated suspension.
        const { rows: actionRows } = await client.query(`
          SELECT action_type, user_id FROM enforcement_actions WHERE id = $1
        `, [appeal.enforcement_id]);
        const action = actionRows[0];

        if (action && action.action_type === 'restriction') {
          await client.query(`
            UPDATE user_restrictions
            SET is_active = false, updated_at = NOW()
            WHERE enforcement_id = $1 AND is_active = true
          `, [appeal.enforcement_id]);
        } else if (action && action.action_type === 'suspension') {
          const { rows: others } = await client.query(`
            SELECT 1 FROM enforcement_actions
             WHERE user_id = $1 AND action_type = 'suspension' AND is_active = true
               AND id <> $2
             LIMIT 1
          `, [appeal.user_id, appeal.enforcement_id]);
          if (!others.length) {
            await client.query(`
              UPDATE users
              SET is_suspended = false, suspended_until = NULL,
                  suspended_reason = NULL, updated_at = NOW()
              WHERE id = $1
            `, [appeal.user_id]);
          }
        }

        logger.info('Enforcement restriction lifted via appeal', {
          appealId,
          enforcementId: appeal.enforcement_id,
          userId: appeal.user_id
        });
      }

      // G18R-B1 (D-1952): both outcomes write an audit row in the same
      // transaction; a denial previously left no trace.
      await logAdminAction({
        adminId: req.user.id,
        action: decision === 'approved' ? 'enforcement_appeal_approved' : 'enforcement_appeal_denied',
        targetType: 'enforcement_appeal',
        targetKey: String(appealId),
        description: decision === 'approved'
          ? `Approved appeal for enforcement action ${appeal.enforcement_id} (user ${appeal.user_id}); restrictions lifted`
          : `Denied appeal for enforcement action ${appeal.enforcement_id} (user ${appeal.user_id}); restriction remains in effect`,
        before: { appeal_status: appeal.status },
        after: { appeal_status: decision, enforcement_active: decision !== 'approved' },
        client,
        throwOnError: true,
        req,
      });

      return updatedAppeal;
    }, 'review_appeal');

    // Notify user of decision
    try {
      const { sendNotification } = require('../services/notificationService');
      const message = decision === 'approved' ?
        'Your appeal has been approved. Your restriction has been lifted.' :
        'Your appeal has been reviewed. Your restriction remains in effect. You can resubmit in 30 days.';

      await sendNotification({
        userId: result.user_id,
        type: 'enforcement_appeal_decision',
        title: `Your appeal has been ${decision}`,
        body: message,
        data: { appealId },
        action_url: '/enforcement-policy'
      });
    } catch (notifyErr) {
      logger.warn('Failed to notify appeal decision', { appealId, error: notifyErr.message });
    }

    res.json({
      success: true,
      data: result,
      message: `Appeal ${decision}`
    });
  } catch (err) {
    next(err);
  }
};
