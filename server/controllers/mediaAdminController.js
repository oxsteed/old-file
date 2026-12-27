'use strict';
const { userContactRead } = require('../security/userContactRead');
const SUGGESTION_CONTACT = [{ alias: 'u', prefix: 'suggestion', fields: { email: 'requester_email' }, deleted: 'null' }];
const crypto = require('crypto');
const mediaSafety = require('../services/mediaSafetyPolicy');
const { verifiedActorSql } = require('../services/mediaPublisherPolicy');
const { diditVerifiedSql } = require('../utils/diditGate');
const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');

// OxSteed Media admin: flag queue + post moderation.

const pool = require('../db');
const logger = require('../utils/logger');
const auditService = require('../services/auditService');
const { listCreditDisputes } = require('../services/oxsteedCreditService');
const { resolveDisputeWithCompensation } = require('../services/oxsteedCreditDisputeService');
const { sendMediaError } = require('../utils/mediaError');
const { recordCloudflareMatchTakedown } = require('../services/mediaCloudflareTakedown');

const MEDIA_PAYMENT_REFERENCE_TYPES = Object.freeze([
  'media_creator_tip',
  'media_creator_gig',
  'media_creator_sponsorship',
  'media_post_boost',
]);

function mediaPaymentKind(referenceType) {
  return referenceType === 'media_creator_tip' ? 'tip'
    : referenceType === 'media_creator_gig' ? 'gig'
    : referenceType === 'media_creator_sponsorship' ? 'sponsorship'
      : referenceType === 'media_post_boost' ? 'boost' : null;
}

async function assertMediaCreatorDispute(disputeId) {
  const { rows } = await pool.query(
    `SELECT d.id, t.reference_type
       FROM oxsteed_credit_disputes d
       JOIN oxsteed_credit_transactions t ON t.id = d.transaction_id
      WHERE d.id = $1 AND t.reference_type = ANY($2::text[])`,
    [disputeId, MEDIA_PAYMENT_REFERENCE_TYPES]
  );
  if (!rows[0]) {
    const error = new Error('Media creator dispute not found');
    error.status = 404;
    error.code = 'media_creator_dispute_not_found';
    throw error;
  }
  return rows[0];
}

async function listCreatorDisputes(req, res, next) {
  try {
    const result = await listCreditDisputes({
      referenceTypes: MEDIA_PAYMENT_REFERENCE_TYPES,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    });
    res.json({
      ...result,
      disputes: result.disputes.map((dispute) => ({
        ...dispute,
        mediaKind: mediaPaymentKind(dispute.referenceType),
      })),
    });
  } catch (err) { next(err); }
}

