'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const CASE_CUSTOMER_CONTACT = [{ alias: 'u', prefix: 'customer', fields: { email: 'customer_email' }, deleted: 'null' }];


const pool = require('../db');
const messageEncryption = require('../security/restaurantSupportMessageEncryption');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { getLocationScope, assertLocationAccess } = require('../services/restaurantLocationAccessService');
async function caseFilter(restaurant,userId,params,alias='rsc') {
 const scope=await getLocationScope(restaurant,userId);
 if(scope.mode!=='assigned')return '';
 params.push(scope.location_ids);
 return ` AND EXISTS(SELECT 1 FROM food_orders scope_order WHERE scope_order.id=${alias}.order_id AND scope_order.restaurant_id=${alias}.restaurant_id AND scope_order.location_id=ANY($${params.length}::bigint[]))`;
}
const permissionsService = require('../services/permissionsService');
const { logAdminAction } = require('../services/auditService');
const { withTransaction } = require('../utils/transaction');
const { remainingCents } = require('../services/foodOrderRefundCounter');
const { processExternalRefund } = require('../services/externalRefundService');
const storage = require('../utils/storage');
const { uploadFile, generateKey, getSignedDownloadUrl, extractKeyFromStoredUrl } = storage;
const attachmentEncryption = require('../security/restaurantSupportAttachmentEncryption');
const { safeDownloadName } = require('../utils/storageContentSafety');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const { enqueueStorageDeletion, refreshStagedUploadReservation } = require('../services/storageCleanupService');
const logger = require('../utils/logger');

const ISSUE_TYPES = new Set([
  'missing_item',
  'wrong_item',
  'food_quality',
  'late_order',
  'payment_problem',
  'restaurant_closed',
  'delivery_issue',
  'other',
]);
const STATUS = new Set([
  'new',
  'awaiting_restaurant',
  'awaiting_customer',
  'awaiting_oxsteed',
  'awaiting_runner',
  'investigating',
  'resolution_offered',
  'resolved',
  'closed',
  'reopened',
  'escalated',
  'canceled',
]);
const RESOLUTIONS = new Set([
  'refund',
  'partial_refund',
  'store_credit',
  'replacement_item',
  'remake_order',
  'discount_code',
  'apology_only',
  'no_action',
  'escalate_to_oxsteed',
]);
const SENSITIVE_RE = /\b(allerg(?:y|ic|en)|illness|sick|vomit|poison|unsafe|raw|blood|chok(?:e|ing)|harass|threat|fraud|scam|duplicate charge|missing payment|payment dispute|driver safety)\b/i;

