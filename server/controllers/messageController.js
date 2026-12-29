const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const editHistoryEncryption = require('../security/messageEditHistoryEncryption');
const {userContactRead: contactRead}=require('../security/userContactRead');
const guestMessageEncryption = require('../security/guestProfileMessageEncryption');
const inboundEncryption=require('../security/guestInboundBodyEncryption');
const pool          = require('../db');
const archiver      = require('archiver');
const { recordScan } = require('../services/msgMediaScanRecord');
const socketService = require('../services/socketService');
const { broadcastGuestChatMessage } = socketService;
const logger        = require('../utils/logger');
const { sanitizeMessage, detectOffPlatformContact } = require('../utils/messageSanitizer');
const { logAdminAction } = require('../services/auditService');
const { diditVerifiedSql } = require('../utils/diditGate');
// Slice C (msg 22/24/25/27): structured per-message metadata, and the
// scheduled-message due-check that runs when a thread loads.
const { sanitizeMessageMetadata } = require('../utils/messageMetadata');
const { deliverDueScheduledMessages } = require('../services/scheduledMessageDelivery');
const contactMasking = require('../services/contactMaskingService');
const { uploadFile, getSignedDownloadUrl, normalizeStorageKey, deleteFile, getObjectStream } = require('../utils/storage');
const { withTransaction } = require('../utils/transaction');
const { verifyConversationAccess } = require('../utils/conversationAccess');
const { bookingSiteContactClause } = require('../services/chatThreadAccess');
const { AppError } = require('../middleware/errorHandler');
const { ensureBusinessConversation, mirrorMessage } = require('../services/businessConversationSync');
const { enqueueMessageNotifications } = require('../services/messageNotificationService');
const { maybeSendAwayAutoReply } = require('../services/msgNotifyService');
const { canCrewMessageJob, isCrewMessengerForJobConversation } = require('../services/jobCrewMessaging');
// Dec 1 audit batch (B2, D-1133): message search uses the shared LIKE escaper.
const { likeContains } = require('../utils/likeEscape');
const { msgMediaKind } = require('../utils/msgMediaKind');
const memberScope = require('../services/businessMemberScope');
const { businessMessageScopeSql, businessHelperPartySql, helperPartyAllowed } = memberScope;

function normalizeMessageAttachments(value, { conversationId, attachmentFolder } = {}) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!url) return [];
    const type = typeof item.type === 'string'
      ? item.type
      : typeof item.mimeType === 'string'
        ? item.mimeType
        : null;
    const filename = typeof item.filename === 'string'
      ? item.filename
      : typeof item.name === 'string'
        ? item.name
        : null;
    // Slice D (items 32, 39): keep the stored byte size and the sender's
    // caption so the thread can show "PDF, 1.2 MB" and the caption under
    // the image without a second fetch. Legacy rows without them read null.
    const size = Number.isFinite(Number(item.size)) && Number(item.size) > 0
      ? Math.trunc(Number(item.size))
      : null;
    const caption = typeof item.caption === 'string'
      ? item.caption.trim().slice(0, 500) || null
      : null;
    // The storage key is persisted so expired signed URLs can be re-signed
    // on every read. Rows stored before this change have no key and keep
    // serving their original URL as-is.
    const rawKey = typeof item.key === 'string' ? item.key.trim() : null;
    let key = rawKey ? rawKey.slice(0, 1024) : null;
    // Ownership (audit P1): a caller-supplied attachment key is only accepted
    // when it was minted under this conversation's scoped folder. This stops
    // a client from planting another conversation's (or any unrelated)
    // storage key in their own message and getting it re-signed on read.
    if (key && (conversationId || attachmentFolder)) {
      key = scopedAttachmentKey(
        key,
        attachmentFolder || chatAttachmentFolder(conversationId),
      );
      if (!key) {
        throw new AppError(
          'Attachment key was not issued for this conversation',
          400,
          'attachment_key_not_issued_here'
        );
      }
    }
    // Slice I (item 90): screen-reader alt text for an image attachment.
    // Entered in the composer after upload, stored on the attachment object,
    // capped at 200 characters, and rendered as the img alt in the thread.
    const rawAltText = typeof item.altText === 'string' ? item.altText.trim() : null;
    const altText = rawAltText ? rawAltText.slice(0, 200) : null;
    return [{
      url,
      key,
      type: type ? type.slice(0, 120) : null,
      filename: filename ? filename.slice(0, 255) : null,
      ...(altText ? { altText } : {}),
      size,
      caption,
    }];
  });
}