async function reviewCreatorDispute(req, res, next) {
  try {
    await assertMediaCreatorDispute(req.params.disputeId);
    const result = await resolveDisputeWithCompensation({
      disputeId: req.params.disputeId,
      adminId: req.user.id,
      decision: 'in_review',
      reason: req.body?.reason || req.body?.resolution,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    res.json(result);
  } catch (err) { next(err); }
}

async function resolveCreatorDispute(req, res, next) {
  try {
    await assertMediaCreatorDispute(req.params.disputeId);
    const decision = req.body?.status === 'resolved' ? 'resolved_merchant' : req.body?.status || req.body?.decision;
    // Review P2-1-F07: compensated resolutions are money movement; queue for
    // checker approval like the credit disputes queue (maker-checker).
    const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');
    const getIdempotencyKey = (r) => {
      const v = r.get('Idempotency-Key') || r.body?.idempotencyKey || r.body?.idempotency_key;
      return typeof v === 'string' ? v.slice(0, 160) : '';
    };
    const result = await requestPendingAction({
      actionType: 'credit_dispute_resolve',
      payload: {
        disputeId: req.params.disputeId,
        decision,
        reason: req.body?.reason || req.body?.resolution,
        compensationCents: req.body?.compensationCents ?? req.body?.compensation_cents ?? 0,
      },
      requestedBy: req.user.id,
      idempotencyKey: getIdempotencyKey(req),
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    if (result.executed) {
      return res.status(result.result && result.result.replayed ? 200 : 201).json(result.result);
    }
    return res.status(result.replayed ? 200 : 202).json({
      pendingAction: result.pendingAction,
      replayed: Boolean(result.replayed),
    });
  } catch (err) { next(err); }
}

async function listFlags(req, res) {
  try {
    const status = req.query.status || 'open';
    const { rows } = await pool.query(
      `SELECT f.*, p.body AS post_body, p.visibility, p.moderation_state, p.moderation_reason,
              a.display_name AS actor_name, a.handle AS actor_handle,
              COALESCE((SELECT json_agg(json_build_object(
                'id', pa.id, 'asset_type', pa.asset_type,
                'processing_status', pa.processing_status, 'csam_status', pa.csam_status,
                'delivery_revoked_at', pa.delivery_revoked_at
              ) ORDER BY pa.sort_order) FROM media_post_assets pa WHERE pa.post_id = p.id), '[]'::json) AS assets
         FROM media_post_flags f
         JOIN media_posts p ON p.id = f.post_id
         JOIN media_actors a ON a.id = p.actor_id
        WHERE f.status = $1
        ORDER BY f.created_at DESC LIMIT 50`,
      [status]
    );
    res.json({ flags: rows });
  } catch (err) {
    logger.error('mediaAdmin.listFlags error', { message: err.message });
    sendMediaError(res, err, 'Failed to load flags');
  }
}

async function listPendingPosts(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT p.id, p.body, p.processing_status, p.csam_status, p.visibility, p.created_at,
              a.display_name AS actor_name, a.handle AS actor_handle,
              COALESCE(json_agg(json_build_object(
                'id', pa.id, 'asset_type', pa.asset_type,
                'processing_status', pa.processing_status, 'csam_status', pa.csam_status
              ) ORDER BY pa.sort_order) FILTER (WHERE pa.id IS NOT NULL), '[]'::json) AS assets
         FROM media_posts p
         JOIN media_actors a ON a.id = p.actor_id
         LEFT JOIN media_post_assets pa ON pa.post_id = p.id
        WHERE p.deleted_at IS NULL
          AND p.visibility <> 'removed'
          AND p.processing_status IN ('quarantine', 'failed', 'blocked')
        GROUP BY p.id, a.display_name, a.handle
        ORDER BY p.created_at DESC
        LIMIT 100`
    );
    res.json({ posts: rows });
  } catch (err) {
    logger.error('mediaAdmin.listPendingPosts error', { message: err.message });
    sendMediaError(res, err, 'Failed to load pending posts');
  }
}

async function reviewFlag(req, res) {
  const client = await pool.connect();
  try {
    const { action, takedownReason } = req.body;
    // action: dismiss | remove | dmca
    if (!['dismiss', 'remove', 'dmca'].includes(action)) {
      return res.status(400).json({ error: 'Invalid action' });
    }
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM media_post_flags WHERE id = $1 FOR UPDATE`,
      [req.params.id]
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Flag not found' });
    }
    const flag = rows[0];

    const newStatus = action === 'dismiss' ? 'dismissed' : action === 'dmca' ? 'dmca' : 'removed';
    const { rows: updatedFlags } = await client.query(
      `UPDATE media_post_flags
       SET status = $1, decided_by = $2, decided_at = NOW()
       WHERE id = $3 AND status = $4
       RETURNING *`,
      [newStatus, req.user.id, flag.id, flag.status]
    );
    if (!updatedFlags[0]) {
      const error = new Error('The moderation decision could not be saved.');
      error.status = 503;
      error.code = 'media_flag_transition_failed';
      error.isOperational = true;
      throw error;
    }

    if (action === 'remove' || action === 'dmca') {
      const { rows: updatedPosts } = await client.query(
        `WITH updated_post AS (
          UPDATE media_posts
             SET visibility = 'removed', moderation_state = $2,
                 moderation_reason = $3, moderation_updated_by = $4,
                 moderation_updated_at = NOW()
           WHERE id = $1
           RETURNING id, visibility, moderation_state
        ), revoked_assets AS (
          UPDATE media_post_assets asset
             SET delivery_revoked_at = COALESCE(asset.delivery_revoked_at, NOW()),
                 delivery_revoke_reason = COALESCE(asset.delivery_revoke_reason, $2)
            FROM updated_post
           WHERE asset.post_id = updated_post.id
           RETURNING asset.id, asset.post_id, asset.storage_key, asset.thumbnail_key, asset.renditions
        ), queued_cleanup AS (
          INSERT INTO media_asset_cleanup_jobs (asset_id, post_id, storage_keys, reason)
          SELECT id, post_id,
                 to_jsonb(ARRAY[storage_key, thumbnail_key]::text[])
                   || COALESCE((SELECT jsonb_agg(rendition->>'storage_key')
                                  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(renditions) = 'array'
                                    THEN renditions ELSE '[]'::jsonb END) rendition), '[]'::jsonb),
                 $2
            FROM revoked_assets
          ON CONFLICT (asset_id, reason) DO NOTHING
          RETURNING 1
        )
        SELECT id, visibility, moderation_state FROM updated_post`,
        [flag.post_id, action === 'dmca' ? 'dmca_removed' : 'admin_removed', takedownReason || action, req.user.id]
      );
      if (!updatedPosts[0]) {
        const error = new Error('The flagged post could not be removed.');
        error.status = 503;
        error.code = 'media_flag_post_transition_failed';
        error.isOperational = true;
        throw error;
      }
    }

    await auditService.logAdminAction({
      adminId: req.user.id,
      action: `media_flag_${newStatus}`,
      targetType: 'media_post',
      targetId: flag.post_id,
      description: `Media flag reviewed as ${newStatus}.`,
      before: { flag_status: flag.status },
      after: { flag_status: newStatus },
      req,
      client,
      throwOnError: true,
    });
    await client.query('COMMIT');
    res.json({ ok: true, status: newStatus });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('mediaAdmin.reviewFlag error', { message: err.message });
    sendMediaError(res, err, 'Failed to review flag');
  } finally {
    client.release();
  }
}

async function getFlagEvidence(req, res) {
  try {
    // Dec 2 audit batch (C3, P3-16): the route param is a FLAG id
    // (GET /flags/:id/evidence), but the post lookup below used it as a
    // POST id and 404d unless the two UUIDs happened to match. Resolve the
    // flag to its post first, then load that post's evidence.
    const flag = await pool.query(
      'SELECT post_id FROM media_post_flags WHERE id = $1',
      [req.params.id]
    );
    if (!flag.rows[0]) return res.status(404).json({ error: 'Flag not found' });
    const { rows } = await pool.query(
      `SELECT p.id, p.body, p.visibility, p.moderation_state, p.moderation_reason,
              p.processing_status, p.csam_status, p.created_at,
              json_build_object('id', a.id, 'handle', a.handle,
                'display_name', a.display_name, 'actor_type', a.actor_type) AS actor,
              COALESCE((SELECT json_agg(json_build_object(
                'id', pa.id, 'asset_type', pa.asset_type, 'provider', pa.provider,
                'processing_status', pa.processing_status, 'csam_status', pa.csam_status,
                'published_without_csam', pa.published_without_csam,
                'delivery_revoked_at', pa.delivery_revoked_at,
                'storage_key', pa.storage_key, 'thumbnail_key', pa.thumbnail_key,
                'renditions', pa.renditions
              ) ORDER BY pa.sort_order) FROM media_post_assets pa WHERE pa.post_id = p.id), '[]'::json) AS assets,
              COALESCE((SELECT json_agg(f ORDER BY f.created_at DESC)
                  FROM media_post_flags f WHERE f.post_id = p.id), '[]'::json) AS flags
         FROM media_posts p JOIN media_actors a ON a.id = p.actor_id
        WHERE p.id = $1`, [flag.rows[0].post_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Post not found' });
    return res.json({ evidence: rows[0] });
  } catch (err) {
    logger.error('mediaAdmin.getFlagEvidence error', { message: err.message });
    return sendMediaError(res, err, 'Failed to load moderation evidence');
  }
}

async function restorePost(req, res) {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) return res.status(400).json({ error: 'A moderation restore reason is required', code: 'media_restore_reason_required' });
  // ADM-028: a DMCA takedown finally has a restore path, but lifting a legal
  // takedown requires an explicit counter-notice reference — a plain
  // "restore" must never silently undo a DMCA removal.
  // Dec 2 audit batch (B12, P2-14): restoring a removed post now needs a
  // second, distinct admin. This endpoint only REQUESTS the restore and
  // queues a `media_post_restore` oversight action (see
  // services/mediaPostRestoreService.js); the admin who removed the post
  // cannot approve its restore, and neither can the admin who requested
  // it. The executor re-checks every safety gate at decision time.
  const counterNoticeRef = String(req.body?.counterNoticeRef || '').trim();
  try {
    const { rows } = await pool.query(
      `SELECT p.*, a.actor_type, ${verifiedActorSql('a')} AS current_actor_verified
         FROM media_posts p JOIN media_actors a ON a.id = p.actor_id
        WHERE p.id = $1 AND p.deleted_at IS NULL`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: 'Post not found' });
    }
    const post = rows[0];
    if (['safety_blocked'].includes(post.moderation_state)
        || post.csam_status === 'flagged' || post.processing_status === 'blocked') {
      return res.status(409).json({ error: 'This post is protected by a safety block and cannot be restored.', code: 'media_restore_safety_blocked' });
    }
    if (post.visibility !== 'removed') {
      return res.status(409).json({ error: 'This post is not in a removed state.', code: 'media_restore_not_removed' });
    }
    if (post.moderation_state === 'dmca_removed') {
      if (counterNoticeRef.length < 10) {
        return res.status(400).json({ error: 'A DMCA counter-notice reference is required to restore a DMCA takedown.', code: 'media_restore_dmca_ref_required' });
      }
      // The reference must match a counter-notice recorded for this post
      // (see recordCounterNotice); any unrecorded string fails closed.
      const { rows: notices } = await pool.query(
        `SELECT id FROM media_counter_notices WHERE post_id = $1 AND reference = $2 LIMIT 1`,
        [req.params.id, counterNoticeRef]
      );
      if (!notices[0]) {
        return res.status(400).json({ error: 'The counter-notice reference does not match a recorded counter-notice for this post.', code: 'media_restore_dmca_ref_unknown' });
      }
    }
    const { rows: assets } = await pool.query(
      `SELECT * FROM media_post_assets WHERE post_id = $1`,
      [req.params.id]
    );
    if (post.current_actor_verified !== true || post.processing_status !== 'ready'
        || !mediaSafety.postVerdictAllowed(post.csam_status)
        || assets.some((asset) => !mediaSafety.assetReady(asset))) {
      return res.status(409).json({ error: 'Current verification and safety checks must pass before restore.', code: 'media_restore_safety_pending' });
    }
    const idempotencyKey = (typeof req.get === 'function' && req.get('Idempotency-Key'))
      || req.body?.idempotencyKey || req.body?.idempotency_key
      || `media-post-restore:${req.params.id}:${crypto.createHash('sha256').update(`${reason}:${counterNoticeRef}`).digest('hex').slice(0, 16)}`;
    const result = await requestPendingAction({
      actionType: 'media_post_restore',
      payload: {
        postId: req.params.id,
        reason,
        counterNoticeRef: counterNoticeRef || undefined,
        requesterUserId: req.user.id,
        removedBy: post.moderation_updated_by || null,
        moderationState: post.moderation_state,
      },
      requestedBy: req.user.id,
      idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey.slice(0, 160) : '',
      requestIp: req.ip || null,
      correlationId: req.correlationId || (typeof req.get === 'function' && req.get('X-Request-ID')) || null,
    });
    if (result.executed) {
      return res.status(result.result && result.result.replayed ? 200 : 201).json(result.result);
    }
    return res.status(result.replayed ? 200 : 202).json({
      pendingAction: result.pendingAction,
      replayed: Boolean(result.replayed),
    });
  } catch (err) {
    logger.error('mediaAdmin.restorePost error', { message: err.message });
    return sendMediaError(res, err, 'Could not queue the post restore.');
  }
}

// Dec 2 audit batch (B12, P2-14): record a DMCA counter-notice that
// arrived for a removed post. A restore of a dmca_removed post must quote
// a reference recorded here; the restore endpoint checks the exact match
// and a second admin approves the restore itself.
async function recordCounterNotice(req, res) {
  const reference = String(req.body?.reference || '').trim();
  const statement = typeof req.body?.statement === 'string' ? req.body.statement.trim().slice(0, 4000) : '';
  if (reference.length < 3) {
    return res.status(400).json({ error: 'A counter-notice reference is required.', code: 'media_counter_notice_ref_required' });
  }
  try {
    const { rows: posts } = await pool.query(
      `SELECT id, moderation_state FROM media_posts WHERE id = $1 AND deleted_at IS NULL`,
      [req.params.id]
    );
    if (!posts[0]) return res.status(404).json({ error: 'Post not found' });
    const { rows } = await pool.query(
      `INSERT INTO media_counter_notices (post_id, reference, statement, recorded_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (post_id, reference) DO NOTHING
       RETURNING id, post_id, reference, statement, recorded_by, recorded_at`,
      [req.params.id, reference, statement, req.user.id]
    );
    if (!rows[0]) {
      return res.status(409).json({ error: 'That reference is already recorded for this post.', code: 'media_counter_notice_duplicate' });
    }
    await auditService.logAdminAction({
      adminId: req.user.id,
      action: 'media_counter_notice_recorded',
      targetType: 'media_post',
      targetId: req.params.id,
      description: 'Administrator recorded a DMCA counter-notice reference for a removed Media post.',
      after: { counter_notice_ref: reference },
      throwOnError: true,
    });
    return res.status(201).json({ notice: rows[0] });
  } catch (err) {
    logger.error('mediaAdmin.recordCounterNotice error', { message: err.message });
    return sendMediaError(res, err, 'Could not record the counter-notice.');
  }
}

async function listCounterNotices(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT n.id, n.post_id, n.reference, n.statement, n.recorded_by, n.recorded_at,
              COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), ${userContactRead.encrypted ? "'OxSteed member'" : 'u.email'}) AS recorded_by_name
         FROM media_counter_notices n
         LEFT JOIN users u ON u.id = n.recorded_by
        WHERE n.post_id = $1
        ORDER BY n.recorded_at ASC`,
      [req.params.id]
    );
    return res.json({ notices: rows });
  } catch (err) {
    logger.error('mediaAdmin.listCounterNotices error', { message: err.message });
    return sendMediaError(res, err, 'Could not load counter-notices.');
  }
}

async function approvePost(req, res) {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) return res.status(400).json({ error: 'An approval reason is required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT p.id, p.visibility, p.processing_status, p.csam_status,
              ${diditVerifiedSql('u')} AS didit_verified, a.actor_type,
              ${verifiedActorSql('a')} AS current_actor_verified
         FROM media_posts p
         JOIN media_actors a ON a.id = p.actor_id
         JOIN users u ON u.id = a.owner_user_id
        WHERE p.id = $1 AND p.deleted_at IS NULL
          AND u.is_active = TRUE AND u.is_banned = FALSE AND u.deleted_at IS NULL
        FOR UPDATE OF p`, [req.params.id]
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Post not found' });
    }
    const post = rows[0];
    // Treat an unavailable or malformed verification result as unverified.
    // Approval must never rely on a nullable/partial actor row.
    if (post.current_actor_verified !== true) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'The current helper, business, or restaurant verification is required before approval.',
        code: 'media_not_verified_poster',
      });
    }
    const { rows: assets } = await client.query(
      `SELECT asset_type, processing_status, csam_status, renditions
         FROM media_post_assets WHERE post_id = $1 FOR UPDATE`, [req.params.id]
    );
    const videos = assets.filter((asset) => asset.asset_type === 'video');
    if (post.visibility === 'removed' || post.processing_status !== 'ready'
        || !mediaSafety.postVerdictAllowed(post.csam_status)
        || assets.some((asset) => !mediaSafety.assetReady(asset))
        || (videos.length > 0 && !post.didit_verified)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Required safety checks and processing must finish before this post can be approved.',
        code: 'media_safety_pending',
      });
    }
    const { rows: approvedRows } = await client.query(
      `UPDATE media_posts
          SET visibility = 'public',
              admin_override_by = $2, admin_override_at = NOW(), admin_override_reason = $3
        WHERE id = $1 AND visibility <> 'removed' AND deleted_at IS NULL
        RETURNING id, visibility, admin_override_by`, [req.params.id, req.user.id, reason]
    );
    if (!approvedRows[0]) {
      throw Object.assign(new Error('The post could not be approved in its current state.'), {
        status: 409,
        code: 'media_approval_transition_failed',
        isOperational: true,
      });
    }
    await auditService.logAdminAction({
      adminId: req.user.id,
      action: 'media_post_admin_approved',
      targetType: 'media_post',
      targetId: req.params.id,
      description: 'Administrator approved a safety-cleared OxSteed Media post for publication.',
      before: rows[0],
      after: { visibility: 'public', processing_status: 'ready', csam_status: post.csam_status, safety_mode: mediaSafety.mode(), reason },
      client,
      throwOnError: true,
    });
    await client.query('COMMIT');
    return res.json({ ok: true, approved: true, admin_override: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('mediaAdmin.approvePost error', { message: err.message });
    return sendMediaError(res, err, 'Failed to approve post');
  } finally {
    client.release();
  }
}