function parsePositiveInt(value) {
  const n = Number.parseInt(String(value), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function normalizeString(value, max = 255) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

function normalizeIssueType(value) {
  const raw = normalizeString(value, 80);
  if (!raw) return null;
  const normalized = raw
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
  const aliases = {
    missing: 'missing_item',
    missing_item: 'missing_item',
    wrong: 'wrong_item',
    wrong_item: 'wrong_item',
    food_quality_issue: 'food_quality',
    food_quality: 'food_quality',
    order_was_late: 'late_order',
    late_order: 'late_order',
    payment_issue: 'payment_problem',
    payment_problem: 'payment_problem',
    restaurant_was_closed: 'restaurant_closed',
    restaurant_closed: 'restaurant_closed',
    delivery: 'delivery_issue',
    delivery_issue: 'delivery_issue',
    something_else: 'other',
    other: 'other',
  };
  return aliases[normalized] || (ISSUE_TYPES.has(normalized) ? normalized : null);
}

function normalizeEnum(value, allowed, fallback) {
  const raw = normalizeString(value, 80);
  return raw && allowed.has(raw) ? raw : fallback;
}

function normalizeLanguage(value) {
  const raw = normalizeString(value, 12);
  return raw || 'en';
}

function normalizeCountry(value) {
  const raw = normalizeString(value, 2);
  return raw ? raw.toUpperCase() : 'US';
}

function normalizeCurrency(value) {
  const raw = normalizeString(value, 3);
  return raw ? raw.toUpperCase() : 'USD';
}

function cents(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function addMinutes(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000);
}

function publicCaseNumber() {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `RS-${stamp}-${random}`;
}

function isSensitiveText(...parts) {
  return SENSITIVE_RE.test(parts.filter(Boolean).join(' '));
}

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function routeIssue(issueType, { description, issueSubtype, cause, requestedResolution } = {}) {
  const sensitiveText = isSensitiveText(issueType, description, issueSubtype, cause, requestedResolution);
  switch (issueType) {
    case 'missing_item':
      return {
        ownerType: 'restaurant',
        status: 'awaiting_restaurant',
        priority: 'normal',
        severity: 'moderate',
        dueAt: addMinutes(30),
        isEscalated: false,
        escalationReason: null,
      };
    case 'wrong_item':
      return {
        ownerType: 'restaurant',
        status: 'awaiting_restaurant',
        priority: 'normal',
        severity: 'moderate',
        dueAt: addMinutes(30),
        isEscalated: false,
        escalationReason: null,
      };
    case 'food_quality':
      return {
        ownerType: sensitiveText ? 'oxsteed' : 'shared',
        status: sensitiveText ? 'awaiting_oxsteed' : 'awaiting_restaurant',
        priority: sensitiveText ? 'urgent' : 'high',
        severity: sensitiveText ? 'safety_sensitive' : 'serious',
        dueAt: addMinutes(30),
        isEscalated: sensitiveText,
        escalationReason: sensitiveText ? 'Safety-sensitive food quality language detected' : 'OxSteed oversight required',
      };
    case 'late_order': {
      const delivery = /\b(delivery|driver|runner|drop[-\s]?off|address)\b/i.test(String(cause || description || ''));
      return {
        ownerType: delivery ? 'runner' : 'restaurant',
        status: delivery ? 'awaiting_runner' : 'awaiting_restaurant',
        priority: 'high',
        severity: 'moderate',
        dueAt: addMinutes(20),
        isEscalated: delivery,
        escalationReason: delivery ? 'Delivery delay requires runner/OxSteed review' : null,
      };
    }
    case 'payment_problem':
      return {
        ownerType: 'oxsteed',
        status: 'awaiting_oxsteed',
        priority: 'high',
        severity: 'payment_sensitive',
        dueAt: addMinutes(24 * 60),
        isEscalated: true,
        escalationReason: 'Payment issue requires OxSteed oversight',
      };
    case 'restaurant_closed':
      return {
        ownerType: 'shared',
        status: 'awaiting_restaurant',
        priority: 'high',
        severity: 'serious',
        dueAt: addMinutes(60),
        isEscalated: true,
        escalationReason: 'Closed restaurant report affects platform trust',
      };
    case 'delivery_issue':
      return {
        ownerType: 'runner',
        status: 'awaiting_runner',
        priority: 'high',
        severity: sensitiveText ? 'safety_sensitive' : 'moderate',
        dueAt: addMinutes(30),
        isEscalated: true,
        escalationReason: sensitiveText ? 'Safety-sensitive delivery issue' : 'Delivery issue requires runner/OxSteed review',
      };
    default:
      return {
        ownerType: 'oxsteed',
        status: 'awaiting_oxsteed',
        priority: sensitiveText ? 'high' : 'normal',
        severity: sensitiveText ? 'safety_sensitive' : 'moderate',
        dueAt: addMinutes(24 * 60),
        isEscalated: sensitiveText,
        escalationReason: sensitiveText ? 'Sensitive language detected' : null,
      };
  }
}

// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// The fast-fail `!restaurantId` guard is preserved here (not inside the
// shared gate) so invalid ids keep this module's exact 404 behavior.
async function requireRestaurantAccess(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return resolveRestaurantAccess(userId, restaurantId);
}

async function assertManage(restaurant, userId) {
  const allowed = await permissionsService.hasRestaurantPermission(restaurant, userId, ['support.manage']);
  if (!allowed) {
    throw new AppError('Support management permission required', 403, 'forbidden');
  }
}

async function assertRespond(restaurant, userId) {
  const allowed = await permissionsService.hasRestaurantPermission(restaurant, userId, ['support.view']);
  if (!allowed) {
    throw new AppError('You do not have permission to respond for this restaurant', 403, 'forbidden');
  }
}

function isAdmin(req) {
  return req.isAdmin || req.isSuperAdmin || ['admin', 'super_admin'].includes(req.user?.role);
}

async function loadCase(client, caseId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT rsc.*, fr.display_name AS restaurant_name, fr.business_id
       FROM restaurant_support_cases rsc
       JOIN food_restaurants fr ON fr.id = rsc.restaurant_id
      WHERE rsc.id = $1 AND rsc.archived_at IS NULL${lock ? ' FOR SHARE OF rsc' : ''}`,
    [caseId]
  );
  return rows[0] || null;
}

async function assertCaseCustomer(client, caseId, userId, options) {
  const supportCase = await loadCase(client, caseId, options);
  if (!supportCase || supportCase.customer_user_id !== userId) {
    throw new AppError('Support case not found', 404, 'case_not_found');
  }
  return supportCase;
}

async function assertCaseRestaurant(client, caseId, restaurantId, userId, { manage = false, respond = false } = {}) {
  const supportCase = await loadCase(client, caseId);
  if (!supportCase || Number(supportCase.restaurant_id) !== Number(restaurantId)) {
    throw new AppError('Support case not found', 404, 'case_not_found');
  }
  const restaurant = await requireRestaurantAccess(userId, restaurantId);
  const scope=await getLocationScope(restaurant,userId);
  if(scope.mode==='assigned'){
    const {rows:[order]}=await client.query('SELECT location_id FROM food_orders WHERE id=$1 AND restaurant_id=$2',[supportCase.order_id,restaurantId]);
    if(!order)throw new AppError('Support case not found',404,'case_not_found');
    await assertLocationAccess(restaurant,userId,order.location_id,client);
  }
  if (manage) await assertManage(restaurant, userId);
  if (respond) await assertRespond(restaurant, userId);
  return { supportCase, restaurant };
}

async function logEvent(client, caseId, { actorUserId = null, actorType = 'system', eventType, oldValue = null, newValue = null, metadata = {} }) {
  await client.query(
    `INSERT INTO restaurant_support_case_events
       (case_id, actor_user_id, actor_type, event_type, old_value, new_value, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [caseId, actorUserId, actorType, eventType, oldValue, newValue, JSON.stringify(metadata || {})]
  );
}

async function enqueueNotification(client, caseId, recipientType, eventType, payload = {}, recipientUserId = null) {
  await client.query(
    `INSERT INTO restaurant_support_notification_events
       (case_id, recipient_user_id, recipient_type, event_type, payload)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [caseId, recipientUserId, recipientType, eventType, JSON.stringify(payload || {})]
  );
}

async function addMessage(client, supportCase, {
  senderUserId,
  senderType,
  message,
  internalNote = false,
  language = 'en',
  clientMessageId = null,
  returnReplay = false,
}) {
  const { row, replayed } = await messageEncryption.insertCaseMessage(client, {
    caseId: supportCase.id, senderUserId, senderType, message, internalNote, language, clientMessageId,
  }, { stage: messageEncryption.STAGE_RESTAURANT_SUPPORT_MESSAGES, read: messageEncryption.READ_RESTAURANT_SUPPORT_MESSAGES });
  if (replayed) return returnReplay ? { row, replayed: true } : row;
  await logEvent(client, supportCase.id, {
    actorUserId: senderUserId,
    actorType: senderType,
    eventType: internalNote ? 'internal_note_added' : 'message_added',
    metadata: { messageId: row.id },
  });
  return returnReplay ? { row, replayed: false } : row;
}

async function getCaseDetails(client, supportCase, view = 'customer', actorId = null) {
  const internalAllowed = view !== 'customer';
  const strict = messageEncryption.READ_RESTAURANT_SUPPORT_MESSAGES;
  const { rows: messageRows } = await client.query(
    `SELECT ${messageEncryption.projection(strict)}
       FROM restaurant_support_case_messages
      WHERE case_id = $1
        AND ($2::boolean OR internal_note = FALSE)
      ORDER BY created_at ASC, id ASC`,
    [supportCase.id, internalAllowed]
  );
  // Enforce the authorized case and visibility again before strict decrypt,
  // even if a future query refactor accidentally returns an unrelated row.
  if (strict && messageRows.some(row => String(row.case_id) !== String(supportCase.id)
      || (!internalAllowed && row.internal_note !== false)))
    throw new AppError('Message unavailable', 503, 'support_message_encryption_unavailable');
  const messages = messageRows.map(row => messageEncryption.presentRow(row, strict));
  if (strict && internalAllowed) await messageEncryption.auditPrivilegedRead(client, { actorId, caseId: supportCase.id, view, messages });
  const { rows: attachmentRows } = await client.query(
    `SELECT *
       FROM restaurant_support_case_attachments
      WHERE case_id = $1
      ORDER BY created_at ASC, id ASC`,
    [supportCase.id]
  );
  // Support-URL re-mint on read: never serve the stored URL as-is. The URL
  // minted at upload lived 7 days, so a leaked link stayed usable for a
  // week. Mint a fresh 900s URL per read (the dispute-evidence precedent)
  // from the stored key, or from a key recovered from a legacy stored URL.
  // A signing failure or an unrecoverable key fails closed with no link:
  // never the stored URL, never an unsigned fallback. This single change
  // point covers the customer, restaurant, and admin case views, which all
  // read through here.
  const attachments = await Promise.all(attachmentRows.map(async (raw) => {
    const row=attachmentEncryption.presentAttachment(raw,{restaurantId:supportCase.restaurant_id});
    if(attachmentEncryption.READ_SUPPORT_ATTACHMENT_ENCRYPTION)return row;
    const key = row.file_key || extractKeyFromStoredUrl(row.file_url);
    if (!key) {
      logger.warn('Support attachment has no recoverable storage key; link withheld', { attachmentId: row.id });
      return { ...row, file_url: null };
    }
    try {
      return { ...row, file_url: await getSignedDownloadUrl(key, 900) };
    } catch (error) {
      logger.warn('Failed to sign support attachment URL; link withheld', { attachmentId: row.id, error: error.message });
      return { ...row, file_url: null };
    }
  }));
  let events = [];
  if (internalAllowed) {
    const result = await client.query(
      `SELECT *
         FROM restaurant_support_case_events
        WHERE case_id = $1
        ORDER BY created_at ASC, id ASC`,
      [supportCase.id]
    );
    events = result.rows;
  }
  return { case: supportCase, messages, attachments, events };
}

async function getOrderForCase(client, orderId, userId, trackingToken = null) {
  if (!orderId) return null;
  const { rows } = await client.query(
    `SELECT fo.*, fr.address_country, fr.currency_code AS restaurant_currency_code, fr.display_name AS restaurant_name
       FROM food_orders fo
       JOIN food_restaurants fr ON fr.id = fo.restaurant_id
      WHERE fo.id = $1`,
    [orderId]
  );
  const order = rows[0];
  if (!order) throw new AppError('Order not found', 404, 'order_not_found');
  const orderTrackingToken = normalizeString(
    order.metadata?.trackingToken || order.metadata?.tracking_token,
    255
  );
  const isOwnedOrder = order.customer_id && order.customer_id === userId;
  const isVerifiedGuestOrder = !order.customer_id
    && orderTrackingToken
    && trackingToken
    && orderTrackingToken === trackingToken;
  if (!isOwnedOrder && !isVerifiedGuestOrder) {
    throw new AppError('Order not found', 404, 'order_not_found');
  }
  return order;
}

async function loadOrderItems(client, orderId) {
  if (!orderId) return [];
  const { rows } = await client.query(
    `SELECT id, menu_item_id, item_name, quantity, unit_price_cents, line_total_cents
       FROM food_order_items
      WHERE order_id = $1
      ORDER BY id ASC`,
    [orderId]
  );
  return rows;
}

// The globally unique client key can collide across customers and tenants.
// A retry is compatible only with the original actor, effective scope and
// normalized creation intent. Lifecycle fields (status, owner, SLA, processed
// refunds, resolutions) can legitimately change and are not creation fields.
function caseCreationDigest(intent) {
  return createHash('sha256').update(JSON.stringify(intent)).digest('hex');
}

function sameCaseScope(row, intent) {
  return Boolean(row && row.customer_user_id === intent.customerUserId
    && String(row.restaurant_id) === intent.restaurantId
    && (row.order_id == null ? null : String(row.order_id)) === intent.orderId);
}

function legacyCaseIntentMatches(row, intent) {
  // Older records never stored the submitted cause. It can change routing
  // even when every stored field matches, so do not guess a replay.
  if (intent.cause !== null) return false;
  const persisted = {
    issueType: row.issue_type,
    issueSubtype: row.issue_subtype ?? null,
    title: row.title,
    description: row.description,
    source: row.source,
    language: row.language,
    customerLocale: row.customer_locale ?? null,
    countryCode: row.country_code,
    currencyCode: row.currency_code,
    requestedResolution: row.requested_resolution ?? null,
    requestedRefundAmountCents: row.requested_refund_amount_cents == null
      ? null : Number(row.requested_refund_amount_cents),
    customerAppVersion: row.metadata?.customerAppVersion ?? null,
  };
  const submitted = {
    issueType: intent.issueType,
    issueSubtype: intent.issueSubtype,
    title: intent.title,
    description: intent.description,
    source: intent.source,
    language: intent.language,
    customerLocale: intent.customerLocale,
    countryCode: intent.countryCode,
    currencyCode: intent.currencyCode,
    requestedResolution: intent.requestedResolution,
    requestedRefundAmountCents: intent.requestedRefundAmountCents,
    customerAppVersion: intent.customerAppVersion,
  };
  return isDeepStrictEqual(persisted, submitted);
}

function caseRetryConflict() {
  // Identical response for inaccessible, absent, or incompatible existing
  // cases. In particular, never return the other actor's ID or metadata.
  return new AppError('Support request conflicts with an existing request', 409, 'support_request_conflict');
}

exports.createCase = async (req, res, next) => {
  try {
    const issueType = normalizeIssueType(req.body.issueType || req.body.issue_type);
    const description = normalizeString(req.body.description || req.body.message, 5000);
    if (!issueType) throw new AppError('Validation failed', 400, 'validation_failed', { issueType: 'Supported issue type is required' });
    if (!description) throw new AppError('Validation failed', 400, 'validation_failed', { description: 'Description is required' });
    const clientRequestId = req.get('Idempotency-Key')
      || req.body.clientRequestId
      || req.body.client_request_id
      || null;
    if (clientRequestId && !isUuid(clientRequestId)) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed');
    }

    const result = await withTransaction(pool, async (client) => {
      const orderId = parsePositiveInt(req.body.orderId || req.body.order_id);
      const trackingToken = normalizeString(req.body.trackingToken || req.body.tracking_token, 255);
      const order = await getOrderForCase(client, orderId, req.user.id, trackingToken);
      const providedRestaurants = [req.body.restaurantId, req.body.restaurant_id].filter(value => value != null && value !== '');
      const submittedRestaurantId = parsePositiveInt(req.body.restaurantId || req.body.restaurant_id);
      const restaurantId = order?.restaurant_id || submittedRestaurantId;
      // An order-only link intentionally derives the restaurant from an
      // authorized order. An explicitly supplied conflicting restaurant is
      // not the same request and must not be silently ignored.
      if (order && providedRestaurants.some(value => String(parsePositiveInt(value)) !== String(restaurantId))) {
        throw new AppError('Validation failed', 400, 'validation_failed', { restaurantId: 'Restaurant must match the order' });
      }
      if (!restaurantId) throw new AppError('Validation failed', 400, 'validation_failed', { restaurantId: 'Restaurant or order is required' });

      const { rows: [restaurant] } = await client.query(
        `SELECT id, display_name, address_country, currency_code
           FROM food_restaurants
          WHERE id = $1`,
        [restaurantId]
      );
      if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');

      const issueSubtype = normalizeString(req.body.issueSubtype || req.body.issue_subtype, 120);
      const requestedResolution = normalizeEnum(req.body.requestedResolution || req.body.requested_resolution, RESOLUTIONS, null);
      const route = routeIssue(issueType, {
        description,
        issueSubtype,
        cause: req.body.cause,
        requestedResolution,
      });
      const orderItems = await loadOrderItems(client, order?.id);
      const orderSnapshot = order ? {
        id: order.id,
        queueNumber: order.queue_number,
        status: order.status,
        fulfillmentType: order.fulfillment_type,
        paymentStatus: order.payment_status,
        totalCents: order.total_cents,
        currencyCode: order.currency_code,
        createdAt: order.created_at,
      } : {};
      const title = normalizeString(req.body.title, 240) || issueType.replace(/_/g, ' ');
      const language = normalizeLanguage(req.body.language || req.body.sender_language || req.user.preferred_language);
      const countryCode = normalizeCountry(req.body.countryCode || req.body.country_code || restaurant.address_country);
      const currencyCode = normalizeCurrency(req.body.currencyCode || req.body.currency_code || order?.currency_code || restaurant.currency_code);
      const source = normalizeString(req.body.source, 40) || 'customer_app';
      const customerLocale = normalizeString(req.body.customerLocale || req.body.customer_locale, 32);
      const requestedRaw = req.body.requestedRefundAmountCents ?? req.body.requested_refund_amount_cents;
      const requestedRefundAmountCents = requestedRaw == null || requestedRaw === '' ? null : Number(requestedRaw);
      if (requestedRefundAmountCents !== null && (!Number.isSafeInteger(requestedRefundAmountCents) || requestedRefundAmountCents <= 0)) {
        throw new AppError('Refund request must be a positive integer amount in minor units', 400, 'invalid_refund_amount');
      }
      if (requestedResolution === 'partial_refund' && requestedRefundAmountCents === null) {
        throw new AppError('Partial refund request needs an amount', 400, 'invalid_refund_amount');
      }
      const customerAppVersion = req.body.appVersion || req.body.app_version || null;
      const creationIntent = {
        customerUserId: req.user.id,
        restaurantId: String(restaurantId),
        orderId: order?.id == null ? null : String(order.id),
        issueType, issueSubtype, title, description, source, language,
        customerLocale, countryCode, currencyCode, requestedResolution,
        requestedRefundAmountCents, customerAppVersion,
        // This original input affects routeIssue but was not persisted. Store
        // only the digest, not the cause itself or a copy of private text.
        cause: req.body.cause ? String(req.body.cause) : null,
      };
      const creationIntentHash = clientRequestId ? caseCreationDigest(creationIntent) : null;


      const { rows: [supportCase] } = await client.query(
        `INSERT INTO restaurant_support_cases
           (public_case_number, order_id, restaurant_id, customer_user_id, issue_type, issue_subtype,
            title, description, status, priority, severity, owner_type, source, language,
            customer_locale, country_code, currency_code, requested_resolution,
            requested_refund_amount_cents, refund_status, credit_status, order_snapshot,
            involved_order_items, is_escalated, escalated_at, escalation_reason, due_at, metadata, client_request_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb,$23::jsonb,$24,$25,$26,$27,$28::jsonb,$29)
         ON CONFLICT (client_request_id)
         WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING *`,
        [
          publicCaseNumber(),
          order?.id || null,
          restaurantId,
          req.user.id,
          issueType,
          issueSubtype,
          title,
          description,
          route.status,
          route.priority,
          route.severity,
          route.ownerType,
          source,
          language,
          customerLocale,
          countryCode,
          currencyCode,
          requestedResolution,
          requestedRefundAmountCents,
          requestedResolution && requestedResolution.includes('refund') ? 'requested' : 'not_requested',
          requestedResolution === 'store_credit' ? 'offered' : 'not_requested',
          JSON.stringify(orderSnapshot),
          JSON.stringify(orderItems),
          route.isEscalated,
          route.isEscalated ? new Date() : null,
          route.escalationReason,
          route.dueAt,
          JSON.stringify({ lowerTrust: !order, customerAppVersion, ...(creationIntentHash ? { creationIntentHash } : {}) }),
          clientRequestId,
        ]
      );

      if (!supportCase && clientRequestId) {
        const { rows: [replay] } = await client.query(
          `SELECT * FROM restaurant_support_cases WHERE client_request_id = $1
              AND customer_user_id = $2
              AND restaurant_id = $3
              AND order_id IS NOT DISTINCT FROM $4::bigint`,
          [clientRequestId, req.user.id, restaurantId, order?.id ?? null]
        );
        if (!sameCaseScope(replay, creationIntent)) throw caseRetryConflict();
        const storedHash = replay.metadata?.creationIntentHash;
        const compatible = storedHash != null
          ? storedHash === creationIntentHash
          : legacyCaseIntentMatches(replay, creationIntent);
        if (!compatible) throw caseRetryConflict();
        return { case: replay, replayed: true };
      }

      if (order && requestedRefundAmountCents !== null &&
          (currencyCode !== normalizeCurrency(order.currency_code) || requestedRefundAmountCents > remainingCents(order.total_cents, order.metadata))) {
        throw new AppError('Refund request exceeds the remaining refundable amount or uses the wrong currency', 400, 'invalid_refund_amount');
      }
      await addMessage(client, supportCase, {
        senderUserId: req.user.id,
        senderType: 'customer',
        message: description,
        language,
        clientMessageId: clientRequestId,
      });
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'customer',
        eventType: 'case_created',
        newValue: supportCase.status,
        metadata: { issueType, ownerType: route.ownerType, orderId: order?.id || null },
      });
      await client.query(
        `INSERT INTO restaurant_support_case_assignments
           (case_id, assigned_to_type, assigned_to_restaurant_id, reason)
         VALUES ($1,$2,$3,$4)`,
        [supportCase.id, route.ownerType, route.ownerType === 'restaurant' || route.ownerType === 'shared' ? restaurantId : null, route.escalationReason]
      );
      await enqueueNotification(client, supportCase.id, 'customer', 'case_created', { publicCaseNumber: supportCase.public_case_number }, req.user.id);
      await enqueueNotification(client, supportCase.id, route.ownerType === 'runner' ? 'runner' : route.ownerType === 'oxsteed' ? 'oxsteed' : 'restaurant', 'new_case_created', {
        publicCaseNumber: supportCase.public_case_number,
        issueType,
        priority: route.priority,
      });
      if (route.isEscalated || route.ownerType === 'shared') {
        await enqueueNotification(client, supportCase.id, 'oxsteed', 'case_escalated', {
          reason: route.escalationReason,
          issueType,
        });
      }
      return { case: supportCase, replayed: false };
    }, 'restaurant_support_create_case');

    res.status(result.replayed ? 200 : 201).json({
      case: result.case,
      expectedResponseTime: result.case.due_at,
      reviewingParty: result.case.owner_type,
    });
  } catch (err) {
    next(err);
  }
};

// Track D (finding 52): every support list paginates with a real total so a
// queue can never silently truncate. limit defaults to 50, caps at 100.
function parseSupportPagination(req) {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  return { limit, offset };
}

exports.listMyCases = async (req, res, next) => {
  try {
    const { limit, offset } = parseSupportPagination(req);
    const [{ rows: countRows }, { rows }] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM restaurant_support_cases
          WHERE customer_user_id = $1 AND archived_at IS NULL`,
        [req.user.id]
      ),
      pool.query(
        `SELECT rsc.*, fr.display_name AS restaurant_name
           FROM restaurant_support_cases rsc
           JOIN food_restaurants fr ON fr.id = rsc.restaurant_id
          WHERE rsc.customer_user_id = $1 AND rsc.archived_at IS NULL
          ORDER BY rsc.created_at DESC, rsc.id DESC
          LIMIT $2 OFFSET $3`,
        [req.user.id, limit, offset]
      ),
    ]);
    res.json({ cases: rows, total: countRows[0]?.total || 0, limit, offset });
  } catch (err) {
    next(err);
  }
};