function sanitizeScopeId(id) {
  return String(id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

// Chat attachment uploads are scoped to the conversation they belong to, so a
// storage key can only ever be re-signed inside the conversation it was minted
// for. Follows the same scopedUploadFolder pattern as chat-agreements/chat-pop.
function chatAttachmentFolder(conversationId) {
  return `chat-attachments/c-${sanitizeScopeId(conversationId)}`;
}

function guestChatAttachmentFolder(inquiryId) {
  return `guest-chat-attachments/s-${sanitizeScopeId(inquiryId)}`;
}

// Returns the normalized key when it was minted under this conversation's
// attachment folder, otherwise null. Uploaded file bytes always win (minted
// under the same folder by construction); this only gates caller-supplied keys.
function scopedChatAttachmentKey(attachmentKey, conversationId) {
  return scopedAttachmentKey(attachmentKey, chatAttachmentFolder(conversationId));
}

function scopedAttachmentKey(attachmentKey, folder) {
  const normalized = normalizeStorageKey(attachmentKey);
  if (!normalized || !normalized.startsWith(`${folder}/`)) return null;
  return normalized;
}

// Keys minted before per-conversation scoping lived directly under
// chat-attachments/<file>. They are grandfathered at re-sign time only; the
// write-time gate above prevents new messages from referencing them.
function isLegacyChatAttachmentKey(normalizedKey) {
  const prefix = 'chat-attachments/';
  if (!normalizedKey.startsWith(prefix)) return false;
  const rest = normalizedKey.slice(prefix.length);
  return rest.length > 0 && !rest.includes('/');
}

/**
 * Re-sign attachment download URLs that still carry their storage key.
 * Signed URLs expire (1h); re-signing on every read keeps attachments
 * usable without storing long-lived public URLs. Attachments without a
 * key (legacy rows, data-URL fallbacks) are returned unchanged.
 *
 * Ownership (audit P1): a key is only re-signed when it belongs to this
 * conversation - i.e. it was minted under the conversation's scoped folder
 * (or is a grandfathered pre-scoping legacy key). Keys from other
 * conversations, other storage areas, or with path traversal are rejected
 * and their URL is nulled instead of signed.
 */
async function refreshAttachmentUrlsInFolder(attachments, folder, { allowLegacy = false } = {}) {
  if (!Array.isArray(attachments) || attachments.length === 0) return attachments;
  const scopePrefix = folder ? `${folder}/` : null;
  return Promise.all(attachments.map(async (item) => {
    if (!item || typeof item !== 'object' || typeof item.key !== 'string' || !item.key) {
      return item;
    }
    // Ownership: keys must be simple storage keys (no path traversal,
    // no absolute paths). The conversation participation check already
    // verified the requester can access these messages.
    const key = item.key.trim();
    if (key.includes('..') || key.startsWith('/') || key.includes('\\')) {
      logger.warn('Rejected suspicious attachment key', { key: key.slice(0, 50) });
      return { ...item, url: null };
    }
    const normalized = normalizeStorageKey(key);
    const belongsToConversation = Boolean(
      normalized
      && scopePrefix
      && (normalized.startsWith(scopePrefix) || (allowLegacy && isLegacyChatAttachmentKey(normalized)))
    );
    if (!belongsToConversation) {
      logger.warn('Rejected attachment key outside conversation scope', {
        key: normalized ? normalized.slice(0, 60) : null,
      });
      return { ...item, url: null };
    }
    try {
      const url = await getSignedDownloadUrl(normalized, 900);
      return { ...item, url };
    } catch (err) {
      logger.warn('Failed to re-sign attachment URL', { err: err.message });
      return item;
    }
  }));
}

async function refreshAttachmentUrls(attachments, conversationId) {
  return refreshAttachmentUrlsInFolder(attachments, chatAttachmentFolder(conversationId), {
    allowLegacy: true,
  });
}

async function refreshGuestAttachmentUrls(attachments, inquiryId) {
  return refreshAttachmentUrlsInFolder(attachments, guestChatAttachmentFolder(inquiryId));
}

/**
 * True when a user_blocks row exists between userId and any participant of
 * the conversation: the customer, the helper, or an active business rep.
 * Used to keep blocked users from sending, editing, deleting, or reacting
 * in a shared thread.
 *
 * Slice F (D-1505): a block recorded in msg_conversation_blocks with a
 * duration can expire. When a user_blocks row exists, the matching record
 * is checked: day-based blocks lift at expires_at, job_end blocks lift
 * when the linked job reaches completed/cancelled/closed, and an ended
 * record lifts immediately. The stale user_blocks row is cleaned up
 * best-effort. No extra query runs on the common no-block path, so existing
 * mocked call sequences are unaffected. Legacy blocks with no record stay
 * permanent, and any lookup failure fails closed (still blocked).
 */
async function hasConversationBlock(db, conversationId, userId) {
  const result = await db.query(
    `SELECT 1
     FROM conversations c
     WHERE c.id = $1
       AND EXISTS (
         SELECT 1 FROM user_blocks ub
         WHERE (ub.blocker_id = $2 AND ub.blocked_id IN (c.customer_id, c.helper_id))
            OR (ub.blocked_id = $2 AND ub.blocker_id IN (c.customer_id, c.helper_id))
            OR (ub.blocker_id = $2 AND ub.blocked_id IN (
                  SELECT member_id FROM business_members
                  WHERE business_id = c.business_id AND status = 'active'
                ))
            OR (ub.blocked_id = $2 AND ub.blocker_id IN (
                  SELECT member_id FROM business_members
                  WHERE business_id = c.business_id AND status = 'active'
                ))
       )
     LIMIT 1`,
    [conversationId, userId]
  );
  if (result.rows.length === 0) return false;
  if (await isBlockExpired(db, conversationId, userId)) return false;
  return true;
}

// Slice F (D-1505): true when the recorded block for this conversation has
// run out (expiry passed, job ended, or manually ended). Also removes the
// stale user_blocks row best-effort so the block does not linger.
async function isBlockExpired(db, conversationId, userId) {
  let record = null;
  try {
    const result = await db.query(
      `SELECT mb.duration, mb.expires_at, mb.ended_at, mb.blocker_id, mb.blocked_id,
              j.status AS job_status
       FROM msg_conversation_blocks mb
       LEFT JOIN conversations c ON c.id = mb.conversation_id
       LEFT JOIN jobs j ON j.id = c.job_id
       WHERE mb.conversation_id = $1 AND mb.ended_at IS NULL
         AND ((mb.blocker_id = $2 AND mb.blocked_id IN (c.customer_id, c.helper_id))
           OR (mb.blocked_id = $2 AND mb.blocker_id IN (c.customer_id, c.helper_id)))
       ORDER BY mb.created_at DESC LIMIT 1`,
      [conversationId, userId]
    );
    record = result?.rows?.[0] || null;
  } catch {
    return false;
  }
  if (!record) return false;
  if (record.duration === 'permanent') return false;
  let expired = false;
  if (record.duration === 'job_end') {
    expired = ['completed', 'cancelled', 'closed'].includes(record.job_status);
  } else if (record.expires_at) {
    expired = new Date(record.expires_at) <= new Date();
  }
  if (!expired) return false;
  try {
    await db.query(
      'DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2',
      [record.blocker_id, record.blocked_id]
    );
    await db.query(
      `UPDATE msg_conversation_blocks SET ended_at = NOW()
       WHERE conversation_id = $1 AND blocker_id = $2 AND blocked_id = $3 AND ended_at IS NULL`,
      [conversationId, record.blocker_id, record.blocked_id]
    );
  } catch { /* cleanup is best-effort; the block is already treated as expired */ }
  return true;
}

/** Server-enforced window during which a message may be edited. */
const MESSAGE_EDIT_WINDOW_MS = primaryMessageEncryption.MESSAGE_EDIT_WINDOW_MS;

// ── Slice B thread reading (items 11-20) ────────────────────────────────
// Shared reader check for the slice-B endpoints (stars, edit history,
// gallery). Mirrors the participant clause getMessages uses, including the
// booking site-contact clause and the job-crew fallback.
async function assertThreadReader(conversationId, userId) {
  const result = await pool.query(
    `SELECT c.id FROM conversations c
     WHERE c.id = $1 AND (
       c.customer_id = $2
       OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
       OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
       OR (c.business_id IS NOT NULL AND EXISTS(
         SELECT 1 FROM businesses b
         WHERE b.id = c.business_id AND b.user_id = $2 AND b.is_active = TRUE
       ))
       ${bookingSiteContactClause('$1', '$2')}
     )`,
    [conversationId, userId]
  );
  if (result.rows.length > 0) return true;
  return isCrewMessengerForJobConversation(pool, conversationId, userId);
}

// Links embedded in message text, for the thread gallery (item 20).
// Markers (quote/payment/booking cards) can carry URLs too; the gallery
// dedupes them, and a tap jumps to the message that contains the link.
const MESSAGE_LINK_PATTERN = /https?:\/\/[^\s<>"')]+/gi;

function extractMessageLinks(content) {
  if (typeof content !== 'string' || !content) return [];
  const found = [];
  const seen = new Set();
  for (const match of content.match(MESSAGE_LINK_PATTERN) || []) {
    const url = match.replace(/[.,;!?]+$/, '');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    found.push(url);
  }
  return found;
}

function isGalleryImageAttachment(att) {
  const type = typeof att?.type === 'string' ? att.type.toLowerCase() : '';
  if (type.startsWith('image/')) return true;
  const name = typeof att?.filename === 'string'
    ? att.filename
    : typeof att?.name === 'string' ? att.name : '';
  return /\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i.test(name || '');
}


function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Guest profile inquiries (visitors without accounts) - guest_profile_chat_inbound.
 */
function mapGuestInquiryRow(r) {
  const lastMessage = r.last_message || r.message || '';
  return {
      id: `guest-${r.id}`,
      is_guest_inquiry: true,
      job_id: null,
      customer_id: null,
      helper_id: r.helper_id,
      business_id: r.business_id,
      status: 'active',
      last_message_at: r.last_message_at || r.last_activity_at || r.created_at,
      created_at: r.created_at,
      updated_at: r.last_activity_at || r.created_at,
      other_user_name: r.guest_name,
      other_user_id: null,
      job_title: null,
      last_message: lastMessage.length > 140 ? `${lastMessage.slice(0, 137)}…` : lastMessage,
      last_message_sender_id: null,
      helper_business_name: null,
      conversation_business_name: r.conversation_business_name,
      unread_count: Number(r.unread_count) || 0,
      // D-2464: guest rows carry the same per-user triage flags as real
      // conversations; without them pin/mute toggles from a false base.
      is_pinned: Boolean(r.is_pinned),
      is_muted: Boolean(r.is_muted),
      is_starred: Boolean(r.is_starred),
      guest_email: r.guest_email,
      guest_message_full: r.message,
    };
}

const getGuestInquiries = async (req, res) => {
  try {
    const userId = req.user.id;
    const filterBizId = req.query.business_id ? parseInt(req.query.business_id, 10) || null : null;
    const strict = guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES;
    const inboundStrict=inboundEncryption.READ_GUEST_INBOUND_BODY;
    const inbound = inboundStrict ? inboundEncryption.projection('g',true) : strict ? "CASE WHEN g.message='' THEN ''::text ELSE NULL::text END AS message, (NULLIF(g.message,'') IS NOT NULL) AS has_legacy_body" : 'g.message';
    const latestColumns = strict ? 'latest.id AS latest_id, latest.session_id AS latest_session_id, latest.sender_type AS latest_sender_type, latest.client_message_id AS latest_client_message_id, latest.message_encrypted AS latest_message_encrypted, latest.message_encryption_version AS latest_message_encryption_version' : inboundStrict ? 'latest.message AS last_message' : 'COALESCE(latest.message, g.message) AS last_message';
    const result = await pool.query(
      `SELECT g.id, g.helper_id, g.business_id, g.guest_name, g.guest_email, ${inbound}, g.created_at,
              g.last_activity_at, cb.business_name AS conversation_business_name,
              ${latestColumns},
              COALESCE(latest.created_at, g.last_guest_message_at, g.created_at) AS last_message_at,
              EXISTS (SELECT 1 FROM conversation_pins p WHERE p.user_id = $1 AND p.conversation_key = 'guest-' || g.id::text) AS is_pinned,
              EXISTS (SELECT 1 FROM conversation_mutes m WHERE m.user_id = $1 AND m.conversation_key = 'guest-' || g.id::text) AS is_muted,
              EXISTS (SELECT 1 FROM conversation_stars st WHERE st.user_id = $1 AND st.conversation_key = 'guest-' || g.id::text) AS is_starred,
              COALESCE(unread.unread_count, 0) + CASE
                WHEN ${inboundStrict?inboundEncryption.presence('g'):'g.message IS NOT NULL'}
                  AND COALESCE(unread.total_guest_messages, 0) = 0
                  AND read_cursor.last_read_at IS NULL THEN 1
                ELSE 0
              END AS unread_count
       FROM guest_profile_chat_inbound g
       LEFT JOIN businesses cb ON cb.id = g.business_id AND cb.is_active = TRUE
       LEFT JOIN guest_profile_chat_read_cursors read_cursor
         ON read_cursor.session_id = g.id AND read_cursor.reader_id = $1
       LEFT JOIN LATERAL (
         SELECT ${strict ? guestMessageEncryption.projection(['message','created_at'],true,'gm') : 'gm.message, gm.created_at'}
           FROM guest_profile_chat_messages gm
          WHERE gm.session_id = g.id
          ORDER BY gm.id DESC
          LIMIT 1
       ) latest ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) FILTER (
                  WHERE gm.sender_type = 'guest'
                    AND gm.id > COALESCE(read_cursor.last_read_message_id, 0)
                )::INTEGER AS unread_count,
                COUNT(*) FILTER (WHERE gm.sender_type = 'guest')::INTEGER AS total_guest_messages
           FROM guest_profile_chat_messages gm
          WHERE gm.session_id = g.id
       ) unread ON TRUE
       WHERE (
         ($2::INTEGER IS NULL AND (
           ${businessHelperPartySql({ alias: 'g', userParam: '$1', action: 'view' })} OR (g.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'g.business_id', helperExpr: 'g.helper_id', userParam: '$1', action: 'view' })})
         )) OR (
           $2::INTEGER IS NOT NULL AND g.business_id = $2::INTEGER AND (
             ${businessMessageScopeSql({ businessExpr: 'g.business_id', helperExpr: 'g.helper_id', userParam: '$1', action: 'view' })}
           )
         )
       )
       ORDER BY COALESCE(latest.created_at, g.last_activity_at, g.created_at) DESC
       LIMIT 100`,
      [userId, filterBizId],
    );

    res.json(result.rows.map(rawRow => {
      const row=inboundEncryption.present(rawRow,rawRow.id,inboundStrict);
      if (strict) {
        // Independent guest child and inbound body gates; never treat
        // an unstaged inbound original as authenticated.
        if (!inboundStrict && row.has_legacy_body) throw guestMessageEncryption.fail('guest_legacy_inbound_body_unavailable');
        row.last_message = row.latest_id == null ? '' : guestMessageEncryption.present({
          id:row.latest_id, session_id:row.latest_session_id, sender_type:row.latest_sender_type,
          client_message_id:row.latest_client_message_id, message_encrypted:row.latest_message_encrypted,
          message_encryption_version:row.latest_message_encryption_version,
        },['message'],row.id,true).message;
      }
      return mapGuestInquiryRow(row);
    }));
  } catch (error) {
    logger.error('Error fetching guest inquiries', { err: error.message });
    res.status(500).json({ error: 'Failed to fetch guest inquiries' });
  }
};

/**
 * GET /api/messages/guest-inquiries/:id - one guest inquiry (owner or active business rep).
 */
const getGuestInquiryById = async (req, res) => {
  try {
    const userId = req.user.id;
    const inquiryId = req.params.id;
    if (!inquiryId || typeof inquiryId !== 'string') {
      return res.status(400).json({ error: 'Invalid inquiry id' });
    }

    const inboundStrict=inboundEncryption.READ_GUEST_INBOUND_BODY;
    const childStrict=guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES;
    const inbound=inboundStrict?inboundEncryption.projection('g',true):childStrict?"CASE WHEN g.message='' THEN ''::text ELSE NULL::text END AS message, (NULLIF(g.message,'') IS NOT NULL) AS has_legacy_body":'g.message';
    const rowRes = await pool.query(
      `SELECT g.id, g.helper_id, g.business_id, g.guest_name, g.guest_email, ${inbound}, g.created_at,
              cb.business_name AS conversation_business_name
       FROM guest_profile_chat_inbound g
       LEFT JOIN businesses cb ON cb.id = g.business_id AND cb.is_active = TRUE
       WHERE g.id = $1`,
      [inquiryId]
    );

    const r = rowRes.rows[0];
    if (!r) return res.status(404).json({ error: 'Not found' });

    let allowed = await helperPartyAllowed(userId, r, 'view');
    if (!allowed && r.business_id != null) {
      allowed = await memberScope.canAccessBusinessThread(userId, r.business_id, {
        assignedHelperId: r.helper_id, action: 'view',
      });
    }

    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    if(childStrict&&!inboundStrict&&r.has_legacy_body)throw guestMessageEncryption.fail('guest_legacy_inbound_body_unavailable');
    res.json(mapGuestInquiryRow(inboundEncryption.present(r,inquiryId,inboundStrict)));
  } catch (error) {
    logger.error('Error fetching guest inquiry', { err: error.message });
    res.status(500).json({ error: 'Failed to fetch guest inquiry' });
  }
};

// Get all conversations for the current user (including business rep access)
// Optional query params: ?business_id=<id> to filter by business, ?include_archived=true to show archived,
// ?limit=<n> (default 50, max 100) and ?offset=<n> for pagination
const getConversations = async (req, res) => {
  try {
    const userId = req.user.id;
    const filterBizId = req.query.business_id ? parseInt(req.query.business_id, 10) || null : null;
    const includeArchived = req.query.include_archived === 'true';
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const requestedOffset = Number.parseInt(req.query.offset, 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 50;
    const offset = Number.isFinite(requestedOffset) ? Math.max(requestedOffset, 0) : 0;

    const params = [userId];
    let bizFilter = '';
    if (filterBizId) {
      params.push(filterBizId);
      bizFilter = ` AND c.business_id = $${params.length}`;
    }

    // Keep the status and timestamp state machine aligned. Older rows may have
    // only one of these fields set, so the archive view accepts either signal.
    const statusFilter = includeArchived
      ? " AND (c.status IN ('active', 'archived') OR c.archived_at IS NOT NULL)"
      : " AND c.status = 'active' AND c.archived_at IS NULL";

    const result = await pool.query(
      `SELECT c.id, c.job_id, c.customer_id, c.helper_id, c.business_id, c.status,
              c.archived_at, c.last_message_at, c.created_at, c.updated_at,
              CASE
                WHEN c.customer_id = $1 AND NULLIF(cb.business_name, '') IS NOT NULL THEN cb.business_name
                WHEN c.customer_id = $1 THEN h.first_name || ' ' || h.last_name
                WHEN c.helper_id   = $1 THEN cu.first_name || ' ' || cu.last_name
                ELSE cu.first_name || ' ' || cu.last_name
              END AS other_user_name,
              CASE
                WHEN c.customer_id = $1 THEN c.helper_id
                WHEN c.helper_id   = $1 THEN c.customer_id
                ELSE c.customer_id
              END AS other_user_id,
              j.title AS job_title,
              j.status AS job_status,
              j.scheduled_time AS job_scheduled_time,
              -- Slice A (items 2, 5): booking status chip. Precedence:
              -- Completed > Scheduled > Accepted > Quoted. business_quotes
              -- rows carry no job_id, so only helper_quotes are consulted.
              CASE
                WHEN j.id IS NULL THEN NULL
                WHEN j.status IN ('completed', 'closed') THEN 'completed'
                WHEN j.status = 'in_progress' THEN 'scheduled'
                WHEN j.status = 'accepted' AND j.scheduled_time IS NOT NULL THEN 'scheduled'
                WHEN j.status = 'accepted' THEN 'accepted'
                WHEN EXISTS (SELECT 1 FROM helper_quotes hq WHERE hq.job_id = j.id AND hq.status = 'accepted') THEN 'accepted'
                WHEN EXISTS (SELECT 1 FROM helper_quotes hq WHERE hq.job_id = j.id AND hq.status = 'sent') THEN 'quoted'
                WHEN j.status IN ('matched', 'published') THEN 'quoted'
                ELSE NULL
              END AS booking_status,
              -- Slice A (item 1): needs-reply matches the header needsReply
              -- count: last message is inbound and still unread.
              (uc.cnt > 0 AND lm.sender_id IS NOT NULL AND lm.sender_id <> $1) AS needs_reply,
              -- Slice A (items 3, 4): per-user pin/mute state for this row.
              EXISTS (SELECT 1 FROM conversation_pins p WHERE p.user_id = $1 AND p.conversation_key = c.id::text) AS is_pinned,
              EXISTS (SELECT 1 FROM conversation_mutes m WHERE m.user_id = $1 AND m.conversation_key = c.id::text) AS is_muted,
              EXISTS (SELECT 1 FROM conversation_stars st WHERE st.user_id = $1 AND st.conversation_key = c.id::text) AS is_starred,
              ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.outerBodyProjection('lm','latest') : 'lm.content AS last_message'},
              lm.sender_id AS last_message_sender_id,
              -- helper's primary business name
              hb.business_name AS helper_business_name,
              -- business tied to this specific conversation (when business_id is set)
              cb.business_name AS conversation_business_name,
              uc.cnt AS unread_count,
              -- v2 (D-1644): latest live quote total for the row money chip.
              -- Same source as money-context: newest non-superseded
              -- helper/business quote for this conversation.
              lq.total_cents AS quote_amount_cents,
              lq.currency_code AS quote_currency,
              COUNT(*) OVER() AS _total_count
       FROM conversations c
       LEFT JOIN users h  ON c.helper_id   = h.id
       LEFT JOIN users cu ON c.customer_id = cu.id
       LEFT JOIN jobs j   ON c.job_id      = j.id
       LEFT JOIN businesses hb ON hb.user_id = c.helper_id AND hb.is_primary = TRUE AND hb.is_active = TRUE
       LEFT JOIN businesses cb ON cb.id = c.business_id AND cb.is_active = TRUE
       LEFT JOIN LATERAL (
         SELECT ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('', 'latest') : 'content'}, sender_id
         FROM messages
         WHERE conversation_id = c.id
         ORDER BY created_at DESC
         LIMIT 1
       ) lm ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS cnt
         FROM messages
         WHERE conversation_id = c.id AND sender_id != $1 AND is_read = FALSE
       ) uc ON TRUE
       LEFT JOIN LATERAL (
         SELECT total_cents, currency_code FROM (
           SELECT total_cents, currency_code, created_at FROM helper_quotes
            WHERE conversation_id = c.id AND superseded_at IS NULL
           UNION ALL
           SELECT total_cents, 'USD' AS currency_code, created_at FROM business_quotes
            WHERE conversation_id = c.id AND superseded_at IS NULL
         ) quotes ORDER BY created_at DESC LIMIT 1
       ) lq ON TRUE
       WHERE (
         c.customer_id = $1
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$1', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$1', action: 'view' })})
         ${bookingSiteContactClause('c.id', '$1')}
       )
       AND NOT EXISTS (
         SELECT 1 FROM msg_conversation_leaves ml
         WHERE ml.conversation_id = c.id AND ml.user_id = $1
       )${bizFilter}${statusFilter}
       ORDER BY c.last_message_at DESC NULLS LAST
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    const total = result.rows.length > 0 ? parseInt(result.rows[0]._total_count, 10) : 0;
    const conversations = result.rows.map(({ _total_count, ...rest }) => {
      if (!primaryMessageEncryption.READ_PRIMARY_MESSAGES) return rest;
      return { ...primaryMessageEncryption.stripInternal(rest),
        last_message: primaryMessageEncryption.hasBody(rest,'latest') ? primaryMessageEncryption.readBody(rest,rest.id,'latest') : null };
    });
    res.json({
      conversations,
      total,
      limit,
      offset,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    logger.error('Error fetching conversations', { err: error.message });
    res.status(500).json({ error: 'Failed to fetch conversations' });
  }
};

// Get or create a conversation
// Review P1-136: job-scoped chat entry point. Only the job's customer or its
// assigned helper may open it; the conversation is always keyed to the job.
const getOrCreateJobConversation = async (req, res) => {
  try {
    const userId = String(req.user.id);
    const { rows: [job] } = await pool.query(
      'SELECT id, client_id, assigned_helper_id FROM jobs WHERE id = $1',
      [req.params.jobId]
    );
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (!job.assigned_helper_id) return res.status(409).json({ error: 'This job has no helper yet', code: 'no_helper' });
    // G5-14 (271): a crew member of the assigned helper's business with
    // message reply access may open the job conversation, scoped to it.
    if (userId !== String(job.client_id) && userId !== String(job.assigned_helper_id)
      && !(await canCrewMessageJob(job, userId))) {
      return res.status(403).json({ error: 'Not a participant in this job' });
    }
    const params = [job.client_id, job.assigned_helper_id, job.id];
    const inserted = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, job_id)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING *`,
      params
    );
    if (inserted.rows[0]) return res.status(201).json(inserted.rows[0]);
    const { rows: [existing] } = await pool.query(
      'SELECT * FROM conversations WHERE customer_id = $1 AND helper_id = $2 AND job_id = $3 LIMIT 1',
      params
    );
    if (!existing) return res.status(500).json({ error: 'Failed to open job conversation' });
    return res.json(existing);
  } catch (error) {
    logger.error('Error opening job conversation', { err: error.message });
    return res.status(500).json({ error: 'Failed to open job conversation' });
  }
};

const getOrCreateConversation = async (req, res) => {
  try {
    const userId = req.user.id;
    const { jobId, businessId } = req.body;
    const helperId = req.body.helperId || req.body.userId || req.body.ownerId;

    if (!helperId) return res.status(400).json({ error: 'Helper ID is required' });

    // Helpers, tool owners, and anyone with a rental listing can be messaged.
    const helperCheck = await pool.query(
      `SELECT id FROM users
       WHERE id = $1
         AND deleted_at IS NULL
         AND (
           role IN ('helper', 'helper_pro', 'broker')
           OR COALESCE(default_mode, '') = 'tool_owner'
           OR EXISTS (SELECT 1 FROM tool_rentals tr WHERE tr.user_id = users.id)
         )`,
      [helperId]
    );
    if (helperCheck.rows.length === 0) {
      return res.status(400).json({ error: 'Invalid helper ID' });
    }

    // Prevent users from messaging themselves
    if (String(userId) === String(helperId)) {
      return res.status(400).json({ error: 'Cannot message yourself' });
    }

    const bizId = businessId ? parseInt(businessId, 10) || null : null;
    const jobIdParam = jobId || null;

    // Audit fix: if a businessId is supplied, verify the helper is actually
    // a member of that business. Otherwise a caller could bind a
    // conversation to a foreign business and inherit its ACL.
    // Dec 1 audit batch (A10, D-1126): only an ACTIVE member binds; a
    // removed or suspended member no longer opens a thread.
    if (bizId) {
      const { rows: [membership] } = await pool.query(
        `SELECT 1 FROM business_members WHERE business_id = $1 AND member_id = $2 AND status = 'active' AND (access_valid_until IS NULL OR access_valid_until > NOW()) AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`,
        [bizId, helperId]
      ).catch(() => ({ rows: [] }));
      if (!membership) {
        // Fall back: the business owner can also be messaged via the business.
        const { rows: [owned] } = await pool.query(
          `SELECT 1 FROM businesses WHERE id = $1 AND user_id = $2 LIMIT 1`,
          [bizId, helperId]
        ).catch(() => ({ rows: [] }));
        if (!owned) {
          return res.status(403).json({ error: 'Helper is not a member of this business' });
        }
      }
    }

    // Dec 1 audit batch (B7, D-1137): a supplied jobId binds the thread
    // to that job, so verify the caller is a party to it first. The two
    // sides of the conversation must be the two sides of the job;
    // otherwise a caller could attach their thread to a foreign job and
    // inherit its context (crew access, payment requests).
    if (jobIdParam) {
      if (!isUuid(String(jobIdParam))) {
        return res.status(400).json({ error: 'Invalid job ID' });
      }
      const { rows: [jobParty] } = await pool.query(
        `SELECT 1 FROM jobs WHERE id = $1
          AND ((client_id = $2 AND assigned_helper_id = $3)
            OR (client_id = $3 AND assigned_helper_id = $2)) LIMIT 1`,
        [jobIdParam, userId, helperId],
      ).catch(() => ({ rows: [] }));
      if (!jobParty) {
        return res.status(403).json({ error: 'You are not a party to this job.', code: 'job_party_required' });
      }
    }

    // Dec 1 audit batch (A10, D-1126): send/edit/delete already refuse
    // blocked pairs, but create did not check at all, so a blocked pair
    // could open the thread and only fail later at send. Refuse up front
    // when a block exists in either direction between the caller and the
    // helper, or between the caller and any active member of the bound
    // business (mirrors hasConversationBlock).
    const { rows: [blocked] } = await pool.query(
      `SELECT 1 FROM user_blocks ub
        WHERE (ub.blocker_id = $1 AND ub.blocked_id = $2)
           OR (ub.blocked_id = $1 AND ub.blocker_id = $2)
           OR (ub.blocker_id = $1 AND ub.blocked_id IN (
                 SELECT member_id FROM business_members
                  WHERE business_id = $3 AND status = 'active'))
           OR (ub.blocked_id = $1 AND ub.blocker_id IN (
                 SELECT member_id FROM business_members
                  WHERE business_id = $3 AND status = 'active'))
        LIMIT 1`,
      [userId, helperId, bizId]
    ).catch(() => ({ rows: [] }));
    if (blocked) {
      return res.status(403).json({ error: 'Cannot start a conversation with this user.', code: 'conversation_blocked' });
    }

    // Use a single consolidated query that handles all three cases with conditional WHERE
    const result = await pool.query(
      `SELECT * FROM conversations
       WHERE customer_id = $1 AND helper_id = $2
         AND (
           (job_id = $3)
           OR (job_id IS NULL AND business_id = $4)
           OR (job_id IS NULL AND business_id IS NULL AND $3 IS NULL AND $4 IS NULL)
         )`,
      [userId, helperId, jobIdParam, bizId]
    );

    if (result.rows.length > 0) {
      return res.json(result.rows[0]);
    }

    // Try to insert the conversation with the appropriate parameters
    const newConv = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, job_id, business_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [userId, helperId, jobIdParam, bizId]
    );

    if (newConv.rows.length) {
      return res.status(201).json(newConv.rows[0]);
    }

    // Concurrent insert: fetch the row that was inserted by another request
    const existing = await pool.query(
      `SELECT * FROM conversations
       WHERE customer_id = $1 AND helper_id = $2
         AND (
           (job_id = $3)
           OR (job_id IS NULL AND business_id = $4)
           OR (job_id IS NULL AND business_id IS NULL AND $3 IS NULL AND $4 IS NULL)
         )`,
      [userId, helperId, jobIdParam, bizId]
    );
    if (!existing.rows[0]) return res.status(500).json({ error: 'Failed to create conversation' });
    res.json(existing.rows[0]);
  } catch (error) {
    logger.error('Error creating conversation', { err: error.message });
    res.status(500).json({ error: 'Failed to create conversation' });
  }
};

// Get messages for a conversation
// ?mark_read=true explicitly marks inbound messages read (defaults to false);
// without it this endpoint is a pure read and never flips read state.
const getMessages = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const limit  = Math.min(Math.max(parseInt(req.query.limit)  || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset) || 0,  0);
    // Slice J, item 97 (D-1546): ?order=desc returns the newest page first
    // so "Load earlier messages" loads genuinely earlier pages. The default
    // stays ASC so existing callers are unaffected.
    const orderDesc = req.query.order === 'desc';
    const orderClause = orderDesc
      ? 'ORDER BY m.created_at DESC, m.id DESC'
      : 'ORDER BY m.created_at ASC, m.id ASC';
    const markReadParam = req.query.mark_read ?? req.query.markRead
      ?? req.body?.mark_read ?? req.body?.markRead;
    const shouldMarkRead = markReadParam === true
      || markReadParam === 'true'
      || markReadParam === '1';

    // Verify user is part of conversation (direct participant or active business rep)
    const conv = await pool.query(
      `SELECT c.customer_id, c.helper_id, c.business_id, c.status, c.archived_at FROM conversations c
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
         OR (c.business_id IS NOT NULL AND EXISTS(
           SELECT 1 FROM businesses b
           WHERE b.id = c.business_id AND b.user_id = $2 AND b.is_active = TRUE
         ))
         ${bookingSiteContactClause('$1', '$2')}
       )`,
      [conversationId, userId]
    );
    if (conv.rows.length === 0
      && !(await isCrewMessengerForJobConversation(pool, conversationId, userId))) {
      throw new AppError('Access denied', 403, 'access_denied');
    }

    // Slice C (msg 26, D-1474): deliver any due scheduled messages for this
    // thread before returning history, so they land even when the worker
    // process is down. Best effort: a delivery failure must never break
    // loading the thread.
    try {
      await deliverDueScheduledMessages(pool, { conversationId, limit: 10 });
    } catch (err) {
      logger.warn('Scheduled message due-check failed on thread load', {
        conversationId,
        error: err.message,
      });
    }

    // Mark inbound messages as read only when explicitly requested, get count
    // so we only emit when needed
    // Slice B (D-1464): capture the first unread inbound message BEFORE
    // the mark-read update below, so the thread can draw the "New messages"
    // divider at the right bubble even though this fetch marks them read.
    let firstUnreadId = null;
    const unreadResult = await pool.query(
      `SELECT id FROM messages
       WHERE conversation_id = $1 AND sender_id != $2 AND is_read = FALSE AND deleted_at IS NULL
       ORDER BY created_at ASC LIMIT 1`,
      [conversationId, userId]
    );
    firstUnreadId = unreadResult.rows[0]?.id || null;

    if (shouldMarkRead && !primaryMessageEncryption.READ_PRIMARY_MESSAGES) {
      // Mark only the page being returned: a truncated fetch must not
      // mark unseen messages read (Mobile/PWA audit MED19).
      const readResult = await pool.query(
        `UPDATE messages
         SET is_read = TRUE, read_at = NOW()
         WHERE id IN (
           SELECT id FROM messages
           WHERE conversation_id = $1 AND deleted_at IS NULL
           ${orderClause.replaceAll('m.', '')}
           LIMIT $3 OFFSET $4
         ) AND sender_id != $2 AND is_read = FALSE
         RETURNING id`,
        [conversationId, userId, limit, offset]
      );

      // Notify the sender that their messages were seen
      if (readResult.rows.length > 0) {
        socketService.broadcastToConversation(conversationId, 'messages:read', {
          conversationId,
          readBy: userId,
          readAt: new Date().toISOString(),
        });
      }
    }

    // Slice B (D-1465): delivery is separate from read. Any fetch by the
    // recipient means their client received the messages, so stamp
    // delivered_at for inbound messages that lack it, even on background
    // refetches that must not mark messages read.
    if (!primaryMessageEncryption.READ_PRIMARY_MESSAGES) await pool.query(
      `UPDATE messages
       SET delivered_at = NOW()
       WHERE conversation_id = $1 AND sender_id != $2 AND delivered_at IS NULL AND deleted_at IS NULL`,
      [conversationId, userId]
    );

    const result = await pool.query(
      `SELECT ${primaryMessageEncryption.fullProjection('m')}, u.first_name || ' ' || u.last_name AS sender_name,
              rm.id AS reply_id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('rm','reply') : 'rm.content AS reply_content'},
              rm.sender_id AS reply_sender_id,
              ru.first_name || ' ' || ru.last_name AS reply_sender_name,
              rm.created_at AS reply_created_at,
              EXISTS (
                SELECT 1 FROM message_stars s
                WHERE s.message_id = m.id AND s.user_id = $2
              ) AS starred_by_me
       FROM messages m
       LEFT JOIN users u ON m.sender_id = u.id
       LEFT JOIN messages rm ON rm.id = m.reply_to_message_id AND rm.deleted_at IS NULL${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? ' AND rm.conversation_id=m.conversation_id' : ''}
       LEFT JOIN users ru ON ru.id = rm.sender_id
       WHERE m.conversation_id = $1 AND m.deleted_at IS NULL
       ${orderClause}
       LIMIT $3 OFFSET $4`,
      [conversationId, userId, limit, offset]
    );

    // Re-sign attachment URLs on every read; stored keys make the 1h expiry
    // a non-issue. Legacy rows without keys keep their original URL.
    const rows = await Promise.all(result.rows.map(async (row) => {
      const {
        reply_id, reply_content, reply_sender_id, reply_sender_name, reply_created_at,
        ...rest
      } = primaryMessageEncryption.present(row, conversationId);
      return {
        ...rest,
        attachments: await refreshAttachmentUrls(row.attachments, conversationId),
        // Slice B (D-1464): the divider anchor travels on the row so the
        // response stays a plain array.
        is_first_unread: firstUnreadId !== null && String(row.id) === String(firstUnreadId),
        // Slice B (D-1466): the quoted message, or a deleted marker when
        // the original was removed after the reply was sent.
        reply_to: reply_id
          ? {
            id: reply_id,
            content: primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.readBody(row,conversationId,'reply') : reply_content,
            sender_id: reply_sender_id,
            sender_name: reply_sender_name,
            created_at: reply_created_at,
          }
          : (row.reply_to_message_id ? { id: row.reply_to_message_id, deleted: true } : null),
      };
    }));
    // Strict mode authenticates the complete visible page before any
    // receipt mutation. Never acknowledge an unavailable/corrupt body or
    // another page. Existing legacy receipt behavior stays unchanged.
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES && rows.length) {
      const ids = rows.map(row => row.id);
      if (shouldMarkRead) {
        const acknowledged = await pool.query(
          `UPDATE messages SET is_read=TRUE,read_at=NOW()
           WHERE conversation_id=$1 AND sender_id!=$2 AND id=ANY($3::uuid[])
             AND is_read=FALSE AND deleted_at IS NULL RETURNING id,read_at`,
          [conversationId,userId,ids]);
        for (const row of rows) {
          const receipt=acknowledged.rows.find(receipt=>receipt.id===row.id);
          if(receipt){row.is_read=true;row.read_at=receipt.read_at;}
        }
        if(acknowledged.rows.length)socketService.broadcastToConversation(conversationId,'messages:read',{
          conversationId,readBy:userId,readAt:new Date().toISOString(),
        });
      }
      const delivered=await pool.query(
        `UPDATE messages SET delivered_at=NOW()
         WHERE conversation_id=$1 AND sender_id!=$2 AND id=ANY($3::uuid[])
           AND delivered_at IS NULL AND deleted_at IS NULL RETURNING id,delivered_at`,[conversationId,userId,ids]);
      for(const row of rows){
        const receipt=delivered.rows.find(receipt=>receipt.id===row.id);
        if(receipt)row.delivered_at=receipt.delivered_at;
      }
    }
    res.json(rows);
  } catch (error) {
    next(error);
  }
};

