const { createHash,randomUUID }=require('node:crypto');
const { DISPUTE_VIEW_FROM, disputeViewSelect, partyPredicate, businessPartyPredicate, isDisputeParty, presentDisputeRow, evidenceDeadlineFor } = require('../utils/disputeView');
const { isBusinessDisputeParty } = require('../services/businessDisputeAccess');
const db                    = require('../db');
const { sendNotification }  = require('../services/notificationService');
const { broadcastToUser }   = require('../services/socketService');
const logger                = require('../utils/logger');
const { withTransaction }   = require('../utils/transaction');
const { AppError }          = require('../middleware/errorHandler');
const { createSupportCase } = require('../services/supportCaseService');
const { getClientRequestId } = require('../utils/idempotency');
const { uploadFile, getSignedDownloadUrl, deleteFile } = require('../utils/storage');
const { hasGlobalGrant } = require('../middleware/adminAuth');

const DISPUTE_STATUSES = Object.freeze({
  OPEN: 'open',
  UNDER_REVIEW: 'under_review',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
  // Slice C item 27: a resolved dispute with a pending appeal.
  APPEAL_PENDING: 'appeal_pending',
});

const DISPUTE_REASONS = Object.freeze({
  WORK_NOT_COMPLETED: 'work_not_completed',
  POOR_QUALITY: 'poor_quality',
  NO_SHOW: 'no_show',
  OVERCHARGED: 'overcharged',
  PROPERTY_DAMAGE: 'property_damage',
  SAFETY_CONCERN: 'safety_concern',
  FRAUD: 'fraud',
  OTHER: 'other',
});

const DISPUTE_REASON_VALUES = Object.freeze(Object.values(DISPUTE_REASONS));

// Review P3-2-F09: disputes may only be opened within 30 days of job
// completion (advertised in the dispute-resolution guide).
const DISPUTE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

// G18R2-A1: dispute-admin treatment on the party routes requires the
// manage_disputes grant (or super_admin), matching the admin routes and
// the notification fan-outs. A plain admin without the grant is treated
// as an ordinary user here: parties keep party access, non-parties get
// nothing. Fails closed if the grant lookup errors (the error propagates
// and the request is refused, never granted admin treatment).
async function isDisputeAdmin(user) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'admin') return false;
  return hasGlobalGrant(user.id, 'manage_disputes');
}

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function evidenceTypeForFile(file) {
  if (String(file?.mimetype || '').startsWith('image/')) return 'image';
  if (String(file?.mimetype || '').startsWith('video/')) return 'video';
  return 'document';
}

async function presentEvidenceRows(rows) {
  return Promise.all(rows.map(async (row) => {
    const privateReference = String(row.file_url || '');
    if (!privateReference.startsWith('private://')) return row;

    try {
      const signedUrl = await getSignedDownloadUrl(privateReference.slice('private://'.length), 900);
      return { ...row, file_url: signedUrl || null };
    } catch (error) {
      logger.warn('Failed to sign dispute evidence URL', { evidenceId: row.id, error: error.message });
      return { ...row, file_url: null };
    }
  }));
}

