'use strict';

const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const { AppError } = require('../utils/apiError');
const { sanitizeMessage, detectOffPlatformContact } = require('../utils/messageSanitizer');
const contactMasking = require('./contactMaskingService');

// A user block is directional and global; timed records explain that exact
// pair in a thread. Never use one expired record to lift a different block.
// Keep the metadata read separate so legacy rows and lookup failures fail closed.
async function matchingUserBlocks(db, conversationId, userId) {
  const result = await db.query(
    `SELECT ub.id, ub.blocker_id, ub.blocked_id, ub.created_at::text AS block_version
     FROM user_blocks ub
     JOIN conversations AS c ON c.id = $1
       AND ((ub.blocker_id = $2 AND ub.blocked_id IN (c.customer_id, c.helper_id))
         OR (ub.blocked_id = $2 AND ub.blocker_id IN (c.customer_id, c.helper_id))
         OR (ub.blocker_id = $2 AND ub.blocked_id IN (
               SELECT member_id FROM business_members
               WHERE business_id = c.business_id AND status = 'active'
             ))
         OR (ub.blocked_id = $2 AND ub.blocker_id IN (
               SELECT member_id FROM business_members
               WHERE business_id = c.business_id AND status = 'active'
             )))
     ORDER BY (ub.blocker_id = $2) DESC, ub.id`,
    [conversationId, userId]
  );
  return result.rows;
}

function timedBlockExpired(record) {
  if (record.duration === 'job_end') {
    return ['completed', 'cancelled', 'closed'].includes(record.job_status);
  }
  return ['days_7', 'days_30'].includes(record.duration) && Boolean(record.expired_by_clock);
}

async function inspectBlock(db, conversationId, block) {
  if (!block.id || !block.blocker_id || !block.blocked_id || !block.block_version) {
    return { expired: false, record: null };
  }
  try {
    const { rows } = await db.query(
      `SELECT mb.id, mb.conversation_id, mb.reason, mb.duration, mb.expires_at,
              mb.created_at, j.status AS job_status,
              mb.created_at >= $3::timestamptz AS current_generation,
              COALESCE(mb.expires_at <= NOW(), FALSE) AS expired_by_clock
       FROM msg_conversation_blocks mb
       LEFT JOIN conversations c ON c.id = mb.conversation_id
       LEFT JOIN jobs j ON j.id = c.job_id
       WHERE mb.blocker_id = $1 AND mb.blocked_id = $2 AND mb.ended_at IS NULL
       ORDER BY mb.created_at DESC, mb.id DESC`,
      [block.blocker_id, block.blocked_id, block.block_version]
    );
    // The most recent record per thread controls that thread. An active
    // record in another thread still prevents deleting the global pair.
    const latestByThread = new Map();
    for (const row of rows) {
      const key = String(row.conversation_id);
      if (!latestByThread.has(key)) latestByThread.set(key, row);
    }
    const here = latestByThread.get(String(conversationId));
    const latest = [...latestByThread.values()];
    // Legacy/global permanent block, or a later explicit re-block with no
    // corresponding timed metadata: don't infer expiry from old records.
    if (!here || !latest.some(row => row.current_generation)) {
      return { expired: false, record: null };
    }
    if (latest.some(row => !timedBlockExpired(row))) {
      return { expired: false, record: timedBlockExpired(here) ? null : here };
    }
    return { expired: true, records: rows.map(row => row.id) };
  } catch {
    return { expired: false, record: null };
  }
}