// G5-14 (271): the meta select is shared with the crew fallback below,
// which re-runs it without the participant filter once admission to a
// job conversation is established.
const CONVERSATION_META_SELECT = `SELECT
         c.id, c.job_id, c.customer_id, c.helper_id, c.business_id, c.status,
         c.archived_at,
         CASE
           WHEN c.customer_id = $2 AND NULLIF(cb.business_name, '') IS NOT NULL THEN cb.business_name
           WHEN c.customer_id = $2 THEN h.first_name || ' ' || h.last_name
           WHEN c.helper_id   = $2 THEN cu.first_name || ' ' || cu.last_name
           ELSE cu.first_name || ' ' || cu.last_name
         END AS other_user_name,
         CASE
           WHEN c.customer_id = $2 THEN c.helper_id
           WHEN c.helper_id   = $2 THEN c.customer_id
           ELSE c.customer_id
         END AS other_user_id,
         j.title AS job_title,
         hb.business_name AS helper_business_name,
         cb.business_name AS conversation_business_name,
         CASE
           WHEN c.customer_id = $2 THEN ${diditVerifiedSql('h')}
           WHEN c.helper_id   = $2 THEN ${diditVerifiedSql('cu')}
           ELSE ${diditVerifiedSql('cu')}
         END AS other_verified
       FROM conversations c
       LEFT JOIN users h  ON c.helper_id   = h.id
       LEFT JOIN users cu ON c.customer_id = cu.id
       LEFT JOIN jobs j   ON c.job_id      = j.id
       LEFT JOIN businesses hb ON hb.user_id = c.helper_id AND hb.is_primary = TRUE AND hb.is_active = TRUE
       LEFT JOIN businesses cb ON cb.id = c.business_id AND cb.is_active = TRUE`;