exports.getMyCase = async (req, res, next) => {
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    const supportCase = await assertCaseCustomer(pool, caseId, req.user.id);
    const details = await getCaseDetails(pool, supportCase, 'customer', req.user.id);
    if (messageEncryption.READ_RESTAURANT_SUPPORT_MESSAGES) await assertCaseCustomer(pool, caseId, req.user.id);
    res.json(details);
  } catch (err) {
    next(err);
  }
};

exports.addCustomerMessage = async (req, res, next) => {
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    const message = normalizeString(req.body.message || req.body.content, 5000);
    if (!message) throw new AppError('Validation failed', 400, 'validation_failed', { message: 'Message is required' });
    const clientMessageId = req.get('Idempotency-Key')
      || req.body.clientMessageId
      || req.body.client_message_id
      || null;
    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
    }
    const result = await withTransaction(pool, async (client) => {
      const supportCase = await assertCaseCustomer(client, caseId, req.user.id);
      const messageResult = await addMessage(client, supportCase, {
        senderUserId: req.user.id,
        senderType: 'customer',
        message,
        language: normalizeLanguage(req.body.language || req.user.preferred_language),
        clientMessageId,
        returnReplay: true,
      });
      if (messageResult.replayed) return messageResult;
      const row = messageResult.row;
      const nextStatus = supportCase.owner_type === 'restaurant' || supportCase.owner_type === 'shared'
        ? 'awaiting_restaurant'
        : supportCase.owner_type === 'runner' ? 'awaiting_runner' : 'awaiting_oxsteed';
      await client.query(
        `UPDATE restaurant_support_cases
            SET status = $2, reopened_at = CASE WHEN status IN ('resolved','closed') THEN NOW() ELSE reopened_at END
          WHERE id = $1`,
        [supportCase.id, nextStatus]
      );
      await enqueueNotification(client, supportCase.id, supportCase.owner_type === 'runner' ? 'runner' : supportCase.owner_type === 'oxsteed' ? 'oxsteed' : 'restaurant', 'customer_replied', { messageId: row.id });
      return { row, replayed: false };
    }, 'restaurant_support_customer_message');
    res.status(result.replayed ? 200 : 201).json({ message: result.row });
  } catch (err) {
    next(err);
  }
};