// ─── OPEN DISPUTE ─────────────────────────────────────────────
exports.openDispute = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { jobId } = req.params;
    const { reason, description, job_type } = req.body;
    const clientRequestId = getClientRequestId(req);

    if (clientRequestId === false) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed', {
        clientRequestId: 'Must be a valid UUID',
      });
    }

    const fields = {};
    if (!jobId) {
      fields.jobId = 'jobId is required';
    }
    if (!DISPUTE_REASON_VALUES.includes(reason)) {
      fields.reason = `Invalid reason. Must be one of: ${DISPUTE_REASON_VALUES.join(', ')}`;
    }
    if (!description || description.trim().length < 20) {
      fields.description = 'Please provide at least 20 characters of description';
    }
    if (Object.keys(fields).length) {
      throw new AppError('Validation failed', 400, 'validation_failed', fields);
    }

    // Verify the requesting user is a party to this job
    const { rows: jobRows } = await db.query(
      `SELECT id, title, status, client_id, assigned_helper_id, completed_at
         FROM jobs
        WHERE id = $1
          AND (client_id = $2 OR assigned_helper_id = $2)`,
      [jobId, userId]
    );

    if (!jobRows.length) {
      throw new AppError('You are not a party to this job', 403, 'forbidden');
    }

    // Get user name (outside transaction for single query)
    const { rows: userRows } = await db.query(
      'SELECT first_name, last_name FROM users WHERE id = $1',
      [userId]
    );
    const userName = userRows.length
      ? `${userRows[0].first_name} ${userRows[0].last_name}`
      : 'Unknown';

    // Role and counterparty come from the job, not the account type (P3-817).
    const jobParty = jobRows[0];
    const openedByRole = String(jobParty.assigned_helper_id) === String(userId) ? 'helper' : 'customer';
    const againstUserId = openedByRole === 'helper' ? jobParty.client_id : jobParty.assigned_helper_id;

    // Create dispute atomically with race condition prevention
    const result = await withTransaction(db, async (client) => {
      // Lock the job row to prevent concurrent disputes
      const { rows: jobLockRows } = await client.query(
        'SELECT id, title, status, client_id, assigned_helper_id, completed_at FROM jobs WHERE id = $1 FOR UPDATE',
        [jobId]
      );

      if (!jobLockRows.length) {
        throw new AppError('Job not found', 404, 'not_found');
      }

      // Recover a committed request before applying the normal one-dispute
      // conflict rule. This is the response-loss path for a client retry.
      if (clientRequestId) {
        const { rows: replayRows } = await client.query(
          `SELECT d.*, st.case_number AS support_ticket_number
             FROM disputes d
             LEFT JOIN support_conversations st ON st.id = d.support_ticket_id
            WHERE d.job_id = $1 AND d.client_request_id = $2
            LIMIT 1`,
          [jobId, clientRequestId]
        );

        if (replayRows[0]) {
          return { dispute: replayRows[0], replayed: true };
        }
      }

      // Review P3-2-F09: the advertised 30-day dispute window. A dispute may
      // only be opened within 30 days of the job's completion. Jobs that were
      // never completed can still be disputed (the window has not started).
      const completedAt = jobLockRows[0].completed_at ? new Date(jobLockRows[0].completed_at).getTime() : null;
      if (completedAt && Date.now() - completedAt > DISPUTE_WINDOW_MS) {
        throw new AppError(
          'The 30-day dispute window for this job has closed. Disputes must be opened within 30 days of job completion.',
          409,
          'dispute_window_expired'
        );
      }

      // Check for existing disputes AFTER locking. P3-2-F09: a resolved
      // dispute is terminal and cannot be re-opened; an open or under-review
      // dispute also blocks (one active dispute per job). A 'closed' dispute
      // (withdrawn with no decision on the merits) does not block a fresh one.
      const { rows: existRows } = await client.query(
        `SELECT id, status FROM disputes WHERE job_id = $1 AND status <> $2`,
        [jobId, DISPUTE_STATUSES.CLOSED]
      );

      if (existRows.length) {
        const resolved = existRows.some((r) => r.status === DISPUTE_STATUSES.RESOLVED);
        throw new AppError(
          resolved
            ? 'This job already has a resolved dispute, which cannot be re-opened.'
            : 'A dispute is already open for this job',
          409,
          resolved ? 'dispute_already_resolved' : 'already_exists'
        );
      }

      // Review P1-3-F08: complaint barrier. A signed work agreement is the
      // first stop for work-quality complaints — the parties agreed to
      // resolve through the agreement's warranty before OxSteed support, so
      // a dispute cannot skip it. Safety and fraud skip the barrier: they
      // need immediate platform attention, not a warranty process.
      const BARRIER_BYPASS_REASONS = new Set([DISPUTE_REASONS.SAFETY_CONCERN, DISPUTE_REASONS.FRAUD]);
      if (!BARRIER_BYPASS_REASONS.has(reason)) {
        const { rows: agreementRows } = await client.query(
          `SELECT a.id FROM work_agreements a
             WHERE a.job_id = $1 AND a.status IN ('active', 'completed')
             ORDER BY a.created_at DESC LIMIT 1`,
          [jobId]
        );
        if (agreementRows[0]) {
          const { rows: claimRows } = await client.query(
            `SELECT id FROM work_agreement_warranty_claims WHERE agreement_id = $1 LIMIT 1`,
            [agreementRows[0].id]
          );
          if (!claimRows.length) {
            throw new AppError(
              'This job has a signed work agreement. File a warranty claim on the agreement first, then open a dispute if it is not resolved there.',
              409,
              'warranty_claim_required',
              { agreement_id: agreementRows[0].id }
            );
          }
        }
      }

      // Create dispute
      const { rows: disputeRows } = await client.query(
        clientRequestId
          ? `INSERT INTO disputes (
               job_id, job_type, opened_by, opened_by_name,
               opened_by_role, reason, description, status, client_request_id,
               against_user, raised_by, opened_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$3,NOW())
             ON CONFLICT (job_id, client_request_id)
             WHERE client_request_id IS NOT NULL DO NOTHING
             RETURNING *`
          : `INSERT INTO disputes (
               job_id, job_type, opened_by, opened_by_name,
               opened_by_role, reason, description, status,
               against_user, raised_by, opened_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$3,NOW())
             RETURNING *`,
        clientRequestId
          ? [
              jobId, job_type || 'standard', userId, userName,
              openedByRole, reason, description.trim(), DISPUTE_STATUSES.OPEN,
              clientRequestId, againstUserId || null,
            ]
          : [
              jobId, job_type || 'standard', userId, userName,
              openedByRole, reason, description.trim(), DISPUTE_STATUSES.OPEN,
              againstUserId || null,
            ],
      );

      if (!disputeRows.length && clientRequestId) {
        const { rows: replayRows } = await client.query(
          `SELECT d.*, st.case_number AS support_ticket_number
             FROM disputes d
             LEFT JOIN support_conversations st ON st.id = d.support_ticket_id
            WHERE d.job_id = $1 AND d.client_request_id = $2
            LIMIT 1`,
          [jobId, clientRequestId]
        );
        if (replayRows[0]) {
          return { dispute: replayRows[0], replayed: true };
        }
      }

      if (!disputeRows.length) {
        throw new AppError('Failed to create dispute', 500, 'processing_error');
      }

      const dispute = disputeRows[0];

      const highPriorityReasons = new Set([
        DISPUTE_REASONS.PROPERTY_DAMAGE,
        DISPUTE_REASONS.SAFETY_CONCERN,
        DISPUTE_REASONS.FRAUD,
      ]);
      const supportTicket = await createSupportCase(client, {
        userId,
        name: userName,
        // Linked support cases use userId; guest contact is not applicable.
        subject: `Job dispute: ${jobLockRows[0].title || jobId}`,
        message: `Job dispute: ${jobLockRows[0].title || jobId}`,
        category: 'job_dispute',
        priority: highPriorityReasons.has(reason) ? 'high' : 'normal',
        metadata: {
          source: 'job_dispute',
          disputeId: dispute.id,
          jobId,
          jobTitle: jobLockRows[0].title || null,
          reason,
          openedByRole,
          app: 'oxsteed-main',
        },
        initialMessage: [
          `A dispute was opened for job "${jobLockRows[0].title || jobId}".`,
          `Reason: ${reason}`,
          '',
          description.trim(),
        ].join('\n'),
        clientRequestId,
      });

      await client.query(
        `UPDATE disputes SET support_ticket_id = $1 WHERE id = $2`,
        [supportTicket.id, dispute.id]
      );
      dispute.support_ticket_id = supportTicket.id;
      dispute.support_ticket_number = supportTicket.ticket_number;

      // HOLD ESCROW FUNDS if job has pending escrow payment (atomic within transaction)
      const { rows: paymentRows } = await client.query(`
        SELECT id, status, escrow_status FROM payments
        WHERE job_id = $1 AND status IN ('authorized', 'captured')
        FOR UPDATE
        LIMIT 1
      `, [jobId]);

      if (paymentRows.length > 0) {
        const payment = paymentRows[0];

        // Only hold if not already held/disputed
        if (payment.escrow_status !== 'disputed' && payment.escrow_status !== 'held') {
          const { rows: updateRows } = await client.query(
            `UPDATE payments SET escrow_status = $1, updated_at = NOW() WHERE id = $2 AND escrow_status NOT IN ('disputed', 'held') RETURNING id`,
            ['disputed', payment.id]
          );

          if (updateRows.length > 0) {
            // Log to audit trail (non-critical)
            await client.query(`
              INSERT INTO platform_ledger (user_id, type, amount_cents, description, metadata)
              VALUES (NULL, 'dispute_escrow_hold', 0, $1, $2)
            `, [
              `Dispute #${dispute.id} opened - escrow hold on payment ${payment.id}`,
              JSON.stringify({ dispute_id: dispute.id, payment_id: payment.id, job_id: jobId })
            ]).catch(err => logger.error('Failed to log escrow hold', { err }));
          }
        }
      }

      return { dispute, replayed: false };
    }, 'open_dispute');

    const dispute = result.dispute;

    if (!result.replayed) {
      // Notify admins AFTER successful dispute creation (outside transaction)
      try {
        const { rows: adminRows } = await db.query(
          `SELECT id, role FROM users
             WHERE role IN ('admin', 'super_admin')
               AND is_active = true
               AND deleted_at IS NULL`
        );
        const eligibleAdminRows = (await Promise.all(
          adminRows.map(async (admin) => (
            admin.role === 'super_admin' || await hasGlobalGrant(admin.id, 'manage_disputes')
              ? admin
              : null
          ))
        )).filter(Boolean);
        await Promise.allSettled(
          eligibleAdminRows.map(admin =>
            sendNotification({
              userId: admin.id,
              type: 'dispute_opened',
              title: 'New Dispute Opened',
              // P3-3-F06: sendNotification reads `body`, not `message`; the
              // old `message` param rendered an empty email body.
              body: `${userName} opened a dispute for job ${jobId}. Reason: ${reason}`,
              metadata: { disputeId: dispute.id, jobId, supportTicketId: dispute.support_ticket_id },
              idempotencyKey: `dispute:${dispute.id}:opened:admin:${admin.id}`,
            })
          )
        );
        // P3-817: the other party learns about the dispute immediately.
        if (againstUserId) {
          await sendNotification({
            userId: againstUserId,
            type: 'dispute_opened_against',
            data: { job_title: jobParty.title || '', reason },
            action_url: `/disputes/${dispute.id}`,
            idempotencyKey: `dispute:${dispute.id}:opened_against`,
          }).catch((e) => logger.warn('Counterparty dispute notification failed', { error: e.message }));
        }
      } catch (notifErr) {
        logger.error('Failed to send dispute notification:', notifErr);
        // Don't fail the response if notifications fail
      }
      // Customer 360 watchlist: notify admins watching any involved user.
      try {
        const { notifyWatchers } = require('./customer360Controller');
        const watchedIds = [userId, againstUserId, dispute.client_id, dispute.assigned_helper_id]
          .filter(Boolean).map(String);
        await notifyWatchers({
          targetUserIds: [...new Set(watchedIds)],
          eventType: 'dispute',
          refId: dispute.id,
          title: jobParty?.title || '',
        });
      } catch (watchErr) {
        logger.warn('Watchlist dispute notification failed', { error: watchErr.message });
      }
    }

    res.status(result.replayed ? 200 : 201).json({
      // G18-A1: the opener is a party; internal notes never ride along.
      dispute: presentDisputeRow(dispute),
      ticket: dispute.support_ticket_id
        ? {
            id: dispute.support_ticket_id,
            ticketNumber: dispute.support_ticket_number,
            status: 'open',
          }
        : null,
      message: 'Dispute opened successfully.',
      idempotent: result.replayed,
    });
  } catch (err) {
    next(err);
  }
};