// Get metadata for a single conversation (name, business name, job title)
const getConversationMeta = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;

    let result = await pool.query(
      `${CONVERSATION_META_SELECT}
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
         OR (c.business_id IS NOT NULL AND EXISTS(
           SELECT 1 FROM businesses b
           WHERE b.id = c.business_id AND b.user_id = $2 AND b.is_active = TRUE
         ))
         ${bookingSiteContactClause('$1', '$2')}
       )`,
      [conversationId, userId]
    );

    // G5-14 (271): a crew member admitted to the job conversation reads
    // its meta too; re-run without the participant filter.
    if (result.rows.length === 0) {
      if (!(await isCrewMessengerForJobConversation(pool, conversationId, userId))) {
        return res.status(403).json({ error: 'Access denied' });
      }
      result = await pool.query(`${CONVERSATION_META_SELECT} WHERE c.id = $1`, [conversationId, userId]);
    }

    if (result.rows.length === 0) return res.status(403).json({ error: 'Access denied' });
    res.json(result.rows[0]);
  } catch (error) {
    logger.error('Error fetching conversation meta', { err: error.message });
    res.status(500).json({ error: 'Failed to fetch conversation' });
  }
};

// Search messages in a conversation by keyword and/or sender
const searchMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const filters = (req.method === 'POST' ? req.body : req.query) || {};
    const q = String(filters.q || '').trim().slice(0, 200);
    // The metadata-only path has no content predicate. Never silently
    // substitute a nonempty text query with a metadata-only result.
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES && q) return res.status(503).json({ error: 'Encrypted message search is not yet available', code: 'primary_message_encrypted_search_not_available' });
    const sender = String(filters.sender || 'all').toLowerCase();
    const limit = Math.min(parseInt(filters.limit) || 50, 100);
    const offset = Math.max(parseInt(filters.offset) || 0, 0);
    // Slice G (items 61, 63): in-thread search also filters by date range
    // and by whether the message carries an attachment. Dates are
    // YYYY-MM-DD; an invalid value is a 400, never a silent ignore.
    const dateFrom = String(filters.date_from || '').trim();
    const dateTo = String(filters.date_to || '').trim();
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    // A YYYY-MM-DD shape is not enough: 2026-13-01 matches the pattern
    // but is not a calendar date.
    const isCalendarDate = (value) => {
      if (!datePattern.test(value)) return false;
      const [year, month, day] = value.split('-').map(Number);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year
        && parsed.getUTCMonth() === month - 1
        && parsed.getUTCDate() === day;
    };
    if ((dateFrom && !isCalendarDate(dateFrom)) || (dateTo && !isCalendarDate(dateTo))
      || (dateFrom && dateTo && dateFrom > dateTo)) {
      return res.status(400).json({ error: 'Invalid date filter (use YYYY-MM-DD)' });
    }
    const hasAttachment = filters.has_attachment === 'true' || filters.has_attachment === '1';

    // Leaving overrides every access path, including the crew fallback.
    const stillInThread = `NOT EXISTS (
      SELECT 1 FROM msg_conversation_leaves ml
      WHERE ml.conversation_id = c.id AND ml.user_id = $2
    )`;
    let conv = await pool.query(
      `SELECT c.customer_id, c.helper_id FROM conversations c
       WHERE c.id = $1 AND ${stillInThread} AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
         OR (c.business_id IS NOT NULL AND EXISTS(
           SELECT 1 FROM businesses b
           WHERE b.id = c.business_id AND b.user_id = $2 AND b.is_active = TRUE
         ))
         ${bookingSiteContactClause('c.id', '$2')}
       )`,
      [conversationId, userId]
    );
    // G5-14 (271): a crew member admitted to the job conversation may
    // search it too; re-read the parties without the filter.
    if (conv.rows.length === 0) {
      if (!(await isCrewMessengerForJobConversation(pool, conversationId, userId))) {
        return res.status(403).json({ error: 'Access denied' });
      }
      conv = await pool.query(
        `SELECT c.customer_id, c.helper_id FROM conversations c WHERE c.id = $1 AND ${stillInThread}`,
        [conversationId, userId]
      );
    }
    if (conv.rows.length === 0) return res.status(403).json({ error: 'Access denied' });

    const { customer_id, helper_id } = conv.rows[0];

    // Build query based on filters
    let whereClause = `m.conversation_id = $1 AND m.deleted_at IS NULL`;
    const params = [conversationId];

    // Filter by keyword if provided
    if (q) {
      params.push(likeContains(q));
      whereClause += ` AND m.content ILIKE $${params.length} ESCAPE '\\'`;
    }

    // Filter by sender if specified (me = current user, helper = the other helper/customer)
    if (sender === 'me') {
      params.push(userId);
      whereClause += ` AND m.sender_id = $${params.length}`;
    } else if (sender === 'helper') {
      const otherId = userId === customer_id ? helper_id : customer_id;
      params.push(otherId);
      whereClause += ` AND m.sender_id = $${params.length}`;
    }

    // Slice G (item 63): date range and has-attachment filters.
    if (dateFrom) {
      params.push(dateFrom);
      whereClause += ` AND m.created_at >= $${params.length}::timestamptz`;
    }
    if (dateTo) {
      params.push(dateTo);
      whereClause += ` AND m.created_at < ($${params.length}::date + INTERVAL '1 day')`;
    }
    if (hasAttachment) {
      whereClause += ` AND (COALESCE(jsonb_array_length(m.attachments), 0) > 0 OR m.message_type = 'attachment')`;
    }

    // Combine count + select into one query using a CTE (Common Table Expression)
    // This avoids two round-trips to the database for the same filtered data
    params.push(limit);
    params.push(offset);
    const result = await pool.query(
      `WITH filtered_messages AS (
         SELECT ${primaryMessageEncryption.fullProjection('m')}, u.first_name || ' ' || u.last_name AS sender_name,
                COUNT(*) OVER() AS total
         FROM messages m
         LEFT JOIN users u ON m.sender_id = u.id
         WHERE ${whereClause}
       )
       SELECT * FROM filtered_messages
       ORDER BY created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    let total = result.rows.length > 0 ? parseInt(result.rows[0].total,10) : 0;
    // COUNT OVER has no row to carry the total when OFFSET goes beyond
    // the result set. Recount the same already authorized/filter scope.
    if (!result.rows.length && offset > 0) {
      const { rows: [count] } = await pool.query(
        `SELECT COUNT(*) AS total FROM messages m
          LEFT JOIN users u ON m.sender_id = u.id
          WHERE ${whereClause}`, params.slice(0,-2));
      total = parseInt(count?.total || '0',10);
    }

    res.json({
      results: primaryMessageEncryption.presentRows(result.rows,conversationId),
      total,
      limit,
      offset,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    logger.error('Error searching messages', { err: error.message });
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES && error.status === 503)
      return res.status(503).json({error:'Message content is unavailable',code:error.code});
    res.status(500).json({ error: 'Failed to search messages' });
  }
};

// Send a message
const sendMessage = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const rawContent = (req.body.content || '').trim();
    const attachments = normalizeMessageAttachments(req.body.attachments, { conversationId });
    // Slice C: structured metadata (voice duration, location, GIF flag,
    // @mentions) is sanitized to the known keys before storage.
    const metadata = sanitizeMessageMetadata(req.body.metadata);
    const clientMessageId = req.get('Idempotency-Key')
      || req.body.clientMessageId
      || req.body.client_message_id
      || null;

    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('Invalid client message id', 400, 'validation_failed', {
        clientMessageId: 'Must be a valid UUID',
      });
    }

    const fields = {};
    if (!rawContent && attachments.length === 0) fields.content = 'Message content or attachment is required';
    if (rawContent.length > 4000) fields.content = 'Message too long (max 4000 characters)';
    if (Object.keys(fields).length > 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', fields);
    }

    // Sanitize message to prevent XSS (also masks phone numbers in storage)
    let content = sanitizeMessage(rawContent);

    // Off-platform contact deterrence: warn + mask, never block.
    const contactFlags = detectOffPlatformContact(rawContent);
    const warnings = (contactFlags.phone || contactFlags.email || contactFlags.url)
      ? ['off_platform_contact']
      : [];

    // Send message atomically with race condition prevention
    const {
      messagePayload,
      conv,
      replayed,
      repIds = [],
      senderName: resultSenderName,
      replyTarget = null,
    } = await withTransaction(pool, async (client) => {
      // Verify user is part of conversation and fetch metadata
      const convResult = await client.query(
        `SELECT c.customer_id, c.helper_id, c.business_id, c.job_id,
                c.status, c.archived_at, b.business_name
         FROM conversations c
         LEFT JOIN businesses b ON b.id = c.business_id AND b.is_active = TRUE
         WHERE c.id = $1 AND (
           c.customer_id = $2
           OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'reply' })}
           OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'reply' })})
           ${bookingSiteContactClause('$1', '$2')}
         )`,
        [conversationId, userId]
      );

      // G5-14 (271): a crew member admitted to the job conversation may
      // send into it; re-read the row without the participant filter so
      // the rest of the send flow (masking, blocks, counterpart) runs.
      let conv;
      if (convResult.rows.length === 0) {
        if (!(await isCrewMessengerForJobConversation(client, conversationId, userId))) {
          throw new AppError('Access denied', 403, 'access_denied');
        }
        const full = await client.query(
          `SELECT c.customer_id, c.helper_id, c.business_id, c.job_id,
                  c.status, c.archived_at, b.business_name
           FROM conversations c
           LEFT JOIN businesses b ON b.id = c.business_id AND b.is_active = TRUE
           WHERE c.id = $1`,
          [conversationId]
        );
        if (full.rows.length === 0) throw new AppError('Access denied', 403, 'access_denied');
        conv = full.rows[0];
      } else {
        conv = convResult.rows[0];
      }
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
      const senderName = (conv.business_id && conv.business_name)
        ? conv.business_name
        : `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim();

      // Slice B (D-1466): a reply must quote a live message from this same
      // conversation. The target is fetched here so the response and the
      // socket broadcast can carry the inline quote with the reply.
      const replyToMessageId = req.body.replyToMessageId || req.body.reply_to_message_id || null;
      let replyTarget = null;
      if (replyToMessageId) {
        if (!isUuid(replyToMessageId)) {
          throw new AppError('Invalid reply target', 400, 'validation_failed', {
            replyToMessageId: 'Must be a valid UUID',
          });
        }
        const replyResult = await client.query(
          `SELECT m.id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}, m.sender_id,
                  u.first_name || ' ' || u.last_name AS sender_name, m.created_at
           FROM messages m
           LEFT JOIN users u ON u.id = m.sender_id
           WHERE m.id = $1 AND m.conversation_id = $2 AND m.deleted_at IS NULL`,
          [replyToMessageId, conversationId]
        );
        if (replyResult.rows.length === 0) {
          throw new AppError('Reply target not found in this conversation', 400, 'validation_failed', {
            replyToMessageId: 'Must reference a message in this conversation',
          });
        }
        replyTarget = primaryMessageEncryption.present(replyResult.rows[0], conversationId);
      }

      // Insert message
      const msgResult = await primaryMessageEncryption.insertMessage(client, 'messageFull', true,
        [
          conversationId,
          userId,
          content,
          attachments.length > 0 && !content ? 'attachment' : 'text',
          JSON.stringify(attachments),
          JSON.stringify(metadata),
          clientMessageId,
          replyToMessageId,
        ]
      );

      if (!msgResult.rows.length) {
        const replayResult = await client.query(
          `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages
           WHERE conversation_id = $1 AND client_message_id = $2`,
          [conversationId, clientMessageId]
        );
        if (!replayResult.rows.length) {
          throw new Error('Failed to create message');
        }
        let replayReplyTarget = null;
        if (replayResult.rows[0].reply_to_message_id) {
          const targetResult = await client.query(
            `SELECT m.id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}, m.sender_id,
                    u.first_name || ' ' || u.last_name AS sender_name, m.created_at
             FROM messages m
             LEFT JOIN users u ON u.id = m.sender_id
             WHERE m.id = $1 AND m.deleted_at IS NULL${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? ' AND m.conversation_id=$2' : ''}`,
            primaryMessageEncryption.READ_PRIMARY_MESSAGES ? [replayResult.rows[0].reply_to_message_id, conversationId] : [replayResult.rows[0].reply_to_message_id]
          );
          replayReplyTarget = targetResult.rows[0] ? primaryMessageEncryption.present(targetResult.rows[0], conversationId) : null;
        }
        return { messagePayload: primaryMessageEncryption.present(replayResult.rows[0], conversationId), conv, replayed: true, senderName, replyTarget: replayReplyTarget };
      }

      // Update conversation last_message_at (atomic within transaction)
      await client.query(
        'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
        [conversationId]
      );

      let repIds = [];
      if (conv.business_id) {
        const repsResult = await client.query(
          `SELECT member_id FROM business_members
             WHERE business_id = $1 AND status = 'active'
               AND (access_valid_until IS NULL OR access_valid_until > NOW())
               AND (expires_at IS NULL OR expires_at > NOW())`,
          [conv.business_id]
        );
        repIds = repsResult.rows.map(row => row.member_id).filter(id => String(id) !== String(userId));
      }

      const notificationRecipients = new Set();
      const addRecipient = (recipientId) => {
        if (recipientId && String(recipientId) !== String(userId)) notificationRecipients.add(recipientId);
      };
      // Dec 1 audit batch (C3, D-1155): id comparisons normalized with
      // String() on both sides (Messenger #15 hardening; the sender was
      // already filtered by addRecipient, so this changes no behavior).
      if (String(userId) === String(conv.customer_id)) addRecipient(conv.helper_id);
      else if (String(userId) === String(conv.helper_id)) addRecipient(conv.customer_id);
      else {
        addRecipient(conv.customer_id);
        addRecipient(conv.helper_id);
      }
      for (const repId of repIds) {
        if (String(repId) !== String(conv.helper_id)) addRecipient(repId);
      }

      await enqueueMessageNotifications({
        dbClient: client,
        messageId: msgResult.rows[0].id,
        conversationId,
        recipientIds: notificationRecipients,
        senderId: userId,
        senderName,
        body: content,
        actionUrl: `/messages/${conversationId}`,
      });

      return {
        messagePayload: msgResult.rows[0],
        conv,
        replayed: false,
        repIds,
        notificationRecipients: [...notificationRecipients],
        senderName,
        replyTarget,
      };
    }, 'send_message');

    if (!messagePayload) {
      return res.status(500).json({ error: 'Failed to send message' });
    }

    // When messaging in a business-context conversation, the sender appears as the business
    // (applies to the owner AND any active representatives)
    const { business_id, business_name, customer_id, helper_id } = conv;
    const senderName = resultSenderName || ((business_id && business_name)
      ? business_name
      : `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim());
    const fullMessagePayload = {
      ...messagePayload,
      sender_name: senderName,
      warnings,
      // Slice B (D-1466): the inline quote travels with the message so the
      // recipient's thread can render it without a refetch.
      reply_to: replyTarget
        ? {
          id: replyTarget.id,
          content: replyTarget.content,
          sender_id: replyTarget.sender_id,
          sender_name: replyTarget.sender_name,
          created_at: replyTarget.created_at,
        }
        : (messagePayload.reply_to_message_id
          ? { id: messagePayload.reply_to_message_id, deleted: true }
          : null),
    };

    // Keep the Business Hub copy durable as well as realtime. Profile-chat
    // creation already uses this bridge, but ordinary customer messages can
    // arrive through this legacy endpoint too.
    if (business_id && String(userId) === String(customer_id)) {
      try {
        const senderResult = await pool.query(
          contactRead.encrypted ? `SELECT id, first_name, last_name, ${contactRead.project(['email'])} FROM users WHERE id = $1 AND deleted_at IS NULL` : 'SELECT first_name, last_name, email FROM users WHERE id = $1',
          [userId],
        );
        if (contactRead.encrypted && !senderResult.rows[0]) throw new AppError('Sender contact unavailable',503,'contact_unavailable');
        const sender = contactRead.hydrate(senderResult.rows[0], ['email']) || {};
        const displayName = [sender.first_name, sender.last_name].filter(Boolean).join(' ') || sender.email || null;
        const businessConversationId = await ensureBusinessConversation({
          businessId: business_id,
          legacyConversationId: conversationId,
          customerId: userId,
          customerName: displayName,
          customerEmail: sender.email || `${userId}@user.local`,
        });
        if (businessConversationId) {
          await mirrorMessage({
            businessConversationId,
            senderId: userId,
            senderName: displayName,
            senderEmail: sender.email || null,
            senderType: 'customer',
            content,
            messageType: messagePayload.message_type || 'text',
            legacyMessageId: messagePayload.id,
            clientMessageId,
          });
        }
      } catch (mirrorError) {
        logger.warn('business message mirror failed', {
          err: mirrorError && mirrorError.message,
          conversationId,
          businessId: business_id,
        });
      }
    }

    // A retry with the same client ID returns the original message but must
    // not fan out a second socket event or notification.
    if (replayed) {
      return res.status(200).json(fullMessagePayload);
    }

    // Broadcast to the conversation room - both participants see it in real-time
    // if they currently have the thread open.
    // Check if this is a profile chat (job-less conversation) or a regular conversation
    const isProfileChat = !conv.job_id; // Profile chats have no associated job

    // Always broadcast message:new for all conversation types
    socketService.broadcastToConversation(conversationId, 'message:new', {
      conversationId,
      message: fullMessagePayload,
    });

    // Keep the per-business inbox list fresh for owners and representatives,
    // including customer messages sent through the unified conversation API.
    if (business_id) {
      socketService.broadcastToBusinessInbox(business_id, 'business_inbox:message', {
        business_id,
        conversation_id: conversationId,
        message_id: messagePayload.id,
        sender_id: req.user.id,
        created_at: messagePayload.created_at || new Date().toISOString(),
      });
    }

    // Additionally, broadcast profile_chat:new_message for profile chats
    // (some clients like HelperConversationPage listen specifically for this event)
    if (isProfileChat) {
      socketService.broadcastToConversation(conversationId, 'profile_chat:new_message', {
        conversationId,
        message: fullMessagePayload,
        senderName: senderName,
      });
    }

    // Notify the appropriate recipient(s) via their personal room so inbox pages
    // update even when they're not currently in the conversation thread.

    if (userId === customer_id) {
      // Customer sent - notify the helper/owner
      socketService.broadcastToUser(helper_id, 'message:new', { conversationId, message: fullMessagePayload });
    } else if (userId === helper_id) {
      // Owner sent - notify the customer
      socketService.broadcastToUser(customer_id, 'message:new', { conversationId, message: fullMessagePayload });
    } else {
      // Rep sent - notify the customer; also ping the owner so they see it in their inbox
      socketService.broadcastToUser(customer_id, 'message:new', { conversationId, message: fullMessagePayload });
      socketService.broadcastToUser(helper_id, 'message:new', { conversationId, message: fullMessagePayload });
    }

    // Notify all other active reps so their inbox refreshes in real time
    for (const repId of repIds) {
      if (repId !== helper_id) { // owner already notified above
        socketService.broadcastToUser(repId, 'message:new', { conversationId, message: fullMessagePayload });
      }
    }

    // Slice H (items 76, 77): an away provider (or a user inside a DND
    // window with auto-reply on) answers once per conversation while away.
    // Best-effort and outside the send transaction: a failure here must
    // never fail the message that was just sent.
    try {
      await maybeSendAwayAutoReply({
        conversationId,
        senderId: userId,
        customerId: conv.customer_id,
        helperId: conv.helper_id,
      });
    } catch (autoReplyError) {
      logger.warn('away auto-reply failed', {
        err: autoReplyError && autoReplyError.message,
        conversationId,
      });
    }

    res.status(201).json(fullMessagePayload);
  } catch (error) {
    next(error);
  }
};

// Delete a message (only the sender can delete)
const deleteMessage = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;

    // Verify message exists and user is the sender
    const msgResult = await pool.query(
      `SELECT m.id, m.sender_id, m.conversation_id, m.deleted_at, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}
       FROM messages m
       WHERE m.id = $1 AND m.conversation_id = $2`,
      [messageId, conversationId]
    );

    if (msgResult.rows.length === 0) {
      return res.status(404).json({ error: 'Message not found' });
    }

    const message = msgResult.rows[0];
    if (message.sender_id !== userId) {
      return res.status(403).json({ error: 'You can only delete your own messages' });
    }

    if (message.deleted_at) {
      return res.status(400).json({ error: 'Message is already deleted' });
    }

    // A blocked user cannot modify old messages in the shared thread
    if (await hasConversationBlock(pool, conversationId, userId)) {
      return res.status(403).json({ error: 'Access denied', code: 'blocked_by_user' });
    }

    // If strict content is corrupt, abort before mutating/auditing the
    // row; do not disclose or fabricate a moderation excerpt.
    const authenticatedBody = primaryMessageEncryption.READ_PRIMARY_MESSAGES
      ? primaryMessageEncryption.present(message,conversationId).content : message.content;
    // Soft delete the message (set deleted_at timestamp) - safeguard sender_id
    const delResult = await pool.query(
      'UPDATE messages SET deleted_at = NOW() WHERE id = $1 AND sender_id = $2 RETURNING id',
      [messageId, userId]
    );

    if (delResult.rows.length === 0) {
      return res.status(403).json({ error: 'Message ownership changed during deletion' });
    }

    // Slice F (item 58, D-1504): deletions are auditable. Write to the
    // existing admin_audit_log (visible in GET /api/admin/audit-log) and
    // to the dedicated msg_moderation_log. Both writes are best-effort
    // post-commit: a logging failure is recorded server-side and never
    // blocks or rolls back the delete.
    const contentExcerpt = String(authenticatedBody || '').slice(0, 200);
    try {
      await logAdminAction({
        adminId: userId,
        action: 'message_deleted',
        targetType: 'message',
        targetId: messageId,
        description: `Message deleted in conversation ${conversationId}`,
        before: { conversation_id: conversationId, message_id: messageId, content_excerpt: contentExcerpt },
        req,
      });
    } catch (auditErr) {
      logger.error('Failed to audit message deletion', { error: auditErr.message });
    }
    try {
      await pool.query(
        `INSERT INTO msg_moderation_log (actor_id, action, conversation_id, message_id, details)
         VALUES ($1, 'message_deleted', $2, $3, $4::jsonb)`,
        [userId, conversationId, messageId, JSON.stringify({ content_excerpt: contentExcerpt })]
      );
    } catch (logErr) {
      logger.error('Failed to write moderation log for message deletion', { error: logErr.message });
    }

    // Broadcast delete event to the conversation room
    socketService.broadcastToConversation(conversationId, 'message:deleted', {
      conversationId,
      messageId,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error('Error deleting message', { err: error.message });
    res.status(500).json({ error: 'Failed to delete message' });
  }
};

// Edit a message (only the sender can edit)
const editMessage = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;
    const rawContent = (req.body.content || '').trim();

    if (!rawContent) return res.status(400).json({ error: 'Message content is required' });
    if (rawContent.length > 4000) return res.status(400).json({ error: 'Message too long (max 4000 chars)' });

    // Sanitize message content to prevent XSS
    const content = sanitizeMessage(rawContent);

    // Verify message exists and user is the sender
    const msgResult = await pool.query(
      `SELECT m.id, m.sender_id, m.conversation_id, m.deleted_at, m.created_at${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? '' : ', m.content'}
       FROM messages m
       WHERE m.id = $1 AND m.conversation_id = $2`,
      [messageId, conversationId]
    );

    if (msgResult.rows.length === 0) {
      return res.status(404).json({ error: 'Message not found' });
    }

    const message = msgResult.rows[0];
    if (message.sender_id !== userId) {
      return res.status(403).json({ error: 'You can only edit your own messages' });
    }

    if (message.deleted_at) {
      return res.status(400).json({ error: 'Cannot edit a deleted message' });
    }

    // 15-minute edit window, enforced server-side
    const createdAtMs = new Date(message.created_at).getTime();
    if (!Number.isFinite(createdAtMs) || Date.now() - createdAtMs > MESSAGE_EDIT_WINDOW_MS) {
      return res.status(410).json({ error: 'Edit window has expired', code: 'edit_window_expired' });
    }

    // A blocked user cannot modify old messages in the shared thread
    if (await hasConversationBlock(pool, conversationId, userId)) {
      return res.status(403).json({ error: 'Access denied', code: 'blocked_by_user' });
    }

    // Slice B (D-1467): archive the previous text before replacing it, in
    // the same transaction as the update, so an edit never loses history.
    const updatedMessage = await withTransaction(pool, client => primaryMessageEncryption.editWithHistory(client, {
      messageId, conversationId, userId, content, previousContent: message.content,
    }), 'edit_message_with_history');

    // Broadcast edit event to the conversation room
    socketService.broadcastToConversation(conversationId, 'message:updated', {
      conversationId,
      message: updatedMessage,
    });

    res.json(updatedMessage);
  } catch (error) {
    logger.error('Error editing message', { err: error.message });
    // Slice B: the history transaction surfaces AppError (for example a
    // lost update race) with its own status instead of a generic 500.
    if (error && error.status) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    res.status(500).json({ error: 'Failed to edit message' });
  }
};

// Add a reaction to a message
const addReaction = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;
    const { reaction } = req.body;

    // Validate reaction type
    const validReactions = ['thumbs_up', 'heart', 'laugh', 'sad', 'angry', 'wow'];
    if (!reaction || !validReactions.includes(reaction)) {
      return res.status(400).json({ error: 'Invalid reaction type' });
    }

    // Verify user is part of conversation
    const conv = await pool.query(
      `SELECT c.customer_id, c.helper_id, c.business_id FROM conversations c
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
       )`,
      [conversationId, userId]
    );
    if (conv.rows.length === 0) return res.status(403).json({ error: 'Access denied' });

    // A blocked user cannot react in the shared thread
    if (await hasConversationBlock(pool, conversationId, userId)) {
      return res.status(403).json({ error: 'Access denied', code: 'blocked_by_user' });
    }

    // Verify message exists and belongs to this conversation
    const msg = await pool.query(
      `SELECT id FROM messages WHERE id = $1 AND conversation_id = $2 AND deleted_at IS NULL`,
      [messageId, conversationId]
    );
    if (msg.rows.length === 0) return res.status(404).json({ error: 'Message not found' });

    // Insert or ignore if reaction already exists (upsert behavior)
    const result = await pool.query(
      `INSERT INTO message_reactions (message_id, user_id, reaction)
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id, user_id, reaction) DO NOTHING
       RETURNING *`,
      [messageId, userId, reaction]
    );

    // Fetch all reactions for this message to broadcast the updated state
    const reactionsResult = await pool.query(
      `SELECT reaction, COUNT(*) as count, array_agg(user_id) as users
       FROM message_reactions
       WHERE message_id = $1
       GROUP BY reaction`,
      [messageId]
    );

    // Broadcast reaction update to all participants in the conversation
    socketService.broadcastToConversation(conversationId, 'message:reaction', {
      conversationId,
      messageId,
      reaction,
      userId,
      allReactions: reactionsResult.rows,
    });

    res.status(201).json({ reaction, allReactions: reactionsResult.rows });
  } catch (error) {
    logger.error('Error adding reaction', { err: error.message });
    res.status(500).json({ error: 'Failed to add reaction' });
  }
};

// Remove a reaction from a message
const removeReaction = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;
    const { reaction } = req.body;

    // Validate reaction type
    const validReactions = ['thumbs_up', 'heart', 'laugh', 'sad', 'angry', 'wow'];
    if (!reaction || !validReactions.includes(reaction)) {
      return res.status(400).json({ error: 'Invalid reaction type' });
    }

    // Verify user is part of conversation
    const conv = await pool.query(
      `SELECT c.customer_id, c.helper_id, c.business_id FROM conversations c
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
       )`,
      [conversationId, userId]
    );
    if (conv.rows.length === 0) return res.status(403).json({ error: 'Access denied' });

    // A blocked user cannot modify old messages in the shared thread
    if (await hasConversationBlock(pool, conversationId, userId)) {
      return res.status(403).json({ error: 'Access denied', code: 'blocked_by_user' });
    }

    // Remove the reaction
    const deleteResult = await pool.query(
      `DELETE FROM message_reactions
       WHERE message_id = $1 AND user_id = $2 AND reaction = $3
       RETURNING *`,
      [messageId, userId, reaction]
    );

    if (deleteResult.rows.length === 0) {
      return res.status(404).json({ error: 'Reaction not found' });
    }

    // Fetch updated reactions for this message
    const reactionsResult = await pool.query(
      `SELECT reaction, COUNT(*) as count, array_agg(user_id) as users
       FROM message_reactions
       WHERE message_id = $1
       GROUP BY reaction`,
      [messageId]
    );

    // Broadcast reaction update
    socketService.broadcastToConversation(conversationId, 'message:reaction_removed', {
      conversationId,
      messageId,
      reaction,
      userId,
      allReactions: reactionsResult.rows,
    });

    res.json({ reaction, allReactions: reactionsResult.rows });
  } catch (error) {
    logger.error('Error removing reaction', { err: error.message });
    res.status(500).json({ error: 'Failed to remove reaction' });
  }
};

// Archive a conversation
const archiveConversation = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    const { reason } = req.body;

    // Verify user is part of conversation
    const conv = await pool.query(
      `SELECT c.customer_id, c.helper_id, c.business_id FROM conversations c
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
       )`,
      [conversationId, userId]
    );
    if (conv.rows.length === 0) return res.status(403).json({ error: 'Access denied' });

    const result = await withTransaction(pool, async (client) => {
      const archived = await client.query(
        `UPDATE conversations
         SET status = 'archived', archived_at = NOW(), archived_by = $2
         WHERE id = $1 AND archived_at IS NULL AND status <> 'blocked'
         RETURNING *`,
        [conversationId, userId]
      );

      if (archived.rows.length === 0) {
        return null;
      }

      await client.query(
        `INSERT INTO conversation_archive_log (conversation_id, user_id, action, reason)
         VALUES ($1, $2, 'archived', $3)`,
        [conversationId, userId, reason || null]
      );
      await client.query(
        `UPDATE business_conversations
            SET status = 'archived', updated_at = NOW()
          WHERE legacy_conversation_id = $1`,
        [conversationId],
      );
      return archived.rows[0];
    }, 'archive_conversation');

    if (!result) return res.status(400).json({ error: 'Conversation is already archived' });

    socketService.broadcastToConversation(conversationId, 'conversation:archive_updated', {
      conversationId,
      status: 'archived',
      archivedAt: result.archived_at,
    });

    res.json(result);
  } catch (error) {
    logger.error('Error archiving conversation', { err: error.message });
    res.status(500).json({ error: 'Failed to archive conversation' });
  }
};

// Restore an archived conversation
const restoreConversation = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;

    // Verify user is part of conversation
    const conv = await pool.query(
      `SELECT c.customer_id, c.helper_id, c.business_id FROM conversations c
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
       )`,
      [conversationId, userId]
    );
    if (conv.rows.length === 0) return res.status(403).json({ error: 'Access denied' });

    const result = await withTransaction(pool, async (client) => {
      const restored = await client.query(
        `UPDATE conversations
         SET status = 'active', archived_at = NULL, archived_by = NULL
         WHERE id = $1 AND status <> 'blocked'
           AND (archived_at IS NOT NULL OR status = 'archived')
         RETURNING *`,
        [conversationId]
      );

      if (restored.rows.length === 0) {
        return null;
      }

      await client.query(
        `INSERT INTO conversation_archive_log (conversation_id, user_id, action)
         VALUES ($1, $2, 'restored')`,
        [conversationId, userId]
      );
      await client.query(
        `UPDATE business_conversations
            SET status = 'active', updated_at = NOW()
          WHERE legacy_conversation_id = $1 AND status = 'archived'`,
        [conversationId],
      );
      return restored.rows[0];
    }, 'restore_conversation');

    if (!result) return res.status(400).json({ error: 'Conversation is not archived' });

    socketService.broadcastToConversation(conversationId, 'conversation:archive_updated', {
      conversationId,
      status: 'active',
      archivedAt: null,
    });

    res.json(result);
  } catch (error) {
    logger.error('Error restoring conversation', { err: error.message });
    res.status(500).json({ error: 'Failed to restore conversation' });
  }
};

// Get archived conversations for the current user
const getArchivedConversations = async (req, res) => {
  try {
    const userId = req.user.id;
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const requestedOffset = Number.parseInt(req.query.offset, 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 50;
    const offset = Number.isFinite(requestedOffset) ? Math.max(requestedOffset, 0) : 0;

    const result = await pool.query(
      `SELECT c.id, c.job_id, c.customer_id, c.helper_id, c.business_id, c.status,
              c.archived_at, c.last_message_at,
              CASE
                WHEN c.customer_id = $1 THEN h.first_name || ' ' || h.last_name
                WHEN c.helper_id   = $1 THEN cu.first_name || ' ' || cu.last_name
                ELSE cu.first_name || ' ' || cu.last_name
              END AS other_user_name,
              CASE
                WHEN c.customer_id = $1 THEN c.helper_id
                WHEN c.helper_id   = $1 THEN c.customer_id
                ELSE c.customer_id
              END AS other_user_id,
              j.title AS job_title,
              -- D-2464: archived rows carry the same triage flags and
              -- preview shape as active rows, so mute/pin state and the
              -- thread header never read a missing field as false.
              EXISTS (SELECT 1 FROM conversation_pins p WHERE p.user_id = $1 AND p.conversation_key = c.id::text) AS is_pinned,
              EXISTS (SELECT 1 FROM conversation_mutes m WHERE m.user_id = $1 AND m.conversation_key = c.id::text) AS is_muted,
              EXISTS (SELECT 1 FROM conversation_stars st WHERE st.user_id = $1 AND st.conversation_key = c.id::text) AS is_starred,
              lm.content AS last_message,
              lm.sender_id AS last_message_sender_id,
              COALESCE(uc.cnt, 0) AS unread_count,
              lq.total_cents AS quote_amount_cents,
              lq.currency_code AS quote_currency
       FROM conversations c
       LEFT JOIN users h  ON c.helper_id   = h.id
       LEFT JOIN users cu ON c.customer_id = cu.id
       LEFT JOIN jobs j   ON c.job_id      = j.id
       LEFT JOIN LATERAL (
         SELECT content, sender_id
         FROM messages
         WHERE conversation_id = c.id
         ORDER BY created_at DESC
         LIMIT 1
       ) lm ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS cnt
         FROM messages
         WHERE conversation_id = c.id AND sender_id != $1 AND is_read = FALSE
       ) uc ON TRUE
       LEFT JOIN LATERAL (
         SELECT total_cents, currency_code FROM (
           SELECT total_cents, currency_code, created_at FROM helper_quotes
            WHERE conversation_id = c.id AND superseded_at IS NULL
           UNION ALL
           SELECT total_cents, 'USD' AS currency_code, created_at FROM business_quotes
            WHERE conversation_id = c.id AND superseded_at IS NULL
         ) quotes ORDER BY created_at DESC LIMIT 1
       ) lq ON TRUE
       WHERE (
           c.customer_id = $1
           OR ${businessHelperPartySql({ alias: 'c', userParam: '$1', action: 'view' })}
           OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$1', action: 'view' })})
         )
         AND (c.archived_at IS NOT NULL OR c.status = 'archived')
       ORDER BY c.archived_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM conversations
       WHERE (
           customer_id = $1
           OR (helper_id = $1 AND (business_id IS NULL OR ${businessMessageScopeSql({ businessExpr: 'conversations.business_id', helperExpr: 'conversations.helper_id', userParam: '$1', action: 'view' })}))
           OR (business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'conversations.business_id', helperExpr: 'conversations.helper_id', userParam: '$1', action: 'view' })})
         )
         AND (archived_at IS NOT NULL OR status = 'archived')`,
      [userId]
    );

    res.json({
      archived: result.rows,
      total: parseInt(countResult.rows[0].count),
      limit,
      offset,
      hasMore: offset + limit < parseInt(countResult.rows[0].count),
    });
  } catch (error) {
    logger.error('Error fetching archived conversations', { err: error.message });
    res.status(500).json({ error: 'Failed to fetch archived conversations' });
  }
};

// Get all reactions for a message
const getMessageReactions = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;

    // Verify user is part of conversation
    const conv = await pool.query(
      `SELECT c.customer_id, c.helper_id, c.business_id FROM conversations c
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
       )`,
      [conversationId, userId]
    );
    if (conv.rows.length === 0) return res.status(403).json({ error: 'Access denied' });

    // Fetch all reactions and details
    const result = await pool.query(
      `SELECT
         mr.reaction,
         COUNT(*) as count,
         array_agg(json_build_object('user_id', u.id, 'name', u.first_name || ' ' || u.last_name))
           FILTER (WHERE u.id IS NOT NULL) as users,
         BOOL_OR(mr.user_id = $2) as user_reacted
       FROM message_reactions mr
       LEFT JOIN users u ON mr.user_id = u.id
       WHERE mr.message_id = $1
       GROUP BY mr.reaction`,
      [messageId, userId]
    );

    res.json(result.rows);
  } catch (error) {
    logger.error('Error fetching reactions', { err: error.message });
    res.status(500).json({ error: 'Failed to fetch reactions' });
  }
};


/**
 * Confirm helper/owner or active business rep may access a guest inquiry session.
 */
async function assertGuestInquiryAccess(userId, inquiryId, action = 'view') {
  const rowRes = await pool.query(
    `SELECT g.id, g.helper_id, g.business_id, g.guest_name, g.guest_email, ${(guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES||inboundEncryption.READ_GUEST_INBOUND_BODY) ? "NULL::text AS message" : "g.message"}, g.created_at,
            g.guest_verified_at, g.session_status,
            cb.business_name AS conversation_business_name
     FROM guest_profile_chat_inbound g
     LEFT JOIN businesses cb ON cb.id = g.business_id AND cb.is_active = TRUE
     WHERE g.id = $1`,
    [inquiryId]
  );
  const r = rowRes.rows[0];
  if (!r) {
    const err = new Error('Not found');
    err.status = 404;
    throw err;
  }
  let allowed = await helperPartyAllowed(userId, r, action);
  if (!allowed && r.business_id != null) {
    allowed = await memberScope.canAccessBusinessThread(userId, r.business_id, {
      assignedHelperId: r.helper_id, action,
    });
  }
  if (!allowed) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return r;
}

async function markGuestInquiryReadCursor(inquiryId, readerId) {
  await pool.query(
    `INSERT INTO guest_profile_chat_read_cursors
       (session_id, reader_id, last_read_message_id, last_read_at)
     SELECT g.id, $2,
            COALESCE((
              SELECT MAX(gm.id)
                FROM guest_profile_chat_messages gm
               WHERE gm.session_id = g.id AND gm.sender_type = 'guest'
            ), 0),
            NOW()
       FROM guest_profile_chat_inbound g
      WHERE g.id = $1
     ON CONFLICT (session_id, reader_id) DO UPDATE
       SET last_read_message_id = GREATEST(
             guest_profile_chat_read_cursors.last_read_message_id,
             EXCLUDED.last_read_message_id
           ),
           last_read_at = EXCLUDED.last_read_at`,
    [inquiryId, readerId],
  );
  try {
    socketService.broadcastToUser(readerId, 'messages:read', {
      conversationId: `guest-${inquiryId}`,
      readBy: readerId,
      readAt: new Date().toISOString(),
    });
  } catch (socketError) {
    logger.warn('Failed to broadcast guest inquiry read state', {
      inquiryId,
      error: socketError.message,
    });
  }
}
/**
 * GET /api/messages/guest-inquiries/:id/messages
 * Thread history for a verified (or leave-message) guest profile session.
 */
const getGuestInquiryMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const inquiryId = String(req.params.id || '').replace(/^guest-/i, '');
    if (!inquiryId) return res.status(400).json({ error: 'Invalid inquiry id' });

    await assertGuestInquiryAccess(userId, inquiryId);
    await markGuestInquiryReadCursor(inquiryId, userId);

    const strict = guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES;
    const fields = guestMessageEncryption.ATTACHMENT_FIELDS;
    const result = await pool.query(
      `SELECT ${guestMessageEncryption.projection(fields,strict)}
       FROM guest_profile_chat_messages
       WHERE session_id = $1
       ORDER BY created_at ASC
       LIMIT 500`,
      [inquiryId]
    );

    const rows = guestMessageEncryption.presentRows(result.rows,fields,inquiryId,strict);
    // A strict child read cannot use a plaintext seed. The independent
    // inbound gate permits an authenticated original only; empty stays empty.
    if (strict && !inboundEncryption.READ_GUEST_INBOUND_BODY && !rows.length) {
      const {rows:[seed]} = await pool.query(
        "SELECT (NULLIF(message,'') IS NOT NULL) AS has_legacy_body FROM guest_profile_chat_inbound WHERE id=$1",
        [inquiryId]);
      if (seed?.has_legacy_body) throw guestMessageEncryption.fail('guest_legacy_inbound_body_unavailable');
      return res.json([]);
    }
    // Seed with original inbound message when the messages table is empty
    if (!rows.length) {
      const inboundStrict=inboundEncryption.READ_GUEST_INBOUND_BODY;
      const seed = await pool.query(
        `SELECT id, guest_name, ${inboundEncryption.projection('',inboundStrict)}, created_at FROM guest_profile_chat_inbound WHERE id = $1`,
        [inquiryId]
      );
      const s = seed.rows[0]?inboundEncryption.present(seed.rows[0],inquiryId,inboundStrict):null;
      if (s?.message) {
        return res.json([
          {
            id: `inbound-${s.id}`,
            session_id: inquiryId,
            sender_type: 'guest',
            sender_name: s.guest_name,
            message: s.message,
            content: s.message,
            created_at: s.created_at,
          },
        ]);
      }
    }

    const messages = await Promise.all(rows.map(async (m) => ({
        id: m.id,
        session_id: m.session_id,
        sender_type: m.sender_type,
        sender_name: m.sender_name,
        message: m.message,
        content: m.message,
        attachments: await refreshGuestAttachmentUrls(m.attachments, inquiryId),
        created_at: m.created_at,
      })));
    res.json(messages);
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ error: 'Not found' });
    if (error.status === 403) return res.status(403).json({ error: 'Forbidden' });
    logger.error('Error fetching guest inquiry messages', { err: error.message });
    res.status(500).json({ error: 'Failed to fetch guest inquiry messages' });
  }
};

/** Mark guest messages read when the provider is actively viewing the thread. */
const markGuestInquiryRead = async (req, res) => {
  try {
    const userId = req.user.id;
    const inquiryId = String(req.params.id || '').replace(/^guest-/i, '');
    if (!inquiryId) return res.status(400).json({ error: 'Invalid inquiry id' });
    await assertGuestInquiryAccess(userId, inquiryId);
    await markGuestInquiryReadCursor(inquiryId, userId);
    return res.json({ success: true });
  } catch (error) {
    if (error.status === 404 || error.status === 403) {
      return res.status(error.status).json({ error: error.message });
    }
    logger.error('Error marking guest inquiry read', { err: error.message });
    return res.status(500).json({ error: 'Failed to mark guest inquiry as read' });
  }
};

/**
 * POST /api/messages/guest-inquiries/:id/attachments
 * Upload a private image or voice-note attachment for a helper reply.
 * The returned key is accepted only by this same guest inquiry's reply route.
 */
const uploadGuestInquiryAttachment = async (req, res) => {
  let uploadedKey = null;
  try {
    const userId = req.user.id;
    const inquiryId = String(req.params.id || '').replace(/^guest-/i, '');
    if (!inquiryId) return res.status(400).json({ error: 'Invalid inquiry id' });
    if (!req.file) return res.status(400).json({ error: 'No file provided' });

    await assertGuestInquiryAccess(userId, inquiryId, 'reply');

    const { buffer, originalname, mimetype, size } = req.file;
    uploadedKey = await uploadFile(
      buffer,
      guestChatAttachmentFolder(inquiryId),
      originalname,
      mimetype,
    );

    const scan = req.file.scan && typeof req.file.scan === 'object' ? req.file.scan : null;
    if (scan && scan.clean === true) {
      await recordScan(pool, {
        conversationId: `guest-${inquiryId}`,
        filename: originalname,
        mimeType: mimetype,
        sizeBytes: size,
        provider: scan.provider,
        clean: true,
        signature: scan.signature || null,
      });
    }

    if (!uploadedKey) {
      return res.json({
        url: `data:${mimetype};base64,${buffer.toString('base64')}`,
        key: null,
        name: originalname,
        size,
        mimeType: mimetype,
      });
    }

    const url = await getSignedDownloadUrl(uploadedKey, 900);
    if (!url) throw new Error('Signed attachment URL unavailable');
    const key = uploadedKey;
    uploadedKey = null;
    return res.json({ url, key, name: originalname, size, mimeType: mimetype });
  } catch (error) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    if (error.status === 404) return res.status(404).json({ error: 'Not found' });
    if (error.status === 403) return res.status(403).json({ error: 'Forbidden' });
    logger.error('uploadGuestInquiryAttachment error', { err: error.message });
    return res.status(500).json({ error: 'Upload failed' });
  }
};

/**
 * POST /api/messages/guest-inquiries/:id/messages
 * Helper/business reply into a guest live thread; emits to guest_session_* room.
 */
const replyGuestInquiryMessage = async (req, res) => {
  try {
    const userId = req.user.id;
    const inquiryId = String(req.params.id || '').replace(/^guest-/i, '');
    const message = String(req.body?.message || req.body?.content || '').trim();
    const attachments = normalizeMessageAttachments(req.body?.attachments, {
      attachmentFolder: guestChatAttachmentFolder(inquiryId),
    });
    const clientMessageId = req.body?.clientMessageId
      || req.body?.client_message_id
      || req.get?.('Idempotency-Key')
      || null;
    if (!inquiryId) return res.status(400).json({ error: 'Invalid inquiry id' });
    if (!message && attachments.length === 0) {
      return res.status(400).json({ error: 'Message or attachment is required' });
    }
    if (message.length > 4000) return res.status(400).json({ error: 'Message too long (max 4000 characters)' });
    if (clientMessageId && !isUuid(clientMessageId)) {
      return res.status(400).json({ error: 'clientMessageId must be a valid UUID', code: 'validation_failed' });
    }

    const session = await assertGuestInquiryAccess(userId, inquiryId, 'reply');

    const senderName =
      String(req.user.first_name || '').trim() ||
      String(req.user.email || '').split('@')[0] ||
      'Helper';

    const { rows } = await guestMessageEncryption.insertGuestMessage(pool, 'helperAttachments', [inquiryId, senderName, message, JSON.stringify(attachments), clientMessageId]);
    let msg = rows[0];
    const replayed = !msg && Boolean(clientMessageId);
    if (replayed) {
      const existing = await pool.query(
        `SELECT ${guestMessageEncryption.projection(guestMessageEncryption.ATTACHMENT_FIELDS,guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES)}
         FROM guest_profile_chat_messages
         WHERE session_id = $1 AND client_message_id = $2
         LIMIT 1`,
        [inquiryId, clientMessageId]
      );
      msg = guestMessageEncryption.presentRows(existing.rows,guestMessageEncryption.ATTACHMENT_FIELDS,
        inquiryId,guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES)[0];
      if (!msg) return res.status(409).json({ error: 'Message retry could not be resolved', code: 'idempotency_conflict' });
    }

    if (!replayed) {
      await pool.query(
        `UPDATE guest_profile_chat_inbound
         SET last_helper_message_at = CURRENT_TIMESTAMP,
             helper_messages_count = COALESCE(helper_messages_count, 0) + 1,
             last_activity_at = CURRENT_TIMESTAMP,
             session_status = CASE
               WHEN session_status IN (
                 'waiting_for_helper',
                 'ai_fallback_pending',
                 'ai_support_active',
                 'helper_takeover_requested'
               ) THEN 'helper_assigned'
               ELSE session_status
             END
         WHERE id = $1`,
        [inquiryId]
      ).catch(async () => {
        await pool.query(
          `UPDATE guest_profile_chat_inbound
           SET last_activity_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [inquiryId]
        ).catch(() => {});
      });
    }

    const createdAt = msg.created_at instanceof Date ? msg.created_at.toISOString() : msg.created_at;
    const responseAttachments = await refreshGuestAttachmentUrls(msg.attachments, inquiryId);
    if (!replayed) {
      broadcastGuestChatMessage(inquiryId, {
        messageId: msg.id,
        senderType: 'helper',
        senderName,
        message,
        attachments: responseAttachments,
        createdAt,
      });
    }

    // Also nudge the helper's own sockets (inbox badge / open thread refresh)
    if (!replayed) {
      try {
        socketService.broadcastToUser(session.helper_id, 'profile_chat:new_message', {
          guestInquiry: true,
          guestInquiryId: inquiryId,
          guestSessionId: inquiryId,
          message: {
            id: msg.id,
            content: message,
            sender_type: 'helper',
            sender_name: senderName,
            attachments: responseAttachments,
            created_at: createdAt,
          },
          senderName,
        });
      } catch { /* ignore */ }
    }

    res.status(replayed ? 200 : 201).json({
      id: msg.id,
      session_id: inquiryId,
      sender_type: 'helper',
      sender_name: senderName,
      message,
      content: message,
      attachments: responseAttachments,
      created_at: createdAt,
      idempotent: replayed,
    });
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ error: 'Not found' });
    if (error.status === 403) return res.status(403).json({ error: 'Forbidden' });
    logger.error('Error replying to guest inquiry', { err: error.message });
    res.status(500).json({ error: 'Failed to send guest reply' });
  }
};