exports.addAttachment = async (req, res, next) => {
  let uploadedKey = null;
  let shadowKey = null, shadowReserved = false;
  let reserved = false;
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    // Upload-only attachments: a pasted fileUrl bypasses the upload
    // pipeline (malware scan, EXIF strip, quota) and is stored unvalidated.
    // Reject it outright; attachments must come through the file upload.
    const pastedUrl = normalizeString(req.body.fileUrl || req.body.file_url, 2000);
    if (pastedUrl) {
      throw new AppError(
        'Pasted file links are not accepted. Upload the file directly instead.',
        400,
        'pasted_file_url_rejected',
        { fileUrl: 'Upload the file instead of pasting a link' },
      );
    }
    if (!req.file) {
      throw new AppError('Validation failed', 400, 'validation_failed', { file: 'An uploaded file is required' });
    }
    // Do not allocate or write external storage for a case the requester
    // cannot access. Recheck under a row lock before inserting below.
    const preflightCase=await assertCaseCustomer(pool, caseId, req.user.id);
    uploadedKey = generateKey('restaurant-support-cases', req.file.originalname, req.file.buffer);
    // Reserve reference-aware cleanup before the possibly ambiguous object
    // write and DB commit. A failed or uncertain request must never directly
    // delete an object that a committed support attachment may reference.
    if (!(await enqueueStorageDeletion(uploadedKey, 'restaurant-support-attachment-staged', { graceHours: 24 }))) {
      throw new AppError('Upload temporarily unavailable', 503, 'upload_failed');
    }
    reserved = true;
    const staged=attachmentEncryption.STAGE_SUPPORT_ATTACHMENT_ENCRYPTION;
    const fileType=normalizeString(req.file.detectedMime || req.file.mimetype,120);
    const size=Number.isSafeInteger(req.file.size)?req.file.size:null;
    const attachmentType=normalizeEnum(req.body.attachmentType || req.body.attachment_type,new Set(['photo','receipt','document','proof']),'photo');
    const fileName=normalizeString(req.file.originalname,255);
    let stagedRow=null;
    if(staged){
      attachmentEncryption.explicitKey();
      // Allocate the actual BIGSERIAL id before sealing, without inventing
      // a row or mutating an existing record. Sequence gaps are harmless.
      const {rows:[allocated]}=await pool.query("SELECT nextval(pg_get_serial_sequence('restaurant_support_case_attachments','id')) AS id");
      stagedRow={id:allocated.id,case_id:preflightCase.id,restaurant_id:preflightCase.restaurant_id,
        file_key:uploadedKey,file_size:size,file_type:fileType,attachment_type:attachmentType};
      attachmentEncryption.scope(stagedRow);
      shadowKey=attachmentEncryption.createShadowKey();
      await attachmentEncryption.reserve(shadowKey,enqueueStorageDeletion);
      shadowReserved=true;
    }
    const stored=staged?await attachmentEncryption.putBounded(storage,uploadedKey,req.file.buffer,req.file.detectedMime||req.file.mimetype,{originalName:fileName}):
      await uploadFile(uploadedKey, req.file.buffer, req.file.detectedMime || req.file.mimetype,
        { originalName: normalizeString(req.file.originalname, 255) });
    if (stored !== uploadedKey) {
      throw new AppError('Validation failed', 400, 'validation_failed', { file: 'The file could not be stored' });
    }
    if(staged)await attachmentEncryption.prepareShadow({row:stagedRow,bytes:req.file.buffer,key:shadowKey,storage});
    // Support-URL re-mint on read: store the key, not a long-lived signed
    // URL. file_url holds the private:// key reference (the convention the
    // dispute-evidence and business-message attachment tables already use);
    // the read path mints a fresh short-lived URL per read. The upload
    // response still carries a usable fresh URL, minted here for this
    // response only and never stored.
    const result = await withTransaction(pool, async (client) => {
      // Fence the reservation against the cleanup worker. An expired or
      // already-processed reservation cannot authorize a new attachment.
      if(staged)await attachmentEncryption.lockReservations(client,[uploadedKey,shadowKey]);
      else {
        const { rows: reservation } = await client.query(
          `SELECT id FROM storage_deletion_queue
            WHERE storage_key = $1 AND reason = $2 AND deleted_at IS NULL AND not_before > clock_timestamp()
            FOR UPDATE`, [uploadedKey, 'restaurant-support-attachment-staged']);
        if (!reservation.length) throw new AppError('Upload temporarily unavailable', 503, 'upload_failed');
      }
      // Reauthorize and hold the live case row until the insert commits.
      const supportCase = await assertCaseCustomer(client, caseId, req.user.id, { lock: true });
      if(staged&&(String(supportCase.id)!==String(stagedRow.case_id)||String(supportCase.restaurant_id)!==String(stagedRow.restaurant_id)))
        throw new AppError('Upload temporarily unavailable',503,'upload_failed');
      const { rows: [attachment] } = staged ? await client.query(
        `INSERT INTO restaurant_support_case_attachments
           (id,case_id,uploaded_by_user_id,file_key,file_url,file_type,file_name,file_size,attachment_type,
            encrypted_storage_key,encrypted_payload_format,encrypted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW()) RETURNING *`,
        [stagedRow.id,supportCase.id,req.user.id,uploadedKey,`private://${uploadedKey}`,fileType,fileName,size,attachmentType,shadowKey,attachmentEncryption.FORMAT]
      ) : await client.query(
        `INSERT INTO restaurant_support_case_attachments
           (case_id, uploaded_by_user_id, file_key, file_url, file_type, file_name, file_size, attachment_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
          supportCase.id,
          req.user.id,
          uploadedKey,
          `private://${uploadedKey}`,
          normalizeString(req.file.detectedMime || req.file.mimetype, 120),
          normalizeString(req.file.originalname, 255),
          Number.isSafeInteger(req.file.size) ? req.file.size : null,
          normalizeEnum(req.body.attachmentType || req.body.attachment_type, new Set(['photo', 'receipt', 'document', 'proof']), 'photo'),
        ]
      );
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'customer',
        eventType: 'attachment_added',
        metadata: { attachmentId: attachment.id },
      });
      return attachment;
    }, 'restaurant_support_attachment');
    let responseAttachment = attachmentEncryption.presentAttachment(result,{restaurantId:preflightCase.restaurant_id});
    if(attachmentEncryption.READ_SUPPORT_ATTACHMENT_ENCRYPTION)return res.status(201).json({attachment:responseAttachment});
    try {
      responseAttachment = { ...responseAttachment, file_url: await getSignedDownloadUrl(uploadedKey, 900) };
    } catch (error) {
      logger.warn('Failed to sign new support attachment URL for upload response', { attachmentId: result.id, error: error.message });
      responseAttachment = { ...responseAttachment, file_url: null };
    }
    res.status(201).json({ attachment: responseAttachment });
  } catch (err) {
    // Refresh the delayed reservation after a failed/uncertain or very
    // late upload. The cleanup worker still rechecks durable references.
    // A process death after an exceptionally delayed remote put needs an
    // aged-object reconciliation, never a direct delete here.
    if (reserved && uploadedKey) await refreshStagedUploadReservation(uploadedKey, 'restaurant-support-attachment-staged', { graceHours: 24 });
    if (shadowReserved && shadowKey) await refreshStagedUploadReservation(shadowKey,attachmentEncryption.REASON,{graceHours:24});
    if(err.code?.startsWith('support_attachment_encryption_'))return next(new AppError('Upload temporarily unavailable',503,'upload_failed'));
    next(err);
  }
};

// Each route has the identical existing customer/merchant/admin middleware
// and case-detail scope. No storage key or bearer URL accepts user input.
function strictRouteId(value){
  const text=String(value??'');
  if(!/^[1-9][0-9]{0,18}$/.test(text)||BigInt(text)>9223372036854775807n)
    throw new AppError('Attachment not found',404,'attachment_not_found');
  return text;
}
async function loadAuthorizedAttachment(req,view,actorId){
  const caseId=strictRouteId(req.params.caseId),attachmentId=strictRouteId(req.params.attachmentId);
  const {rows:[actor]}=await pool.query('SELECT id,role,is_active,COALESCE(totp_enabled,FALSE) AS totp_enabled FROM users WHERE id=$1 AND deleted_at IS NULL AND is_active=TRUE',[actorId]);
  if(!actor||actor.id!==actorId||actor.is_active!==true)throw new AppError('Attachment not found',404,'attachment_not_found');
  let supportCase;
  if(view==='customer') supportCase=await assertCaseCustomer(pool,caseId,actorId);
  else if(view==='restaurant'){
    const restaurantId=strictRouteId(req.params.restaurantId);
    // Scope helper's existing numeric API must not collapse two bigint ids.
    if(!Number.isSafeInteger(Number(restaurantId)))throw new AppError('Attachment not found',404,'attachment_not_found');
    ({supportCase}=await assertCaseRestaurant(pool,caseId,Number(restaurantId),actorId,{respond:true}));
    if(String(supportCase.restaurant_id)!==restaurantId)throw new AppError('Attachment not found',404,'attachment_not_found');
  }else{
    // Recheck the existing admin/TOTP/global manage_support predicate
    // against fresh live data on both sides of asynchronous storage I/O.
    if(req.isImpersonated||!actor.totp_enabled||!['admin','super_admin'].includes(actor.role)
      ||(actor.role!=='super_admin'&&!await hasGlobalGrant(actorId,'manage_support')))
      throw new AppError('Attachment not found',404,'attachment_not_found');
    supportCase=await loadCase(pool,caseId);
  }
  if(!supportCase||String(supportCase.id)!==caseId)throw new AppError('Attachment not found',404,'attachment_not_found');
  const params=[attachmentId,caseId,supportCase.restaurant_id];
  // Keep the case identity/scope that was just authorized in the final
  // row query too; a moved case or changed assigned order is not authority.
  const scopePredicate=view==='customer'?(params.push(actorId),' AND rsc.customer_user_id=$4'):
    view==='restaurant'?(params.push(supportCase.order_id??null),' AND rsc.order_id IS NOT DISTINCT FROM $4'):'';
  const {rows:[row]}=await pool.query(`SELECT a.*,rsc.restaurant_id
      FROM restaurant_support_case_attachments a JOIN restaurant_support_cases rsc ON rsc.id=a.case_id
      WHERE a.id=$1 AND a.case_id=$2 AND rsc.archived_at IS NULL AND rsc.restaurant_id=$3${scopePredicate}`,params);
  if(!row||String(row.id)!==attachmentId||String(row.case_id)!==caseId)throw new AppError('Attachment not found',404,'attachment_not_found');
  return row;
}
const downloadAttachment=view=>async(req,res,next)=>{
  try{
    if(!attachmentEncryption.READ_SUPPORT_ATTACHMENT_ENCRYPTION)throw new AppError('Attachment not found',404,'attachment_not_found');
    const actorId=req.user?.id;
    const row=await loadAuthorizedAttachment(req,view,actorId);
    await attachmentEncryption.readShadow({row,storage},async bytes=>{
      const current=await loadAuthorizedAttachment(req,view,actorId);
      if(!attachmentEncryption.sameScope(row,current)||!attachmentEncryption.hasShadow(current)
        ||current.encrypted_storage_key!==row.encrypted_storage_key||current.encrypted_payload_format!==row.encrypted_payload_format)
        throw new AppError('Attachment unavailable',409,'attachment_unavailable');
      if(res.destroyed)return;
      res.set('Cache-Control','private, no-store');
      res.set('X-Content-Type-Options','nosniff');
      res.set('Content-Disposition',`attachment; filename="${safeDownloadName(current.file_name||'support-attachment')}"`);
      res.set('Content-Length',String(bytes.length));
      res.set('Content-Security-Policy',"default-src 'none'; sandbox");
      res.type('application/octet-stream');
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);res.off('finish',done);res.off('close',done);resolve();};
        const timer=setTimeout(()=>res.destroy(),120000);
        res.once('finish',done);res.once('close',done);
        try{res.end(bytes);}catch{res.destroy();done();}
      });
    });
  }catch(error){
    if(error.code?.startsWith('support_attachment_encryption_'))return next(new AppError('Attachment unavailable',503,'attachment_unavailable'));
    next(error);
  }
};
exports.downloadCustomerAttachment=downloadAttachment('customer');
exports.downloadRestaurantAttachment=downloadAttachment('restaurant');
exports.downloadAdminAttachment=downloadAttachment('admin');

