'use strict';
const cron = require('node-cron');
const crypto = require('crypto');
const db = require('../db');
const logger = require('../utils/logger');
const {getDndSchedule,decideOutboxDelivery}=require('../services/msgNotifyService');
const { getGuestViewerPrefs } = require('../services/guestInquiryPrefs');
const { withFencedJobLock } = require('./jobLockingService');
const JOB_NAME = 'guest-inquiry-email-reminders';
const MAX_ATTEMPTS = 8;

async function claim(dbClient, limit = 100) {
  const lease = crypto.randomUUID();
  const { rows } = await dbClient.query(
    `WITH candidates AS MATERIALIZED (
       SELECT r.id,r.user_id,r.session_id,r.digest_batch_id,r.created_at
       FROM guest_inquiry_email_reminders r
       WHERE ((r.status IN ('pending','batch_pending') AND r.next_attempt_at <= NOW())
          OR (r.status IN ('sending','batch_sending') AND r.locked_at < NOW() - INTERVAL '15 minutes'))
         AND NOT EXISTS (
           SELECT 1 FROM guest_inquiry_email_reminders other
           WHERE other.user_id=r.user_id AND other.session_id=r.session_id
             AND other.status IN ('pending','sending','batch_pending','batch_sending')
             AND (
               (r.digest_batch_id IS NULL AND other.digest_batch_id IS NOT NULL)
               OR (r.digest_batch_id IS NULL AND other.status='sending' AND other.locked_at >= NOW()-INTERVAL '15 minutes')
               OR (other.digest_batch_id IS NOT DISTINCT FROM r.digest_batch_id
                 AND (other.created_at,other.id)<(r.created_at,r.id)
                 AND (r.digest_batch_id IS NOT NULL OR other.next_attempt_at<=NOW()))
             )
         )
         AND (r.digest_batch_id IS NOT NULL OR NOT EXISTS (
           SELECT 1 FROM guest_inquiry_email_reminders delivered
           WHERE delivered.user_id=r.user_id AND delivered.session_id=r.session_id
             AND delivered.status IN ('sent','queued') AND delivered.next_attempt_at>NOW()-INTERVAL '1 hour'
         ))
       ORDER BY r.next_attempt_at,r.id LIMIT $1 FOR UPDATE OF r SKIP LOCKED
     ), batches AS MATERIALIZED (
       SELECT user_id,session_id,digest_batch_id AS previous_id,COALESCE(digest_batch_id,gen_random_uuid()) AS batch_id,created_at + INTERVAL '1 hour' AS window_end
       FROM candidates
     )
     UPDATE guest_inquiry_email_reminders r
        SET status='batch_sending',attempts=r.attempts+1,locked_at=NOW(),lease_token=$2,digest_batch_id=b.batch_id,
            next_attempt_at=CASE WHEN b.previous_id IS NULL THEN LEAST(r.next_attempt_at,NOW()) ELSE r.next_attempt_at END
       FROM batches b WHERE r.user_id=b.user_id AND r.session_id=b.session_id
         AND r.digest_batch_id IS NOT DISTINCT FROM b.previous_id
         AND ((b.previous_id IS NULL AND r.status='pending' AND r.created_at<=b.window_end)
           OR (r.status IN ('pending','batch_pending') AND r.next_attempt_at<=NOW()
               AND (b.previous_id IS NOT NULL OR r.created_at<=b.window_end))
           OR (r.status IN ('sending','batch_sending') AND r.locked_at<NOW()-INTERVAL '15 minutes'
               AND (b.previous_id IS NOT NULL OR r.created_at<=b.window_end)))
     RETURNING r.*`, [Math.max(1, Math.min(100, Number(limit) || 100)), lease]
  );
  return rows;
}

async function canDeliver(dbClient, row) {
  const prefs = await getGuestViewerPrefs(dbClient, row.user_id, row.session_id);
  if (!prefs || prefs.muted || !prefs.email_digest || prefs.level === 'none' ||
      (prefs.level === 'mentions' && !row.mentioned)) return false;
  // One verified/legacy event may have no message id; use the cursor's
  // read time then. A real message ID must still belong to this inquiry
  // and be a guest message. No stored or decrypted chat content is mailed.
  const { rows } = await dbClient.query(
    `SELECT g.business_id FROM guest_inquiry_email_reminders r
     JOIN guest_profile_chat_inbound g ON g.id = r.session_id AND g.claimed_user_id IS NULL
     JOIN users u ON u.id=r.user_id AND u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE
     LEFT JOIN guest_profile_chat_read_cursors c ON c.session_id = r.session_id AND c.reader_id = r.user_id
     WHERE r.id = $1 AND r.lease_token = $2 AND r.status = 'batch_sending'
       AND r.user_id = $3 AND r.session_id = $4
       AND r.next_attempt_at <= NOW()
       AND ((r.message_id IS NULL AND (c.last_read_at IS NULL OR c.last_read_at < r.created_at))
         OR (r.message_id IS NOT NULL AND r.message_id > COALESCE(c.last_read_message_id,0)
           AND EXISTS (SELECT 1 FROM guest_profile_chat_messages m WHERE m.id = r.message_id AND m.session_id = r.session_id AND m.sender_type = 'guest')))`,
    [row.id, row.lease_token, row.user_id, row.session_id]
  );
  return rows[0] || false;
}

