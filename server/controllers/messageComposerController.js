'use strict';
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const scheduledMessageEncryption = require('../security/scheduledMessageContentEncryption');

// Slice C (msg 26/27/28): message templates, scheduled messages, @mention
// members, and live-location updates for the message composer. Every route
// is authenticated (router.use(authenticate) in routes/messages.js) and
// verifies the caller participates in the conversation before reading or
// writing anything in it. Nothing here moves money.

const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { sanitizeMessage, } = require('../utils/messageSanitizer');
const { sanitizeMessageMetadata } = require('../utils/messageMetadata');
const { deliverDueScheduledMessages } = require('../services/scheduledMessageDelivery');
const { conversationParticipantSql } = require('../services/chatThreadAccess');
const { resolveComposerConversationAlias } = require('../services/composerConversationAlias');

const ID_PATTERN = /^(?:[1-9][0-9]*|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const MAX_TEMPLATE_NAME = 120;
const MAX_TEMPLATE_BODY = 4000;
const MAX_TEMPLATE_CATEGORY = 60;
const MAX_SCHEDULE_AHEAD_DAYS = 30;

function isValidId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

function badRequest(message, fields) {
  throw new AppError(message, 400, 'validation_failed', fields || {});
}

/** D-2486: caller must pass canonical conversation access (expiry + scope). */
async function requireConversationParticipant(conversationId, userId, { action = 'view', dbClient = pool, lock = false } = {}) {
  if (lock && dbClient === pool) throw new TypeError('Composer scope lock requires a transaction client');
  const result = await dbClient.query(
    `SELECT c.customer_id, c.helper_id, c.business_id, c.status, c.archived_at
       FROM conversations c
      WHERE c.id = $1 AND ${conversationParticipantSql('$2', { action })}${lock==='update'?' FOR UPDATE OF c':lock==='share'?' FOR SHARE OF c':''}`,
    [conversationId, userId],
  );
  if (result.rows.length > 0) return result.rows[0];
  const alias = await resolveComposerConversationAlias(dbClient,conversationId,userId,{action,lock});
  if (!alias) throw new AppError('Access denied',403,'access_denied');
  return alias;
}
function canonicalScheduleId(conv, requestedId) {
  return conv.is_business ? conv.legacy_conversation_id : requestedId;
}
function assertAliasWritable(conv) {
  if (!conv.is_business) return;
  if (conv.business_status==='archived'||conv.status==='archived'||conv.archived_at)
    throw new AppError('Conversation is archived',409,'conversation_archived');
  if (conv.business_status==='spam'||conv.status==='blocked')
    throw new AppError('Conversation is blocked',409,'conversation_blocked');
}

function normalizeAttachments(value,conversationId) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).map((item) => {
    if (!item || typeof item !== 'object') return null;
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!url) return null;
    const key=typeof item.key==='string'?require('../utils/storage').normalizeStorageKey(item.key):null;
    if(item.key&&(!key||!key.startsWith(`chat-attachments/c-${conversationId}/`)))throw new AppError('Attachment key was not issued for this conversation',400,'attachment_key_not_issued_here');
    return {
      url: url.slice(0, 2048),
      type: typeof item.type === 'string' ? item.type.slice(0, 120) : null,
      filename: typeof item.filename === 'string' ? item.filename.slice(0, 255)
        : typeof item.name === 'string' ? item.name.slice(0, 255) : null,
      key: key?.slice(0,1024)||null,
      size: Number.isFinite(Number(item.size)) && Number(item.size)>0 ? Math.trunc(Number(item.size)) : null,
      caption: typeof item.caption==='string' ? item.caption.trim().slice(0,500)||null : null,
      ...(typeof item.altText==='string' && item.altText.trim() ? {altText:item.altText.trim().slice(0,200)} : {}),
    };
  }).filter(Boolean);
}

// ── Message templates (msg 28) ─────────────────────────────────────