// ── Slice B thread reading: stars, edit history, gallery (items 16, 19, 20) ──

// POST /api/messages/conversations/:conversationId/:messageId/star
// Star a message for the requesting user only (D-1468).
const starMessage = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;
    if (!(await assertThreadReader(conversationId, userId))) {
      return res.status(403).json({ error: 'Access denied', code: 'access_denied' });
    }
    const msgResult = await pool.query(
      'SELECT id FROM messages WHERE id = $1 AND conversation_id = $2 AND deleted_at IS NULL',
      [messageId, conversationId]
    );
    if (msgResult.rows.length === 0) {
      return res.status(404).json({ error: 'Message not found' });
    }
    await pool.query(
      `INSERT INTO message_stars (message_id, user_id) VALUES ($1, $2)
       ON CONFLICT (message_id, user_id) DO NOTHING`,
      [messageId, userId]
    );
    res.status(201).json({ success: true, starred: true });
  } catch (error) {
    logger.error('Error starring message', { err: error.message });
    res.status(500).json({ error: 'Failed to star message' });
  }
};

// DELETE /api/messages/conversations/:conversationId/:messageId/star
const unstarMessage = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;
    if (!(await assertThreadReader(conversationId, userId))) {
      return res.status(403).json({ error: 'Access denied', code: 'access_denied' });
    }
    await pool.query(
      'DELETE FROM message_stars WHERE message_id = $1 AND user_id = $2',
      [messageId, userId]
    );
    res.json({ success: true, starred: false });
  } catch (error) {
    logger.error('Error unstarring message', { err: error.message });
    res.status(500).json({ error: 'Failed to unstar message' });
  }
};