// ─── GET DISPUTE DETAIL ───────────────────────────────────────
exports.getDispute = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { disputeId } = req.params;
    const isAdmin = await isDisputeAdmin(req.user);

    const { rows } = await db.query(
      `SELECT ${disputeViewSelect({ admin: isAdmin })} ${DISPUTE_VIEW_FROM} WHERE d.id = $1`,
      [disputeId]
    );

    if (!rows.length) {
      throw new AppError('Dispute not found', 404, 'not_found');
    }

    const dispute = rows[0];

    // P3-817: both parties (opener and accused) can see the dispute.
    // G-21: the owning business's owner/manager can also read it.
    if (!isAdmin && !isDisputeParty(dispute, userId)
      && !(await isBusinessDisputeParty(userId, dispute.client_id))) {
      throw new AppError('Not authorized', 403, 'forbidden');
    }

    // Slice C item 28 (G18-A20): evidence defaults to admin-only. A party
    // sees shared evidence plus anything they filed themselves; the
    // counterparty never sees another party's admin-only evidence, and
    // no signed URL is minted for a row the reader cannot see (the
    // filter runs before presentEvidenceRows).
    const [evidenceResult, messagesResult] = await Promise.all([
      db.query(
        `SELECT de.*, u.first_name || ' ' || u.last_name AS submitted_by_name
           FROM dispute_evidence de
           LEFT JOIN users u ON u.id = de.submitted_by
          WHERE de.dispute_id = $1
            AND ($2::boolean OR de.visibility = 'shared' OR de.submitted_by = $3)
          ORDER BY de.created_at ASC, de.id ASC`,
        [disputeId, isAdmin, userId]
      ),
      db.query(
        `SELECT dm.*, u.first_name || ' ' || u.last_name AS sender_name,
                u.role AS sender_role
           FROM dispute_messages dm
           LEFT JOIN users u ON u.id = dm.sender_id
          WHERE dm.dispute_id = $1
            AND ($2 = TRUE OR dm.is_admin_only = FALSE)
          ORDER BY dm.created_at ASC, dm.id ASC`,
        [disputeId, isAdmin]
      ),
    ]);

    // G18R-A3 / D-1949: tell the viewer whether their one appeal of the
    // current resolution was already denied, so the appeal form is
    // replaced with an explanation instead of dead-ending on submit.
    if (dispute.status === 'resolved' && !isAdmin) {
      const { rows: decidedRows } = await db.query(
        `SELECT EXISTS (
           SELECT 1 FROM dispute_appeals
            WHERE dispute_id = $1 AND appellant_id = $2 AND status = 'denied'
              AND ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
         ) AS appeal_already_decided`,
        [disputeId, userId, dispute.resolved_at || null]
      );
      dispute.appeal_already_decided = decidedRows[0]?.appeal_already_decided === true;
    }

    res.json({
      dispute: presentDisputeRow(dispute, { admin: isAdmin }),
      evidence: await presentEvidenceRows(evidenceResult.rows),
      messages: messagesResult.rows,
    });
  } catch (err) {
    next(err);
  }
};

