'use strict';

const crypto = require('crypto');

// One Door, One Case: the single creation path for support cases.
// A case is a support_conversations row (the survivor record) plus its
// thread in support_conversation_messages. Every door (hub, panel,
// guest, contextual dispute, staff) creates cases through here so the
// shape can never fork again. Spec: oxsteed-support-one-case-spec.md.

const CASE_AREAS = [
  'money_credit',
  'jobs_bookings',
  'food_restaurant',
  'business',
  'account_verification',
  'logistics_stations',
  'technical',
  'safety',
  'other',
];

// Claim windows, unchanged from the ticket SLA era (migration 828 and
// supportCaseSlaJob): the case must be claimed before sla_due_at.
const SLA_WINDOW_MS = {
  urgent: 60 * 60 * 1000,
  high: 4 * 60 * 60 * 1000,
  normal: 24 * 60 * 60 * 1000,
  low: 72 * 60 * 60 * 1000,
};

function normalizeArea(area, category) {
  const raw = String(area || category || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (CASE_AREAS.includes(raw)) return raw;
  if (raw === 'billing') return 'money_credit';
  // Hub registry ids (validation/supportAreas) name the same nine
  // areas with shorter ids; fold them onto the case spellings so a
  // hub submission keeps its area instead of landing in 'other'.
  if (raw === 'jobs') return 'jobs_bookings';
  if (raw === 'account_verify' || raw === 'account' || raw === 'verification') return 'account_verification';
  if (raw === 'logistics_station') return 'logistics_stations';
  if (raw === 'general') return 'other';
  return 'other';
}

function firstLineAsSubject(message, subject) {
  const explicit = String(subject || '').trim();
  if (explicit) return explicit.slice(0, 255);
  const firstLine = String(message || '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  return (firstLine || 'Support request').slice(0, 255);
}

async function createSupportCase(client, {
  userId = null,
  businessId = null,
  name = null,
  email = null,
  subject = null,
  message,
  area = null,
  category = null,
  priority = 'normal',
  linkedType = null,
  linkedId = null,
  metadata = {},
  clientRequestId = null,
  clientMessageId = null,
  channel = 'web_chat',
  now = new Date(),
  systemInitiated = false,
} = {}) {
  const content = String(message || '').trim().slice(0, 10000);
  if (!content) throw new Error('A case needs a first message');

  const safePriority = Object.prototype.hasOwnProperty.call(SLA_WINDOW_MS, priority)
    ? priority
    : 'normal';
  const safeArea = normalizeArea(area, category);
  // Category keeps its own truth (accessibility, dispute, billing)
  // even when it folds onto a broader area for routing.
  const safeCategory = typeof category === 'string' && category.trim()
    ? category.trim().toLowerCase().slice(0, 64)
    : safeArea;
  const safeSubject = firstLineAsSubject(content, subject);
  const guestName = userId ? null : (String(name || '').trim().slice(0, 255) || null);
  const guestEmail = userId
    ? null
    : (String(email || '').trim().toLowerCase().slice(0, 320) || null);
  // Only the internal Marketplace SLA scheduler can originate this kind
  // of case. It must not appear as a guest/customer-authored request.
  if (systemInitiated && (linkedType !== 'marketplace_sla_obligation' || userId || businessId || name || email)) throw new Error('Invalid internal SLA case');
  const slaDueAt = systemInitiated ? null : new Date(now.getTime() + SLA_WINDOW_MS[safePriority]);

  const safeMetadata = metadata && typeof metadata === 'object' ? metadata : {};
  const insert = await client.query(
    clientRequestId
      ? `INSERT INTO support_conversations
           (business_id, customer_id, guest_name, guest_email, subject,
            category, area, priority, status, sla_due_at, linked_type,
            linked_id, metadata, client_request_id, channel, created_at,
            updated_at, last_message_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, $10, $11, $12,
                 $13, $14, $15, $15, $15)
         ON CONFLICT (client_request_id)
         WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING id, case_number, status, priority, created_at`
      : `INSERT INTO support_conversations
           (business_id, customer_id, guest_name, guest_email, subject,
            category, area, priority, status, sla_due_at, linked_type,
            linked_id, metadata, channel, created_at, updated_at,
            last_message_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, $10, $11, $12,
                 $13, $14, $14, $14)
         RETURNING id, case_number, status, priority, created_at`,
    clientRequestId
      ? [
          businessId, userId, guestName, guestEmail, safeSubject,
          safeCategory, safeArea, safePriority, slaDueAt,
          linkedType, linkedId == null ? null : String(linkedId),
          JSON.stringify(safeMetadata), clientRequestId, channel, now,
        ]
      : [
          businessId, userId, guestName, guestEmail, safeSubject,
          safeCategory, safeArea, safePriority, slaDueAt,
          linkedType, linkedId == null ? null : String(linkedId),
          JSON.stringify(safeMetadata), channel, now,
        ],
  );

  let supportCase = insert.rows[0];
  let replayed = false;
  if (!supportCase && clientRequestId) {
    const existing = await client.query(
      `SELECT id, case_number, status, priority, created_at
         FROM support_conversations
        WHERE client_request_id = $1
        LIMIT 1`,
      [clientRequestId],
    );
    supportCase = existing.rows[0];
    replayed = Boolean(supportCase);
  }
  if (!supportCase) throw new Error('Support case could not be created or recovered');

  let messageId = null;
  if (!replayed) {
    const messageInsert = systemInitiated ? await client.query(
      `INSERT INTO support_conversation_messages (conversation_id,sender_id,sender_name,content,is_agent,message_type,created_at,updated_at)
       VALUES($1,NULL,'OxSteed',$2,FALSE,'system',$3,$3) RETURNING id`,[supportCase.id,content,now]) : await client.query(
      clientMessageId
        ? `INSERT INTO support_conversation_messages
             (conversation_id, sender_id, sender_name, sender_email,
              content, is_agent, message_type, client_message_id,
              created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, FALSE, 'text', $6, $7, $7)
           ON CONFLICT (conversation_id, client_message_id)
           WHERE client_message_id IS NOT NULL DO NOTHING
           RETURNING id`
        : `INSERT INTO support_conversation_messages
             (conversation_id, sender_id, sender_name, sender_email,
              content, is_agent, message_type, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, FALSE, 'text', $6, $6)
           RETURNING id`,
      clientMessageId
        ? [supportCase.id, userId, guestName, guestEmail, content, clientMessageId, now]
        : [supportCase.id, userId, guestName, guestEmail, content, now],
    );
    messageId = messageInsert.rows[0]?.id || null;
    await client.query(
      systemInitiated ? 'UPDATE support_conversations SET message_count=1,customer_message_count=0,sla_due_at=NULL,sla_first_response_target=NULL,sla_resolution_target=NULL WHERE id=$1' : `UPDATE support_conversations
          SET message_count = 1, customer_message_count = 1
        WHERE id = $1`,
      [supportCase.id],
    );
  }

  return {
    id: supportCase.id,
    caseNumber: supportCase.case_number,
    // Compatibility for callers built in the ticket era.
    ticket_number: supportCase.case_number,
    status: supportCase.status,
    priority: supportCase.priority,
    created_at: supportCase.created_at,
    messageId,
    replayed,
  };
}

// Guest case access: the emailed link carries a token shown once; only
// its SHA-256 hash is stored on the case (access_token_hash).
function generateCaseAccessToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashCaseAccessToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

module.exports = {
  createSupportCase,
  CASE_AREAS,
  SLA_WINDOW_MS,
  normalizeArea,
  generateCaseAccessToken,
  hashCaseAccessToken,
};