async function takedownByPublicUrl(req, res) {
  try {
    const publicUrl = typeof req.body?.public_url === 'string' ? req.body.public_url.trim()
      : typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (!publicUrl) {
      return res.status(400).json({ error: 'A public media URL is required.', code: 'media_csam_url_required' });
    }
    const result = await recordCloudflareMatchTakedown({
      publicUrl,
      adminId: req.user.id,
      note: note || `Manual Cloudflare CSAM match takedown by admin ${req.user.id}`,
    });
    return res.json(result);
  } catch (err) {
    logger.error('mediaAdmin.takedownByPublicUrl error', { message: err.message });
    return sendMediaError(res, err, 'Failed to quarantine media from URL');
  }
}

async function listCommunitySuggestions(req, res) {
  try {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    const { rows } = await pool.query(
      `SELECT s.*, COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), ${userContactRead.encrypted ? 'NULL' : 'u.email'}) AS requester_name,
              ${userContactRead.projectJoined(SUGGESTION_CONTACT)}
         FROM media_community_suggestions s
         JOIN users u ON u.id = s.requested_by
        WHERE s.status = $1
        ORDER BY s.created_at ASC
        LIMIT 100`, [status]
    );
    return res.json({ suggestions: rows.map(row => {
      const safe = userContactRead.hydrateJoined(row, SUGGESTION_CONTACT);
      return userContactRead.encrypted ? { ...safe, requester_name: safe.requester_name || safe.requester_email } : safe;
    }) });
  } catch (err) {
    logger.error('mediaAdmin.listCommunitySuggestions error', { message: err.message });
    return sendMediaError(res, err, 'Failed to load Space suggestions');
  }
}