// ─── GET MY DISPUTES ──────────────────────────────────────────
exports.getMyDisputes = async (req, res, next) => {
  try {
    const userId = req.user.id;

    // G-21: the owning business's owner/manager also lists the dispute.
    const { rows } = await db.query(
      `SELECT ${disputeViewSelect()} ${DISPUTE_VIEW_FROM}
        WHERE ${partyPredicate('$1')} OR ${businessPartyPredicate('$1')}
        ORDER BY d.created_at DESC`,
      [userId]
    );
    const disputes = rows.map((row) => ({
      ...presentDisputeRow(row),
      is_opener: String(row.opened_by) === String(userId),
    }));

    res.json({ disputes });
  } catch (err) {
    next(err);
  }
};

// G18-A4 (D-1960): the evidence window the UI already advertised is
// enforced on the server. Parties and business readers are refused after
// the deadline (409 evidence_deadline_passed); an admin may still file
// late evidence the review asked for. A reopen starts a fresh window
// (evidenceDeadlineFor). An idempotent replay of evidence filed inside
// the window still succeeds after it closes: the retry is not new filing.
function assertEvidenceWindowOpen(dispute, isAdmin) {
  if (isAdmin) return;
  const deadline = evidenceDeadlineFor(dispute);
  if (deadline && Date.now() > deadline.getTime()) {
    throw new AppError(
      'The evidence window for this dispute has closed. Evidence can no longer be submitted.',
      409,
      'evidence_deadline_passed',
      { evidence_deadline: deadline.toISOString() }
    );
  }
}