async function finish(dbClient, row, status, deferUntil = null) {
  await dbClient.query(
    `UPDATE guest_inquiry_email_reminders
        SET status = $3, locked_at = NULL, lease_token = NULL,
          attempts = attempts - CASE WHEN $4::timestamptz IS NOT NULL THEN 1 ELSE 0 END,
          next_attempt_at = CASE WHEN $3 = 'batch_pending' THEN COALESCE($4::timestamptz,NOW() + INTERVAL '5 minutes')
                               WHEN $3 IN ('sent','queued') THEN NOW() ELSE next_attempt_at END
      WHERE id = $1 AND lease_token = $2 AND status = 'batch_sending'`,
    [row.id, row.lease_token, status,deferUntil]
  );
}

async function processGuestInquiryEmailReminders({ dbClient = db, send = null, fence = null, limit = 100 } = {}) {
  const deliver = send || require('../services/notificationService').sendNotification;
  fence?.assertActive();
  const rows = await claim(dbClient, limit);
  const groups=new Map();
  for(const row of rows){
    const identity=JSON.stringify([row.user_id,row.session_id,row.digest_batch_id]);
    const group=groups.get(identity)||[];
    group.push(row);groups.set(identity,group);
  }
  for (const group of groups.values()) {
    const batchId=group[0].digest_batch_id;
    let remaining=group;
    try {
      fence?.assertActive();
      const eligible=[];
      let current;
      for (const row of group) {
        const access=await canDeliver(dbClient,row);
        if (!access) await finish(dbClient,row,'suppressed');
        else {eligible.push(row);current=access;}
      }
      remaining=eligible;
      if(!eligible.length) continue;
      // The anchor may have been read, muted or otherwise lost eligibility.
      // Do not send a digest for a solely younger unread event before its
      // own hour elapses. No provider attempt has occurred for this batch.
      const earliestUnreadDue=Math.min(...eligible.map(row=>new Date(row.created_at).getTime()+3600000));
      if(earliestUnreadDue>Date.now()){
        for(const row of eligible) await finish(dbClient,row,'batch_pending',new Date(earliestUnreadDue));
        continue;
      }
      const dnd=decideOutboxDelivery({dndSchedule:await getDndSchedule(dbClient,eligible[0].user_id)});
      if(dnd.action==='defer'){
        for(const row of eligible) await finish(dbClient,row,'batch_pending',dnd.deferUntil);
        continue;
      }
      // Recheck at the final delivery boundary after DND lookup. A read,
      // claim, mute or access revocation while preparing the group wins.
      const ready=[];
      for(const row of eligible){
        const access=await canDeliver(dbClient,row);
        if(access){ready.push(row);current=access;}
        else await finish(dbClient,row,'suppressed');
      }
      remaining=ready;
      if(!ready.length)continue;
      const currentDue=Math.min(...ready.map(row=>new Date(row.created_at).getTime()+3600000));
      if(currentDue>Date.now()){
        for(const row of ready) await finish(dbClient,row,'batch_pending',new Date(currentDue));
        continue;
      }
      fence?.assertActive();
      // One provider identity for the entire immutable retry batch. No
      // counts or private text: if eligibility changes before retry the
      // exact generic provider payload remains the same.
      const recipient=ready[0];
      const result = await deliver({
        userId: recipient.user_id, type: 'new_message',
        title: 'Unread guest messages', body: 'Open Messages to review your unread guest inquiry.',
        data: { guestSessionId: recipient.session_id },
        action_url: current.business_id
          ? `/business/${current.business_id}/workspace/messages` : '/helper/messages',
        idempotencyKey: `guest-inquiry-email-digest:${recipient.user_id}:${recipient.session_id}:${batchId}`,
        inAppChannel: false, pushChannel: false, emailChannel: true,
      });
      if (result?.reason === 'user_not_found') {
        for (const row of ready) await finish(dbClient,row,'suppressed');
      } else if (result?.success !== true || !result.delivered) {
        throw new Error('Guest reminder delivery not confirmed');
      } else {
        // success is an accepted call, not necessarily a provider receipt.
        const status=result.delivered.email===true?'sent':result.delivered.emailQueued===true?'queued':'suppressed';
        for (const row of ready) await finish(dbClient,row,status);
      }
    } catch (err) {
      for(const row of remaining){
        const status = row.attempts >= MAX_ATTEMPTS ? 'failed' : 'batch_pending';
        await finish(dbClient, row, status);
      }
      logger.warn('Guest inquiry email digest delivery failed', { batchId,error:err.message });
    }
  }
  await dbClient.query(`DELETE FROM guest_inquiry_email_reminders
     WHERE status IN ('sent','queued','suppressed','failed') AND created_at < NOW() - INTERVAL '30 days'`);
  return rows.length;
}

function startGuestInquiryEmailRemindersJob() {
  cron.schedule('*/5 * * * *', () => {
    withFencedJobLock(JOB_NAME, async fence => {
      fence.assertActive();
      await processGuestInquiryEmailReminders({ dbClient:fence.db,fence });
    }, 120, { throwOnLockError: true }).catch(err =>
      logger.error('Guest inquiry email reminder worker failed', { error: err.message }));
  });
}
module.exports = { startGuestInquiryEmailRemindersJob, processGuestInquiryEmailReminders };
