'use strict';
const transcriptEncryption = require('../security/supportTranscriptContentEncryption');
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

// Slice F (message-page items 51-60): trust, safety and moderation.
// All routes are authenticated (the public signed-transcript resolver is
// the only exception, and its HMAC token is the credential). Money paths
// are untouched; nothing here moves funds.

const crypto = require('crypto');
const pool = require('../db');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const { logUserAction } = require('../services/auditService');
const { isDiditVerificationFresh } = require('../utils/diditGate');
const { redactTranscriptLine } = require('../utils/msgTrustRedact');
const { conversationParticipantSql } = require('../services/chatThreadAccess');
const { getActiveConversationBlock } = require('../services/conversationSendPolicy');

const ID_PATTERN = /^(?:[1-9][0-9]*|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const BLOCK_REASONS = ['spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other'];
const BLOCK_DURATIONS = ['job_end', 'days_7', 'days_30', 'permanent'];
const REPORT_REASONS = ['spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other'];
const JOB_END_STATUSES = ['completed', 'cancelled', 'closed'];
const PAUSE_MS = 24 * 60 * 60 * 1000;
const TRANSCRIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TRANSCRIPT_MAX_MESSAGES = 200;

// content_reports has no 'scam' reason (D-1506); mirror scam reports as fraud.
const CONTENT_REPORT_REASON_MAP = { scam: 'fraud' };

function signingSecret() {
  return String(process.env.SIGNED_URL_SECRET || '').trim();
}

function signTranscriptToken(id, expSeconds) {
  const secret = signingSecret();
  if (!secret) throw new Error('SIGNED_URL_SECRET is not configured');
  const sig = crypto.createHmac('sha256', secret).update(`${id}:${expSeconds}`).digest('hex');
  return `${id}.${expSeconds}.${sig}`;
}

function verifyTranscriptToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [id, expText, sig] = parts;
  if (!ID_PATTERN.test(id) || !/^\d+$/.test(expText) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const expSeconds = Number(expText);
  if (!Number.isFinite(expSeconds) || expSeconds * 1000 <= Date.now()) return null;
  const secret = signingSecret();
  if (!secret) return null;
  const expected = crypto.createHmac('sha256', secret).update(`${id}:${expSeconds}`).digest('hex');
  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return { id, expSeconds };
}

// D-2486: canonical conversation access (membership expiry + message
// permission scope). Crew/site-contact admission (messageController) is
// out of scope for trust actions, which are participant-only by design.
const PARTICIPANT_SELECT = `
  SELECT c.id, c.customer_id, c.helper_id, c.business_id, c.job_id, c.status
  FROM conversations c
  WHERE c.id = $1 AND ${conversationParticipantSql('$2')}`;

async function findConversation(db, conversationId, userId) {
  const result = await db.query(PARTICIPANT_SELECT, [conversationId, userId]);
  return result?.rows?.[0] || null;
}

function otherParticipantId(conv, userId) {
  return String(userId) === String(conv.customer_id) ? conv.helper_id : conv.customer_id;
}

async function getActivePause(db, conversationId) {
  try {
    const result = await db.query(
      `SELECT id, paused_by, paused_at, expires_at
       FROM msg_conversation_pauses
       WHERE conversation_id = $1 AND resumed_at IS NULL AND expires_at > NOW()
       ORDER BY paused_at DESC LIMIT 1`,
      [conversationId]
    );
    return result?.rows?.[0] || null;
  } catch (err) {
    // A moderation-table outage must never block messaging outright
    // (D-1508); the pause simply does not apply until the table is back.
    logger.warn('msg_conversation_pauses lookup failed', { error: err.message });
    return null;
  }
}

async function isConversationLeaver(db, conversationId, userId) {
  try {
    const result = await db.query(
      'SELECT 1 FROM msg_conversation_leaves WHERE conversation_id = $1 AND user_id = $2 LIMIT 1',
      [conversationId, userId]
    );
    return (result?.rows?.length || 0) > 0;
  } catch (err) {
    logger.warn('msg_conversation_leaves lookup failed', { error: err.message });
    return false;
  }
}

async function insertSystemMessage(conversationId, senderId, content, client = null) {
  // Staged callers own the trigger transaction and savepoint. No socket
  // is emitted until the domain action and authenticated copy commit.
  if (client) {
    await writeSystemMessage(client, true, conversationId, senderId, content);
    return;
  }
  try {
    await writeSystemMessage(pool, false, conversationId, senderId, content);
    try {
      socketService.broadcastToConversation(conversationId, 'messages:new', {
        conversationId,
        message: { content, message_type: 'system', sender_id: senderId },
      });
    } catch { /* broadcast is best-effort */ }
  } catch (err) {
    logger.warn('Trust system message insert failed', { error: err.message });
  }
}

async function writeSystemMessage(db, transactional, conversationId, senderId, content) {
  return primaryMessageEncryption.insertMessage(db, 'systemNoReturn', transactional,
      [conversationId, senderId, content]
    );
}

const TRUST_CONTENT = Object.freeze({
  pause: 'This conversation was paused for 24 hours while a dispute is resolved. Sending is frozen until the pause ends.',
  resume: 'This conversation was resumed. Sending is open again.',
  leave: 'A team member left this conversation.',
});
const sameId = (a, b) => a != null && b != null && String(a) === String(b);

// Trust operations have participant-only view scope, not general composer
// reply authority: a view-only member may leave for safety. Pin exact current
// actor/parties and parent before reading canonical membership and mutating.
async function stagedTrustAction(req, res, action) {
  const actor = req.user.id, conversationId = req.params.conversationId;
  const deny = {status:403,body:{error:'Access denied'}};
  if (req.impersonatedBy) return res.status(403).json(deny.body);
  const result = await require('../utils/transaction').withTransaction(pool, async client => {
    const {rows:[conv]} = await client.query(
      'SELECT id,customer_id,helper_id,business_id,status,archived_at FROM conversations WHERE id=$1 FOR UPDATE',[conversationId]);
    if (!conv || conv.archived_at || conv.status !== 'active') return deny;
    const parties = [...new Set([actor,conv.customer_id,conv.helper_id].filter(Boolean))].sort();
    if (!conv.customer_id || !conv.helper_id) return deny;
    const {rows:retained} = await client.query(
      'SELECT id FROM users WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE ORDER BY id FOR SHARE NOWAIT',[parties]);
    if (retained.length !== parties.length) return deny;
    if (conv.business_id != null) {
      const {rows:[business]} = await client.query(
        'SELECT id,user_id FROM businesses WHERE id=$1 AND is_active=TRUE FOR SHARE NOWAIT',[conv.business_id]);
      if (!business) return deny;
      if (!sameId(actor,conv.customer_id) && !sameId(actor,business.user_id)) {
        const {rows:[member]} = await client.query(
          `SELECT id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
             AND (expires_at IS NULL OR expires_at>clock_timestamp())
             AND (access_valid_until IS NULL OR access_valid_until>clock_timestamp()) FOR SHARE NOWAIT`,[conv.business_id,actor]);
        if (!member || !await require('../services/businessMemberScope').canAccessBusinessThread(actor,conv.business_id,{
          assignedHelperId:conv.helper_id,action:'view',client,fresh:true,
        })) return deny;
      }
    }
    if (!await findConversation(client,conversationId,actor)) return deny;
    const {rows:leaves} = await client.query(
      'SELECT id FROM msg_conversation_leaves WHERE conversation_id=$1 AND user_id=$2',[conversationId,actor]);
    if (leaves.length) return action==='leave'
      ? {status:200,body:{success:true,left:true,already:true}} : deny;
    let event, body, status=200;
    if (action==='leave') {
      if (!conv.business_id) return {status:400,body:{error:'Only team conversations can be left',code:'not_a_team_conversation'}};
      ({rows:[event]}=await client.query(
        `INSERT INTO msg_conversation_leaves(conversation_id,user_id) VALUES($1,$2)
          ON CONFLICT(conversation_id,user_id) DO NOTHING RETURNING id,conversation_id,user_id`,[conversationId,actor]));
      if (!event) return {status:200,body:{success:true,left:true,already:true}};
      if (!sameId(event.user_id,actor)) throw Error('Trust leave evidence mismatch');
      body={success:true,left:true,already:false};
    } else {
      const {rows:active} = await client.query(
        `SELECT id,expires_at FROM msg_conversation_pauses WHERE conversation_id=$1
          AND resumed_at IS NULL AND expires_at>clock_timestamp() ORDER BY id FOR UPDATE`,[conversationId]);
      if (active.length>1) return {status:409,body:{error:'Conversation pause state is ambiguous',code:'pause_state_ambiguous'}};
      if (action==='pause') {
        if (active.length) return {status:409,body:{error:'Conversation is already paused',code:'already_paused',pausedUntil:active[0].expires_at}};
        ({rows:[event]}=await client.query(
          `INSERT INTO msg_conversation_pauses(conversation_id,paused_by,expires_at)
            VALUES($1,$2,clock_timestamp()+interval '24 hours') RETURNING id,conversation_id,paused_by,expires_at`,[conversationId,actor]));
        if (!event || !sameId(event.paused_by,actor) || !event.expires_at) throw Error('Trust pause evidence mismatch');
        body={success:true,paused:true,pausedUntil:event.expires_at};status=201;
      } else {
        if (!active.length) return {status:409,body:{error:'No active pause to resume',code:'no_active_pause'}};
        ({rows:[event]}=await client.query(
          `UPDATE msg_conversation_pauses SET resumed_at=clock_timestamp(),resumed_by=$2
             WHERE id=$3 AND conversation_id=$1 AND resumed_at IS NULL AND expires_at>clock_timestamp()
             RETURNING id,conversation_id,resumed_by,resumed_at`,[conversationId,actor,active[0].id]));
        if (!event || !sameId(event.id,active[0].id) || !sameId(event.resumed_by,actor) || !event.resumed_at) throw Error('Trust resume evidence mismatch');
        body={success:true,paused:false};
      }
    }
    if (!event.id || !sameId(event.conversation_id,conversationId)) throw Error('Trust trigger evidence mismatch');
    // The trust action itself must remain successful even if its advisory
    // message cannot be delivered. Use a savepoint so no partial body
    // survives and never manufacture another event after a retry.
    await client.query('SAVEPOINT trust_system_message');
    let broadcast=false;
    try {
      await insertSystemMessage(conversationId,actor,TRUST_CONTENT[action],client);
      await client.query('RELEASE SAVEPOINT trust_system_message');
      broadcast=true;
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT trust_system_message');
      await client.query('RELEASE SAVEPOINT trust_system_message');
      logger.warn('Trust staged system message unavailable');
    }
    return {status,body,broadcast};
  },'staged_trust_action');
  if (result.broadcast) {
    try { socketService.broadcastToConversation(conversationId,'messages:new',{
      conversationId,message:{content:TRUST_CONTENT[action],message_type:'system',sender_id:actor},
    }); } catch { /* notification remains best-effort */ }
  }
  return res.status(result.status).json(result.body);
}

// ── Middleware: freeze sends while a pause is active (item 59) ──────────────
async function rejectPausedConversation(req, res, next) {
  const pause = await getActivePause(pool, req.params.conversationId);
  if (!pause) return next();
  return res.status(409).json({
    error: 'Conversation is paused',
    code: 'conversation_paused',
    pausedUntil: pause.expires_at,
  });
}

// ── Middleware: a leaver loses read/send/edit/delete access (item 56) ───────
async function rejectConversationLeaver(req, res, next) {
  if (!req.user?.id) return next();
  if (await isConversationLeaver(pool, req.params.conversationId, req.user.id)) {
    return res.status(403).json({ error: 'You left this conversation', code: 'left_conversation' });
  }
  return next();
}

// ── GET /conversations/:conversationId/trust ────────────────────────────────
async function getTrustStatus(req, res) {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });

    const otherId = otherParticipantId(conv, userId);
    let otherVerified = false;
    try {
      const other = await pool.query(
        'SELECT didit_status, didit_verified_at FROM users WHERE id = $1',
        [otherId]
      );
      const row = other?.rows?.[0];
      otherVerified = Boolean(row)
        && row.didit_status === 'verified'
        && isDiditVerificationFresh(row.didit_verified_at);
    } catch (err) {
      logger.warn('Trust counterpart verification lookup failed', { error: err.message });
    }

    let block = null;
    try {
      block = await getActiveConversationBlock(pool, conversationId, userId);
    } catch (err) {
      logger.warn('Trust block lookup failed', { error: err.message });
    }

    const pause = await getActivePause(pool, conversationId);
    const left = await isConversationLeaver(pool, conversationId, userId);

    let muteWords = { words: [], enabled: false };
    try {
      const mw = await pool.query(
        'SELECT words, enabled FROM msg_mute_words WHERE user_id = $1 AND conversation_id = $2',
        [userId, conversationId]
      );
      if (mw?.rows?.[0]) {
        muteWords = { words: mw.rows[0].words || [], enabled: Boolean(mw.rows[0].enabled) };
      }
    } catch (err) {
      logger.warn('Trust mute-words lookup failed', { error: err.message });
    }

    return res.json({
      conversationId,
      otherUserId: otherId,
      otherVerified,
      isTeamConversation: Boolean(conv.business_id),
      jobId: conv.job_id || null,
      block,
      pause: pause ? { pausedBy: pause.paused_by, pausedAt: pause.paused_at, expiresAt: pause.expires_at } : null,
      left,
      muteWords,
    });
  } catch (err) {
    logger.error('Trust status error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load trust status' });
  }
}