// G18-A3 (D-1960): evidence no longer lands silently. The admin queue
// (manage_disputes holders and super admins, as on dispute open) is told
// about every filing; the other parties are told only when the filing is
// shared with them, so an admin-only filing leaks neither content nor
// existence to the counterparty. Best-effort after commit, idempotent
// per evidence row and recipient, so a retry never double-notifies.
async function notifyEvidenceSubmitted({ dispute, disputeId, submitterId, visibility, evidenceId }) {
  try {
    const { rows: adminRows } = await db.query(
      `SELECT id, role FROM users
         WHERE role IN ('admin', 'super_admin')
           AND is_active = true
           AND deleted_at IS NULL`
    );
    const eligibleAdmins = (await Promise.all(
      adminRows.map(async (admin) => (
        String(admin.id) !== String(submitterId)
          && (admin.role === 'super_admin' || await hasGlobalGrant(admin.id, 'manage_disputes'))
          ? admin
          : null
      ))
    )).filter(Boolean);
    const sends = eligibleAdmins.map((admin) => sendNotification({
      userId: admin.id,
      type: 'dispute_evidence_submitted',
      data: { dispute_id: String(disputeId), evidence_id: String(evidenceId) },
      action_url: `/admin/disputes/${disputeId}`,
      idempotencyKey: `dispute:${disputeId}:evidence:${evidenceId}:admin:${admin.id}`,
    }));
    if (visibility === 'shared') {
      const partyIds = [...new Set([
        dispute.opened_by, dispute.against_user,
        dispute.client_id, dispute.assigned_helper_id,
      ].filter(Boolean).map(String))].filter((id) => id !== String(submitterId));
      sends.push(...partyIds.map((recipientId) => sendNotification({
        userId: recipientId,
        type: 'dispute_evidence_submitted',
        data: { dispute_id: String(disputeId), evidence_id: String(evidenceId) },
        action_url: `/disputes/${disputeId}`,
        idempotencyKey: `dispute:${disputeId}:evidence:${evidenceId}:${recipientId}`,
      })));
    }
    const results = await Promise.allSettled(sends);
    for (const r of results) {
      if (r.status === 'rejected') {
        logger.warn('Dispute evidence notification failed', { disputeId, error: r.reason?.message });
      }
    }
  } catch (err) {
    logger.warn('Dispute evidence notification failed', { disputeId, error: err.message });
  }
}