// GET /api/messages/conversations/:conversationId/stars
// The viewer's starred messages in this thread, newest star first.
const listStarredMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;
    if (!(await assertThreadReader(conversationId, userId))) {
      return res.status(403).json({ error: 'Access denied', code: 'access_denied' });
    }
    const { rows } = await pool.query(
      `SELECT ${primaryMessageEncryption.fullProjection('m')}, u.first_name || ' ' || u.last_name AS sender_name,
              s.created_at AS starred_at
       FROM message_stars s
       JOIN messages m ON m.id = s.message_id AND m.deleted_at IS NULL
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE s.user_id = $1 AND m.conversation_id = $2
       ORDER BY s.created_at DESC
       LIMIT 100`,
      [userId, conversationId]
    );
    const starred = await Promise.all(rows.map(async (row) => ({
      ...primaryMessageEncryption.present(row,conversationId),
      starred_by_me: true,
      attachments: await refreshAttachmentUrls(row.attachments, conversationId),
    })));
    res.json(starred);
  } catch (error) {
    logger.error('Error listing starred messages', { err: error.message });
    res.status(500).json({ error: 'Failed to load starred messages' });
  }
};

// GET /api/messages/stars
// The viewer's starred messages across every thread (the list-pane
// Starred slot in the messages shell). Scoped to the viewer's own stars
// and to conversations the viewer still participates in, so a star left
// behind in a thread the viewer was removed from never leaks content.
const listAllStarredMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const { rows } = await pool.query(
      `SELECT m.id, m.conversation_id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}, m.created_at, m.sender_id,
              u.first_name || ' ' || u.last_name AS sender_name,
              s.created_at AS starred_at
       FROM message_stars s
       JOIN messages m ON m.id = s.message_id AND m.deleted_at IS NULL
       JOIN conversations c ON c.id = m.conversation_id
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE s.user_id = $1
         AND (c.customer_id = $1
              OR ${businessHelperPartySql({ alias: 'c', userParam: '$1', action: 'view' })}
              OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$1', action: 'view' })})
              OR (c.business_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM businesses b
                WHERE b.id = c.business_id AND b.user_id = $1 AND b.is_active = TRUE
              ))
              ${bookingSiteContactClause('c.id', '$1')})
       ORDER BY s.created_at DESC
       LIMIT 100`,
      [userId]
    );
    res.json(rows.map((row) => ({ ...primaryMessageEncryption.present(row,row.conversation_id), starred_by_me: true })));
  } catch (error) {
    logger.error('Error listing all starred messages', { err: error.message });
    res.status(500).json({ error: 'Failed to load starred messages' });
  }
};