exports.reopenCase = async (req, res, next) => {
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    const reason = normalizeString(req.body.reason || req.body.message, 2000) || 'Customer reopened case';
    const result = await withTransaction(pool, async (client) => {
      const supportCase = await assertCaseCustomer(client, caseId, req.user.id);
      if (!['resolved', 'closed'].includes(supportCase.status)) {
        throw new AppError('Only resolved or closed cases can be reopened', 409, 'case_not_reopenable');
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_support_cases
            SET status = 'reopened',
                is_escalated = TRUE,
                escalated_at = COALESCE(escalated_at, NOW()),
                escalation_reason = COALESCE(escalation_reason, $2),
                reopened_at = NOW(),
                owner_type = CASE WHEN owner_type = 'restaurant' THEN 'shared' ELSE owner_type END
          WHERE id = $1
          RETURNING *`,
        [supportCase.id, reason]
      );
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'customer',
        eventType: 'case_reopened',
        oldValue: supportCase.status,
        newValue: 'reopened',
        metadata: { reason },
      });
      await enqueueNotification(client, supportCase.id, 'oxsteed', 'case_reopened', { reason });
      return updated;
    }, 'restaurant_support_reopen');
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.acceptResolution = async (req, res, next) => {
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    const { rows: [caseForPayment] } = await pool.query(`
      SELECT rsc.*, fo.total_cents, fo.currency_code, fo.payment_status, fo.stripe_payment_intent_id,
             fr.stripe_account_id
      FROM restaurant_support_cases rsc
      LEFT JOIN food_orders fo ON fo.id = rsc.order_id
      LEFT JOIN food_restaurants fr ON fr.id = rsc.restaurant_id
      WHERE rsc.id = $1 AND rsc.customer_user_id = $2
    `, [caseId, req.user.id]);
    if (!caseForPayment) throw new AppError('Support case not found', 404, 'case_not_found');
    if (caseForPayment.status !== 'resolution_offered') {
      throw new AppError('No resolution is currently awaiting acceptance', 409, 'no_resolution_offered');
    }

    const needsRefund = ['refund', 'partial_refund'].includes(caseForPayment.final_resolution);
    // Finding 1: a store-credit resolution must actually credit the
    // restaurant customer wallet. The amount is the admin/restaurant-set
    // store-credit amount, falling back to the offered resolution amount.
    const needsStoreCredit = caseForPayment.final_resolution === 'store_credit';
    const storeCreditAmountCents = needsStoreCredit
      ? Number(caseForPayment.store_credit_amount_cents ?? caseForPayment.resolution_amount_cents)
      : null;
    if (needsStoreCredit) {
      if (!Number.isInteger(storeCreditAmountCents) || storeCreditAmountCents <= 0) {
        throw new AppError('The offered store credit amount is invalid', 400, 'invalid_store_credit_amount');
      }
      if (!caseForPayment.customer_user_id) {
        throw new AppError('This case has no customer wallet to credit', 409, 'store_credit_no_customer');
      }
    }
    let processorRefundId = caseForPayment.refund_status === 'processed'
      ? caseForPayment.payment_transaction_id
      : null;
    let refundAmountCents = null;
    if (needsRefund && !processorRefundId) {
      if (caseForPayment.refund_status !== 'approved') {
        throw new AppError('Refund approval is still pending', 409, 'refund_not_approved');
      }
      if (caseForPayment.payment_status !== 'paid' || !caseForPayment.stripe_payment_intent_id) {
        throw new AppError('The order payment is not refundable', 409, 'payment_not_refundable');
      }
      const originalCents = Number(caseForPayment.total_cents);
      refundAmountCents = caseForPayment.final_resolution === 'partial_refund'
        ? Number(caseForPayment.approved_refund_amount_cents)
        : originalCents;
      if (!Number.isInteger(originalCents) || originalCents <= 0 || !Number.isInteger(refundAmountCents)
        || refundAmountCents <= 0 || refundAmountCents > originalCents) {
        throw new AppError('Refund amount is invalid', 400, 'invalid_refund_amount');
      }
      try {
        const refundResult = await processExternalRefund({
          rail: 'restaurant_support',
          referenceId: caseId,
          paymentIntentId: caseForPayment.stripe_payment_intent_id,
          stripeAccountId: caseForPayment.stripe_account_id,
          amountCents: refundAmountCents,
          currency: caseForPayment.currency_code || 'USD',
          reason: `Restaurant support case ${caseId}: ${caseForPayment.final_resolution}`,
          actorUserId: req.user.id,
          requestId: `restaurant-support-refund-${caseId}-${refundAmountCents}`,
          // P3-3-F07: the customer learns their refund was issued (in-app + email).
          metadata: {
            order_id: caseForPayment.order_id,
            final_resolution: caseForPayment.final_resolution,
            notify_user_id: caseForPayment.customer_user_id || null,
            action_url: '/support',
          },
        });
        if (refundResult.attempt.status !== 'succeeded') {
          return res.status(202).json({
            message: 'Refund accepted for payment-provider reconciliation. The resolution remains pending.',
            refundStatus: refundResult.attempt.status,
            refundAttemptId: refundResult.attempt.id,
          });
        }
        processorRefundId = refundResult.attempt.provider_refund_id;
      } catch (refundError) {
        logger.error('Restaurant support refund failed at payment processor', {
          caseId,
          error: refundError.message,
        });
        throw new AppError(refundError.message || 'Refund failed with payment processor. The resolution was not accepted.', refundError.status || 502, refundError.code || 'external_refund_error');
      }
    }

    const result = await withTransaction(pool, async (client) => {
      const supportCase = await assertCaseCustomer(client, caseId, req.user.id);
      if (supportCase.status !== 'resolution_offered') {
        throw new AppError('No resolution is currently awaiting acceptance', 409, 'no_resolution_offered');
      }
      // Finding 1, fail closed: the wallet credit lands in the SAME
      // transaction as the resolve. If the credit throws (suspended wallet,
      // balance limit, ledger error), the transaction rolls back and the
      // case is NOT marked resolved. The ledger call is idempotent per
      // case, so a retried accept replays instead of double-crediting.
      let storeCreditEntry = null;
      const alreadyIssued = supportCase.credit_status === 'issued';
      if (needsStoreCredit && !alreadyIssued) {
        const { creditFoodWallet } = require('../services/foodWalletService');
        const creditResult = await creditFoodWallet(client, {
          restaurantId: supportCase.restaurant_id,
          customerId: supportCase.customer_user_id,
          currencyCode: supportCase.currency_code || caseForPayment.currency_code || 'USD',
          amountCents: storeCreditAmountCents,
          description: `Store credit for support case ${supportCase.public_case_number || supportCase.id}`,
          referenceType: 'restaurant_support_store_credit',
          referenceId: String(supportCase.id),
          idempotencyKey: `restaurant-support-store-credit-${supportCase.id}`,
          createdByUserId: req.user.id,
          correlationId: `restaurant-support-store-credit-${supportCase.id}`,
          actorType: 'system',
          metadata: { caseId: supportCase.id, orderId: supportCase.order_id || null },
        });
        storeCreditEntry = creditResult.entry || null;
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_support_cases
            SET status = 'resolved',
                resolved_at = NOW(),
                refund_status = CASE WHEN $2 IS NOT NULL THEN 'processed' ELSE refund_status END,
                credit_status = CASE WHEN $3 THEN 'issued' ELSE credit_status END,
                payment_transaction_id = COALESCE($2, payment_transaction_id)
          WHERE id = $1
          RETURNING *`,
        [supportCase.id, processorRefundId, needsStoreCredit]
      );
      if (processorRefundId && supportCase.final_resolution === 'refund' && supportCase.order_id) {
        const refundUpdate = await client.query(
          `UPDATE food_orders
              SET status = 'refunded', payment_status = 'refunded', updated_at = NOW()
            WHERE id = $1 AND payment_status = 'paid'`,
          [supportCase.order_id]
        );
        if (refundUpdate.rowCount > 0) {
          await require('../growth/emit').emitDomainEvent(client, 'food.order_refunded', require('../growth/emit').foodEventProps({ restaurant_id: supportCase.restaurant_id }), { userId: req.user.id, req });
        }
      }
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'customer',
        eventType: 'resolution_accepted',
        oldValue: supportCase.status,
        newValue: 'resolved',
        metadata: {
          ...(processorRefundId ? { stripeRefundId: processorRefundId, refundAmountCents } : {}),
          ...(needsStoreCredit ? { storeCreditAmountCents, walletLedgerEntryId: storeCreditEntry ? String(storeCreditEntry.id) : null } : {}),
        },
      });
      await enqueueNotification(client, supportCase.id, 'restaurant', 'resolution_accepted', {});
      return updated;
    }, 'restaurant_support_accept_resolution');
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.listRestaurantCases = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRespond(restaurant, req.user.id);
    const status = normalizeString(req.query.status, 40);
    const values = [restaurantId];
    let where = 'rsc.restaurant_id = $1 AND rsc.archived_at IS NULL';
    where += await caseFilter(restaurant,req.user.id,values);
    if (status && STATUS.has(status)) {
      values.push(status);
      where += ` AND rsc.status = $${values.length}`;
    }
    const { limit, offset } = parseSupportPagination(req);
    const [{ rows: countRows }, { rows }] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM restaurant_support_cases rsc
          WHERE ${where}`,
        values
      ),
      pool.query(
        `SELECT rsc.*, ${contactRead.projectJoined(CASE_CUSTOMER_CONTACT)}, u.first_name AS customer_first_name, u.last_name AS customer_last_name
           FROM restaurant_support_cases rsc
           LEFT JOIN users u ON u.id = rsc.customer_user_id
          WHERE ${where}
          ORDER BY rsc.due_at ASC NULLS LAST, rsc.created_at DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset]
      ),
    ]);
    res.json({ cases: rows.map(row => contactRead.hydrateJoined(row, CASE_CUSTOMER_CONTACT)), total: countRows[0]?.total || 0, limit, offset });
  } catch (err) {
    next(err);
  }
};