async function clearExpiredBlock(db, block, records) {
  try {
    // The exact row/version is the fence against any later explicit block.
    // Refuse cleanup if an unobserved open record appeared in the meantime.
    const removed = await db.query(
      `DELETE FROM user_blocks ub
       WHERE ub.id = $1 AND ub.blocker_id = $2 AND ub.blocked_id = $3
         AND ub.created_at = $4::timestamptz
         AND NOT EXISTS (
           SELECT 1 FROM msg_conversation_blocks mb
           WHERE mb.blocker_id = ub.blocker_id AND mb.blocked_id = ub.blocked_id
             AND mb.ended_at IS NULL AND NOT (mb.id = ANY($5::uuid[]))
         )
       RETURNING ub.id`,
      [block.id, block.blocker_id, block.blocked_id, block.block_version, records]
    );
    if (!removed.rows.length) return false;
    // Only the inspected records of the deleted pair are ended; a later
    // explicit block never inherits this cleanup.
    await db.query(
      `UPDATE msg_conversation_blocks SET ended_at = NOW()
       WHERE id = ANY($1::uuid[]) AND blocker_id = $2 AND blocked_id = $3 AND ended_at IS NULL`,
      [records, block.blocker_id, block.blocked_id]
    );
    return true;
  } catch {
    return false;
  }
}

async function getActiveConversationBlock(db, conversationId, userId, { expire = false } = {}) {
  const blocks = await matchingUserBlocks(db, conversationId, userId);
  for (const block of blocks) {
    const state = await inspectBlock(db, conversationId, block);
    if (state.expired && (!expire || await clearExpiredBlock(db, block, state.records))) continue;
    const record = state.record;
    return {
      blocked: true,
      blockedByMe: String(block.blocker_id) === String(userId),
      reason: record?.reason || null,
      duration: record?.duration || 'permanent',
      expiresAt: record?.expires_at || null,
    };
  }
  return null;
}

async function hasConversationBlock(db, conversationId, userId) {
  return Boolean(await getActiveConversationBlock(db, conversationId, userId, { expire: true }));
}

// Both entry points must already have authorized the exact thread and sender.
async function prepareConversationSend(client, { conv, conversationId, userId, rawContent }) {
  // Sanitize message to prevent XSS (also masks phone numbers in storage)
  let content = sanitizeMessage(rawContent);

  // Off-platform contact deterrence: warn + mask, never block.
  const contactFlags = detectOffPlatformContact(rawContent);
  const warnings = (contactFlags.phone || contactFlags.email || contactFlags.url)
    ? ['off_platform_contact']
    : [];

  if (conv.status === 'archived' || conv.archived_at) {
    throw new AppError('Conversation is archived', 409, 'conversation_archived');
  }
  // Dec 1 audit batch (A8): a blocked conversation refuses new
  // messages exactly like an archived one.
  if (conv.status === 'blocked') {
    throw new AppError('Conversation is blocked', 409, 'conversation_blocked');
  }

  // Contact details are hidden until a hire; gentle reminder after.
  const masking = await contactMasking.evaluate(client, conv);
  if (masking.mask && (warnings.length || contactMasking.hasContactDetails(rawContent))) {
    content = contactMasking.maskContactDetails(content);
    warnings.splice(0, warnings.length, 'contact_masked_before_hire');
  } else if (masking.remind && warnings.length) {
    warnings.splice(0, warnings.length, 'off_platform_reminder');
  }

  // Blocked users (either direction, including business reps) cannot
  // send into the shared thread.
  if (await hasConversationBlock(client, conversationId, userId)) {
    throw new AppError('Access denied', 403, 'blocked_by_user');
  }

  // The counterpart's account must not be soft-deleted. Suspension,
  // restriction and ban are reversible and messages persist in the
  // thread, so they do not make the recipient unreachable (Dec 1 audit
  // batch C4, D-1156: the old comment claimed "exist and be active",
  // which the query never tested).
  const counterpartId = String(userId) === String(conv.customer_id)
    ? conv.helper_id
    : conv.customer_id;
  if (counterpartId) {
    const recipientResult = await client.query(
      'SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NOT NULL',
      [counterpartId]
    );
    if (recipientResult.rows.length > 0) {
      throw new AppError('Recipient is no longer active', 410, 'recipient_inactive');
    }
  }
  return { content, warnings };
}

