'use strict';

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const { assertGuestInquiryAccess } = require('../services/chatThreadAccess');
const { getClientRequestId, isUuid } = require('../utils/idempotency');

const REPORT_REASONS = ['spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other'];

// Inquiries are not account conversations; a guest may have no users row.
// Reuse the actual moderation queue rather than reporting the provider or
// creating a pretend guest user. Do not copy chat bodies/attachments/contact
// details into the report: the target is the precise guest session, and the
// existing super-admin investigation endpoint remains break-glass only.
async function reportGuestInquiry(req, res, next) {
  try {
    const userId = req.user?.id;
    const inquiryId = String(req.params.id || '').replace(/^guest-/i, '');
    const requestId = getClientRequestId(req);
    const { reason, description } = req.body || {};
    if (!userId) throw new AppError('Authentication required', 401, 'unauthenticated');
    if (!isUuid(inquiryId)) throw new AppError('Guest conversation not found', 404, 'guest_inquiry_not_found');
    if (!requestId) throw new AppError('A valid report request ID is required', 400, 'invalid_report_request_id');
    if (!REPORT_REASONS.includes(reason)) throw new AppError('Select a valid report reason', 400, 'invalid_report_reason');
    if (description != null && (typeof description !== 'string' || description.length > 2000)) {
      throw new AppError('Report description must be at most 2000 characters', 400, 'invalid_report_description');
    }
    const storedReason = reason === 'scam' ? 'fraud' : reason;
    const storedDescription = description?.trim() || null;
    const result = await withTransaction(pool, async client => {
      // The canonical helper/business ACL is shared with guest history.
      // Fresh permission resolution inside a locked inquiry transaction also
      // serializes reports for this guest conversation across simultaneous tabs.
      const inquiry = await assertGuestInquiryAccess(userId, inquiryId, 'view', { client, lock: true });
      if (!inquiry) throw new AppError('Guest conversation not found', 404, 'guest_inquiry_not_found');
      // Exact request replay (even after moderator review) must still name this
      // reporter and guest conversation; a token from another target cannot
      // disclose a different report or produce a false success.
      const { rows: [replay] } = await client.query(`
        SELECT id, status, target_type, target_id, reason, description
          FROM content_reports
         WHERE reporter_id=$1 AND client_request_id=$2
         LIMIT 1`, [userId, requestId]);
      if (replay) {
        if (replay.target_type !== 'guest_inquiry' || String(replay.target_id) !== String(inquiry.id)
          || replay.reason !== storedReason || (replay.description ?? null) !== storedDescription) {
          throw new AppError('Report request already used; try again with a new request', 409, 'report_request_conflict');
        }
        return { id: replay.id, replayed: true };
      }
      // A second click/new tab while one report is unresolved should not flood
      // operations. Once reviewed/dismissed the provider may deliberately file
      // a new report about subsequent guest messages.
      const { rows: [pending] } = await client.query(`
        SELECT id FROM content_reports WHERE reporter_id=$1 AND target_type='guest_inquiry'
          AND target_id=$2 AND status IN ('pending','open','escalated')
        ORDER BY created_at DESC,id DESC LIMIT 1`, [userId, inquiry.id]);
      if (pending) return { id: pending.id, replayed: true, alreadyPending: true };
      const { rows: [created] } = await client.query(`
        INSERT INTO content_reports
          (reporter_id,reported_user_id,content_type,content_id,target_type,target_id,reason,description,status,client_request_id)
        VALUES ($1,NULL,'guest_inquiry',$2::uuid::text,'guest_inquiry',$2::uuid,$3,$4,'pending',$5)
        ON CONFLICT (reporter_id,client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
        RETURNING id`, [userId, inquiry.id, storedReason, storedDescription, requestId]);
      if (!created) throw new AppError('Report request already used; try again with a new request', 409, 'report_request_conflict');
      return { id: created.id, replayed: false };
    }, 'report_guest_inquiry');
    return res.status(result.replayed ? 200 : 201).json({
      success: true, reportId: result.id, idempotent: result.replayed,
      ...(result.alreadyPending ? { alreadyPending: true } : {}),
    });
  } catch (error) { return next(error); }
}

module.exports = { reportGuestInquiry };