// ── POST /conversations/:conversationId/block (item 51) ─────────────────────
async function blockConversation(req, res) {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const { reason, duration } = req.body || {};
    if (!BLOCK_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Invalid block reason', validReasons: BLOCK_REASONS });
    }
    if (!BLOCK_DURATIONS.includes(duration)) {
      return res.status(400).json({ error: 'Invalid block duration', validDurations: BLOCK_DURATIONS });
    }
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    const otherId = otherParticipantId(conv, userId);
    if (!otherId) return res.status(400).json({ error: 'No counterpart to block' });
    if (duration === 'job_end' && !conv.job_id) {
      return res.status(400).json({ error: 'Block until job ends needs a linked job', code: 'block_job_end_needs_job' });
    }

    let expiresAt = null;
    if (duration === 'days_7') expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    if (duration === 'days_30') expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    // Atomic refresh of the directed pair and its timed evidence. The row
    // timestamp is a generation fence against stale expiry cleanup.
    await pool.query(
      `WITH blocked AS (
         INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)
         ON CONFLICT (blocker_id, blocked_id) DO UPDATE SET created_at = NOW()
         RETURNING blocker_id, blocked_id
       )
       INSERT INTO msg_conversation_blocks (blocker_id, blocked_id, conversation_id, reason, duration, expires_at)
       SELECT blocker_id, blocked_id, $3, $4, $5, $6 FROM blocked`,
      [userId, otherId, conversationId, reason, duration, expiresAt]
    );
    try {
      await logUserAction({
        adminId: userId,
        targetUserId: otherId,
        actionType: 'user_blocked',
        ipAddress: req?.ip || null,
        impersonatedBy: req?.impersonatedBy || null,
      });
    } catch { /* audit is best-effort */ }
    return res.status(201).json({
      success: true, blocked: true, reason, duration, expiresAt,
    });
  } catch (err) {
    logger.error('Trust block error', { error: err.message });
    return res.status(500).json({ error: 'Failed to block user' });
  }
}