// GET /api/messages/conversations/:conversationId/:messageId/edit-history
// Previous versions of an edited message, oldest first after the current
// text. Both participants may read it: the original text was already
// visible to both before the edit (D-1467).
const getEditHistory = async (req, res) => {
  try {
    const strict = primaryMessageEncryption.READ_PRIMARY_MESSAGES && editHistoryEncryption.READ_MESSAGE_EDIT_HISTORY;
    // Never mix decrypted current content with raw prior history, or the
    // reverse. Both separately reviewed read paths/proofs are required.
    if (!strict && (primaryMessageEncryption.READ_PRIMARY_MESSAGES || editHistoryEncryption.READ_MESSAGE_EDIT_HISTORY)) {
      return res.status(503).json({ error: 'Message edit history is unavailable', code: 'primary_message_edit_history_not_available' });
    }
    const userId = req.user.id;
    const { conversationId, messageId } = req.params;
    if (!(await assertThreadReader(conversationId, userId))) {
      return res.status(403).json({ error: 'Access denied', code: 'access_denied' });
    }
    if (strict) {
      // Thread admission remains the actual existing guard. Hold a SHARE
      // lock on the exact live parent for the current+prior-body read;
      // an in-flight erasure/edit cannot mix snapshots or recover old text.
      const presented = await withTransaction(pool, async client => {
        const { rows: [parent] } = await client.query(
          `SELECT m.id,m.conversation_id,m.sender_id,m.deleted_at,m.edited_at,m.created_at,u.pseudonymized_at,
                  ${primaryMessageEncryption.bodyProjection('m')}
             FROM messages m JOIN users u ON u.id=m.sender_id
            WHERE m.id=$1 AND m.conversation_id=$2 AND m.deleted_at IS NULL
              AND u.pseudonymized_at IS NULL FOR SHARE OF m`,[messageId,conversationId]);
        if (!parent) return null;
        const currentContent = primaryMessageEncryption.readBody(parent,conversationId);
        const history = await editHistoryEncryption.readHistoryStrict(client,parent,conversationId);
        return { messageId, currentContent, editedAt: parent.edited_at, createdAt: parent.created_at, history };
      },'read_message_edit_history');
      if (!presented) return res.status(404).json({ error: 'Message not found' });
      return res.json(presented);
    }
    const msgResult = await pool.query(
      `SELECT m.id, m.content, m.edited_at, m.created_at
       FROM messages m
       WHERE m.id = $1 AND m.conversation_id = $2 AND m.deleted_at IS NULL`,
      [messageId, conversationId]
    );
    if (msgResult.rows.length === 0) {
      return res.status(404).json({ error: 'Message not found' });
    }
    const { rows } = await pool.query(
      `SELECT previous_content, edited_at
       FROM message_edit_history
       WHERE message_id = $1
       ORDER BY edited_at DESC`,
      [messageId]
    );
    res.json({
      messageId,
      currentContent: msgResult.rows[0].content,
      editedAt: msgResult.rows[0].edited_at,
      createdAt: msgResult.rows[0].created_at,
      history: rows,
    });
  } catch (error) {
    logger.error('Error loading edit history', { err: error.message });
    if ((primaryMessageEncryption.READ_PRIMARY_MESSAGES || editHistoryEncryption.READ_MESSAGE_EDIT_HISTORY)
      && error.status === 503) return res.status(503).json({ error: 'Message edit history is unavailable', code: error.code });
    res.status(500).json({ error: 'Failed to load edit history' });
  }
};