// Optional first writer-only copy cohort. Neither current strict readers nor
// any other primary writer/owner gate is selected by this independent flag.
const STAGE_CANONICAL_PRIMARY_TEXT = true;
const CANONICAL_PRIMARY_TEXT_APPROVED = true;
if(STAGE_CANONICAL_PRIMARY_TEXT&&!CANONICAL_PRIMARY_TEXT_APPROVED)
  throw new Error('canonical_primary_text_not_approved');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const conflict=()=>new AppError('Message retry does not match',409,'message_retry_mismatch');
const unavailable=()=>new AppError('Message temporarily unavailable',503,'canonical_primary_text_unavailable');
function plainCanonicalText({content,attachments,metadata={},clientMessageId,replyToMessageId=null}){
  return typeof content==='string'&&content.length>0&&Array.isArray(attachments)&&attachments.length===0
    &&metadata!=null&&typeof metadata==='object'&&!Array.isArray(metadata)&&Object.keys(metadata).length===0
    &&uuid.test(String(clientMessageId||''))&&replyToMessageId==null
    &&!(/\[[a-z_]+:/i.test(content));
}
function isCanonicalPrimaryText({route,conv,thread,userId,req,...body}){
  if(!module.exports.STAGE_CANONICAL_PRIMARY_TEXT||!conv||conv.job_id!=null||!plainCanonicalText(body)
    ||!uuid.test(String(conv.customer_id||''))||!uuid.test(String(conv.helper_id||''))||same(conv.customer_id,conv.helper_id))return false;
  if(req?.isImpersonated||req?.impersonatedBy)return false;
  if(route==='direct')return conv.business_id==null&&(same(conv.customer_id,userId)||same(conv.helper_id,userId));
  return route==='hub'&&conv.business_id!=null&&thread?.conversation_type==='customer'
    &&same(thread.legacy_conversation_id,conv.id)&&same(thread.customer_id,conv.customer_id)&&!same(userId,conv.customer_id);
}
async function lockCanonicalPrimaryScope(client,{route,conversationId,userId,conv,thread,req}){
  const {rows:[current]}=await client.query(
    'SELECT id,customer_id,helper_id,business_id,job_id,status,archived_at FROM conversations WHERE id=$1 FOR UPDATE',[conversationId]);
  if(!current||!same(current.customer_id,conv.customer_id)||!same(current.helper_id,conv.helper_id)
    ||String(current.business_id??'')!==String(conv.business_id??'')||current.job_id!=null
    ||current.status!=='active'||current.archived_at)throw unavailable();
  const ids=[...new Set([String(userId),String(current.customer_id),String(current.helper_id)])].sort();
  const {rows:retained}=await client.query(
    `SELECT id FROM users WHERE id=ANY($1::uuid[]) AND is_active=TRUE
      AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL ORDER BY id FOR SHARE NOWAIT`,[ids]);
  if(retained.length!==ids.length)throw unavailable();
  if(route==='direct'){
    if(current.business_id!=null||!(same(userId,current.customer_id)||same(userId,current.helper_id)))throw unavailable();
    return;
  }
  if(!req?.messageAccess?.canReply||typeof req.messageAccess.all!=='boolean'||!same(req.messageAccess.userId,userId)
    ||!same(req.business?.id,current.business_id)||!thread||!same(thread.legacy_conversation_id,current.id)
    ||!same(thread.customer_id,current.customer_id)||thread.conversation_type!=='customer'
    ||(!req.messageAccess.all&&!same(thread.assigned_to_user_id,userId)))throw unavailable();
  const {rows:[business]}=await client.query(
    'SELECT user_id FROM businesses WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND COALESCE(is_hidden_by_admin,FALSE)=FALSE FOR SHARE NOWAIT',
    [current.business_id]);
  if(!business)throw unavailable();
  const {rows:[owner]}=await client.query(
    'SELECT id FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL FOR SHARE NOWAIT',[business.user_id]);
  if(!owner)throw unavailable();
  if(!same(business.user_id,userId)){
    const {rows:members}=await client.query(
      `SELECT id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
         AND (access_valid_until IS NULL OR access_valid_until>clock_timestamp())
         AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE NOWAIT`,[current.business_id,userId]);
    if(members.length!==1)throw unavailable();
  }
  const {resolveMemberScopes,messageScopeFor}=require('./businessMemberScope');
  const scope=messageScopeFor((await resolveMemberScopes(userId,{client,fresh:true})).get(Number(current.business_id)),'reply');
  if(!(scope==='all'||(scope==='assigned'&&same(thread.assigned_to_user_id,userId))))throw unavailable();
}
async function verifyCanonicalPrimaryText(client,{conversationId,userId,content,clientMessageId,expectedId}){
  const {rows}=await client.query(
    `SELECT id,conversation_id,sender_id,content,message_type,client_message_id,attachments,metadata,
            reply_to_message_id,deleted_at,edited_at FROM messages
      WHERE conversation_id=$1 AND client_message_id=$2 FOR SHARE NOWAIT`,[conversationId,clientMessageId]);
  const [row]=rows;
  if(rows.length!==1||!same(row.id,expectedId)||!same(row.conversation_id,conversationId)||!same(row.sender_id,userId)
    ||!same(row.client_message_id,clientMessageId)||row.message_type!=='text'||row.content!==content
    ||row.deleted_at!=null||row.edited_at!=null||!plainCanonicalText({content:row.content,attachments:row.attachments,
      metadata:row.metadata,clientMessageId:row.client_message_id,replyToMessageId:row.reply_to_message_id}))throw conflict();
  try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,row);}catch{throw conflict();}
}
async function verifyCanonicalLinkedMirror(client,{id,conversationId,businessId,linkedId,primaryId,userId,content,clientMessageId}){
  const {rows}=await client.query(
    `SELECT bm.id,bm.conversation_id,bm.legacy_message_id,bm.sender_id,bm.sender_type,bm.message_type,
       bm.client_message_id,bm.content,bm.deleted_at,
       NOT EXISTS(SELECT 1 FROM business_message_attachments a WHERE a.message_id=bm.id) AS no_files
       FROM business_messages bm JOIN business_conversations bc ON bc.id=bm.conversation_id
       WHERE bm.id=$1 AND bm.conversation_id=$2 AND bc.business_id=$3
         AND bc.legacy_conversation_id=$4 AND bc.conversation_type='customer' FOR SHARE OF bm NOWAIT`,
    [id,conversationId,businessId,linkedId]);
  const [row]=rows;
  if(rows.length!==1||!same(row.legacy_message_id,primaryId)||!same(row.sender_id,userId)
    ||!same(row.client_message_id,clientMessageId)||row.content!==content||row.sender_type!=='team_member'
    ||row.message_type!=='text'||row.deleted_at!=null||row.no_files!==true)throw conflict();
  // The workspace mirror is still plaintext; verify exact link/body and
  // canonical primary AEAD, never claim mirror encryption or provenance.
  await verifyCanonicalPrimaryText(client,{conversationId:linkedId,userId,content,clientMessageId,expectedId:primaryId});
}

// One canonical primary write, including the existing encrypted-storage
// gates and idempotency conflict behavior, for either entry point.
function insertConversationMessage(client, {
  conversationId, userId, content, attachments, clientMessageId, metadata = {}, replyToMessageId = null, canonicalStage=false,
}) {
  if(canonicalStage&&(!module.exports.STAGE_CANONICAL_PRIMARY_TEXT||!plainCanonicalText({content,attachments,metadata,clientMessageId,replyToMessageId})))throw unavailable();
  const values=[
    conversationId, userId, content, attachments.length > 0 && !content ? 'attachment' : 'text',
    JSON.stringify(attachments), JSON.stringify(metadata), clientMessageId, replyToMessageId,
  ];
  return primaryMessageEncryption.insertMessage(client,'messageFull',true,values,...(canonicalStage?[{stage:true}]:[]));
}

module.exports = { hasConversationBlock, getActiveConversationBlock, prepareConversationSend, insertConversationMessage,
  STAGE_CANONICAL_PRIMARY_TEXT,isCanonicalPrimaryText,lockCanonicalPrimaryScope,verifyCanonicalPrimaryText,verifyCanonicalLinkedMirror };