// ─── SUBMIT EVIDENCE ──────────────────────────────────────────
exports.submitEvidence = async (req, res, next) => {
  const uploadedKeys = [];
  try {
    const userId = req.user.id;
    const { disputeId } = req.params;
    const evidenceText = String(req.body?.evidence ?? req.body?.content ?? '').trim();
    const files = Array.isArray(req.files) ? req.files : [];
    const clientRequestId = getClientRequestId(req);
    const isAdmin = await isDisputeAdmin(req.user);

    if (clientRequestId === false) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed', {
        clientRequestId: 'Must be a valid UUID',
      });
    }
    if (!evidenceText && files.length === 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        evidence: 'Evidence text or at least one file is required',
      });
    }
    if (evidenceText.length > 5000) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        evidence: 'Evidence must be 5000 characters or fewer',
      });
    }

    // Verify dispute exists and user has access
    const { rows: disputeRows } = await db.query(
      `SELECT d.*, j.client_id, j.assigned_helper_id
         FROM disputes d LEFT JOIN jobs j ON j.id = d.job_id
        WHERE d.id = $1`,
      [disputeId]
    );

    if (!disputeRows.length) {
      throw new AppError('Dispute not found or not accepting evidence', 404, 'not_found');
    }

    const dispute = disputeRows[0];

    // G-21: the owning business's owner/manager may submit evidence.
    // Resolution stays admin-only; dispute messages stay party-only.
    if (!isAdmin && !isDisputeParty(dispute, userId)
      && !(await isBusinessDisputeParty(userId, dispute.client_id))) {
      throw new AppError('Not authorized', 403, 'forbidden');
    }

    // Slice C item 28 (G18-A20): evidence defaults to admin-only. The
    // submitter may share a specific item explicitly at filing time;
    // anything else stays visible to admins and the submitter only.
    const requestedVisibility = String(req.body?.visibility || '').trim().toLowerCase();
    const visibility = requestedVisibility === 'shared' ? 'shared' : 'admin_only';
    const sharedAt = visibility === 'shared' ? new Date().toISOString() : null;
    const sharedBy = visibility === 'shared' ? userId : null;

    const submitterRole = isAdmin ? 'admin'
      : String(dispute.assigned_helper_id) === String(userId) ? 'helper' : 'client';
    const fingerprint=createHash('sha256').update(JSON.stringify({
      text:evidenceText,files:files.map(f=>({name:f.originalname,type:f.mimetype,hash:createHash('sha256').update(f.buffer).digest('hex')}))
    })).digest('hex');
    const assertReplay = rows => {
      if(rows.some(row=>row.visibility!==visibility)) throw new AppError('Evidence already filed with different sharing. Change visibility on the existing item.',409,'evidence_visibility_conflict');
      // Historical rows have no byte digest: only exact text-only replays can be verified.
      if(rows.some(row=>row.submission_fingerprint ? row.submission_fingerprint!==fingerprint
        : files.length>0 || rows.length!==1 || row.type!=='text' || row.content!==evidenceText))
        throw new AppError('Evidence request already used for different content',409,'idempotency_conflict');
    };
    if (clientRequestId) {
      const { rows: existingRows } = await db.query(
        `SELECT * FROM dispute_evidence
          WHERE dispute_id = $1 AND submitted_by = $2 AND client_request_id = $3
          ORDER BY created_at ASC, id ASC`,
        [disputeId, userId, clientRequestId]
      );
      if (existingRows.length) {
        assertReplay(existingRows);
        return res.status(200).json({
          message: 'Evidence submitted successfully.',
          disputeId,
          evidence: await presentEvidenceRows(existingRows),
          idempotent: true,
        });
      }
    }

    if (![DISPUTE_STATUSES.OPEN,DISPUTE_STATUSES.UNDER_REVIEW].includes(dispute.status)) throw new AppError('Dispute not accepting evidence',409,'dispute_closed');
    assertEvidenceWindowOpen(dispute, isAdmin);

    const parts = [];
    if (evidenceText) {
      parts.push({
        type: 'text',
        content: evidenceText,
        fileUrl: null,
        fileName: null,
        part: 'text',
      });
    }

    for (const [index, file] of files.entries()) {
      const extension = String(file.originalname || '').match(/\.[A-Za-z0-9]{1,10}$/)?.[0].toLowerCase() || '';
      const storageKey = clientRequestId
        ? `disputes/${disputeId}/${userId}/${randomUUID()}/file-${index}${extension}`
        : null;
      const storedKey = await uploadFile(
        storageKey || file.buffer,
        storageKey ? file.buffer : 'disputes',
        storageKey ? file.mimetype : file.originalname,
        storageKey ? undefined : file.mimetype,
      );
      if (!storedKey) {
        throw new AppError('Evidence storage is temporarily unavailable', 503, 'storage_unavailable');
      }
      uploadedKeys.push({ key: storedKey, deterministic: false });
      parts.push({
        type: evidenceTypeForFile(file),
        content: null,
        fileUrl: `private://${storedKey}`,
        fileName: String(file.originalname || 'evidence').slice(0, 255),
        part: `file:${index}`,
      });
    }

    const result = await withTransaction(db, async (client) => {
      // Serialize keyed submissions so a simultaneous retry observes all
      // parts after the first request commits.
      const { rows: lockedRows } = await client.query(
        'SELECT id, status, opened_at, created_at, reopened_at FROM disputes WHERE id = $1 FOR UPDATE',
        [disputeId]
      );
      if (!lockedRows.length) {
        throw new AppError('Dispute not found or not accepting evidence', 404, 'not_found');
      }

      if (clientRequestId) {
        const { rows: replayRows } = await client.query(
          `SELECT * FROM dispute_evidence
            WHERE dispute_id = $1 AND submitted_by = $2 AND client_request_id = $3
            ORDER BY created_at ASC, id ASC`,
          [disputeId, userId, clientRequestId]
        );
        if (replayRows.length) {
          assertReplay(replayRows);
          return { rows: replayRows, replayed: true };
        }
      }
      if (![DISPUTE_STATUSES.OPEN,DISPUTE_STATUSES.UNDER_REVIEW].includes(lockedRows[0].status)) throw new AppError('Dispute not accepting evidence',409,'dispute_closed');
      assertEvidenceWindowOpen(lockedRows[0], isAdmin);

      const insertedRows = [];
      for (const part of parts) {
        const query = clientRequestId
          ? `INSERT INTO dispute_evidence
               (dispute_id, submitted_by, submitter_role, type, content, file_url, file_name, client_request_id, submission_part, visibility, shared_at, shared_by, submission_fingerprint)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (dispute_id, submitted_by, client_request_id, submission_part)
             WHERE client_request_id IS NOT NULL DO NOTHING
             RETURNING *`
          : `INSERT INTO dispute_evidence
               (dispute_id, submitted_by, submitter_role, type, content, file_url, file_name, visibility, shared_at, shared_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             RETURNING *`;
        const values = clientRequestId
          ? [disputeId, userId, submitterRole, part.type, part.content, part.fileUrl, part.fileName, clientRequestId, part.part, visibility, sharedAt, sharedBy, fingerprint]
          : [disputeId, userId, submitterRole, part.type, part.content, part.fileUrl, part.fileName, visibility, sharedAt, sharedBy];
        const { rows } = await client.query(query, values);
        insertedRows.push(...rows);
      }
      return { rows: insertedRows, replayed: false };
    }, 'submit_dispute_evidence');

    if(result.replayed) for(const uploaded of uploadedKeys) await deleteFile(uploaded.key).catch(()=>{});
    uploadedKeys.length=0; // committed rows own their files; response errors must not delete them
    const evidenceRows = result.rows.length
      ? result.rows
      : (await db.query(
        `SELECT * FROM dispute_evidence
          WHERE dispute_id = $1 AND submitted_by = $2 AND client_request_id = $3
          ORDER BY created_at ASC, id ASC`,
        [disputeId, userId, clientRequestId]
      )).rows;

    if (!result.replayed && evidenceRows.length) {
      await notifyEvidenceSubmitted({
        dispute, disputeId, submitterId: userId, visibility,
        evidenceId: evidenceRows[0].id,
      });
    }

    res.status(result.replayed ? 200 : 201).json({
      message: 'Evidence submitted successfully.',
      disputeId,
      evidence: await presentEvidenceRows(evidenceRows),
      idempotent: result.replayed,
    });
  } catch (err) {
    for (const uploaded of uploadedKeys) {
      if (!uploaded.deterministic) {
        await deleteFile(uploaded.key).catch(() => {});
      }
    }
    next(err);
  }
};