exports.getRestaurantCase = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const caseId = parsePositiveInt(req.params.caseId);
    const { supportCase } = await assertCaseRestaurant(pool, caseId, restaurantId, req.user.id, { respond: true });
    const details = await getCaseDetails(pool, supportCase, 'restaurant', req.user.id);
    if (messageEncryption.READ_RESTAURANT_SUPPORT_MESSAGES)
      await assertCaseRestaurant(pool, caseId, restaurantId, req.user.id, { respond: true });
    res.json(details);
  } catch (err) {
    next(err);
  }
};

exports.restaurantRespond = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const caseId = parsePositiveInt(req.params.caseId);
    const message = normalizeString(req.body.message || req.body.content, 5000);
    if (!message) throw new AppError('Validation failed', 400, 'validation_failed', { message: 'Message is required' });
    const clientMessageId = req.get('Idempotency-Key')
      || req.body.clientMessageId
      || req.body.client_message_id
      || null;
    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
    }
    const result = await withTransaction(pool, async (client) => {
      const { supportCase } = await assertCaseRestaurant(client, caseId, restaurantId, req.user.id, { respond: true });
      const messageResult = await addMessage(client, supportCase, {
        senderUserId: req.user.id,
        senderType: 'restaurant',
        message,
        language: normalizeLanguage(req.body.language),
        clientMessageId,
        returnReplay: true,
      });
      if (messageResult.replayed) return { message: messageResult.row, replayed: true };
      const row = messageResult.row;
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_support_cases
            SET status = 'awaiting_customer',
                first_response_at = COALESCE(first_response_at, NOW())
          WHERE id = $1
          RETURNING *`,
        [supportCase.id]
      );
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'restaurant',
        eventType: 'restaurant_responded',
        metadata: { messageId: row.id },
      });
      await enqueueNotification(client, supportCase.id, 'customer', 'restaurant_responded', { messageId: row.id }, supportCase.customer_user_id);
      return { updated, message: row, replayed: false };
    }, 'restaurant_support_restaurant_respond');
    res.json({ case: result.updated || null, message: result.message });
  } catch (err) {
    next(err);
  }
};

exports.restaurantInternalNote = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const caseId = parsePositiveInt(req.params.caseId);
    const message = normalizeString(req.body.message || req.body.note, 5000);
    if (!message) throw new AppError('Validation failed', 400, 'validation_failed', { message: 'Note is required' });
    const result = await withTransaction(pool, async (client) => {
      const { supportCase } = await assertCaseRestaurant(client, caseId, restaurantId, req.user.id, { respond: true });
      return addMessage(client, supportCase, {
        senderUserId: req.user.id,
        senderType: 'restaurant',
        message,
        internalNote: true,
      });
    }, 'restaurant_support_internal_note');
    res.status(201).json({ message: result });
  } catch (err) {
    next(err);
  }
};

exports.restaurantAssign = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const caseId = parsePositiveInt(req.params.caseId);
    const assignedToUserId = normalizeString(req.body.assignedToUserId || req.body.assigned_to_user_id, 80);
    const reason = normalizeString(req.body.reason, 1000);
    const result = await withTransaction(pool, async (client) => {
      const { supportCase } = await assertCaseRestaurant(client, caseId, restaurantId, req.user.id, { manage: true });
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_support_cases SET assigned_to_user_id = $2 WHERE id = $1 RETURNING *`,
        [supportCase.id, assignedToUserId || null]
      );
      await client.query(
        `INSERT INTO restaurant_support_case_assignments
           (case_id, assigned_to_type, assigned_to_user_id, assigned_to_restaurant_id, assigned_by_user_id, reason)
         VALUES ($1,'restaurant',$2,$3,$4,$5)`,
        [supportCase.id, assignedToUserId || null, restaurantId, req.user.id, reason]
      );
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'restaurant',
        eventType: 'case_assigned',
        oldValue: supportCase.assigned_to_user_id,
        newValue: assignedToUserId,
        metadata: { reason },
      });
      return updated;
    }, 'restaurant_support_assign');
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.restaurantOfferResolution = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const caseId = parsePositiveInt(req.params.caseId);
    const resolution = normalizeEnum(req.body.resolution || req.body.finalResolution || req.body.final_resolution, RESOLUTIONS, null);
    if (!resolution) throw new AppError('Validation failed', 400, 'validation_failed', { resolution: 'Supported resolution is required' });
    const amount = cents(req.body.amountCents ?? req.body.amount_cents ?? req.body.resolutionAmountCents);
    const result = await withTransaction(pool, async (client) => {
      const { supportCase } = await assertCaseRestaurant(client, caseId, restaurantId, req.user.id, { manage: true });
      if (['payment_sensitive', 'fraud_sensitive'].includes(supportCase.severity) || supportCase.issue_type === 'payment_problem') {
        throw new AppError('OxSteed approval is required for payment-sensitive cases', 403, 'oxsteed_approval_required');
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_support_cases
            SET status = 'resolution_offered',
                final_resolution = $2,
                resolution_amount_cents = $3,
                credit_status = CASE WHEN $2 = 'store_credit' THEN 'offered' ELSE credit_status END,
                refund_status = CASE WHEN $2 IN ('refund','partial_refund') THEN 'pending_approval' ELSE refund_status END
          WHERE id = $1
          RETURNING *`,
        [supportCase.id, resolution, amount]
      );
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'restaurant',
        eventType: 'resolution_offered',
        oldValue: supportCase.final_resolution,
        newValue: resolution,
        metadata: { amountCents: amount },
      });
      await enqueueNotification(client, supportCase.id, 'customer', 'resolution_offered', { resolution, amountCents: amount }, supportCase.customer_user_id);
      return updated;
    }, 'restaurant_support_offer_resolution');
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.restaurantResolve = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const caseId = parsePositiveInt(req.params.caseId);
    const note = normalizeString(req.body.note || req.body.resolutionNote || req.body.resolution_note, 3000);
    const result = await withTransaction(pool, async (client) => {
      const { supportCase } = await assertCaseRestaurant(client, caseId, restaurantId, req.user.id, { manage: true });
      if (supportCase.is_escalated && supportCase.owner_type === 'oxsteed') {
        throw new AppError('OxSteed owns this escalated case', 403, 'oxsteed_owned_case');
      }
      // Finding 6: a restaurant must not resolve a case out from under an
      // offered or pending refund. The customer accept path (or an admin
      // decision) owns those states, not a restaurant resolve.
      if (supportCase.status === 'resolution_offered'
        || ['pending_approval', 'approved'].includes(supportCase.refund_status)) {
        throw new AppError(
          'This case cannot be resolved while a refund is offered or pending approval',
          409,
          'case_refund_pending'
        );
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_support_cases
            SET status = 'resolved',
                resolved_at = NOW(),
                final_resolution = COALESCE(final_resolution, $2)
          WHERE id = $1
          RETURNING *`,
        [supportCase.id, note ? 'apology_only' : supportCase.final_resolution]
      );
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'restaurant',
        eventType: 'case_resolved',
        oldValue: supportCase.status,
        newValue: 'resolved',
        metadata: { note },
      });
      if (note) {
        await addMessage(client, supportCase, {
          senderUserId: req.user.id,
          senderType: 'restaurant',
          message: note,
        });
      }
      await enqueueNotification(client, supportCase.id, 'customer', 'case_resolved', {}, supportCase.customer_user_id);
      return updated;
    }, 'restaurant_support_resolve');
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.restaurantEscalate = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const caseId = parsePositiveInt(req.params.caseId);
    const reason = normalizeString(req.body.reason, 2000) || 'Restaurant escalated to OxSteed';
    const result = await withTransaction(pool, async (client) => {
      const { supportCase } = await assertCaseRestaurant(client, caseId, restaurantId, req.user.id, { respond: true });
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_support_cases
            SET status = 'escalated',
                owner_type = 'oxsteed',
                is_escalated = TRUE,
                escalated_at = COALESCE(escalated_at, NOW()),
                escalation_reason = $2
          WHERE id = $1
          RETURNING *`,
        [supportCase.id, reason]
      );
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'restaurant',
        eventType: 'escalated',
        oldValue: supportCase.owner_type,
        newValue: 'oxsteed',
        metadata: { reason },
      });
      await enqueueNotification(client, supportCase.id, 'oxsteed', 'case_escalated', { reason });
      return updated;
    }, 'restaurant_support_escalate');
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.getRestaurantSummary = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant=await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRespond(restaurant,req.user.id);
    const params=[restaurantId],storeFilter=await caseFilter(restaurant,req.user.id,params,'restaurant_support_cases');
    const { rows: [counts] } = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('new','awaiting_restaurant','reopened'))::int AS new_cases,
         COUNT(*) FILTER (WHERE due_at < NOW() AND status NOT IN ('resolved','closed','canceled'))::int AS overdue_cases,
         COUNT(*) FILTER (WHERE is_escalated = TRUE)::int AS escalated_cases,
         COUNT(*) FILTER (WHERE priority IN ('high','urgent') AND status NOT IN ('resolved','closed','canceled'))::int AS high_priority_cases,
         COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed','canceled'))::int AS unresolved_cases
       FROM restaurant_support_cases
       WHERE restaurant_id = $1 AND archived_at IS NULL${storeFilter}`,
      params
    );
    const { rows: byIssueType } = await pool.query(
      `SELECT issue_type, COUNT(*)::int AS count
         FROM restaurant_support_cases
        WHERE restaurant_id = $1 AND archived_at IS NULL
        ${storeFilter}
        GROUP BY issue_type
        ORDER BY count DESC`,
      params
    );
    const { rows: [response] } = await pool.query(
      `SELECT AVG(EXTRACT(EPOCH FROM (first_response_at - created_at)) / 60.0) AS average_response_minutes
         FROM restaurant_support_cases
        WHERE restaurant_id = $1 AND first_response_at IS NOT NULL${storeFilter}`,
      params
    );
    res.json({
      summary: {
        ...counts,
        average_response_minutes: response?.average_response_minutes ? Number(response.average_response_minutes) : null,
        by_issue_type: byIssueType,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.adminListCases = async (req, res, next) => {
  try {
    const values = [];
    const where = ['rsc.archived_at IS NULL'];
    for (const [key, column] of [
      ['status', 'rsc.status'],
      ['issueType', 'rsc.issue_type'],
      ['ownerType', 'rsc.owner_type'],
      ['severity', 'rsc.severity'],
    ]) {
      const value = normalizeString(req.query[key] || req.query[key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)], 80);
      if (value) {
        values.push(value);
        where.push(`${column} = $${values.length}`);
      }
    }
    const restaurantId = parsePositiveInt(req.query.restaurantId || req.query.restaurant_id);
    if (restaurantId) {
      values.push(restaurantId);
      where.push(`rsc.restaurant_id = $${values.length}`);
    }
    const { limit, offset } = parseSupportPagination(req);
    const [{ rows: countRows }, { rows }] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM restaurant_support_cases rsc
           JOIN food_restaurants fr ON fr.id = rsc.restaurant_id
          WHERE ${where.join(' AND ')}`,
        values
      ),
      pool.query(
        `SELECT rsc.*, fr.display_name AS restaurant_name, ${contactRead.projectJoined(CASE_CUSTOMER_CONTACT)}
           FROM restaurant_support_cases rsc
           JOIN food_restaurants fr ON fr.id = rsc.restaurant_id
           LEFT JOIN users u ON u.id = rsc.customer_user_id
          WHERE ${where.join(' AND ')}
          ORDER BY rsc.created_at DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset]
      ),
    ]);
    res.json({ cases: rows.map(row => contactRead.hydrateJoined(row, CASE_CUSTOMER_CONTACT)), total: countRows[0]?.total || 0, limit, offset });
  } catch (err) {
    next(err);
  }
};