// ── DELETE /conversations/:conversationId/block ─────────────────────────────
async function unblockConversation(req, res) {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    const otherId = otherParticipantId(conv, userId);
    // Unblocking already removes the global directed pair. Close its open
    // metadata across threads atomically so it cannot revive on re-block.
    await pool.query(
      `WITH removed AS (
         DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2
       )
       UPDATE msg_conversation_blocks SET ended_at = NOW(), ended_by = $1
       WHERE blocker_id = $1 AND blocked_id = $2 AND ended_at IS NULL`,
      [userId, otherId]
    );
    try {
      await logUserAction({
        adminId: userId,
        targetUserId: otherId,
        actionType: 'user_unblocked',
        ipAddress: req?.ip || null,
        impersonatedBy: req?.impersonatedBy || null,
      });
    } catch { /* audit is best-effort */ }
    return res.json({ success: true, blocked: false });
  } catch (err) {
    logger.error('Trust unblock error', { error: err.message });
    return res.status(500).json({ error: 'Failed to unblock user' });
  }
}

// ── POST /conversations/:conversationId/messages/:messageId/report (item 52)
async function reportMessage(req, res) {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;
    const { reason, description } = req.body || {};
    if (!REPORT_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Invalid report reason', validReasons: REPORT_REASONS });
    }
    if (description != null && String(description).length > 2000) {
      return res.status(400).json({ error: 'Description is too long' });
    }
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    const msg = await pool.query(
      'SELECT id, sender_id FROM messages WHERE id = $1 AND conversation_id = $2 AND deleted_at IS NULL',
      [messageId, conversationId]
    );
    const row = msg?.rows?.[0];
    if (!row) return res.status(404).json({ error: 'Message not found' });
    if (String(row.sender_id) === String(userId)) {
      return res.status(400).json({ error: 'You cannot report your own message' });
    }
    const inserted = await pool.query(
      `INSERT INTO msg_message_reports
         (reporter_id, message_id, conversation_id, reported_user_id, reason, description)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [userId, messageId, conversationId, row.sender_id, reason, description || null]
    );
    const reportId = inserted?.rows?.[0]?.id;
    // Mirror into the existing admin review surface (D-1506); a mirror
    // failure is logged and never fails the report itself. The message id
    // is used as both varchar content_id and uuid target_id, so each use
    // is cast explicitly: Postgres cannot deduce one type for a parameter
    // used in two typed contexts.
    try {
      await pool.query(
        `INSERT INTO content_reports
           (reporter_id, reported_user_id, content_type, content_id,
            target_type, target_id, reason, description)
         VALUES ($1, $2, 'message', $3::text, 'message', $3::uuid, $4, $5)`,
        [userId, row.sender_id, messageId, CONTENT_REPORT_REASON_MAP[reason] || reason, description || null]
      );
    } catch (mirrorErr) {
      logger.warn('Message report mirror into content_reports failed', { error: mirrorErr.message });
    }
    return res.status(201).json({ success: true, reportId });
  } catch (err) {
    logger.error('Trust report message error', { error: err.message });
    return res.status(500).json({ error: 'Failed to submit report' });
  }
}

// ── POST /conversations/:conversationId/pause (item 59) ─────────────────────
async function pauseConversation(req, res) {
  try {
    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES) return await stagedTrustAction(req,res,'pause');
    const userId = req.user.id;
    const { conversationId } = req.params;
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    const result=await require('../utils/transaction').withTransaction(pool,async client=>{
      await client.query('SELECT id FROM conversations WHERE id=$1 FOR UPDATE',[conversationId]);
      const existing=await getActivePause(client,conversationId);
      if(existing)return {existing};
      const expiresAt=new Date(Date.now()+PAUSE_MS);
      await client.query('INSERT INTO msg_conversation_pauses (conversation_id,paused_by,expires_at) VALUES ($1,$2,$3)',[conversationId,userId,expiresAt.toISOString()]);
      return {expiresAt};
    },'pause_conversation');
    if(result.existing)return res.status(409).json({error:'Conversation is already paused',code:'already_paused',pausedUntil:result.existing.expires_at});
    const {expiresAt}=result;
    await insertSystemMessage(
      conversationId,
      userId,
      'This conversation was paused for 24 hours while a dispute is resolved. Sending is frozen until the pause ends.'
    );
    return res.status(201).json({ success: true, paused: true, pausedUntil: expiresAt.toISOString() });
  } catch (err) {
    logger.error('Trust pause error', { error: err.message });
    return res.status(500).json({ error: 'Failed to pause conversation' });
  }
}

// ── POST /conversations/:conversationId/resume ──────────────────────────────
async function resumeConversation(req, res) {
  try {
    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES) return await stagedTrustAction(req,res,'resume');
    const userId = req.user.id;
    const { conversationId } = req.params;
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    const result = await pool.query(
      `UPDATE msg_conversation_pauses
       SET resumed_at = NOW(), resumed_by = $2
       WHERE conversation_id = $1 AND resumed_at IS NULL AND expires_at > NOW()
       RETURNING id`,
      [conversationId, userId]
    );
    if (!result?.rows?.length) {
      return res.status(409).json({ error: 'No active pause to resume', code: 'no_active_pause' });
    }
    await insertSystemMessage(conversationId, userId, 'This conversation was resumed. Sending is open again.');
    return res.json({ success: true, paused: false });
  } catch (err) {
    logger.error('Trust resume error', { error: err.message });
    return res.status(500).json({ error: 'Failed to resume conversation' });
  }
}

// ── POST /conversations/:conversationId/leave (item 56) ─────────────────────
async function leaveConversation(req, res) {
  try {
    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES) return await stagedTrustAction(req,res,'leave');
    const userId = req.user.id;
    const { conversationId } = req.params;
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    if (!conv.business_id) {
      return res.status(400).json({ error: 'Only team conversations can be left', code: 'not_a_team_conversation' });
    }
    const inserted = await pool.query(
      `INSERT INTO msg_conversation_leaves (conversation_id, user_id)
       VALUES ($1, $2) ON CONFLICT (conversation_id, user_id) DO NOTHING RETURNING id`,
      [conversationId, userId]
    );
    require('../services/socketService').evictConversationMember(conversationId,userId);
    const already = !inserted?.rows?.length;
    if (!already) {
      await insertSystemMessage(conversationId, userId, 'A team member left this conversation.');
    }
    return res.json({ success: true, left: true, already });
  } catch (err) {
    logger.error('Trust leave error', { error: err.message });
    return res.status(500).json({ error: 'Failed to leave conversation' });
  }
}

// ── GET/PUT /conversations/:conversationId/mute-words (item 55) ─────────────
async function getMuteWords(req, res) {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    const result = await pool.query(
      'SELECT words, enabled FROM msg_mute_words WHERE user_id = $1 AND conversation_id = $2',
      [userId, conversationId]
    );
    const row = result?.rows?.[0];
    return res.json({ words: row?.words || [], enabled: row ? Boolean(row.enabled) : false });
  } catch (err) {
    logger.error('Trust mute-words read error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load mute words' });
  }
}

async function putMuteWords(req, res) {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const { words, enabled } = req.body || {};
    if (!Array.isArray(words) || words.length > 50) {
      return res.status(400).json({ error: 'words must be a list of at most 50 words' });
    }
    const clean = [...new Set(words
      .map((w) => String(w || '').trim().toLowerCase().slice(0, 40))
      .filter(Boolean))];
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    await pool.query(
      `INSERT INTO msg_mute_words (user_id, conversation_id, words, enabled, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, conversation_id)
       DO UPDATE SET words = EXCLUDED.words, enabled = EXCLUDED.enabled, updated_at = NOW()`,
      [userId, conversationId, clean, enabled !== false]
    );
    return res.json({ success: true, words: clean, enabled: enabled !== false });
  } catch (err) {
    logger.error('Trust mute-words write error', { error: err.message });
    return res.status(500).json({ error: 'Failed to save mute words' });
  }
}

// ── POST /conversations/:conversationId/support-transcript (item 60) ────────
async function createSupportTranscript(req, res) {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const conv = await findConversation(pool, conversationId, userId);
    if (!conv) return res.status(403).json({ error: 'Access denied' });
    if (!signingSecret()) {
      return res.status(503).json({ error: 'Transcript sharing is unavailable', code: 'signing_unavailable' });
    }
    const result = await pool.query(
      `SELECT ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}, m.created_at, u.first_name || ' ' || u.last_name AS sender_name
       FROM messages m
       LEFT JOIN users u ON m.sender_id = u.id
       WHERE m.conversation_id = $1 AND m.deleted_at IS NULL
       ORDER BY m.created_at ASC
       LIMIT $2`,
      [conversationId, TRANSCRIPT_MAX_MESSAGES]
    );
    const lines = (result?.rows || []).map((row) => redactTranscriptLine({
      senderName: row.sender_name,
      createdAt: row.created_at,
      content: primaryMessageEncryption.present(row,conversationId).content,
    }));
    const redactedText = lines.join('\n');
    const expiresAt = new Date(Date.now() + TRANSCRIPT_TTL_MS);
    const inserted = await transcriptEncryption.insertTranscript(pool,
      [conversationId, userId, redactedText, lines.length, expiresAt.toISOString()]);
    const id = inserted?.rows?.[0]?.id;
    if (!id) return res.status(500).json({ error: 'Failed to create transcript' });
    const expSeconds = Math.floor(expiresAt.getTime() / 1000);
    const token = signTranscriptToken(id, expSeconds);
    return res.status(201).json({
      success: true,
      url: `/api/messages/trust/support-transcript/${token}`,
      expiresAt: expiresAt.toISOString(),
      messageCount: lines.length,
    });
  } catch (err) {
    logger.error('Trust transcript error', { error: err.message });
    return res.status(500).json({ error: 'Failed to create transcript' });
  }
}

// ── GET /trust/support-transcript/:token (public, token is the credential) ──
async function resolveSupportTranscript(req, res) {
  try {
    const verified = verifyTranscriptToken(req.params.token);
    if (!verified) {
      return res.status(401).json({ error: 'Invalid or expired transcript link', code: 'transcript_link_invalid' });
    }
    const row = await transcriptEncryption.readTranscript(pool,verified);
    if (!row || new Date(row.expires_at) <= new Date()) {
      return res.status(401).json({ error: 'Invalid or expired transcript link', code: 'transcript_link_invalid' });
    }
    return res.json({
      conversationId: row.conversation_id,
      redactedText: row.redacted_text,
      messageCount: row.message_count,
      expiresAt: row.expires_at,
    });
  } catch (err) {
    logger.error('Trust transcript resolve error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load transcript' });
  }
}

// ── GET /trust/admin/moderation-log (item 58, admin reader) ─────────────────
async function listModerationLog(req, res) {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const action = typeof req.query.action === 'string' ? req.query.action.slice(0, 60) : null;
    const conversationId = typeof req.query.conversation_id === 'string' ? req.query.conversation_id : null;
    const params = [];
    const conditions = [];
    if (action) { params.push(action); conditions.push(`ml.action = $${params.length}`); }
    if (conversationId && ID_PATTERN.test(conversationId)) {
      params.push(conversationId);
      conditions.push(`ml.conversation_id = $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT ml.id, ml.actor_id, ml.action, ml.conversation_id, ml.message_id,
              ml.target_user_id, ml.details, ml.created_at,
              u.first_name || ' ' || u.last_name AS actor_name
       FROM msg_moderation_log ml
       LEFT JOIN users u ON u.id = ml.actor_id
       ${where}
       ORDER BY ml.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    return res.json({ entries: result?.rows || [], limit, offset });
  } catch (err) {
    logger.error('Trust moderation log error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load moderation log' });
  }
}

module.exports = {
  rejectPausedConversation,
  rejectConversationLeaver,
  getTrustStatus,
  blockConversation,
  unblockConversation,
  reportMessage,
  pauseConversation,
  resumeConversation,
  leaveConversation,
  getMuteWords,
  putMuteWords,
  createSupportTranscript,
  resolveSupportTranscript,
  listModerationLog,
  // Exported for unit tests.
  getActivePause,
  isConversationLeaver,
  signTranscriptToken,
  verifyTranscriptToken,
  JOB_END_STATUSES,
  PAUSE_MS,
};