// ─── SET EVIDENCE VISIBILITY ──────────────────────────────────────
// Slice C item 28 (G18-A20): share (or unshare) one evidence item.
// Only the submitter or an admin may change it; the counterparty can
// never share or unshare the other party's evidence. The visibility
// column is the only thing this updates, so the immutability trigger
// (migration 20261205163200 carve-out) allows it even on finalized
// evidence. Unsharing hides the item from the counterparty at once.
exports.setEvidenceVisibility = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { disputeId, evidenceId } = req.params;
    const visibility = String(req.body?.visibility || '').trim().toLowerCase();
    const isAdmin = await isDisputeAdmin(req.user);

    if (!['shared', 'admin_only'].includes(visibility)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        visibility: "Visibility must be 'shared' or 'admin_only'.",
      });
    }

    const { rows: evidenceRows } = await db.query(
      `SELECT de.*, d.opened_by, d.against_user, j.client_id, j.assigned_helper_id
         FROM dispute_evidence de
         JOIN disputes d ON d.id = de.dispute_id
         LEFT JOIN jobs j ON j.id = d.job_id
        WHERE de.id = $1 AND de.dispute_id = $2`,
      [evidenceId, disputeId]
    );
    if (!evidenceRows.length) {
      throw new AppError('Evidence not found', 404, 'not_found');
    }
    const evidence = evidenceRows[0];
    if (!isAdmin && String(evidence.submitted_by) !== String(userId)) {
      throw new AppError('Only the submitter or an admin can change evidence visibility.', 403, 'forbidden');
    }
    if (!isAdmin && !isDisputeParty(evidence, userId)
      && !(await isBusinessDisputeParty(userId, evidence.client_id))) {
      throw new AppError('Not authorized', 403, 'forbidden');
    }

    const { rows } = await db.query(
      `UPDATE dispute_evidence
          SET visibility = $1::varchar,
              shared_at = CASE WHEN $1::varchar = 'shared' THEN COALESCE(shared_at, NOW()) ELSE NULL END,
              shared_by = CASE WHEN $1::varchar = 'shared' THEN COALESCE(shared_by, $3) ELSE NULL END
        WHERE id = $2 RETURNING *`,
      [visibility, evidenceId, userId]
    );
    return res.json({ evidence: (await presentEvidenceRows(rows))[0] });
  } catch (err) {
    return next(err);
  }
};