function communitySlugPart(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
}

async function reviewCommunitySuggestion(req, res) {
  const decision = req.body?.status;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2000) : '';
  if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'Choose approved or rejected.', code: 'media_space_review_invalid' });
  if (note.length < 3) return res.status(400).json({ error: 'Add a review note.', code: 'media_space_review_note_required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM media_community_suggestions WHERE id = $1 FOR UPDATE`, [req.params.id]
    );
    if (!rows[0]) {
      const error = Object.assign(new Error('Space suggestion not found.'), { status: 404, code: 'media_space_suggestion_not_found', isOperational: true });
      throw error;
    }
    const suggestion = rows[0];
    if (suggestion.status !== 'pending') {
      const error = Object.assign(new Error('This Space suggestion has already been reviewed.'), { status: 409, code: 'media_space_suggestion_already_reviewed', isOperational: true });
      throw error;
    }
    let community = null;
    if (decision === 'approved') {
      const base = [communitySlugPart(suggestion.title), communitySlugPart(suggestion.geo_scope)].filter(Boolean).join('-') || 'space';
      let slug = base;
      const conflict = await client.query('SELECT 1 FROM media_communities WHERE slug = $1 LIMIT 1', [slug]);
      if (conflict.rows[0]) slug = `${base}-${suggestion.id.slice(0, 8)}`;
      const inserted = await client.query(
        `INSERT INTO media_communities (slug, title, geo_scope, category, description, created_by, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'active')
         RETURNING *`,
        [slug, suggestion.title, suggestion.geo_scope, suggestion.category, suggestion.description, suggestion.requested_by]
      );
      community = inserted.rows[0];
    }
    const { rows: updatedRows } = await client.query(
      `UPDATE media_community_suggestions
          SET status = $2, reviewed_by = $3, review_note = $4,
              approved_community_id = $5, reviewed_at = NOW(), updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [suggestion.id, decision, req.user.id, note, community?.id || null]
    );
    await auditService.logAdminAction({
      adminId: req.user.id,
      action: `media_community_suggestion_${decision}`,
      targetType: 'media_community_suggestion',
      targetId: suggestion.id,
      description: note,
      before: suggestion,
      after: { suggestion: updatedRows[0], community },
      req,
      client,
      throwOnError: true,
    });
    await client.query('COMMIT');
    return res.json({ suggestion: updatedRows[0], community });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('mediaAdmin.reviewCommunitySuggestion error', { message: err.message });
    return sendMediaError(res, err, 'Failed to review Space suggestion');
  } finally {
    client.release();
  }
}

module.exports = {
  listFlags,
  getFlagEvidence,
  listPendingPosts,
  reviewFlag,
  restorePost,
  recordCounterNotice,
  listCounterNotices,
  approvePost,
  takedownByPublicUrl,
  listCommunitySuggestions,
  reviewCommunitySuggestion,
  listCreatorDisputes,
  reviewCreatorDispute,
  resolveCreatorDispute,
};