const GALLERY_SCAN_LIMIT = 500;

// GET /api/messages/conversations/:conversationId/gallery
// Thread-level media, links and files (D-1469): scans every non-deleted
// message in the conversation, not just the loaded page. Each item carries
// its message id so the thread can jump to the source bubble.
const getThreadGallery = async (req, res) => {
  try {
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES) return res.status(503).json({ error: 'Message link gallery is unavailable', code: 'primary_message_encrypted_search_not_available' });
    const userId = req.user.id;
    const { conversationId } = req.params;
    if (!(await assertThreadReader(conversationId, userId))) {
      return res.status(403).json({ error: 'Access denied', code: 'access_denied' });
    }
    // Bounded scan (pool saturation lane): this used to load every
    // message in the conversation, holding a pooled client while the
    // whole history transferred. Newest 500 gallery-bearing messages;
    // `truncated` says so honestly when older items exist.
    const { rows: scannedRows } = await pool.query(
      `SELECT m.id, m.content, m.attachments, m.created_at
       FROM messages m
       WHERE m.conversation_id = $1 AND m.deleted_at IS NULL
         AND (m.attachments <> '[]'::jsonb OR m.content ILIKE '%http%')
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $2`,
      [conversationId, GALLERY_SCAN_LIMIT + 1]
    );
    const galleryTruncated = scannedRows.length > GALLERY_SCAN_LIMIT;
    const rows = galleryTruncated ? scannedRows.slice(0, GALLERY_SCAN_LIMIT) : scannedRows;
    const media = [];
    const files = [];
    const links = [];
    const rawAttachments = [];
    for (const row of rows) {
      const attachments = Array.isArray(row.attachments) ? row.attachments : [];
      for (const att of attachments) {
        if (att && typeof att === 'object' && att.url) {
          rawAttachments.push({ ...att, _messageId: row.id, _createdAt: row.created_at });
        }
      }
      for (const url of extractMessageLinks(row.content)) {
        links.push({ url, messageId: row.id, createdAt: row.created_at });
      }
    }
    // Re-sign keyed attachment URLs exactly like the thread read does, and
    // never leak storage keys to the client.
    const refreshed = await refreshAttachmentUrls(rawAttachments, conversationId);
    for (const att of refreshed) {
      if (!att.url) continue;
      const { _messageId, _createdAt, key, ...rest } = att;
      const item = {
        ...rest,
        filename: att.filename || att.name || null,
        messageId: _messageId,
        createdAt: _createdAt,
      };
      if (isGalleryImageAttachment(att)) media.push(item);
      else files.push(item);
    }
    res.json({ media, files, links, ...(galleryTruncated ? { truncated: true } : {}) });
  } catch (error) {
    logger.error('Error loading thread gallery', { err: error.message });
    res.status(500).json({ error: 'Failed to load gallery' });
  }
};

module.exports = {
  getOrCreateJobConversation,
  getConversations,
  getGuestInquiries,
  getGuestInquiryById,
  getGuestInquiryMessages,
  markGuestInquiryRead,
  uploadGuestInquiryAttachment,
  replyGuestInquiryMessage,
  getOrCreateConversation,
  getConversationMeta,
  getMessages,
  searchMessages,
  sendMessage,
  deleteMessage,
  editMessage,
  addReaction,
  removeReaction,
  getMessageReactions,
  archiveConversation,
  restoreConversation,
  getArchivedConversations,
  uploadAttachment,
  // Slice I (item 90): exported for unit tests of alt-text passthrough.
  normalizeMessageAttachments,
  // Slice B thread reading (items 15, 16, 19, 20).
  starMessage,
  unstarMessage,
  listStarredMessages,
  listAllStarredMessages,
  getEditHistory,
  getThreadGallery,
  listConversationAttachments,
  downloadConversationAttachments,
  // Exported for slice D tests: the stored-attachment kind classifier.
  msgMediaKind,
};

// ── Slice D (items 32, 36): shared-files listing + download-all ──────────

// Same read gate as getMessages: direct participant, active business
// member/owner, booking site contact, or job-crew messenger.
async function assertConversationReadAccess(conversationId, userId) {
  const conv = await pool.query(
    `SELECT c.customer_id, c.helper_id, c.business_id, c.status, c.archived_at FROM conversations c
     WHERE c.id = $1 AND (
       c.customer_id = $2
       OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'view' })}
       OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
       OR (c.business_id IS NOT NULL AND EXISTS(
         SELECT 1 FROM businesses b
         WHERE b.id = c.business_id AND b.user_id = $2 AND b.is_active = TRUE
       ))
       ${bookingSiteContactClause('$1', '$2')}
     )`,
    [conversationId, userId]
  );
  if (conv.rows.length === 0
    && !(await isCrewMessengerForJobConversation(pool, conversationId, userId))) {
    throw new AppError('Access denied', 403, 'access_denied');
  }
}

// Bounded scan (pool saturation lane): newest attachment-bearing
// messages only, with a +1 sentinel so callers can report truncation
// instead of silently presenting a partial list as complete. The old
// query loaded the entire conversation and re-signed URLs row by row
// while holding a pooled client.
const ATTACHMENT_SCAN_LIMIT = 500;

async function collectConversationAttachments(conversationId, { forZip = false } = {}) {
  const { rows: scannedRows } = await pool.query(
    `SELECT m.id AS message_id, m.sender_id, m.created_at, m.attachments
     FROM messages m
     WHERE m.conversation_id = $1 AND m.deleted_at IS NULL
       AND m.attachments <> '[]'::jsonb
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT $2`,
    [conversationId, ATTACHMENT_SCAN_LIMIT + 1]
  );
  const truncated = scannedRows.length > ATTACHMENT_SCAN_LIMIT;
  const rows = truncated ? scannedRows.slice(0, ATTACHMENT_SCAN_LIMIT) : scannedRows;
  const items = [];
  for (const row of rows) {
    const stored = Array.isArray(row.attachments) ? row.attachments : [];
    const refreshed = forZip ? stored : await refreshAttachmentUrls(stored, conversationId);
    refreshed.forEach((att, index) => {
      if (!att || typeof att !== 'object') return;
      if (!forZip && (typeof att.url !== 'string' || !att.url)) return;
      // Zip path: only scoped (or grandfathered legacy) storage keys are
      // ever streamed, mirroring the read-time scope gate above.
      let key = typeof att.key === 'string' ? att.key : null;
      if (forZip) {
        key = key ? scopedChatAttachmentKey(key, conversationId) : null;
        if (!key && att.key && isLegacyChatAttachmentKey(normalizeStorageKey(att.key))) {
          key = normalizeStorageKey(att.key);
        }
        if (!key) return;
      }
      items.push({
        messageId: row.message_id,
        senderId: row.sender_id,
        createdAt: row.created_at,
        index,
        url: forZip ? null : att.url,
        key,
        type: att.type || null,
        filename: att.filename || null,
        size: Number.isFinite(Number(att.size)) && Number(att.size) > 0
          ? Math.trunc(Number(att.size))
          : null,
        caption: typeof att.caption === 'string' ? att.caption : null,
        kind: msgMediaKind(att.type, att.filename),
      });
    });
  }
  return { items, truncated };
}

/**
 * GET /api/messages/conversations/:conversationId/attachments
 * Slice D (item 36): every attachment in the conversation, newest first,
 * with ?type=image|video|pdf|document|other and ?q= (filename/caption)
 * filters. URLs are re-signed on read like getMessages.
 */
async function listConversationAttachments(req, res, next) {
  try {
    const { conversationId } = req.params;
    await assertConversationReadAccess(conversationId, req.user.id);
    const kind = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const collected = await collectConversationAttachments(conversationId);
    let items = collected.items;
    if (['image', 'video', 'pdf', 'document', 'other'].includes(kind)) {
      items = items.filter((item) => item.kind === kind);
    }
    if (q) {
      items = items.filter((item) =>
        String(item.filename || '').toLowerCase().includes(q)
        || String(item.caption || '').toLowerCase().includes(q));
    }
    res.json({ attachments: items, total: items.length, ...(collected.truncated ? { truncated: true } : {}) });
  } catch (error) {
    next(error);
  }
}

const MSG_MEDIA_ZIP_MAX_FILES = 50;
const MSG_MEDIA_ZIP_MAX_BYTES = 100 * 1024 * 1024;

/**
 * GET /api/messages/conversations/:conversationId/attachments/download-all
 * Slice D (item 36): stream every downloadable attachment as one zip.
 * Capped at 50 files / 100 MB of known sizes; legacy data-URL attachments
 * (no storage key) are skipped. Duplicate filenames are suffixed.
 */
async function downloadConversationAttachments(req, res, next) {
  try {
    const { conversationId } = req.params;
    await assertConversationReadAccess(conversationId, req.user.id);
    const { items } = await collectConversationAttachments(conversationId, { forZip: true });
    if (items.length === 0) {
      return res.status(404).json({ error: 'No downloadable files in this conversation', code: 'no_downloadable_attachments' });
    }
    const picked = [];
    let knownBytes = 0;
    for (const item of items.slice(0, MSG_MEDIA_ZIP_MAX_FILES)) {
      if (Number.isFinite(item.size)) {
        if (knownBytes + item.size > MSG_MEDIA_ZIP_MAX_BYTES) break;
        knownBytes += item.size;
      }
      picked.push(item);
    }
    const usedNames = new Set();
    const zipName = (filename) => {
      const base = String(filename || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 200) || 'file';
      if (!usedNames.has(base)) { usedNames.add(base); return base; }
      const dot = base.lastIndexOf('.');
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const ext = dot > 0 ? base.slice(dot) : '';
      let n = 2;
      let candidate = `${stem} (${n})${ext}`;
      while (usedNames.has(candidate)) { n += 1; candidate = `${stem} (${n})${ext}`; }
      usedNames.add(candidate);
      return candidate;
    };
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="conversation-files.zip"');
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (err) => {
      if (!res.headersSent) return next(err);
      try { res.end(); } catch { /* response already streaming */ }
    });
    archive.pipe(res);
    for (const item of picked) {
      const stream = await getObjectStream(item.key);
      if (!stream) continue;
      archive.append(stream, { name: zipName(item.filename || 'file') });
    }
    await archive.finalize();
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/messages/conversations/:conversationId/attachments
 * Upload a file attachment for a conversation message.
 * Returns { url, key, name, size, mimeType } for the frontend to send as a message.
 * Every stored attachment uses a short-lived private download URL.
 */
async function uploadAttachment(req, res) {
  let uploadedKey = null;
  try {
    const userId = req.user.id;
    const { conversationId } = req.params;

    if (!req.file) return res.status(400).json({ error: 'No file provided' });

    // Verify the user is a participant of this conversation
    const conv = await pool.query(
      `SELECT c.customer_id, c.helper_id, c.business_id, c.status, c.archived_at
       FROM conversations c
       WHERE c.id = $1 AND (
         c.customer_id = $2
         OR ${businessHelperPartySql({ alias: 'c', userParam: '$2', action: 'reply' })}
         OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'reply' })})
       )`,
      [conversationId, userId]
    );
    if (conv.rows.length === 0) return res.status(403).json({ error: 'Access denied' });
    // Dec 1 audit batch (A8): no attachments into a blocked or archived
    // thread. Checked before the upload so no file is stored for it.
    if (conv.rows[0].status === 'blocked') return res.status(409).json({ error: 'Conversation is blocked', code: 'conversation_blocked' });
    if (conv.rows[0].status === 'archived' || conv.rows[0].archived_at) return res.status(409).json({ error: 'Conversation is archived', code: 'conversation_archived' });

    const { buffer, originalname, mimetype, size } = req.file;
    uploadedKey = await uploadFile(buffer, chatAttachmentFolder(conversationId), originalname, mimetype);

    // Slice D (item 40): audit-record the scan verdict set by
    // validateFileUpload. Best-effort: a record failure never fails the
    // upload itself (recordScan logs and returns null).
    const scan = req.file.scan && typeof req.file.scan === 'object' ? req.file.scan : null;
    if (scan && scan.clean === true) {
      await recordScan(pool, {
        conversationId,
        filename: originalname,
        mimeType: mimetype,
        sizeBytes: size,
        provider: scan.provider,
        clean: true,
        signature: scan.signature || null,
      });
    }

    if (!uploadedKey) {
      // S3 not configured - return a base64 data-URL fallback (dev only)
      const b64 = buffer.toString('base64');
      return res.json({
        url:      `data:${mimetype};base64,${b64}`,
        key:      null,
        name:     originalname,
        size,
        mimeType: mimetype,
      });
    }

    const url = await getSignedDownloadUrl(uploadedKey, 900);
    if (!url) throw new Error('Signed attachment URL unavailable');

    const key = uploadedKey;
    uploadedKey = null;
    return res.json({ url, key, name: originalname, size, mimeType: mimetype });
  } catch (err) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    logger.error('uploadAttachment error', { err: err.message });
    return res.status(500).json({ error: 'Upload failed' });
  }
}