// ─── SEND DISPUTE MESSAGE ─────────────────────────────────────
exports.sendDisputeMessage = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { disputeId } = req.params;
    const { message } = req.body;
    const clientMessageId = req.get('Idempotency-Key')
      || req.body.clientMessageId
      || req.body.client_message_id
      || null;

    const fields = {};
    if (!message || !message.trim()) fields.message = 'Message cannot be empty';
    if (Object.keys(fields).length) {
      throw new AppError('Validation failed', 400, 'validation_failed', fields);
    }
    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
    }

    // Verify dispute exists and user has access
    const { rows: disputeRows } = await db.query(
      `SELECT d.*, j.client_id, j.assigned_helper_id
         FROM disputes d LEFT JOIN jobs j ON j.id = d.job_id
        WHERE d.id = $1`,
      [disputeId]
    );

    if (!disputeRows.length) {
      throw new AppError('Dispute not found', 404, 'not_found');
    }

    const dispute = disputeRows[0];
    const isAdmin = await isDisputeAdmin(req.user);

    if (!isAdmin && !isDisputeParty(dispute, userId)) {
      throw new AppError('Not authorized', 403, 'forbidden');
    }

    const result = await withTransaction(db, async (client) => {
      const { rows: locked } = await client.query('SELECT status FROM disputes WHERE id = $1 FOR UPDATE', [disputeId]);
      if (!locked.length || ![DISPUTE_STATUSES.OPEN, DISPUTE_STATUSES.UNDER_REVIEW].includes(locked[0].status)) {
        if (locked.length && clientMessageId) {
          const {rows:[previous]} = await client.query(
            'SELECT * FROM dispute_messages WHERE dispute_id=$1 AND client_message_id=$2 AND sender_id=$3',
            [disputeId,clientMessageId,userId]);
          if(previous?.message===message.trim()) return {disputeMessage:previous,replayed:true,closedReplay:true};
        }
        throw new AppError('This dispute is closed to new replies', 409, 'dispute_closed');
      }
      const senderRole = isAdmin ? 'admin'
        : String(dispute.assigned_helper_id) === String(userId) ? 'helper' : 'client';
      const { rows } = await client.query(
        `INSERT INTO dispute_messages
           (dispute_id, sender_id, sender_role, message, is_admin_only, client_message_id)
         VALUES ($1, $2, $3, $4, FALSE, $5)
         ON CONFLICT (dispute_id, client_message_id)
         WHERE client_message_id IS NOT NULL DO NOTHING
         RETURNING *`,
        [disputeId, userId, senderRole, message.trim(), clientMessageId]
      );

      if (rows[0]) return { disputeMessage: rows[0], replayed: false };

      const { rows: replayRows } = await client.query(
        `SELECT * FROM dispute_messages
          WHERE dispute_id = $1 AND client_message_id = $2`,
        [disputeId, clientMessageId]
      );
      if (!replayRows[0]) {
        throw new AppError('Dispute message retry could not be recovered', 409, 'message_retry_failed');
      }
      if (String(replayRows[0].sender_id) !== String(userId) || replayRows[0].message !== message.trim()) {
        throw new AppError('Message ID already used for a different reply. Review the original and send the new text separately.', 409, 'message_idempotency_conflict');
      }
      return { disputeMessage: replayRows[0], replayed: true };
    }, 'send_dispute_message');

    if(result.closedReplay)return res.status(200).json({message:'Message already saved.',disputeMessage:result.disputeMessage,idempotent:true});

    // Notify the other participants after commit. The persisted message ID
    // keeps retries from duplicating deliveries without suppressing later
    // messages in the same dispute. Never include private message text.
    const recipients = [...new Set([
      dispute.opened_by, dispute.against_user,
      dispute.client_id, dispute.assigned_helper_id,
    ].filter(Boolean).map(String))].filter((id) => id !== String(userId));
    await Promise.all(recipients.map((recipientId) => sendNotification({
      userId: recipientId,
      type: 'dispute_update',
      data: { dispute_id: String(disputeId), message_id: String(result.disputeMessage.id) },
      action_url: `/disputes/${disputeId}`,
      idempotencyKey: `dispute:${disputeId}:message:${result.disputeMessage.id}:${recipientId}`,
    }).catch((error) => logger.warn('Dispute message notification failed', {
      disputeId, error: error.message,
    }))));

    // Review P3-2-F11: emit the realtime event the DisputeDetail page listens
    // for ('dispute:message'). Same recipients as the notifications, plus the
    // sender so their other tabs update without a refresh. The detail page
    // renders sender_name, which the INSERT ... RETURNING row does not carry.
    const { rows: senderRows } = await db.query(
      'SELECT first_name, last_name FROM users WHERE id = $1',
      [userId]
    ).catch(() => ({ rows: [] }));
    const senderName = senderRows[0]
      ? `${senderRows[0].first_name || ''} ${senderRows[0].last_name || ''}`.trim() || null
      : null;
    const realtimeMessage = { ...result.disputeMessage, sender_name: senderName };
    for (const recipientId of [...new Set([...recipients, String(userId)])]) {
      broadcastToUser(recipientId, 'dispute:message', {
        disputeId: String(disputeId),
        message: realtimeMessage,
      });
    }

    res.status(result.replayed ? 200 : 201).json({
      message: 'Message sent successfully.',
      disputeMessage: realtimeMessage
    });
  } catch (err) {
    next(err);
  }
};