exports.adminGetCase = async (req, res, next) => {
  try {
    const supportCase = await loadCase(pool, parsePositiveInt(req.params.caseId));
    if (!supportCase) throw new AppError('Support case not found', 404, 'case_not_found');
    const details = await getCaseDetails(pool, supportCase, 'admin', req.user.id);
    if (messageEncryption.READ_RESTAURANT_SUPPORT_MESSAGES && !(await loadCase(pool, supportCase.id)))
      throw new AppError('Support case not found', 404, 'case_not_found');
    res.json(details);
  } catch (err) {
    next(err);
  }
};

// Track D (finding 19): admin reply to an OxSteed-owned case. Reuses
// addMessage with sender type 'oxsteed', exactly like the customer and
// restaurant reply paths. A reply reopens the customer side of the
// conversation (status to awaiting_customer) unless the case is already
// resolved, closed, or canceled, and is recorded in the case events plus
// the admin audit log (targetKey, since case ids are integers, not UUIDs).
exports.adminAddMessage = async (req, res, next) => {
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    const message = normalizeString(req.body.message || req.body.content, 5000);
    if (!message) throw new AppError('Validation failed', 400, 'validation_failed', { message: 'Message is required' });
    const clientMessageId = req.get('Idempotency-Key')
      || req.body.clientMessageId
      || req.body.client_message_id
      || null;
    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
    }
    const result = await withTransaction(pool, async (client) => {
      const supportCase = await loadCase(client, caseId);
      if (!supportCase) throw new AppError('Support case not found', 404, 'case_not_found');
      const messageResult = await addMessage(client, supportCase, {
        senderUserId: req.user.id,
        senderType: 'oxsteed',
        message,
        language: normalizeLanguage(req.body.language),
        clientMessageId,
        returnReplay: true,
      });
      if (messageResult.replayed) return { message: messageResult.row, replayed: true };
      const row = messageResult.row;
      let updated = supportCase;
      if (!['resolved', 'closed', 'canceled'].includes(supportCase.status)) {
        const { rows: [next] } = await client.query(
          `UPDATE restaurant_support_cases
              SET status = 'awaiting_customer',
                  first_response_at = COALESCE(first_response_at, NOW())
            WHERE id = $1
            RETURNING *`,
          [supportCase.id]
        );
        updated = next;
      }
      await logEvent(client, supportCase.id, {
        actorUserId: req.user.id,
        actorType: 'oxsteed',
        eventType: 'oxsteed_replied',
        metadata: { messageId: row.id },
      });
      await enqueueNotification(client, supportCase.id, 'customer', 'oxsteed_replied', { messageId: row.id }, supportCase.customer_user_id);
      await logAdminAction({
        adminId: req.user.id,
        action: 'restaurant_support_admin_reply',
        targetType: 'restaurant_support_case',
        targetKey: `restaurant-support-case:${supportCase.id}`,
        description: `OxSteed reply on support case ${supportCase.public_case_number || supportCase.id}`,
        after: { caseId: supportCase.id, messageId: row.id },
        req,
        client,
        throwOnError: true,
      });
      return { updated, message: row, replayed: false };
    }, 'restaurant_support_admin_reply');
    res.json({ case: result.updated || null, message: result.message });
  } catch (err) {
    next(err);
  }
};

