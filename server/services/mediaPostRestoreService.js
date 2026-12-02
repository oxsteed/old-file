'use strict';

const AppError = require('../utils/appError');
const auditService = require('./auditService');
const mediaSafety = require('./mediaSafetyPolicy');
const { verifiedActorSql } = require('./mediaPublisherPolicy');

/**
 * Dec 2 audit batch (B12, P2-14): restoring a removed Media post needs two
 * distinct admins. The first admin's restore request queues a
 * `media_post_restore` oversight action (see
 * oxsteedCreditPendingActionService); a second, distinct admin decides it
 * in the approvals queue, and this executor applies the decision inside
 * the checker's transaction. The admin who removed the post cannot approve
 * its restore either — the remover, the requester, and the checker must
 * not collapse into one person. A DMCA restore additionally requires the
 * counter-notice reference to match a counter-notice recorded for the
 * post in media_counter_notices; any unrecorded reference fails closed.
 *
 * Runs inside the checker's decision transaction on the provided client;
 * never opens or commits its own transaction. Re-checks the post and the
 * safety gates under lock, so a post decided or changed since queue time
 * fails closed instead of applying stale.
 */
async function executePostRestore({ client, payload, actorUserId, requestIp }) {
  const postId = payload?.postId || payload?.post_id;
  if (!postId) throw new AppError('A post id is required.', 400, 'media_restore_post_required');
  if (payload?.requesterUserId && String(payload.requesterUserId) === String(actorUserId)) {
    throw new AppError('The requesting administrator cannot approve their own restore.', 403, 'media_restore_self_approval');
  }
  if (payload?.removedBy && String(payload.removedBy) === String(actorUserId)) {
    throw new AppError('The administrator who removed this post cannot approve its restore.', 403, 'media_restore_remover_approval');
  }
  const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
  if (reason.length < 3) throw new AppError('A moderation restore reason is required', 400, 'media_restore_reason_required');

  const { rows } = await client.query(
    `SELECT p.*, a.actor_type, ${verifiedActorSql('a')} AS current_actor_verified
       FROM media_posts p JOIN media_actors a ON a.id = p.actor_id
      WHERE p.id = $1 AND p.deleted_at IS NULL FOR UPDATE OF p`,
    [postId]
  );
  const post = rows[0];
  if (!post) throw new AppError('Post not found', 404, 'media_post_not_found');
  if (String(post.moderation_updated_by || '') === String(actorUserId)) {
    throw new AppError('The administrator who removed this post cannot approve its restore.', 403, 'media_restore_remover_approval');
  }
  if (['safety_blocked'].includes(post.moderation_state)
      || post.csam_status === 'flagged' || post.processing_status === 'blocked') {
    throw new AppError('This post is protected by a safety block and cannot be restored.', 409, 'media_restore_safety_blocked');
  }
  if (post.visibility !== 'removed') {
    throw new AppError('This post is not in a removed state.', 409, 'media_restore_not_removed');
  }
  const counterNoticeRef = typeof payload?.counterNoticeRef === 'string' ? payload.counterNoticeRef.trim() : '';
  if (post.moderation_state === 'dmca_removed') {
    if (counterNoticeRef.length < 10) {
      throw new AppError('A DMCA counter-notice reference is required to restore a DMCA takedown.', 400, 'media_restore_dmca_ref_required');
    }
    const { rows: notices } = await client.query(
      `SELECT id FROM media_counter_notices WHERE post_id = $1 AND reference = $2 LIMIT 1`,
      [postId, counterNoticeRef]
    );
    if (!notices[0]) {
      throw new AppError('The counter-notice reference does not match a recorded counter-notice for this post.', 400, 'media_restore_dmca_ref_unknown');
    }
  }
  const { rows: assets } = await client.query(
    `SELECT * FROM media_post_assets WHERE post_id = $1 FOR UPDATE`,
    [postId]
  );
  if (post.current_actor_verified !== true || post.processing_status !== 'ready'
      || !mediaSafety.postVerdictAllowed(post.csam_status)
      || assets.some((asset) => !mediaSafety.assetReady(asset))) {
    throw new AppError('Current verification and safety checks must pass before restore.', 409, 'media_restore_safety_pending');
  }

  await client.query(
    `UPDATE media_posts
        SET visibility = 'public', moderation_state = 'clear', moderation_reason = $2,
            moderation_updated_by = $3, moderation_updated_at = NOW(),
            admin_override_by = $3, admin_override_at = NOW(), admin_override_reason = $2
      WHERE id = $1`,
    [postId, reason, actorUserId]
  );
  // ADM-028: a DMCA restore must also lift the DMCA revocation markers, not
  // just the admin_removed ones, or the post stays dark after restore.
  await client.query(
    `UPDATE media_post_assets
        SET delivery_revoked_at = NULL, delivery_revoke_reason = NULL
      WHERE post_id = $1 AND delivery_revoke_reason IN ('admin_removed', 'dmca_removed')`,
    [postId]
  );
  await client.query(
    `UPDATE media_asset_cleanup_jobs SET status = 'done', updated_at = NOW()
      WHERE post_id = $1 AND status IN ('pending','failed') AND reason IN ('admin_removed', 'dmca_removed')`,
    [postId]
  );
  await auditService.logAdminAction({
    adminId: actorUserId,
    action: 'media_post_restored',
    targetType: 'media_post',
    targetId: postId,
    description: post.moderation_state === 'dmca_removed'
      ? 'Administrator restored a DMCA-taken-down Media post against a recorded counter-notice reference.'
      : 'Administrator restored a Media post after current safety checks.',
    before: { visibility: post.visibility, moderation_state: post.moderation_state },
    after: {
      visibility: 'public', moderation_state: 'clear', reason,
      ...(post.moderation_state === 'dmca_removed' ? { counter_notice_ref: counterNoticeRef } : {}),
    },
    req: requestIp ? { ip: requestIp, headers: {} } : null,
    client,
    throwOnError: true,
  });
  return { postId, restored: true, moderation_state: 'clear' };
}

function registerOversightActions(register) {
  register('media_post_restore', executePostRestore);
}

module.exports = { executePostRestore, registerOversightActions };