async function listTemplates(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, body, category, use_count, created_at, updated_at
         FROM message_templates
        WHERE user_id = $1
        ORDER BY updated_at DESC`,
      [req.user.id],
    );
    res.json(rows);
  } catch (err) { next(err); }
}

async function createTemplate(req, res, next) {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
    const category = typeof req.body.category === 'string' && req.body.category.trim()
      ? req.body.category.trim().slice(0, MAX_TEMPLATE_CATEGORY) : 'general';
    const fields = {};
    if (!name) fields.name = 'Name is required';
    if (name.length > MAX_TEMPLATE_NAME) fields.name = 'Name is too long';
    if (!body) fields.body = 'Body is required';
    if (body.length > MAX_TEMPLATE_BODY) fields.body = 'Body is too long (max 4000 characters)';
    if (Object.keys(fields).length) badRequest('Validation failed', fields);
    const { rows } = await pool.query(
      `INSERT INTO message_templates (user_id, name, body, category)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user.id, name, body, category],
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
}

async function updateTemplate(req, res, next) {
  try {
    if (!isValidId(req.params.templateId)) badRequest('Invalid template id');
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
    const category = typeof req.body.category === 'string' && req.body.category.trim()
      ? req.body.category.trim().slice(0, MAX_TEMPLATE_CATEGORY) : 'general';
    const fields = {};
    if (!name) fields.name = 'Name is required';
    if (name.length > MAX_TEMPLATE_NAME) fields.name = 'Name is too long';
    if (!body) fields.body = 'Body is required';
    if (body.length > MAX_TEMPLATE_BODY) fields.body = 'Body is too long (max 4000 characters)';
    if (Object.keys(fields).length) badRequest('Validation failed', fields);
    const { rows } = await pool.query(
      `UPDATE message_templates
          SET name = $1, body = $2, category = $3, updated_at = NOW()
        WHERE id = $4 AND user_id = $5 RETURNING *`,
      [name, body, category, req.params.templateId, req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: 'Template not found' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

async function deleteTemplate(req, res, next) {
  try {
    if (!isValidId(req.params.templateId)) badRequest('Invalid template id');
    const { rowCount } = await pool.query(
      'DELETE FROM message_templates WHERE id = $1 AND user_id = $2',
      [req.params.templateId, req.user.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'Template not found' });
    res.json({ success: true });
  } catch (err) { next(err); }
}

async function incrementTemplateUse(req, res, next) {
  try {
    if (!isValidId(req.params.templateId)) badRequest('Invalid template id');
    const { rowCount } = await pool.query(
      `UPDATE message_templates SET use_count = use_count + 1, updated_at = NOW()
        WHERE id = $1 AND user_id = $2`,
      [req.params.templateId, req.user.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'Template not found' });
    res.json({ success: true });
  } catch (err) { next(err); }
}

// ── Scheduled messages (msg 26) ───────────────────────────────────

function parseScheduledFor(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

async function createScheduled(req, res, next) {
  try {
    const { conversationId } = req.params;
    if (!isValidId(conversationId)) badRequest('Invalid conversation id');
    const clientRequestId = req.body?.clientRequestId || null;
    if (clientRequestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)) badRequest('Invalid schedule request ID');
    let replayed=false;
    const created = await withTransaction(pool, async client => {
      const conv = await requireConversationParticipant(conversationId, req.user.id, { action: 'reply', dbClient: client, lock: 'update' });
      assertAliasWritable(conv);
      if (conv.status === 'archived' || conv.archived_at) {
        throw new AppError('Conversation is archived', 409, 'conversation_archived');
      }
      if (conv.status === 'blocked') {
        throw new AppError('Conversation is blocked', 409, 'conversation_blocked');
      }
      const scheduledConversationId = canonicalScheduleId(conv,conversationId);
      if (!scheduledConversationId) {
        badRequest('Scheduled messages are not available for this conversation');
      }
      const rawContent = typeof req.body.content === 'string' ? req.body.content.trim() : '';
      const attachments = normalizeAttachments(req.body.attachments,scheduledConversationId);
      const metadata = sanitizeMessageMetadata(req.body.metadata);
      const scheduledFor = parseScheduledFor(req.body.scheduled_for || req.body.scheduledFor);
      const content = sanitizeMessage(rawContent);
      if (clientRequestId) {
        const {rows:[existing]} = await client.query(
          `SELECT ${scheduledMessageEncryption.fullProjection()} FROM scheduled_messages
           WHERE conversation_id=$1 AND sender_id=$2 AND client_request_id=$3`,[scheduledConversationId,req.user.id,clientRequestId]);
        if (existing) {
          const row=scheduledMessageEncryption.present(existing,scheduledConversationId,req.user.id);
          const canonical = value => JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
          if (row.content!==content || canonical(row.attachments||[])!==canonical(attachments)
            || canonical(row.metadata||{})!==canonical(metadata) || !scheduledFor || new Date(row.scheduled_for).getTime()!==scheduledFor.getTime()) {
            throw new AppError('Schedule request ID already used for different content or time',409,'idempotency_conflict');
          }
          replayed=true;
          return row;
        }
      }
      const {rows:pause}=await client.query('SELECT 1 FROM msg_conversation_pauses WHERE conversation_id=$1 AND resumed_at IS NULL AND expires_at>NOW()',[scheduledConversationId]);
      if(pause.length)throw new AppError('Conversation paused',409,'conversation_paused');
      if(await require('../services/conversationSendPolicy').hasConversationBlock(client,scheduledConversationId,req.user.id))throw new AppError('Access denied',403,'blocked_by_user');
      const fields = {};
      if (!rawContent && attachments.length === 0 && metadata.kind !== 'location') {
        fields.content = 'Message content or attachment is required';
      }
      if (rawContent.length > MAX_TEMPLATE_BODY) fields.content = 'Message too long (max 4000 characters)';
      if (!scheduledFor) fields.scheduled_for = 'A valid send time is required';
      else if (scheduledFor.getTime() <= Date.now() + 30 * 1000) {
        fields.scheduled_for = 'Send time must be at least 30 seconds in the future';
      } else if (scheduledFor.getTime() > Date.now() + MAX_SCHEDULE_AHEAD_DAYS * 24 * 60 * 60 * 1000) {
        fields.scheduled_for = 'Send time must be within 30 days';
      }
      if (Object.keys(fields).length) badRequest('Validation failed', fields);
      const { rows } = await scheduledMessageEncryption.insertSchedule(client,
        [scheduledConversationId, req.user.id, content, JSON.stringify(attachments),
          JSON.stringify(metadata), scheduledFor.toISOString()],{transactional:true},
      );
      if (clientRequestId) await client.query('UPDATE scheduled_messages SET client_request_id=$2 WHERE id=$1',[rows[0].id,clientRequestId]);
      return rows[0];
    }, 'create_scheduled_message');
    res.status(replayed?200:201).json(created);
  } catch (err) { next(err); }
}

async function listScheduled(req, res, next) {
  try {
    const { conversationId } = req.params;
    if (!isValidId(conversationId)) badRequest('Invalid conversation id');
    const items=await withTransaction(pool,async client=>{
      const conv=await requireConversationParticipant(conversationId,req.user.id,{action:'view',dbClient:client,lock:'share'});
      const scheduledConversationId=canonicalScheduleId(conv,conversationId);
      const { rows } = await client.query(
        `SELECT ${scheduledMessageEncryption.fullProjection()} FROM scheduled_messages
          WHERE conversation_id = $1 AND sender_id = $2
            AND status IN ('pending', 'failed')
          ORDER BY scheduled_for ASC`,[scheduledConversationId,req.user.id]);
      return rows.map(row=>scheduledMessageEncryption.present(row,scheduledConversationId,req.user.id));
    },'list_scheduled_messages');
    res.json(items);
  } catch (err) { next(err); }
}

async function updateScheduled(req, res, next) {
  try {
    const { conversationId, scheduledId } = req.params;
    if (!isValidId(conversationId) || !isValidId(scheduledId)) badRequest('Invalid id');
    const updated = await withTransaction(pool, async client => {
      const initial=await requireConversationParticipant(conversationId,req.user.id,{action:'reply',dbClient:client});
      const scheduledConversationId=canonicalScheduleId(initial,conversationId);
      if(!scheduledConversationId)badRequest('Scheduled messages are not available for this conversation');
      // Schedule→parent lock order matches due worker. Reauthorize alias
      // after the exact owned pending row is locked, before reading body.
      if(initial.is_business){
        const {rows:owned}=await client.query(
          "SELECT id FROM scheduled_messages WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 AND status='pending' FOR UPDATE",
          [scheduledId,scheduledConversationId,req.user.id]);
        if(!owned.length)return null;
        const current=await requireConversationParticipant(conversationId,req.user.id,{action:'reply',dbClient:client,lock:'update'});
        if(!current.is_business||canonicalScheduleId(current,conversationId)!==scheduledConversationId)
          throw new AppError('Access denied',403,'access_denied');
        assertAliasWritable(current);
      }
      const existing = await client.query(
        `SELECT ${scheduledMessageEncryption.fullProjection()} FROM scheduled_messages
          WHERE id = $1 AND conversation_id = $2 AND sender_id = $3 AND status = 'pending'
          FOR UPDATE`,
        [scheduledId, scheduledConversationId, req.user.id],
      );
      if (!existing.rows.length) return null;
      const row = scheduledMessageEncryption.present(existing.rows[0], scheduledConversationId, req.user.id);
      const hasNewContent = typeof req.body.content === 'string';
      const rawContent = hasNewContent ? req.body.content.trim() : row.content;
      const scheduledFor = req.body.scheduled_for || req.body.scheduledFor
        ? parseScheduledFor(req.body.scheduled_for || req.body.scheduledFor)
        : new Date(row.scheduled_for);
      const fields = {};
      if (!rawContent && (!row.attachments || row.attachments.length === 0) && row.metadata?.kind !== 'location') {
        fields.content = 'Message content or attachment is required';
      }
      if (hasNewContent && rawContent.length > MAX_TEMPLATE_BODY) fields.content = 'Message too long (max 4000 characters)';
      if (!scheduledFor || Number.isNaN(scheduledFor.getTime())) fields.scheduled_for = 'A valid send time is required';
      else if (scheduledFor.getTime() <= Date.now() + 30 * 1000) {
        fields.scheduled_for = 'Send time must be at least 30 seconds in the future';
      } else if (scheduledFor.getTime() > Date.now() + MAX_SCHEDULE_AHEAD_DAYS * 24 * 60 * 60 * 1000) {
        fields.scheduled_for = 'Send time must be within 30 days';
      }
      if (Object.keys(fields).length) badRequest('Validation failed', fields);
      // Existing content is already sanitized. Time-only edits must not
      // double-escape HTML or reinterpret stored bytes as new raw input.
      const content = hasNewContent ? sanitizeMessage(rawContent) : row.content;
      const { rows } = await scheduledMessageEncryption.updateSchedule(client,
        [content, scheduledFor.toISOString(), scheduledId, scheduledConversationId, req.user.id],
      );
      return rows[0] || null;
    }, 'update_scheduled_message');
    if (!updated) return res.status(404).json({ error: 'Scheduled message not found or already sent' });
    res.json(updated);
  } catch (err) { next(err); }
}

async function cancelScheduled(req, res, next) {
  try {
    const { conversationId, scheduledId } = req.params;
    if (!isValidId(conversationId) || !isValidId(scheduledId)) badRequest('Invalid id');
    const cancelledResult=await withTransaction(pool,async client=>{
      const initial=await requireConversationParticipant(conversationId,req.user.id,{action:'view',dbClient:client});
      const scheduledConversationId=canonicalScheduleId(initial,conversationId);
      if(!scheduledConversationId)return null;
      if(initial.is_business){
        const {rows:owned}=await client.query(
          "SELECT id FROM scheduled_messages WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 AND status IN ('pending','failed') FOR UPDATE",
          [scheduledId,scheduledConversationId,req.user.id]);
        if(!owned.length)return null;
        const current=await requireConversationParticipant(conversationId,req.user.id,{action:'view',dbClient:client,lock:'update'});
        if(!current.is_business||canonicalScheduleId(current,conversationId)!==scheduledConversationId)
          throw new AppError('Access denied',403,'access_denied');
      }
      const {rows}=await client.query(
        `UPDATE scheduled_messages SET status = 'cancelled', updated_at = NOW()
          WHERE id = $1 AND conversation_id = $2 AND sender_id = $3 AND status IN ('pending','failed')
          RETURNING ${scheduledMessageEncryption.READ_SCHEDULED_MESSAGES ? scheduledMessageEncryption.metadataProjection() : '*'}`,
        [scheduledId,scheduledConversationId,req.user.id]);
      return rows.length?{rows,scheduledConversationId}:null;
    },'cancel_scheduled_message');
    if(!cancelledResult)return res.status(404).json({error:'Scheduled message not found or already sent'});
    const {rows,scheduledConversationId}=cancelledResult;
    if (!scheduledMessageEncryption.READ_SCHEDULED_MESSAGES) return res.json(rows[0]);
    // The authorized pending cancellation is a metadata-only operation.
    // Its commit must not depend on an available body DTO. Re-fetch
    // only the exact committed cancelled row; if unavailable, honestly
    // return null content and never roll back or expose plaintext.
    const cancelled = rows[0];
    try {
      const { rows: [current] } = await pool.query(
        `SELECT ${scheduledMessageEncryption.fullProjection()} FROM scheduled_messages
          WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 AND status='cancelled'`,
        [scheduledId, scheduledConversationId, req.user.id]);
      if (!current || current.id !== cancelled.id || current.client_message_id !== cancelled.client_message_id
        || String(current.updated_at) !== String(cancelled.updated_at)) throw scheduledMessageEncryption.failure();
      return res.json(scheduledMessageEncryption.present(current, scheduledConversationId, req.user.id));
    } catch {
      return res.json({ ...cancelled, content: null, content_unavailable: true });
    }
  } catch (err) { next(err); }
}

async function deliverDue(req, res, next) {
  try {
    const { conversationId } = req.params;
    if (!isValidId(conversationId)) badRequest('Invalid conversation id');
    const result=await deliverDueScheduledMessages(pool,{limit:10,resolveConversationId:async client=>{
      const conv=await requireConversationParticipant(conversationId,req.user.id,{action:'reply',dbClient:client,lock:'update'});
      assertAliasWritable(conv);
      return canonicalScheduleId(conv,conversationId);
    }});
    res.json(result);
  } catch (err) { next(err); }
}

// ── @mention members (msg 27) ──────────────────────────────────────

async function listMembers(req, res, next) {
  try {
    const { conversationId } = req.params;
    if (!isValidId(conversationId)) badRequest('Invalid conversation id');
    const conv = await requireConversationParticipant(conversationId, req.user.id);
    const members = new Map();
    const { rows: users } = await pool.query(
      `SELECT id, first_name, last_name FROM users WHERE id IN ($1, $2)`,
      [conv.customer_id, conv.helper_id],
    );
    for (const user of users) {
      const name = `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'User';
      members.set(String(user.id), {
        id: String(user.id),
        name,
        role: String(user.id) === String(conv.helper_id) ? 'helper' : 'customer',
      });
    }
    if (conv.business_id) {
      const { rows: reps } = await pool.query(
        `SELECT u.id, u.first_name, u.last_name
           FROM business_members bm
           JOIN users u ON u.id = bm.member_id
          WHERE bm.business_id = $1 AND bm.status = 'active'
            AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
            AND (bm.expires_at IS NULL OR bm.expires_at > NOW())`,
        [conv.business_id],
      );
      for (const rep of reps) {
        const name = `${rep.first_name || ''} ${rep.last_name || ''}`.trim() || 'User';
        members.set(String(rep.id), { id: String(rep.id), name, role: 'business' });
      }
    }
    res.json([...members.values()].sort((a, b) => a.name.localeCompare(b.name)));
  } catch (err) { next(err); }
}

// ── Live location updates (msg 25) ─────────────────────────────────

async function updateLocation(req, res, next) {
  try {
    const { conversationId, messageId } = req.params;
    if (!isValidId(conversationId) || !isValidId(messageId)) badRequest('Invalid id');
    await requireConversationParticipant(conversationId, req.user.id);
    const { rows } = await pool.query(
      `SELECT id, sender_id, metadata FROM messages
        WHERE id = $1 AND conversation_id = $2 AND deleted_at IS NULL`,
      [messageId, conversationId],
    );
    if (!rows.length) return res.status(404).json({ error: 'Message not found' });
    const message = rows[0];
    if (String(message.sender_id) !== String(req.user.id)) {
      throw new AppError('Only the sender can update a shared location', 403, 'access_denied');
    }
    const metadata = message.metadata || {};
    if(req.body.stop===true && metadata.kind==='location' && metadata.location?.live===false)return res.json({id:message.id,metadata});
    if (metadata.kind !== 'location' || !metadata.location || metadata.location.live !== true) {
      return res.status(409).json({ error: 'Message is not a live location share' });
    }
    const liveUntil = metadata.location.liveUntil
      ? new Date(metadata.location.liveUntil) : null;
    if (req.body.stop === true) {
      const nextMetadata = {
        ...metadata,
        location: { ...metadata.location, live: false },
      };
      const updated = await pool.query(
        `UPDATE messages SET metadata = $1::jsonb WHERE id = $2 AND conversation_id=$3 AND sender_id=$4 AND deleted_at IS NULL AND metadata#>>'{location,live}'='true' RETURNING ${primaryMessageEncryption.fullProjection()}`,
        [JSON.stringify(nextMetadata), messageId,conversationId,req.user.id],
      );
      if(!updated.rows[0])return res.status(409).json({error:'Location is no longer live'});
      const canonical=primaryMessageEncryption.present(updated.rows[0],conversationId);
      require('../services/socketService').broadcastToConversation(conversationId,'message:updated',{conversationId,message:canonical});
      return res.json(canonical);
    }
    if (!liveUntil || liveUntil.getTime() <= Date.now()) {
      return res.status(409).json({ error: 'Live location share has expired' });
    }
    const latitude = typeof req.body.latitude === 'number' ? req.body.latitude : null;
    const longitude = typeof req.body.longitude === 'number' ? req.body.longitude : null;
    if (latitude == null || longitude == null
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      badRequest('Validation failed', { location: 'Valid latitude and longitude are required' });
    }
    const nextMetadata = {
      ...metadata,
      location: { ...metadata.location, latitude, longitude },
    };
    const updated = await pool.query(
      `UPDATE messages SET metadata = $1::jsonb WHERE id = $2 AND conversation_id=$3 AND sender_id=$4 AND deleted_at IS NULL AND metadata#>>'{location,live}'='true' AND (metadata#>>'{location,liveUntil}')::timestamptz>NOW() RETURNING ${primaryMessageEncryption.fullProjection()}`,
      [JSON.stringify(nextMetadata), messageId,conversationId,req.user.id],
    );
    if(!updated.rows[0])return res.status(409).json({error:'Location is no longer live'});
    const canonical=primaryMessageEncryption.present(updated.rows[0],conversationId);
    require('../services/socketService').broadcastToConversation(conversationId,'message:updated',{conversationId,message:canonical});
    res.json(canonical);
  } catch (err) { next(err); }
}

module.exports = {
  listTemplates,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  incrementTemplateUse,
  createScheduled,
  listScheduled,
  updateScheduled,
  cancelScheduled,
  deliverDue,
  listMembers,
  updateLocation,
  requireConversationParticipant,
};