exports.adminAssign = async (req, res, next) => {
  try {
    const result = await adminUpdateOwnership(req, {
      ownerType: normalizeEnum(req.body.ownerType || req.body.owner_type, new Set(['restaurant', 'oxsteed', 'runner', 'shared']), 'oxsteed'),
      status: normalizeEnum(req.body.status, STATUS, null),
      eventType: 'case_assigned',
    });
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.adminEscalate = async (req, res, next) => {
  try {
    const result = await adminUpdateOwnership(req, {
      ownerType: 'oxsteed',
      status: 'escalated',
      isEscalated: true,
      reason: normalizeString(req.body.reason, 2000) || 'OxSteed escalated case',
      eventType: 'escalated',
    });
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.adminDeescalate = async (req, res, next) => {
  try {
    const result = await adminUpdateOwnership(req, {
      ownerType: 'restaurant',
      status: 'awaiting_restaurant',
      isEscalated: false,
      reason: normalizeString(req.body.reason, 2000) || 'Returned to restaurant',
      eventType: 'deescalated',
    });
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

async function adminUpdateOwnership(req, { ownerType, status, isEscalated = null, reason = null, eventType }) {
  if (!isAdmin(req)) throw new AppError('Admin access required', 403, 'admin_required');
  const caseId = parsePositiveInt(req.params.caseId);
  return withTransaction(pool, async (client) => {
    const supportCase = await loadCase(client, caseId);
    if (!supportCase) throw new AppError('Support case not found', 404, 'case_not_found');
    const nextStatus = status || (ownerType === 'restaurant' ? 'awaiting_restaurant' : ownerType === 'runner' ? 'awaiting_runner' : 'awaiting_oxsteed');
    const assignedToUserId = normalizeString(req.body.assignedToUserId || req.body.assigned_to_user_id, 80);
    const { rows: [updated] } = await client.query(
      `UPDATE restaurant_support_cases
          SET owner_type = $2,
              status = $3,
              assigned_to_user_id = $4,
              owner_oxsteed_user_id = CASE WHEN $2 = 'oxsteed' THEN COALESCE($4, $5) ELSE owner_oxsteed_user_id END,
              is_escalated = COALESCE($6, is_escalated),
              escalated_at = CASE WHEN COALESCE($6, is_escalated) = TRUE THEN COALESCE(escalated_at, NOW()) ELSE escalated_at END,
              escalation_reason = COALESCE($7, escalation_reason)
        WHERE id = $1
        RETURNING *`,
      [supportCase.id, ownerType, nextStatus, assignedToUserId || null, req.user.id, isEscalated, reason]
    );
    await client.query(
      `INSERT INTO restaurant_support_case_assignments
         (case_id, assigned_to_type, assigned_to_user_id, assigned_to_restaurant_id, assigned_by_user_id, reason)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [supportCase.id, ownerType, assignedToUserId || null, ownerType === 'restaurant' || ownerType === 'shared' ? supportCase.restaurant_id : null, req.user.id, reason]
    );
    await logEvent(client, supportCase.id, {
      actorUserId: req.user.id,
      actorType: 'oxsteed',
      eventType,
      oldValue: supportCase.owner_type,
      newValue: ownerType,
      metadata: { reason, status: nextStatus },
    });
    await enqueueNotification(client, supportCase.id, ownerType === 'runner' ? 'runner' : ownerType === 'restaurant' ? 'restaurant' : 'oxsteed', eventType, { reason });
    return updated;
  }, `restaurant_support_admin_${eventType}`);
}

// Finding 4 helpers: amount validation + the apply step shared by the
// direct path and the dual-approval executor. Money resolutions are
// refund / partial_refund / store_credit. A money amount must be positive
// and, when the case has an order, must not exceed that order's total:
// an unpayable approval used to strand the case in resolution_offered.
const MONEY_RESOLUTIONS = new Set(['refund', 'partial_refund', 'store_credit']);

async function validateSupportResolutionAmount(clientOrPool, supportCase, resolution, amount) {
  if (!MONEY_RESOLUTIONS.has(resolution)) return null;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError('A positive approved amount is required for this resolution', 400, 'invalid_resolution_amount');
  }
  if (supportCase.order_id) {
    const { rows } = await clientOrPool.query(
      'SELECT total_cents, currency_code FROM food_orders WHERE id = $1',
      [supportCase.order_id]
    );
    if (rows[0]) {
      const total = Number(rows[0].total_cents);
      if (Number.isSafeInteger(total) && amount > total) {
        throw new AppError('Approved amount exceeds the order total', 400, 'resolution_amount_exceeds_order');
      }
      return rows[0].currency_code || supportCase.currency_code || 'USD';
    }
  }
  return supportCase.currency_code || 'USD';
}

async function applyAdminApprovedResolution(client, { caseId, resolution, amount, adminId }) {
  const supportCase = await loadCase(client, caseId);
  if (!supportCase) throw new AppError('Support case not found', 404, 'case_not_found');
  // Nov 3 audit item 3: a second pending action for the same case must
  // never overwrite an offer, let alone one the customer already
  // accepted. Terminal cases refuse outright; an identical replay
  // returns the existing offer without a second notification, and
  // differing terms are a conflict, not a silent overwrite.
  if (['resolved', 'closed', 'canceled'].includes(supportCase.status)) {
    throw new AppError('This support case is already closed to new resolutions', 409, 'case_already_resolved');
  }
  if (supportCase.status === 'resolution_offered') {
    if (supportCase.final_resolution === resolution
      && Number(supportCase.resolution_amount_cents) === Number(amount)) {
      return supportCase;
    }
    throw new AppError('This case already has a resolution offer with different terms', 409, 'case_resolution_terms_changed');
  }
  const { rows: [updated] } = await client.query(
    `UPDATE restaurant_support_cases
        SET status = 'resolution_offered',
            final_resolution = $2,
            resolution_amount_cents = $3,
            approved_refund_amount_cents = CASE WHEN $2 IN ('refund','partial_refund') THEN $3 ELSE approved_refund_amount_cents END,
            refund_status = CASE WHEN $2 IN ('refund','partial_refund') THEN 'approved' ELSE refund_status END,
            refund_approved_by = CASE WHEN $2 IN ('refund','partial_refund') THEN $4 ELSE refund_approved_by END,
            refund_approved_at = CASE WHEN $2 IN ('refund','partial_refund') THEN NOW() ELSE refund_approved_at END,
            credit_status = CASE WHEN $2 = 'store_credit' THEN 'offered' ELSE credit_status END,
            store_credit_amount_cents = CASE WHEN $2 = 'store_credit' THEN $3 ELSE store_credit_amount_cents END
      WHERE id = $1 AND status NOT IN ('resolved', 'closed', 'canceled')
      RETURNING *`,
    [supportCase.id, resolution, amount, adminId]
  );
  // The status predicate above is the race backstop for the pre-checks:
  // a case that closed between the load and the update is refused
  // instead of silently overwritten.
  if (!updated) {
    throw new AppError('This support case is already closed to new resolutions', 409, 'case_already_resolved');
  }
  await logEvent(client, supportCase.id, {
    actorUserId: adminId,
    actorType: 'oxsteed',
    eventType: 'refund_approved',
    oldValue: supportCase.final_resolution,
    newValue: resolution,
    metadata: { amountCents: amount },
  });
  await enqueueNotification(client, supportCase.id, 'customer', 'resolution_offered', { resolution, amountCents: amount }, supportCase.customer_user_id);
  return updated;
}

exports.issueApproveResolutionStepupChallenge = async (req, res, next) => {
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    const resolution = normalizeEnum(req.body.resolution || req.body.finalResolution || req.body.final_resolution, RESOLUTIONS, null);
    if (!resolution) throw new AppError('Validation failed', 400, 'validation_failed', { resolution: 'Supported resolution is required' });
    const amount = cents(req.body.amountCents ?? req.body.amount_cents ?? req.body.approvedRefundAmountCents);
    const supportCase = await loadCase(pool, caseId);
    if (!supportCase) throw new AppError('Support case not found', 404, 'case_not_found');
    await validateSupportResolutionAmount(pool, supportCase, resolution, amount);
    if (!MONEY_RESOLUTIONS.has(resolution)) {
      throw new AppError('Step-up is only required for money resolutions', 400, 'support_resolution_stepup_not_required');
    }
    const { challenge, delivery } = await require('../services/stepupChallengeService').issueStepupChallenge({
      actorUserId: req.user.id, actorEmail: req.user.email, actionType: 'support_resolution_approve', amountCents: amount,
    });
    res.status(201).json({ challenge: { id: challenge.id, method: challenge.method, expiresAt: challenge.expiresAt }, delivery });
  } catch (err) { next(err); }
};

exports.adminApproveResolution = async (req, res, next) => {
  try {
    const caseId = parsePositiveInt(req.params.caseId);
    const resolution = normalizeEnum(req.body.resolution || req.body.finalResolution || req.body.final_resolution, RESOLUTIONS, null);
    if (!resolution) throw new AppError('Validation failed', 400, 'validation_failed', { resolution: 'Supported resolution is required' });
    const amount = cents(req.body.amountCents ?? req.body.amount_cents ?? req.body.approvedRefundAmountCents);
    const supportCase = await loadCase(pool, caseId);
    if (!supportCase) throw new AppError('Support case not found', 404, 'case_not_found');
    // Amount validation runs BEFORE any step-up is verified, so a bad
    // amount never burns a single-use code (finding 39 discipline).
    const currencyCode = await validateSupportResolutionAmount(pool, supportCase, resolution, amount);
    if (MONEY_RESOLUTIONS.has(resolution)) {
      // Step-up first, mirroring food-order refunds: one admin must prove
      // a fresh amount-bound challenge before setting an approved amount.
      await require('../services/stepupChallengeService').verifyStepupChallenge({
        challengeId: req.body.stepupChallengeId, actorUserId: req.user.id, actionType: 'support_resolution_approve', code: req.body.stepupCode,
        expectedAmountCents: amount,
      });
      // Dual approval above the same threshold as food-order refunds: the
      // second admin executes the approval via the registered executor.
      const gate = await require('../services/dualApprovalService').requestMoneyMovementApproval({
        movementType: 'support_resolution_refund', referenceKey: `restaurant-support-case:${caseId}`,
        forceQueue: true,
        amountCents: amount, currencyCode: currencyCode || 'USD', requestedBy: req.user.id,
        idempotencyKey: req.get('Idempotency-Key') || `support-resolution:${caseId}:${resolution}:${amount}`,
        payload: { caseId, resolution, amountCents: amount, makerAdminId: req.user.id },
      });
      if (gate.queued) return require('../utils/dualApprovalHttp').sendMoneyMovementGateResult(res, gate);
    }
    const result = await withTransaction(pool, async (client) => {
      return applyAdminApprovedResolution(client, { caseId, resolution, amount, adminId: req.user.id });
    }, 'restaurant_support_admin_approve_resolution');
    res.json({ case: result });
  } catch (err) {
    next(err);
  }
};

exports.adminClose = async (req, res, next) => {
  try {
    res.json({ case: await adminSetStatus(req, 'closed', 'case_closed') });
  } catch (err) {
    next(err);
  }
};

exports.adminReopen = async (req, res, next) => {
  try {
    res.json({ case: await adminSetStatus(req, 'reopened', 'case_reopened') });
  } catch (err) {
    next(err);
  }
};

async function adminSetStatus(req, status, eventType) {
  const caseId = parsePositiveInt(req.params.caseId);
  const note = normalizeString(req.body.reason || req.body.note, 2000);
  return withTransaction(pool, async (client) => {
    const supportCase = await loadCase(client, caseId);
    if (!supportCase) throw new AppError('Support case not found', 404, 'case_not_found');
    const timestampField = status === 'closed' ? 'closed_at' : status === 'reopened' ? 'reopened_at' : null;
    const { rows: [updated] } = await client.query(
      `UPDATE restaurant_support_cases
          SET status = $2,
              closed_at = CASE WHEN $3 = 'closed_at' THEN NOW() ELSE closed_at END,
              reopened_at = CASE WHEN $3 = 'reopened_at' THEN NOW() ELSE reopened_at END
        WHERE id = $1
        RETURNING *`,
      [supportCase.id, status, timestampField]
    );
    await logEvent(client, supportCase.id, {
      actorUserId: req.user.id,
      actorType: 'oxsteed',
      eventType,
      oldValue: supportCase.status,
      newValue: status,
      metadata: { note },
    });
    await enqueueNotification(client, supportCase.id, 'customer', eventType, { note }, supportCase.customer_user_id);
    return updated;
  }, `restaurant_support_admin_${eventType}`);
}

exports.adminMetrics = async (_req, res, next) => {
  try {
    const { rows: [counts] } = await pool.query(
      `SELECT
         COUNT(*)::int AS total_cases,
         COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed','canceled'))::int AS open_cases,
         COUNT(*) FILTER (WHERE is_escalated = TRUE)::int AS escalated_cases,
         COUNT(*) FILTER (WHERE due_at < NOW() AND status NOT IN ('resolved','closed','canceled'))::int AS sla_missed,
         COUNT(*) FILTER (WHERE severity IN ('safety_sensitive','payment_sensitive','fraud_sensitive'))::int AS sensitive_cases
       FROM restaurant_support_cases
       WHERE archived_at IS NULL`
    );
    const { rows: byRestaurant } = await pool.query(
      `SELECT fr.id AS restaurant_id, fr.display_name, COUNT(*)::int AS cases,
              COUNT(*) FILTER (WHERE rsc.status NOT IN ('resolved','closed','canceled'))::int AS open_cases,
              COUNT(*) FILTER (WHERE rsc.is_escalated = TRUE)::int AS escalated_cases
         FROM restaurant_support_cases rsc
         JOIN food_restaurants fr ON fr.id = rsc.restaurant_id
        WHERE rsc.created_at >= NOW() - INTERVAL '30 days'
        GROUP BY fr.id, fr.display_name
        ORDER BY cases DESC
        LIMIT 50`
    );
    const { rows: byIssueType } = await pool.query(
      `SELECT issue_type, COUNT(*)::int AS count
         FROM restaurant_support_cases
        WHERE created_at >= NOW() - INTERVAL '30 days'
        GROUP BY issue_type
        ORDER BY count DESC`
    );
    res.json({ metrics: { ...counts, by_restaurant: byRestaurant, by_issue_type: byIssueType } });
  } catch (err) {
    next(err);
  }
};

// Exported for the dual-approval executor (finding 4); the HTTP handlers
// above remain the only route-facing entry points.
exports.applyAdminApprovedResolution = applyAdminApprovedResolution;
