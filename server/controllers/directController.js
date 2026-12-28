'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const DIRECT_ACTOR_CONTACT = [{ alias: 'u', prefix: 'direct_actor', fields: { email: 'actor_email' }, deleted: 'null' }];
const db = require('../db');
const directSavedAddressActivation = require('../security/directSavedAddressActivation');
const directSavedAddress = require('../security/directSavedAddressEncryption');
const quoteChallengeZip = require('../security/directQuoteChallengeZipEncryption');
const logger = require('../utils/logger');
const escapeHtml = require('../utils/escapeHtml');
const { PLATFORM_CURRENCY_MINOR_UNITS } = require('../utils/platformCurrencies');
const { sendEmail, sendEmailOrThrow, EmailDeliveryError } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { withTransaction } = require('../utils/transaction');
const { sendNotification } = require('../services/notificationService'); // Review P1-4-F05
const { uploadFile, getSignedDownloadUrl, deleteFile } = require('../utils/storage');
const {
  generateLookupCode,
  hashLookupCode,
  maskEmail,
  normalizeZipCode,
} = require('../utils/directQuote');
const {
  checkAvailability,
  createServiceArea,
  listServiceAreas,
  updateServiceArea,
} = require('../services/directServiceAreas');
const {
  getCatalog,
  parseCatalogQuery,
  getAdminCatalog,
  saveEntity,
  removeEntity,
  bulkTransition,
  parseEntity,
  audit: auditCatalog,
} = require('../services/directCatalogService');
const { normalizeSignupIntent } = require('../services/access/policyRegistry');
const {
  computeServiceSlots,
  createHold,
  bookServiceSlot,
  getServiceAssigneePool,
  setServiceAssigneePool,
  expireHolds,
} = require('../services/directSlotEngine');
const { createDraft: createCatalogDraft } = require('../services/directCatalogAI');
const { hasGlobalGrant, adminTotpEnabled } = require('../middleware/adminAuth');
const { recordDirectCalendarAudit } = require('../services/directCalendarAudit');
const { calculateRoute } = require('../services/geoRouteProviderService');
const crypto = require('crypto');

const DEFAULT_PROFILE = {
  id: '1',
  companyName: 'OxSteed',
  headline: 'Food, tools, and local service work under one company.',
  minimumPriceCents: 10000,
  availabilityText: 'Monday through Thursday',
  baseCity: 'Springfield, OH',
  publicNote: 'Company-run service portal for customers who want a direct quote, a scheduled visit, and in-app proof/history.',
  serviceAreas: ['Springfield', 'Dayton', 'Columbus', 'Beavercreek', 'Fairborn', 'Urbana'],
  tools: [
    'Truck and hauling gear',
    'Power drill and bit set',
    'Ladders and step stools',
    'Pressure washer',
    'Hand tools and repair kit',
    'Measuring and layout tools',
    'Cleanup and janitorial supplies',
    'Phone and photo inspection kit',
  ],
  travelDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'],
  travelCities: ['Springfield', 'Dayton', 'Columbus', 'Beavercreek', 'Fairborn', 'Urbana'],
  supportEmail: 'support@oxsteed.com',
  supportPhone: null,
};

const VALID_MESSAGE_ROLES = new Set(['customer', 'admin', 'staff', 'system', 'super_admin']);
const DIRECT_CALENDAR_EXCLUDED_STATUSES = new Set(['cancelled', 'closed', 'completed']);
// Terminal quote-request lifecycle states: a request in one of these states must
// never transition back to an active state.
const DIRECT_TERMINAL_STATUSES = new Set(['completed', 'cancelled', 'closed']);
// States in which a quote is awaiting the customer's decision and can be accepted.
const DIRECT_ACCEPTABLE_ACCEPT_STATUSES = new Set(['quoted', 'contacted']);

function cleanText(value, maxLen = 255) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function normalizeObject(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try {
      return normalizeObject(JSON.parse(value));
    } catch {
      return {};
    }
  }
  if (typeof value !== 'object' || Array.isArray(value)) return {};
  return value;
}

function normalizeArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((item) => cleanText(String(item), 255)).filter(Boolean);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return normalizeArray(parsed);
    } catch {
      return value.split(',').map((item) => cleanText(item, 255)).filter(Boolean);
    }
  }
  return [];
}

function normalizeInteger(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

// Saved locations use BIGSERIAL. Keep exact decimal identifiers rather
// than rounding through Number.parseInt and targeting an adjacent row.
// Accept ordinary signed/zero-padded decimal strings as before, but do
// not turn a present invalid identifier into a new location INSERT.
function exactDirectLocationId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value).trim();
  if (!/^[+-]?\d+$/.test(text)) return null;
  const negative = text.startsWith('-');
  const digits = text.replace(/^[+-]/, '').replace(/^0+/, '');
  if (!digits || digits.length > 19) return null;
  const id = BigInt((negative ? '-' : '') + digits);
  if (id < -(1n << 63n) || id > (1n << 63n) - 1n) return null;
  return id.toString();
}

function normalizeTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function icsDate(value) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function icsEscape(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function serializeCalendarBlock(row) {
  return {
    id: String(row.id),
    blockType: row.block_type,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    city: row.city || null,
    notes: row.notes || null,
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function generateChallengeToken() {
  return crypto.randomBytes(24).toString('hex');
}

function generatePublicReference() {
  return `DQ-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
}

function isAdmin(user) {
  return user?.role === 'admin' || user?.role === 'super_admin';
}

function actorRoleFromUser(user) {
  if (isAdmin(user)) return user.role;
  return 'customer';
}

function publicReferenceFromRow(row) {
  return row?.public_reference || row?.metadata?.publicReference || row?.metadata?.public_reference || null;
}

function safePublicRequest(row, { verified = false, emailMasked = null } = {}) {
  if (!row) return null;
  const metadata = normalizeObject(row.metadata);
  const publicReference = publicReferenceFromRow(row) || `DQ-${String(row.id).padStart(8, '0')}`;
  const payload = {
    id: String(row.id),
    referenceId: publicReference,
    status: row.status || 'new',
    statusLabel: caseStatusLabel(row.status),
    serviceCategory: row.service_category || '',
    serviceLocation: row.service_location || '',
    serviceZipCode: row.service_zip_code || metadata.serviceZipCode || metadata.service_zip_code || '',
    serviceCity: row.service_city || '',
    quoteAmountCents: row.quote_amount_cents === null || row.quote_amount_cents === undefined ? null : Number(row.quote_amount_cents),
    quoteCurrencyCode: row.quote_currency_code || 'USD',
    preferredDate: row.preferred_date || metadata.preferredDate || metadata.preferred_date || null,
    preferredTimeWindow: row.preferred_time_window || metadata.preferredTimeWindow || metadata.preferred_time_window || null,
    scheduledStartAt: row.scheduled_start_at || metadata.scheduledStartAt || metadata.scheduled_start_at || null,
    scheduledEndAt: row.scheduled_end_at || metadata.scheduledEndAt || metadata.scheduled_end_at || null,
    paymentStatus: row.payment_status || 'unpaid',
    proofReceivedAt: row.proof_received_at || metadata.proofReceivedAt || metadata.proof_received_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    emailMasked,
    verificationRequired: !verified,
    verified,
  };

  if (verified) {
    payload.firstName = row.first_name || '';
    payload.lastName = row.last_name || '';
    payload.email = row.email || '';
    payload.phone = row.phone || '';
    payload.companyName = row.company_name || '';
    payload.details = row.details || '';
    payload.budgetRange = row.budget_range || '';
    payload.timeline = row.timeline || '';
    payload.preferredContactMethod = row.preferred_contact_method || 'email';
    payload.serviceAddress = row.service_address || metadata.serviceAddress || metadata.service_address || null;
    payload.accessNotes = row.access_notes || metadata.accessNotes || metadata.access_notes || null;
    payload.onSiteContactName = row.on_site_contact_name || metadata.onSiteContactName || metadata.on_site_contact_name || null;
    payload.onSiteContactPhone = row.on_site_contact_phone || metadata.onSiteContactPhone || metadata.on_site_contact_phone || null;
  }

  return payload;
}

function attachmentFromJson(value) {
  const attachment = normalizeObject(value);
  const key = cleanText(attachment.key || '', 500);
  const url = cleanText(attachment.url || attachment.href || '', 2048);
  if (!key && !url) return null;
  return {
    key: key || null,
    url: url || null,
    name: cleanText(attachment.name || attachment.filename || '', 255) || null,
    type: cleanText(attachment.type || attachment.contentType || attachment.mimeType || '', 120) || null,
    sizeBytes: Number.isFinite(Number(attachment.sizeBytes ?? attachment.size_bytes ?? attachment.size)) ? Number(attachment.sizeBytes ?? attachment.size_bytes ?? attachment.size) : null,
  };
}

function attachmentListFromJson(value) {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : normalizeArray(value);
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => attachmentFromJson(item)).filter(Boolean);
}

async function signAttachment(attachment) {
  if (!attachment?.key) return attachment;
  const signedUrl = await getSignedDownloadUrl(attachment.key, 900);
  return {
    ...attachment,
    url: signedUrl || attachment.url || '',
  };
}

async function signAttachmentList(list) {
  const signed = [];
  for (const attachment of attachmentListFromJson(list)) {
    signed.push(await signAttachment(attachment));
  }
  return signed;
}

function serializeProfile(row, { includeLegacyInventory = false } = {}) {
  if (!row) {
    const base = { ...DEFAULT_PROFILE };
    if (!includeLegacyInventory) {
      base.tools = [];
      // serviceAreas overwritten by direct_service_areas at call sites
    }
    return base;
  }
  return {
    id: String(row.id),
    companyName: row.company_name || DEFAULT_PROFILE.companyName,
    headline: row.headline || DEFAULT_PROFILE.headline,
    minimumPriceCents: Number(row.minimum_price_cents ?? DEFAULT_PROFILE.minimumPriceCents),
    availabilityText: row.availability_text || DEFAULT_PROFILE.availabilityText,
    baseCity: row.base_city || DEFAULT_PROFILE.baseCity,
    publicNote: row.public_note || DEFAULT_PROFILE.publicNote,
    // Canonical coverage comes from direct_service_areas; legacy JSON omitted from public offer.
    serviceAreas: includeLegacyInventory ? normalizeArray(row.service_areas) : [],
    tools: includeLegacyInventory ? normalizeArray(row.tools) : [],
    travelDays: normalizeArray(row.travel_days),
    travelCities: normalizeArray(row.travel_cities),
    supportEmail: row.support_email || DEFAULT_PROFILE.supportEmail,
    supportPhone: row.support_phone || DEFAULT_PROFILE.supportPhone,
    inventorySource: 'catalog_and_service_areas',
  };
}

function publicServiceArea(area) {
  return {
    id: area.id,
    label: area.label,
    anchorZip: area.anchorZip,
    lat: area.lat,
    lng: area.lng,
    radiusMiles: area.radiusMiles,
  };
}

function quoteTitle(row) {
  return row.service_category || row.metadata?.serviceType || row.metadata?.service_type || row.company_name || 'OxSteed Direct request';
}

function caseStatusLabel(status) {
  const key = String(status || 'new').toLowerCase();
  const labels = {
    new: 'Requested',
    reviewing: 'Reviewing',
    quoted: 'Quoted',
    contacted: 'Contacted',
    accepted: 'Accepted',
    scheduled: 'Scheduled',
    en_route: 'En route',
    started: 'Started',
    waiting_customer: 'Waiting on customer',
    completed: 'Completed',
    closed: 'Closed',
    cancelled: 'Cancelled',
  };
  return labels[key] || key;
}

async function presentRequest(row, { includeMessages = false, includeEvents = false } = {}) {
  if (!row) return null;
  const metadata = normalizeObject(row.metadata);
  const publicReference = publicReferenceFromRow(row);
  const proofAttachment = await signAttachment(attachmentFromJson(row.proof_attachment || metadata.proofAttachment || metadata.proof_attachment));
  const photoAttachments = await signAttachmentList(metadata.photoAttachments || metadata.photo_attachments || []);
  const result = {
    id: String(row.id),
    publicReference,
    userId: row.user_id ? String(row.user_id) : null,
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    email: row.email || '',
    phone: row.phone || '',
    companyName: row.company_name || '',
    serviceCategory: row.service_category || '',
    serviceLocation: row.service_location || '',
    serviceZipCode: row.service_zip_code || metadata.serviceZipCode || metadata.service_zip_code || '',
    budgetRange: row.budget_range || '',
    timeline: row.timeline || '',
    preferredContactMethod: row.preferred_contact_method || 'email',
    details: row.details || '',
    status: row.status || 'new',
    statusLabel: caseStatusLabel(row.status),
    adminNotes: row.admin_notes || '',
    quoteAmountCents: row.quote_amount_cents === null || row.quote_amount_cents === undefined ? null : Number(row.quote_amount_cents),
    quoteCurrencyCode: row.quote_currency_code || 'USD',
    preferredDate: row.preferred_date || metadata.preferredDate || metadata.preferred_date || null,
    preferredTimeWindow: row.preferred_time_window || metadata.preferredTimeWindow || metadata.preferred_time_window || null,
    serviceAddress: row.service_address || metadata.serviceAddress || metadata.service_address || null,
    serviceCity: row.service_city || metadata.serviceCity || metadata.service_city || null,
    onSiteContactName: row.on_site_contact_name || metadata.onSiteContactName || metadata.on_site_contact_name || null,
    onSiteContactPhone: row.on_site_contact_phone || metadata.onSiteContactPhone || metadata.on_site_contact_phone || null,
    accessNotes: row.access_notes || metadata.accessNotes || metadata.access_notes || null,
    scheduledStartAt: row.scheduled_start_at || metadata.scheduledStartAt || metadata.scheduled_start_at || null,
    scheduledEndAt: row.scheduled_end_at || metadata.scheduledEndAt || metadata.scheduled_end_at || null,
    paymentStatus: row.payment_status || 'unpaid',
    paymentMethod: row.payment_method || metadata.paymentMethod || metadata.payment_method || null,
    paymentReference: row.payment_reference || metadata.paymentReference || metadata.payment_reference || null,
    proofAttachment,
    proofLink: row.proof_link || metadata.proofLink || metadata.proof_link || proofAttachment?.url || null,
    proofReceivedAt: row.proof_received_at || metadata.proofReceivedAt || metadata.proof_received_at || null,
    acceptedAt: row.accepted_at || metadata.acceptedAt || metadata.accepted_at || null,
    completedAt: row.completed_at || metadata.completedAt || metadata.completed_at || null,
    closedAt: row.closed_at || metadata.closedAt || metadata.closed_at || null,
    metadata,
    photoAttachments,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };

  if (includeMessages) {
    const { rows: messages } = await db.query(
      `SELECT id, quote_request_id, sender_user_id, sender_role, message, created_at
         FROM direct_request_messages
        WHERE quote_request_id = $1
        ORDER BY created_at ASC`,
      [row.id]
    );
    result.messages = messages.map((message) => ({
      id: String(message.id),
      quoteRequestId: String(message.quote_request_id),
      senderUserId: message.sender_user_id ? String(message.sender_user_id) : null,
      senderRole: message.sender_role,
      message: message.message,
      createdAt: message.created_at,
    }));
  }

  if (includeEvents) {
    const { rows: events } = await db.query(
      `SELECT id, quote_request_id, actor_user_id, actor_role, event_type, title, details, payload, created_at
         FROM direct_request_events
        WHERE quote_request_id = $1
        ORDER BY created_at ASC`,
      [row.id]
    );
    result.events = events.map((event) => ({
      id: String(event.id),
      quoteRequestId: String(event.quote_request_id),
      actorUserId: event.actor_user_id ? String(event.actor_user_id) : null,
      actorRole: event.actor_role,
      eventType: event.event_type,
      title: event.title,
      details: event.details || '',
      payload: normalizeObject(event.payload),
      createdAt: event.created_at,
    }));
  }

  return result;
}

async function appendEvent({ quoteRequestId, actorUserId = null, actorRole = 'system', eventType, title, details = '', payload = {}, client = null }) {
  await (client || db).query(
    `INSERT INTO direct_request_events
       (quote_request_id, actor_user_id, actor_role, event_type, title, details, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [quoteRequestId, actorUserId, actorRole, eventType, title, details || null, JSON.stringify(payload || {})]
  );
}

// Review P1-180: customer-facing schedule/reschedule now enforces the same
// calendar-block and crew-overlap checks as the admin PATCH path.
async function checkDirectScheduleWindow(request, startAt, endAt) {
  if (!startAt || !endAt) return null;
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return { status: 400, body: { error: 'Scheduled end must be after scheduled start', code: 'invalid_schedule' } };
  }
  const { rows: blocks } = await db.query(
    `SELECT id, block_type, title FROM direct_calendar_blocks
      WHERE block_type IN ('unavailable', 'holiday', 'blackout')
        AND starts_at < $2 AND ends_at > $1
        AND (city IS NULL OR LOWER(city) = LOWER(COALESCE($3, '')))
      LIMIT 1`,
    [start.toISOString(), end.toISOString(), request.service_city || request.service_location || null]
  );
  if (blocks[0]) {
    return { status: 409, body: { error: 'That time is not available. Please choose another time.', code: 'calendar_blocked' } };
  }
  // Review P1-4-F02 / P1-4-F08: the overlap check must cover the request's
  // full crew, not just the lead assignee. Crew members 2..N are persisted
  // in quote_request_crew (migration 784); checking only assigned_to let a
  // reschedule double-book the rest of the crew.
  const crewIds = new Set();
  if (request.assigned_to) crewIds.add(String(request.assigned_to));
  if (request.id !== undefined && request.id !== null) {
    const { rows: crewRows } = await db.query(
      'SELECT user_id FROM quote_request_crew WHERE quote_request_id = $1',
      [request.id]
    );
    for (const row of crewRows) {
      if (row.user_id) crewIds.add(String(row.user_id));
    }
  }
  const crew = [...crewIds];
  if (crew.length) {
    const { rows: overlaps } = await db.query(
      `SELECT qr.id FROM quote_requests qr
        WHERE qr.id <> $1
          AND COALESCE(qr.metadata->>'flow', 'direct') = 'direct'
          AND qr.status NOT IN ('cancelled', 'closed', 'completed')
          AND qr.scheduled_start_at < $3 AND qr.scheduled_end_at > $2
          AND (qr.assigned_to = ANY($4::uuid[])
               OR EXISTS (SELECT 1 FROM quote_request_crew c WHERE c.quote_request_id = qr.id AND c.user_id = ANY($4::uuid[])))
        LIMIT 1`,
      [request.id, start.toISOString(), end.toISOString(), crew]
    );
    if (overlaps[0]) {
      return { status: 409, body: { error: 'That time is already booked. Please choose another time.', code: 'schedule_conflict' } };
    }
  }
  return null;
}
exports._checkDirectScheduleWindow = checkDirectScheduleWindow;

function visitIsOver(request) {
  if (DIRECT_TERMINAL_STATUSES.has(request.status)) return false;
  const end = request.scheduled_end_at || request.scheduled_start_at;
  return !end || new Date(end).getTime() <= Date.now();
}

async function loadRequestOr404(id) {
  const result = await db.query('SELECT * FROM quote_requests WHERE id = $1', [id]);
  return result.rows[0] || null;
}

async function loadRequestByPublicReference(referenceId) {
  const ref = cleanText(referenceId || '', 40).toUpperCase();
  if (!ref) return null;
  const result = await db.query(
    `SELECT *
       FROM quote_requests
      WHERE public_reference = $1
      LIMIT 1`,
    [ref]
  );
  return result.rows[0] || null;
}

async function loadLookupChallengeByToken(challengeToken) {
  const token = cleanText(challengeToken || '', 120);
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT ${quoteChallengeZip.projection()}
       FROM direct_quote_lookup_challenges
      WHERE challenge_token = $1
      LIMIT 1`,
    [token]
  );
  return rows[0] || null;
}

async function createLookupChallenge(request, zipCode) {
  return withTransaction(db, async (client) => {
    // Serialize issuance per quote so two concurrent requests cannot both
    // observe an empty cooldown window and send multiple active codes.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`direct-quote-lookup:${request.id}`]
    );

    // Per-quote cooldown: if a code was sent in the last 60 seconds, reject
    // to prevent email flooding. The lock makes this check race-free.
    const { rows: [recent] } = await client.query(
      `SELECT id FROM direct_quote_lookup_challenges
        WHERE quote_request_id = $1
          AND created_at > NOW() - INTERVAL '60 seconds'
        LIMIT 1`,
      [request.id]
    );
    if (recent) {
      const err = new Error('A code was just sent. Please wait before requesting another.');
      err.statusCode = 429;
      err.code = 'cooldown';
      throw err;
    }

    const challengeToken = generateChallengeToken();
    const code = generateLookupCode();
    const codeHash = hashLookupCode(challengeToken, code);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    await client.query(
      `UPDATE direct_quote_lookup_challenges
          SET code_expires_at = NOW() - INTERVAL '1 second',
              updated_at = NOW()
        WHERE quote_request_id = $1
          AND verified_at IS NULL
          AND code_expires_at > NOW()`,
      [request.id]
    );

    const result = await quoteChallengeZip.insertChallenge(client,[
      request.id,challengeToken,codeHash,zipCode,request.email,expiresAt,
    ]);

    return {
      challenge: result.rows[0] || null,
      code,
    };
  }, 'direct_lookup_challenge');
}

// Review P3-844/P3-849: the lookup code is the only way the requester opens
// their quote, so a failed send must fail loud (EmailDeliveryError), never
// silently drop. Uses the branded template with a text part.
async function sendPublicLookupCodeEmail(request, challenge, code) {
  const reference = request.public_reference || request.id;
  const zipCode = request.service_zip_code || '-';
  const rendered = renderOxSteedEmail({
    language: 'en',
    preheader: 'Your OxSteed Direct verification code',
    eyebrow: 'OXSTEED DIRECT',
    title: 'Your verification code',
    intro: 'Use this code to open your quote details.',
    bodyText: `If you did not request this code, you can ignore this message.`,
    codeBlocks: [
      {
        label: 'Verification code',
        code,
        note: `This code expires at ${challenge.code_expires_at}.`,
        tone: 'orange',
      },
    ],
    details: [
      { label: 'Reference', value: reference },
      { label: 'ZIP code', value: zipCode },
    ],
    footerText: 'You are receiving this message because you requested a verification code for your OxSteed Direct quote.',
  });
  await sendEmailOrThrow({
    to: request.email,
    subject: `Your OxSteed Direct quote code for ${reference}`,
    html: rendered.html,
    text: rendered.text,
  });
}

function assertPublicQuoteAccess(request, zipCode) {
  const requestZip = normalizeZipCode(request?.service_zip_code || '');
  const lookupZip = normalizeZipCode(zipCode || '');
  if (!requestZip || !lookupZip || requestZip !== lookupZip) {
    return false;
  }
  return true;
}

function publicQuotePayload(request, { verified = false, emailMasked = null } = {}) {
  return safePublicRequest(request, { verified, emailMasked });
}

function canAccessRequest(request, user) {
  if (!request) return false;
  if (isAdmin(user)) return true;
  return user?.id && request.user_id && String(user.id) === String(request.user_id);
}

// DG1: the customer-facing detail/message endpoints (GET /direct/requests/:id,
// GET+POST /direct/requests/:id/messages) run under plain `authenticate`, so a
// staff session used to pass canAccessRequest on role alone. Staff access here
// must satisfy the same gate as the /admin/* routes: requireAdmin's MFA
// requirement plus requirePermission('manage_operations')'s grant check
// (super-admins bypass the grant check, not the MFA check). Customers keep the
// owner-only path, which stays synchronous.
async function staffCanAccessDirectRequest(user) {
  if (!isAdmin(user)) return false;
  try {
    if (!(await adminTotpEnabled(user.id))) return false;
    if (user.role === 'super_admin') return true;
    return await hasGlobalGrant(user.id, 'manage_operations');
  } catch (err) {
    logger.error('staffCanAccessDirectRequest error', { error: err.message, userId: user?.id });
    return false;
  }
}

async function canAccessRequestDetail(request, user) {
  if (!request) return false;
  if (isAdmin(user)) return staffCanAccessDirectRequest(user);
  return user?.id && request.user_id && String(user.id) === String(request.user_id);
}

async function loadProfileRow() {
  const { rows } = await db.query('SELECT * FROM direct_service_profiles WHERE id = 1 LIMIT 1');
  return rows[0] || null;
}

function directSupportEmail() {
  return process.env.SUPPORT_EMAIL || 'support@oxsteed.com';
}

function formatDirectMoney(cents, currencyCode) {
  if (cents === null || cents === undefined) return null;
  const amount = Number(cents) / 100;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currencyCode || 'USD' }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
}

function directRequestSummary(request) {
  const customerName = `${request?.first_name || ''} ${request?.last_name || ''}`.trim();
  return [
    { label: 'Reference', value: publicReferenceFromRow(request) || String(request?.id || '') },
    { label: 'Service', value: request?.service_category || 'Direct service' },
    { label: 'Customer', value: customerName || request?.email || '-' },
    { label: 'Email', value: request?.email || '-' },
    { label: 'Quote amount', value: formatDirectMoney(request?.quote_amount_cents, request?.quote_currency_code) || '-' },
    { label: 'Status', value: caseStatusLabel(request?.status) || request?.status || '-' },
  ];
}

// Fire-and-forget Direct notification email. Email failures are logged and never
// fail the underlying request; every interpolated value goes through the shared
// template renderer (which escapes detail values) or escapeHtml below.
async function sendDirectEmail({ to, subject, eyebrow, title, intro, details, idempotencyKey, requestId, kind }) {
  if (!to) return;
  try {
    const rendered = renderOxSteedEmail({
      language: 'en',
      preheader: subject,
      eyebrow,
      title,
      bodyHtml: intro
        ? `<p style="margin:0 0 16px;color:#334155;font-size:16px;line-height:1.65;">${escapeHtml(intro)}</p>`
        : '',
      bodyText: intro || '',
      details,
      footerText: 'You are receiving this message because you have an OxSteed Direct request.',
    });
    // Review P3-844: sendEmail reports delivery failure as { success: false }
    // without throwing. This path stays fire-and-forget, but a failed send is
    // a loud warn, never a silent drop.
    const delivery = await sendEmail({
      to,
      subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey,
    });
    if (delivery?.success !== true) {
      logger.warn('Direct email notification failed', { kind, requestId, error: delivery?.error || 'unknown' });
    }
  } catch (emailErr) {
    logger.warn('Direct email notification failed', { kind, requestId, error: emailErr.message });
  }
}

async function notifyDirectCustomer(request, options) {
  if (!request?.email) return;
  await sendDirectEmail({ ...options, to: request.email, kind: 'customer', requestId: request.id });
}

async function notifyDirectSupport(request, options) {
  await sendDirectEmail({ ...options, to: directSupportEmail(), kind: 'support', requestId: request?.id });
}

exports.getProfile = async (req, res) => {
  try {
    const profile = await loadProfileRow();
    const [catalog, serviceAreas] = await Promise.all([
      getCatalog({ locale: req.query.lang || req.query.locale || 'en', serviceLimit: 24, serviceOffset: 0 }).catch((error) => {
        // Keep the public profile available during a rolling deploy before the catalog migration finishes.
        logger.warn('Direct catalog unavailable while loading profile', { error: error.message });
        return { locale: req.query.lang || req.query.locale || 'en', categories: [], tools: [] };
      }),
      listServiceAreas({ activeOnly: true }),
    ]);
    const publicAreas = serviceAreas.map(publicServiceArea);
    return res.json({ profile: { ...serializeProfile(profile), serviceAreas: publicAreas.map((area) => area.label) }, catalog, serviceAreas: publicAreas });
  } catch (err) {
    logger.error('getProfile error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load Direct profile' });
  }
};

exports.getCatalog = async (req, res) => {
  try {
    return res.json({
      catalog: await getCatalog({
        locale: req.query.lang || req.query.locale || 'en',
        ...parseCatalogQuery(req.query),
      }),
    });
  } catch (err) {
    logger.error('getCatalog error', { error: err.message });
    return res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Failed to load Direct catalog' });
  }
};

exports.getAdminCatalog = async (_req, res) => {
  try {
    return res.json({ catalog: await getAdminCatalog() });
  } catch (err) {
    logger.error('getAdminCatalog error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load Direct catalog' });
  }
};

function catalogEntityName(value) {
  const entity = String(value || '').toLowerCase();
  return ['category', 'service', 'tool'].includes(entity) ? entity : null;
}

async function resolveCatalogDraft(draft) {
  const entity = catalogEntityName(draft?.entity);
  if (!entity || !draft?.fields || typeof draft.fields !== 'object') {
    const error = new Error('A valid catalog draft is required');
    error.statusCode = 400;
    throw error;
  }
  const fields = { ...draft.fields };
  if (entity === 'service' && !fields.categoryId && fields.categorySlug) {
    const result = await db.query('SELECT id FROM direct_catalog_categories WHERE slug = $1 LIMIT 1', [cleanText(fields.categorySlug, 100).toLowerCase()]);
    if (!result.rows[0]) throw Object.assign(new Error('The requested service category was not found'), { statusCode: 400 });
    fields.categoryId = result.rows[0].id;
  }
  delete fields.categorySlug;
  return { entity, fields };
}

async function saveCatalogEntity(req, res, entity, id = null) {
  try {
    const row = await saveEntity(entity, req.body || {}, req.user?.id, id);
    return res.status(id ? 200 : 201).json({ record: row, catalog: await getAdminCatalog() });
  } catch (err) {
    const status = err.statusCode || (err.code === '23505' ? 409 : 500);
    if (status >= 500) {
      logger.error('saveCatalogEntity error', { error: err.message, entity, id, userId: req.user?.id });
      return res.status(status).json({ error: 'Failed to save Direct catalog record' });
    }
    return res.status(status).json({ error: err.message || 'Failed to save Direct catalog record' });
  }
}

exports.createAdminCatalogCategory = (req, res) => saveCatalogEntity(req, res, 'category');
exports.updateAdminCatalogCategory = (req, res) => saveCatalogEntity(req, res, 'category', req.params.id);
exports.createAdminCatalogService = (req, res) => saveCatalogEntity(req, res, 'service');
exports.updateAdminCatalogService = (req, res) => saveCatalogEntity(req, res, 'service', req.params.id);
exports.createAdminCatalogTool = (req, res) => saveCatalogEntity(req, res, 'tool');
exports.updateAdminCatalogTool = (req, res) => saveCatalogEntity(req, res, 'tool', req.params.id);

exports.archiveAdminCatalogEntity = async (req, res) => {
  try {
    const entity = catalogEntityName(req.params.entity);
    if (!entity) return res.status(400).json({ error: 'Unsupported catalog entity' });
    await removeEntity(entity, req.params.id, req.user?.id, {
      cascadePauseChildren: req.body?.cascadePauseChildren === true,
    });
    return res.json({ success: true, catalog: await getAdminCatalog() });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to archive catalog record' });
  }
};

exports.bulkTransitionAdminCatalog = async (req, res) => {
  const entity = catalogEntityName(req.body?.entity);
  if (!entity) return res.status(400).json({ error: 'Unsupported catalog entity' });
  try {
    const result = await bulkTransition(
      entity,
      req.body?.ids,
      req.body?.lifecycleStatus,
      req.user?.id,
      req.body?.reason
    );
    return res.json({ success: true, ...result, catalog: await getAdminCatalog() });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to transition catalog records' });
  }
};

exports.previewAdminCatalogAI = async (req, res) => {
  try {
    const draft = await createCatalogDraft(req.body?.prompt);
    const resolved = await resolveCatalogDraft(draft);
    parseEntity(resolved.entity, resolved.fields);
    await auditCatalog(req.user?.id, 'ai_preview', resolved.entity, null, { summary: draft.summary || '' });
    return res.json({ draft: { ...draft, ...resolved } });
  } catch (err) {
    return res.status(err.statusCode || 502).json({ error: err.message || 'Failed to draft catalog change' });
  }
};

exports.applyAdminCatalogAI = async (req, res) => {
  try {
    const resolved = await resolveCatalogDraft(req.body?.draft || {});
    const row = await saveEntity(resolved.entity, resolved.fields, req.user?.id);
    await auditCatalog(req.user?.id, 'ai_apply', resolved.entity, row.id, { source: 'confirmed_preview' });
    return res.status(201).json({ record: row, catalog: await getAdminCatalog() });
  } catch (err) {
    const status = err.statusCode || (err.code === '23505' ? 409 : 500);
    return res.status(status).json({ error: err.message || 'Failed to apply catalog draft' });
  }
};

exports.uploadDirectAsset = async (req, res) => {
  let uploadedKey = null;
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'A file is required' });
    }

    // Audit L11: draftId/purpose are interpolated into the storage key, so
    // restrict them to a safe charset at the boundary. Anything else falls
    // back to the defaults instead of reaching normalizeKey as ".." etc.
    const safeKeySegment = (value, fallback) => {
      const s = cleanText(value, 120);
      return /^[A-Za-z0-9_-]{1,120}$/.test(s) ? s : fallback;
    };
    const purpose = safeKeySegment(req.body.purpose || req.query.purpose || 'quote', 'quote');
    const draftId = safeKeySegment(req.body.draftId || req.query.draftId || req.body.draft_id || req.query.draft_id || 'public', 'public');
    const requestId = cleanText(req.body.requestId || req.query.requestId || req.body.request_id || req.query.request_id || '', 120);

    // A request-scoped upload must name a real quote request the caller can
    // access. Draft-scoped uploads (no requestId) are unaffected.
    if (requestId) {
      const looksLikeReference = /^DQ-/i.test(requestId);
      const looksLikeId = /^\d+$/.test(requestId);
      const target = looksLikeReference
        ? await loadRequestByPublicReference(requestId)
        : looksLikeId
          ? await loadRequestOr404(requestId)
          : null;
      if (!target) {
        return res.status(404).json({ error: 'Quote request not found' });
      }
      if (!canAccessRequest(target, req.user)) {
        return res.status(403).json({ error: 'Unauthorized' });
      }
    }

    const folder = requestId
      ? `direct-request-assets/${requestId}/${purpose}`
      : `direct-draft-assets/${draftId}/${purpose}`;

    uploadedKey = await uploadFile(
      req.file.buffer,
      folder,
      req.file.originalname || `${purpose}-${Date.now()}`,
      req.file.mimetype
    );

    if (!uploadedKey) {
      return res.status(503).json({ error: 'Secure file storage is not configured' });
    }

    const signedUrl = await getSignedDownloadUrl(uploadedKey, 900);
    if (!signedUrl) throw new Error('Signed direct asset URL unavailable');
    const key = uploadedKey;
    uploadedKey = null;

    return res.status(201).json({
      attachment: {
        key,
        url: signedUrl || '',
        name: req.file.originalname || null,
        type: req.file.mimetype || null,
        sizeBytes: req.file.size || null,
        purpose,
        draftId: requestId ? null : draftId,
        requestId: requestId || null,
      },
    });
  } catch (err) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    logger.error('uploadDirectAsset error', { error: err.message });
    return res.status(500).json({ error: 'Failed to upload file' });
  }
};

exports.getHistory = async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT qr.*
         FROM quote_requests qr
        WHERE qr.user_id = $1
          AND COALESCE(qr.metadata->>'flow', 'direct') = 'direct'
        ORDER BY qr.created_at DESC
        LIMIT 100`,
      [req.user.id]
    );

    const requests = [];
    for (const row of rows) {
      const request = await presentRequest(row, { includeMessages: false, includeEvents: false });
      const { rows: counts } = await db.query(
        `SELECT
           COUNT(*)::int AS message_count,
           MAX(created_at) AS last_message_at
         FROM direct_request_messages
         WHERE quote_request_id = $1`,
        [row.id]
      );
      requests.push({
        ...request,
        messageCount: counts[0]?.message_count || 0,
        lastMessageAt: counts[0]?.last_message_at || request.updatedAt || request.createdAt,
      });
    }

    return res.json({ requests });
  } catch (err) {
    logger.error('getHistory error', { error: err.message, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to load Direct history' });
  }
};

exports.getAccount = async (req, res) => {
  try {
    const profile = await loadProfileRow();
    const { rows: locations } = directSavedAddressActivation.strictRead
      ? { rows: await directSavedAddress.listStrict(db, req.user.id) }
      : await db.query(
        `SELECT *
           FROM direct_customer_locations
          WHERE user_id = $1
          ORDER BY is_default DESC, created_at DESC`,
        [req.user.id]
      );

    return res.json({
      profile: serializeProfile(profile),
      locations: locations.map((location) => ({
        id: String(location.id),
        label: location.label,
        addressLine1: location.address_line1,
        addressLine2: location.address_line2 || '',
        city: location.city,
        region: location.region || '',
        postalCode: location.postal_code || '',
        countryCode: location.country_code || 'US',
        notes: location.notes || '',
        isDefault: !!location.is_default,
        createdAt: location.created_at,
        updatedAt: location.updated_at,
      })),
    });
  } catch (err) {
    logger.error('getAccount error', { error: err.message, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to load account data' });
  }
};

exports.saveLocation = async (req, res) => {
  const label = cleanText(req.body.label, 120);
  const addressLine1 = cleanText(req.body.address_line1 || req.body.addressLine1, 500);
  const addressLine2 = cleanText(req.body.address_line2 || req.body.addressLine2, 500);
  const city = cleanText(req.body.city, 120);
  const region = cleanText(req.body.region, 120);
  const postalCode = cleanText(req.body.postal_code || req.body.postalCode, 20);
  const countryCode = cleanText(req.body.country_code || req.body.countryCode || 'US', 2).toUpperCase() || 'US';
  const notes = cleanText(req.body.notes, 2000);
  const isDefault = req.body.is_default === true || req.body.isDefault === true || req.body.is_default === 'true' || req.body.isDefault === 'true';
  const inputId = [req.params.locationId, req.body.locationId, req.body.location_id]
    .find((value) => value !== undefined && value !== null && value !== '');
  const locationId = inputId === undefined ? null : exactDirectLocationId(inputId);
  if (inputId !== undefined && !locationId) {
    return res.status(400).json({ error: 'Valid location ID is required' });
  }

  if (!label || !addressLine1 || !city) {
    return res.status(400).json({ error: 'Label, address, and city are required' });
  }

  try {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      if (directSavedAddressActivation.strictRead && !directSavedAddressActivation.dualWrite) {
        throw new Error('Direct saved address encryption unavailable');
      }
      const addressKeys = directSavedAddressActivation.dualWrite ? directSavedAddress.prepareKeys() : null;

      if (isDefault) {
        await client.query(
          'UPDATE direct_customer_locations SET is_default = FALSE, updated_at = NOW() WHERE user_id = $1',
          [req.user.id]
        );
      }

      let saved;
      if (locationId) {
        if (addressKeys && !await directSavedAddress.lockPrior(client, locationId, req.user.id, addressKeys)) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Location not found' });
        }
        const result = await client.query(
          `UPDATE direct_customer_locations
              SET label = $1,
                  address_line1 = $2,
                  address_line2 = $3,
                  city = $4,
                  region = $5,
                  postal_code = $6,
                  country_code = $7,
                  notes = $8,
                  is_default = $9,
                  updated_at = NOW()
            WHERE id = $10
              AND user_id = $11
            RETURNING *`,
          [label, addressLine1, addressLine2 || null, city, region || null, postalCode || null, countryCode, notes || null, isDefault, locationId, req.user.id]
        );
        saved = result.rows[0] || null;
      } else {
        const result = await client.query(
          `INSERT INTO direct_customer_locations
             (user_id, label, address_line1, address_line2, city, region, postal_code, country_code, notes, is_default)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING *`,
          [req.user.id, label, addressLine1, addressLine2 || null, city, region || null, postalCode || null, countryCode, notes || null, isDefault]
        );
        saved = result.rows[0] || null;
      }

      if (!saved) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Location not found' });
      }

      if (addressKeys) {
        saved = await directSavedAddress.persistStage(client, saved, req.user.id, addressKeys);
      }
      await client.query('COMMIT');

      return res.status(locationId ? 200 : 201).json({
        location: {
          id: String(saved.id),
          label: saved.label,
          addressLine1: saved.address_line1,
          addressLine2: saved.address_line2 || '',
          city: saved.city,
          region: saved.region || '',
          postalCode: saved.postal_code || '',
          countryCode: saved.country_code || 'US',
          notes: saved.notes || '',
          isDefault: !!saved.is_default,
          createdAt: saved.created_at,
          updatedAt: saved.updated_at,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('saveLocation error', { error: err.message, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to save location' });
  }
};

exports.deleteLocation = async (req, res) => {
  const locationId = exactDirectLocationId(req.params.locationId);
  if (!locationId) {
    return res.status(400).json({ error: 'Valid location ID is required' });
  }

  try {
    const result = await db.query(
      `DELETE FROM direct_customer_locations
        WHERE id = $1
          AND user_id = $2
        RETURNING id`,
      [locationId, req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: 'Location not found' });
    }

    return res.json({ success: true });
  } catch (err) {
    logger.error('deleteLocation error', { error: err.message, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to delete location' });
  }
};

exports.lookupPublicQuote = async (req, res) => {
  try {
    const referenceId = cleanText(req.body.referenceId || req.body.reference_id || req.query.referenceId || req.query.reference_id, 40).toUpperCase();
    const zipCode = normalizeZipCode(req.body.zipCode || req.body.zip_code || req.query.zipCode || req.query.zip_code);
    if (!referenceId || !zipCode) {
      return res.status(400).json({ error: 'Reference ID and ZIP code are required' });
    }

    const request = await loadRequestByPublicReference(referenceId);
    if (!request) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    if (!assertPublicQuoteAccess(request, zipCode)) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    return res.json({
      quote: publicQuotePayload(request, {
        verified: false,
        emailMasked: maskEmail(request.email),
      }),
    });
  } catch (err) {
    logger.error('lookupPublicQuote error', { error: err.message });
    return res.status(500).json({ error: 'Failed to look up quote' });
  }
};

exports.sendPublicLookupCode = async (req, res) => {
  try {
    const referenceId = cleanText(req.body.referenceId || req.body.reference_id || req.query.referenceId || req.query.reference_id, 40).toUpperCase();
    const zipCode = normalizeZipCode(req.body.zipCode || req.body.zip_code || req.query.zipCode || req.query.zip_code);
    if (!referenceId || !zipCode) {
      return res.status(400).json({ error: 'Reference ID and ZIP code are required' });
    }

    const request = await loadRequestByPublicReference(referenceId);
    if (!request) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    if (!assertPublicQuoteAccess(request, zipCode)) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    const { challenge, code } = await createLookupChallenge(request, zipCode);
    if (!challenge) {
      return res.status(500).json({ error: 'Failed to create verification code' });
    }

    // Review P3-844: the challenge code is useless if the email never leaves.
    // Fail loud (503) so the requester retries instead of waiting for a code
    // that will never arrive.
    try {
      await sendPublicLookupCodeEmail(request, challenge, code);
    } catch (emailErr) {
      logger.error('sendPublicLookupCode email failed', {
        error: emailErr.message,
        code: emailErr instanceof EmailDeliveryError ? emailErr.code : undefined,
        requestId: request.id,
      });
      return res.status(503).json({
        error: 'Verification code email could not be sent. Please try again.',
        code: 'email_send_failed',
      });
    }

    return res.json({
      success: true,
      challengeToken: challenge.challenge_token,
      maskedEmail: maskEmail(request.email),
      expiresAt: challenge.code_expires_at,
    });
  } catch (err) {
    logger.error('sendPublicLookupCode error', { error: err.message });
    return res.status(500).json({ error: 'Failed to send verification code' });
  }
};

exports.verifyPublicLookupCode = async (req, res) => {
  try {
    const referenceId = cleanText(req.body.referenceId || req.body.reference_id || req.query.referenceId || req.query.reference_id, 40).toUpperCase();
    const zipCode = normalizeZipCode(req.body.zipCode || req.body.zip_code || req.query.zipCode || req.query.zip_code);
    const challengeToken = cleanText(req.body.challengeToken || req.body.challenge_token || req.query.challengeToken || req.query.challenge_token, 120);
    const code = cleanText(req.body.code || req.body.verificationCode || req.body.verification_code || req.query.code, 20);

    if (!referenceId || !zipCode || !challengeToken || !code) {
      return res.status(400).json({ error: 'Reference ID, ZIP code, verification code, and challenge token are required' });
    }

    const request = await loadRequestByPublicReference(referenceId);
    if (!request) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    if (!assertPublicQuoteAccess(request, zipCode)) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    const challenge = await loadLookupChallengeByToken(challengeToken);
    if (!challenge || String(challenge.quote_request_id) !== String(request.id)) {
      return res.status(404).json({ error: 'Verification code expired or was not found' });
    }

    if (challenge.verified_at) {
      return res.status(400).json({ error: 'Verification code has already been used' });
    }

    if (new Date(challenge.code_expires_at).getTime() < Date.now()) {
      return res.status(400).json({ error: 'Verification code expired' });
    }

    // The attempt cap is tracked per quote request, not per challenge, so
    // minting a fresh verification code cannot reset it.
    const { rows: attemptRows } = await db.query(
      `SELECT COALESCE(SUM(attempts), 0)::int AS total_attempts
         FROM direct_quote_lookup_challenges
        WHERE quote_request_id = $1
          AND created_at > NOW() - INTERVAL '24 hours'`,
      [request.id]
    );
    if (Number(attemptRows[0]?.total_attempts || 0) >= 5) {
      return res.status(429).json({ error: 'Too many verification attempts' });
    }

    const codeHash = hashLookupCode(challenge.challenge_token, code);
    if (codeHash !== challenge.code_hash) {
      await db.query(
        `UPDATE direct_quote_lookup_challenges
            SET attempts = attempts + 1,
                updated_at = NOW()
          WHERE id = $1`,
        [challenge.id]
      );
      return res.status(400).json({ error: 'Invalid verification code' });
    }

    // Authenticate the stored challenge ZIP audit shadow only after the
    // existing current-quote ZIP and token-to-quote scope checks. It is not a
    // replacement or additional comparison for the current quote ZIP factor.
    quoteChallengeZip.authenticateChallengeZip(challenge);

    await db.query(
      `UPDATE direct_quote_lookup_challenges
          SET verified_at = NOW(),
              attempts = attempts + 1,
              updated_at = NOW()
        WHERE id = $1`,
      [challenge.id]
    );

    const verifiedRequest = await loadRequestOr404(request.id);
    return res.json({
      quote: publicQuotePayload(verifiedRequest, {
        verified: true,
        emailMasked: maskEmail(verifiedRequest.email),
      }),
    });
  } catch (err) {
    logger.error('verifyPublicLookupCode error', { error: err.message });
    return res.status(500).json({ error: 'Failed to verify code' });
  }
};

exports.getServiceAreas = async (_req, res) => {
  try {
    const serviceAreas = await listServiceAreas({ activeOnly: true });
    return res.json({
      contract: {
        version: 'direct-service-areas-v1',
        generatedAt: new Date().toISOString(),
      },
      serviceAreas: serviceAreas.map(publicServiceArea),
    });
  } catch (err) {
    logger.error('getServiceAreas error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load Direct service areas' });
  }
};

exports.checkServiceAvailability = async (req, res) => {
  try {
    const result = await checkAvailability(req.body || {});
    return res.json({
      contract: {
        version: 'direct-service-availability-v1',
        generatedAt: new Date().toISOString(),
      },
      ...result,
    });
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      logger.error('checkServiceAvailability error', { error: err.message });
      return res.status(status).json({
        error: 'Failed to check Direct service availability',
        code: 'service_availability_failed',
      });
    }
    return res.status(status).json({
      error: err.message || 'Failed to check Direct service availability',
      code: err.code || 'service_availability_failed',
    });
  }
};

exports.getAdminServiceAreas = async (_req, res) => {
  try {
    const serviceAreas = await listServiceAreas({ activeOnly: false });
    return res.json({ serviceAreas });
  } catch (err) {
    logger.error('getAdminServiceAreas error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load Direct service areas' });
  }
};

exports.createAdminServiceArea = async (req, res) => {
  try {
    const serviceArea = await createServiceArea(req.body || {});
    return res.status(201).json({ serviceArea });
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      logger.error('createAdminServiceArea error', { error: err.message, userId: req.user?.id });
      return res.status(status).json({
        error: 'Failed to create Direct service area',
        code: 'service_area_create_failed',
      });
    }
    return res.status(status).json({
      error: err.message || 'Failed to create Direct service area',
      code: err.code || 'service_area_create_failed',
    });
  }
};

exports.updateAdminServiceArea = async (req, res) => {
  try {
    const serviceArea = await updateServiceArea(req.params.id, req.body || {});
    return res.json({ serviceArea });
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      logger.error('updateAdminServiceArea error', { error: err.message, userId: req.user?.id, serviceAreaId: req.params.id });
      return res.status(status).json({
        error: 'Failed to update Direct service area',
        code: 'service_area_update_failed',
      });
    }
    return res.status(status).json({
      error: err.message || 'Failed to update Direct service area',
      code: err.code || 'service_area_update_failed',
    });
  }
};

// Review P1-4-F01: guests submit quote requests with user_id NULL and then
// hit 403 on every lifecycle action. A signed-in customer whose verified
// account email matches the request's contact email can claim the request,
// linking it as owner. New registrations auto-claim via
// quoteRequestClaim.claimGuestQuoteRequestsForUser (see authController).
exports.claimGuestRequest = async (req, res) => {
  try {
    const userId = req.user?.id;
    const userEmail = String(req.user?.email || '').trim().toLowerCase();
    if (!userId || !userEmail) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const request = await loadRequestByPublicReference(
      req.body?.publicReference || req.body?.referenceId || req.body?.reference
    );
    if (!request) {
      return res.status(404).json({ error: 'Request not found' });
    }
    if (request.user_id) {
      if (String(request.user_id) === String(userId)) {
        return res.json({ success: true, requestId: String(request.id), alreadyOwned: true });
      }
      // Owned by someone else: do not confirm the reference is valid.
      return res.status(404).json({ error: 'Request not found' });
    }
    const requestEmail = String(request.email || '').trim().toLowerCase();
    if (!requestEmail || requestEmail !== userEmail) {
      return res.status(403).json({ error: 'This request was submitted with a different email address' });
    }
    const { rows } = await db.query(
      `UPDATE quote_requests
          SET user_id = $1, updated_at = NOW()
        WHERE id = $2 AND user_id IS NULL
        RETURNING id`,
      [userId, request.id]
    );
    if (!rows.length) {
      return res.status(409).json({ error: 'Request was already claimed' });
    }
    await appendEvent({
      quoteRequestId: request.id,
      actorUserId: userId,
      actorRole: 'customer',
      eventType: 'request_claimed',
      title: 'Request claimed',
      details: 'The customer claimed this guest request after signing in.',
    });
    return res.json({ success: true, requestId: String(request.id) });
  } catch (err) {
    logger.error('claimGuestRequest error', { error: err.message, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to claim request' });
  }
};

exports.getRequestDetail = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'Request not found' });
    }
    // DG1: staff sessions need grant + MFA on this customer-facing route.
    if (!(await canAccessRequestDetail(request, req.user))) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const present = await presentRequest(request, { includeMessages: true, includeEvents: true });
    return res.json({ request: present });
  } catch (err) {
    logger.error('getRequestDetail error', { error: err.message, id: req.params.id, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to load request' });
  }
};

exports.getRequestMessages = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'Request not found' });
    }
    // DG1: staff sessions need grant + MFA on this customer-facing route.
    if (!(await canAccessRequestDetail(request, req.user))) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const { rows } = await db.query(
      `SELECT id, quote_request_id, sender_user_id, sender_role, message, created_at
         FROM direct_request_messages
        WHERE quote_request_id = $1
        ORDER BY created_at ASC`,
      [req.params.id]
    );

    return res.json({
      messages: rows.map((message) => ({
        id: String(message.id),
        quoteRequestId: String(message.quote_request_id),
        senderUserId: message.sender_user_id ? String(message.sender_user_id) : null,
        senderRole: message.sender_role,
        message: message.message,
        createdAt: message.created_at,
      })),
    });
  } catch (err) {
    logger.error('getRequestMessages error', { error: err.message, id: req.params.id });
    return res.status(500).json({ error: 'Failed to load messages' });
  }
};

exports.addMessage = async (req, res) => {
  const message = cleanText(req.body.message, 5000);
  if (!message) {
    return res.status(400).json({ error: 'Message is required' });
  }

  const clientMessageId = req.get('Idempotency-Key')
    || req.body.clientMessageId
    || req.body.client_message_id
    || null;
  if (clientMessageId && !isUuid(clientMessageId)) {
    return res.status(400).json({ error: 'clientMessageId must be a valid UUID' });
  }

  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'Request not found' });
    }
    // DG1: staff sessions need grant + MFA on this customer-facing route.
    if (!(await canAccessRequestDetail(request, req.user))) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const senderRole = isAdmin(req.user) ? actorRoleFromUser(req.user) : 'customer';
    const { rows } = await db.query(
      `INSERT INTO direct_request_messages
         (quote_request_id, sender_user_id, sender_role, message, client_message_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (quote_request_id, client_message_id)
       WHERE client_message_id IS NOT NULL DO NOTHING
       RETURNING id, quote_request_id, sender_user_id, sender_role, message, created_at`,
      [request.id, req.user.id, VALID_MESSAGE_ROLES.has(senderRole) ? senderRole : 'customer', message, clientMessageId]
    );

    let row = rows[0];
    const replayed = !row && clientMessageId;
    if (replayed) {
      const replay = await db.query(
        `SELECT id, quote_request_id, sender_user_id, sender_role, message, created_at
           FROM direct_request_messages
          WHERE quote_request_id = $1 AND client_message_id = $2`,
        [request.id, clientMessageId]
      );
      row = replay.rows[0];
      if (!row) return res.status(409).json({ error: 'Message retry could not be recovered' });
    }

    if (replayed) {
      return res.status(200).json({
        message: {
          id: String(row.id),
          quoteRequestId: String(row.quote_request_id),
          senderUserId: row.sender_user_id ? String(row.sender_user_id) : null,
          senderRole: row.sender_role,
          message: row.message,
          createdAt: row.created_at,
        },
      });
    }

    await db.query('UPDATE quote_requests SET updated_at = NOW() WHERE id = $1', [request.id]);
    await appendEvent({
      quoteRequestId: request.id,
      actorUserId: req.user.id,
      actorRole: senderRole,
      eventType: 'message_added',
      title: `${caseStatusLabel(request.status)} message added`,
      details: message.slice(0, 300),
      payload: { senderRole },
    });

    if (isAdmin(req.user)) {
      await notifyDirectCustomer(request, {
        subject: `New message about your OxSteed Direct request (${publicReferenceFromRow(request) || request.id})`,
        eyebrow: 'NEW MESSAGE',
        title: 'New message from OxSteed',
        intro: 'OxSteed sent you a message about your Direct request.',
        details: [
          ...directRequestSummary(request),
          { label: 'Message', value: message.slice(0, 500) },
        ],
        idempotencyKey: `direct:message:${row.id}`,
      });
    }

    return res.status(201).json({
      message: {
        id: String(row.id),
        quoteRequestId: String(row.quote_request_id),
        senderUserId: row.sender_user_id ? String(row.sender_user_id) : null,
        senderRole: row.sender_role,
        message: row.message,
        createdAt: row.created_at,
      },
    });
  } catch (err) {
    logger.error('addMessage error', { error: err.message, id: req.params.id, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to send message' });
  }
};

async function updateRequestRecord(requestId, updates, event, actor) {
  const setClauses = [];
  const params = [];
  let index = 1;

  const add = (sqlValue) => {
    params.push(sqlValue);
    return `$${index++}`;
  };

  if (updates.status !== undefined) setClauses.push(`status = ${add(updates.status)}`);
  if (updates.quoteAmountCents !== undefined) setClauses.push(`quote_amount_cents = ${add(updates.quoteAmountCents)}`);
  if (updates.quoteCurrencyCode !== undefined) setClauses.push(`quote_currency_code = ${add(updates.quoteCurrencyCode)}`);
  if (updates.preferredDate !== undefined) setClauses.push(`preferred_date = ${add(updates.preferredDate)}`);
  if (updates.preferredTimeWindow !== undefined) setClauses.push(`preferred_time_window = ${add(updates.preferredTimeWindow)}`);
  if (updates.serviceAddress !== undefined) setClauses.push(`service_address = ${add(updates.serviceAddress)}`);
  if (updates.serviceCity !== undefined) setClauses.push(`service_city = ${add(updates.serviceCity)}`);
  if (updates.serviceZipCode !== undefined) setClauses.push(`service_zip_code = ${add(updates.serviceZipCode)}`);
  if (updates.onSiteContactName !== undefined) setClauses.push(`on_site_contact_name = ${add(updates.onSiteContactName)}`);
  if (updates.onSiteContactPhone !== undefined) setClauses.push(`on_site_contact_phone = ${add(updates.onSiteContactPhone)}`);
  if (updates.accessNotes !== undefined) setClauses.push(`access_notes = ${add(updates.accessNotes)}`);
  if (updates.scheduledStartAt !== undefined) setClauses.push(`scheduled_start_at = ${add(updates.scheduledStartAt)}`);
  if (updates.scheduledEndAt !== undefined) setClauses.push(`scheduled_end_at = ${add(updates.scheduledEndAt)}`);
  if (updates.paymentStatus !== undefined) setClauses.push(`payment_status = ${add(updates.paymentStatus)}`);
  if (updates.paymentMethod !== undefined) setClauses.push(`payment_method = ${add(updates.paymentMethod)}`);
  if (updates.paymentReference !== undefined) setClauses.push(`payment_reference = ${add(updates.paymentReference)}`);
  if (updates.proofAttachment !== undefined) setClauses.push(`proof_attachment = ${add(JSON.stringify(updates.proofAttachment))}::jsonb`);
  if (updates.proofLink !== undefined) setClauses.push(`proof_link = ${add(updates.proofLink)}`);
  if (updates.proofReceivedAt !== undefined) setClauses.push(`proof_received_at = ${add(updates.proofReceivedAt)}`);
  if (updates.acceptedAt !== undefined) setClauses.push(`accepted_at = ${add(updates.acceptedAt)}`);
  if (updates.completedAt !== undefined) setClauses.push(`completed_at = ${add(updates.completedAt)}`);
  if (updates.closedAt !== undefined) setClauses.push(`closed_at = ${add(updates.closedAt)}`);
  if (updates.metadata !== undefined) setClauses.push(`metadata = COALESCE(metadata, '{}'::jsonb) || ${add(JSON.stringify(updates.metadata))}::jsonb`);

  if (setClauses.length === 0) {
    const row = await loadRequestOr404(requestId);
    return row;
  }

  params.push(requestId);
  // The status UPDATE and its audit event must commit together: if either
  // fails, the whole lifecycle transition rolls back.
  return withTransaction(db, async (client) => {
    const result = await client.query(
      `UPDATE quote_requests
          SET ${setClauses.join(', ')},
              updated_at = NOW()
        WHERE id = $${index}
        RETURNING *`,
      params
    );
    const request = result.rows[0] || null;
    if (request && event) {
      await appendEvent({
        quoteRequestId: requestId,
        actorUserId: actor?.id || null,
        actorRole: actor?.role || 'system',
        eventType: event.eventType,
        title: event.title,
        details: event.details || '',
        payload: event.payload || {},
        client,
      });
    }
    return request;
  }, 'direct_update_request_record');
}

exports.acceptRequest = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (!(await canAccessRequestDetail(request, req.user))) return res.status(403).json({ error: 'Unauthorized' });

    // A quote can only be accepted while it is awaiting the customer's
    // decision and a quoted amount exists.
    if (
      !DIRECT_ACCEPTABLE_ACCEPT_STATUSES.has(request.status)
      || request.quote_amount_cents === null
      || request.quote_amount_cents === undefined
    ) {
      return res.status(400).json({ error: 'This request cannot be accepted in its current state' });
    }

    const updated = await updateRequestRecord(
      request.id,
      { status: 'accepted', acceptedAt: new Date().toISOString() },
      { eventType: 'request_accepted', title: 'Quote accepted', details: 'The customer accepted the Direct quote.' },
      req.user
    );

    if (!isAdmin(req.user)) {
      await notifyDirectSupport(updated, {
        subject: `Direct quote accepted (${publicReferenceFromRow(updated) || updated.id})`,
        eyebrow: 'QUOTE ACCEPTED',
        title: 'A customer accepted a Direct quote',
        intro: 'The customer accepted the quoted amount. Review the request to schedule the visit.',
        details: directRequestSummary(updated),
        idempotencyKey: `direct:accept:${request.id}`,
      });
    }

    return res.json({ request: await presentRequest(updated, { includeMessages: true, includeEvents: true }) });
  } catch (err) {
    logger.error('acceptRequest error', { error: err.message, id: req.params.id });
    return res.status(500).json({ error: 'Failed to accept request' });
  }
};

// Review P1-176: cancelling a paid Direct request must give the money back.
// Credit payments are refunded automatically against the original spend;
// off-platform (proof) payments cannot be pulled back by OxSteed, so the
// request is flagged refundRequired and support is alerted to settle it.
const DIRECT_PAID_STATUSES = new Set(['paid', 'confirmed', 'partially_paid']);
async function refundDirectPaymentOnCancel(request, actor, reason) {
  if (!DIRECT_PAID_STATUSES.has(request.payment_status)) return {};
  if (request.payment_method === 'oxsteed_credit') {
    const creditService = require('../services/oxsteedCreditService');
    await withTransaction(db, (client) => creditService.refundCreditForReferenceInTransaction(client, {
      referenceType: 'direct_quote',
      referenceId: String(request.id),
      amountCents: Number(request.quote_amount_cents),
      idempotencyKey: `direct:cancel-refund:${request.id}`,
      actorUserId: actor?.id || null,
      actorType: 'system',
      reason: reason || 'Direct request cancelled',
      metadata: { quotePublicReference: request.public_reference || null },
    }));
    return { paymentStatus: 'refunded', metadata: { refundedAt: new Date().toISOString(), refundMethod: 'oxsteed_credit' } };
  }
  return { metadata: { refundRequired: true, refundRequiredAt: new Date().toISOString() } };
}
exports._refundDirectPaymentOnCancel = refundDirectPaymentOnCancel;

exports.rejectRequest = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (!(await canAccessRequestDetail(request, req.user))) return res.status(403).json({ error: 'Unauthorized' });

    if (DIRECT_TERMINAL_STATUSES.has(request.status)) {
      return res.status(400).json({ error: 'This request can no longer be rejected' });
    }

    const reason = cleanText(req.body.reason || req.body.message || '', 500);
    const refund = await refundDirectPaymentOnCancel(request, req.user, reason);
    const updated = await updateRequestRecord(
      request.id,
      {
        status: 'cancelled',
        closedAt: new Date().toISOString(),
        ...(refund.paymentStatus ? { paymentStatus: refund.paymentStatus } : {}),
        metadata: { declinedReason: reason || null, declinedAt: new Date().toISOString(), ...(refund.metadata || {}) },
      },
      { eventType: 'request_rejected', title: 'Request rejected', details: reason || 'The request was declined.' },
      req.user
    );

    if (refund.metadata?.refundRequired && isAdmin(req.user)) {
      await notifyDirectSupport(updated, {
        subject: `Refund needed: cancelled paid Direct request (${publicReferenceFromRow(updated) || updated.id})`,
        eyebrow: 'REFUND NEEDED',
        title: 'A paid Direct request was cancelled',
        intro: 'The customer paid off-platform. Arrange the refund and record it on the request.',
        details: directRequestSummary(updated),
        idempotencyKey: `direct:refund-needed:${request.id}`,
      });
    }

    if (!isAdmin(req.user)) {
      await notifyDirectSupport(updated, {
        subject: `Direct quote declined (${publicReferenceFromRow(updated) || updated.id})`,
        eyebrow: 'QUOTE DECLINED',
        title: 'A customer declined a Direct quote',
        intro: 'The customer declined the Direct request.',
        details: [
          ...directRequestSummary(updated),
          { label: 'Reason', value: reason || '-' },
        ],
        idempotencyKey: `direct:reject:${request.id}`,
      });
    }

    return res.json({ request: await presentRequest(updated, { includeMessages: true, includeEvents: true }) });
  } catch (err) {
    logger.error('rejectRequest error', { error: err.message, id: req.params.id });
    return res.status(500).json({ error: 'Failed to reject request' });
  }
};

exports.scheduleRequest = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (!(await canAccessRequestDetail(request, req.user))) return res.status(403).json({ error: 'Unauthorized' });

    // Never resurrect a terminal request by scheduling it.
    if (DIRECT_TERMINAL_STATUSES.has(request.status)) {
      return res.status(400).json({ error: 'This request can no longer be scheduled' });
    }

    const updates = {
      status: 'scheduled',
      preferredDate: normalizeDate(req.body.preferredDate || req.body.preferred_date),
      preferredTimeWindow: cleanText(req.body.preferredTimeWindow || req.body.preferred_time_window, 80) || null,
      serviceAddress: cleanText(req.body.serviceAddress || req.body.service_address, 500) || null,
      serviceCity: cleanText(req.body.serviceCity || req.body.service_city, 120) || null,
      onSiteContactName: cleanText(req.body.onSiteContactName || req.body.on_site_contact_name, 120) || null,
      onSiteContactPhone: cleanText(req.body.onSiteContactPhone || req.body.on_site_contact_phone, 40) || null,
      accessNotes: cleanText(req.body.accessNotes || req.body.access_notes, 5000) || null,
      scheduledStartAt: normalizeTimestamp(req.body.scheduledStartAt || req.body.scheduled_start_at),
      scheduledEndAt: normalizeTimestamp(req.body.scheduledEndAt || req.body.scheduled_end_at),
      metadata: normalizeObject(req.body.metadata),
    };

    const windowError = await checkDirectScheduleWindow(request, updates.scheduledStartAt, updates.scheduledEndAt);
    if (windowError) return res.status(windowError.status).json(windowError.body);

    const updated = await updateRequestRecord(
      request.id,
      updates,
      { eventType: 'request_scheduled', title: 'Visit scheduled', details: 'The Direct job was scheduled.' },
      req.user
    );

    if (isAdmin(req.user)) {
      await notifyDirectCustomer(updated, {
        subject: `Your OxSteed Direct visit is scheduled (${publicReferenceFromRow(updated) || updated.id})`,
        eyebrow: 'VISIT SCHEDULED',
        title: 'Your visit is scheduled',
        intro: 'OxSteed scheduled your Direct service visit. The details are below.',
        details: [
          ...directRequestSummary(updated),
          { label: 'Scheduled start', value: updated.scheduled_start_at || '-' },
          { label: 'Scheduled end', value: updated.scheduled_end_at || '-' },
          { label: 'Service address', value: updated.service_address || '-' },
        ],
        idempotencyKey: `direct:schedule:${request.id}:${Date.now()}`,
      });
    }

    return res.json({ request: await presentRequest(updated, { includeMessages: true, includeEvents: true }) });
  } catch (err) {
    if (err.code === '23P01' && err.message === 'Direct schedule overlaps an existing booking') {
      return res.status(409).json({ error: 'This dispatch member already has an overlapping booking.' });
    }
    logger.error('scheduleRequest error', { error: err.message, id: req.params.id });
    return res.status(500).json({ error: 'Failed to schedule request' });
  }
};

exports.changeRequest = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (!(await canAccessRequestDetail(request, req.user))) return res.status(403).json({ error: 'Unauthorized' });

    const action = cleanText(req.body.action || 'reschedule', 20).toLowerCase();
    if (action === 'cancel') {
      if (DIRECT_TERMINAL_STATUSES.has(request.status)) {
        return res.status(400).json({ error: 'This request can no longer be cancelled' });
      }
      const cancelReason = cleanText(req.body.reason || req.body.note || '', 500) || null;
      const refund = await refundDirectPaymentOnCancel(request, req.user, cancelReason);
      const updated = await updateRequestRecord(
        request.id,
        {
          status: 'cancelled',
          closedAt: new Date().toISOString(),
          ...(refund.paymentStatus ? { paymentStatus: refund.paymentStatus } : {}),
          metadata: {
            changeReason: cancelReason,
            changeAction: 'cancel',
            ...(refund.metadata || {}),
          },
        },
        { eventType: 'request_cancelled', title: 'Request cancelled', details: cleanText(req.body.reason || req.body.note || 'Customer requested cancellation.', 500) },
        req.user
      );

      if (refund.metadata?.refundRequired) {
        await notifyDirectSupport(updated, {
          subject: `Refund needed: cancelled paid Direct request (${publicReferenceFromRow(updated) || updated.id})`,
          eyebrow: 'REFUND NEEDED',
          title: 'A paid Direct request was cancelled',
          intro: 'The customer paid off-platform. Arrange the refund and record it on the request.',
          details: directRequestSummary(updated),
          idempotencyKey: `direct:refund-needed:${request.id}`,
        });
      }

      if (isAdmin(req.user)) {
        await notifyDirectCustomer(updated, {
          subject: `Your OxSteed Direct request was cancelled (${publicReferenceFromRow(updated) || updated.id})`,
          eyebrow: 'REQUEST CANCELLED',
          title: 'Your Direct request was cancelled',
          intro: 'Your Direct service request has been cancelled.',
          details: [
            ...directRequestSummary(updated),
            { label: 'Reason', value: cleanText(req.body.reason || req.body.note || '', 500) || '-' },
          ],
          idempotencyKey: `direct:cancel:${request.id}:${Date.now()}`,
        });
      }

      return res.json({ request: await presentRequest(updated, { includeMessages: true, includeEvents: true }) });
    }

    const nextStart = normalizeTimestamp(req.body.scheduledStartAt || req.body.scheduled_start_at || request.scheduled_start_at);
    const nextEnd = normalizeTimestamp(req.body.scheduledEndAt || req.body.scheduled_end_at || request.scheduled_end_at);
    const rescheduleError = await checkDirectScheduleWindow(request, nextStart, nextEnd);
    if (rescheduleError) return res.status(rescheduleError.status).json(rescheduleError.body);

    const updated = await updateRequestRecord(
      request.id,
      {
        status: request.status === 'accepted' ? 'scheduled' : request.status,
        preferredDate: normalizeDate(req.body.preferredDate || req.body.preferred_date || request.preferred_date),
        preferredTimeWindow: cleanText(req.body.preferredTimeWindow || req.body.preferred_time_window || request.preferred_time_window || '', 80) || null,
        scheduledStartAt: normalizeTimestamp(req.body.scheduledStartAt || req.body.scheduled_start_at || request.scheduled_start_at),
        scheduledEndAt: normalizeTimestamp(req.body.scheduledEndAt || req.body.scheduled_end_at || request.scheduled_end_at),
        serviceAddress: cleanText(req.body.serviceAddress || req.body.service_address || request.service_address || '', 500) || null,
        serviceCity: cleanText(req.body.serviceCity || req.body.service_city || request.service_city || '', 120) || null,
        accessNotes: cleanText(req.body.accessNotes || req.body.access_notes || request.access_notes || '', 5000) || null,
        metadata: normalizeObject(req.body.metadata),
      },
      { eventType: 'request_rescheduled', title: 'Request rescheduled', details: 'The Direct job schedule was changed.' },
      req.user
    );

    if (isAdmin(req.user)) {
      await notifyDirectCustomer(updated, {
        subject: `Your OxSteed Direct visit was rescheduled (${publicReferenceFromRow(updated) || updated.id})`,
        eyebrow: 'VISIT RESCHEDULED',
        title: 'Your visit was rescheduled',
        intro: 'OxSteed updated the schedule for your Direct service visit. The new details are below.',
        details: [
          ...directRequestSummary(updated),
          { label: 'Scheduled start', value: updated.scheduled_start_at || '-' },
          { label: 'Scheduled end', value: updated.scheduled_end_at || '-' },
          { label: 'Service address', value: updated.service_address || '-' },
        ],
        idempotencyKey: `direct:reschedule:${request.id}:${Date.now()}`,
      });
    }

    return res.json({ request: await presentRequest(updated, { includeMessages: true, includeEvents: true }) });
  } catch (err) {
    if (err.code === '23P01' && err.message === 'Direct schedule overlaps an existing booking') {
      return res.status(409).json({ error: 'This dispatch member already has an overlapping booking.' });
    }
    logger.error('changeRequest error', { error: err.message, id: req.params.id });
    return res.status(500).json({ error: 'Failed to update request' });
  }
};

exports.submitProof = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (!(await canAccessRequestDetail(request, req.user))) return res.status(403).json({ error: 'Unauthorized' });

    const proofLink = cleanText(req.body.proofLink || req.body.proof_link, 2048) || null;
    const confirmationCode = cleanText(req.body.confirmationCode || req.body.confirmation_code, 120) || null;
    const paymentMethod = cleanText(req.body.paymentMethod || req.body.payment_method, 40) || null;
    const paymentReference = cleanText(req.body.paymentReference || req.body.payment_reference, 120) || null;
    const note = cleanText(req.body.note || '', 1000) || null;
    const proofAttachment = attachmentFromJson(req.body.proofAttachment || req.body.proof_attachment);

    if (!proofLink && !confirmationCode && !proofAttachment) {
      return res.status(400).json({ error: 'Upload proof or provide a receipt reference' });
    }

    // Never downgrade a confirmed payment back to proof_submitted, and never
    // overwrite the recorded payment method/reference with nulls.
    const paymentUpdates = {};
    if (request.payment_status !== 'confirmed') {
      paymentUpdates.paymentStatus = 'proof_submitted';
    }
    if (paymentMethod) paymentUpdates.paymentMethod = paymentMethod;
    if (paymentReference) paymentUpdates.paymentReference = paymentReference;

    const updated = await updateRequestRecord(
      request.id,
      {
        ...paymentUpdates,
        proofAttachment,
        proofLink,
        proofReceivedAt: new Date().toISOString(),
        metadata: {
          proofNote: note,
          confirmationCode,
          proofSubmittedAt: new Date().toISOString(),
          proofSubmittedByUserId: String(req.user.id),
        },
      },
      { eventType: 'proof_submitted', title: 'Payment proof submitted', details: 'Payment proof was attached to the Direct request.' },
      req.user
    );

    if (!isAdmin(req.user)) {
      await notifyDirectSupport(updated, {
        subject: `Payment proof submitted (${publicReferenceFromRow(updated) || updated.id})`,
        eyebrow: 'PAYMENT PROOF',
        title: 'A customer submitted payment proof',
        intro: 'A customer attached payment proof to a Direct request. Review and confirm it.',
        details: [
          ...directRequestSummary(updated),
          { label: 'Payment method', value: updated.payment_method || '-' },
          { label: 'Payment reference', value: updated.payment_reference || '-' },
          { label: 'Proof link', value: proofLink || '-' },
        ],
        idempotencyKey: `direct:proof:${request.id}:${Date.now()}`,
      });
    }

    return res.json({ request: await presentRequest(updated, { includeMessages: true, includeEvents: true }) });
  } catch (err) {
    logger.error('submitProof error', { error: err.message, id: req.params.id });
    return res.status(500).json({ error: 'Failed to submit payment proof' });
  }
};

exports.confirmProof = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    // Belt-and-suspenders: the route also requires admin middleware, but the
    // controller itself must never let a customer confirm their own payment.
    if (!isAdmin(req.user)) {
      return res.status(403).json({ error: 'Only OxSteed staff can confirm payment proof' });
    }
    if (!(await canAccessRequestDetail(request, req.user))) return res.status(403).json({ error: 'Unauthorized' });
    if (request.status === 'cancelled') {
      return res.status(400).json({ error: 'Cannot confirm payment proof for a cancelled request' });
    }

    const note = cleanText(req.body.note || '', 1000) || null;
    const updated = await updateRequestRecord(
      request.id,
      {
        paymentStatus: 'confirmed',
        // Review P1-183: completion follows the visit, not the payment. A
        // visit whose window is over completes now; a future visit is
        // completed by the Direct sweep once its end time passes.
        ...(visitIsOver(request)
          ? { status: 'completed', completedAt: request.completed_at || new Date().toISOString() }
          : {}),
        metadata: {
          proofConfirmedAt: new Date().toISOString(),
          proofConfirmedByUserId: String(req.user.id),
          proofConfirmedNote: note,
        },
      },
      { eventType: 'proof_confirmed', title: 'Payment proof confirmed', details: note || 'The payment proof was confirmed.' },
      req.user
    );

    return res.json({ request: await presentRequest(updated, { includeMessages: true, includeEvents: true }) });
  } catch (err) {
    logger.error('confirmProof error', { error: err.message, id: req.params.id });
    return res.status(500).json({ error: 'Failed to confirm proof' });
  }
};

exports.getSettings = async (_req, res) => {
  try {
    const profile = await loadProfileRow();
    return res.json({ settings: serializeProfile(profile) });
  } catch (err) {
    logger.error('getSettings error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load settings' });
  }
};

exports.updateSettings = async (req, res) => {
  try {
    const body = req.body || {};
    const hasLegacyTools = Object.prototype.hasOwnProperty.call(body, 'tools')
      && Array.isArray(body.tools)
      && body.tools.length > 0;
    const hasLegacyAreas = (
      Object.prototype.hasOwnProperty.call(body, 'serviceAreas')
      || Object.prototype.hasOwnProperty.call(body, 'service_areas')
    ) && normalizeArray(body.serviceAreas || body.service_areas).length > 0;
    if (hasLegacyTools || hasLegacyAreas) {
      return res.status(400).json({
        error: 'Tools and coverage are managed in Catalog and Service Areas.',
        code: 'use_catalog_and_service_areas',
        catalogPath: '/direct/admin/catalog',
        serviceAreasPath: '/admin/direct-service-areas',
      });
    }

    const existing = await loadProfileRow();
    const profile = {
      company_name: cleanText(body.companyName || body.company_name || DEFAULT_PROFILE.companyName, 200) || DEFAULT_PROFILE.companyName,
      headline: cleanText(body.headline || DEFAULT_PROFILE.headline, 240) || DEFAULT_PROFILE.headline,
      minimum_price_cents: normalizeInteger(body.minimumPriceCents || body.minimum_price_cents) || DEFAULT_PROFILE.minimumPriceCents,
      availability_text: cleanText(body.availabilityText || body.availability_text || DEFAULT_PROFILE.availabilityText, 200) || DEFAULT_PROFILE.availabilityText,
      base_city: cleanText(body.baseCity || body.base_city || DEFAULT_PROFILE.baseCity, 120) || DEFAULT_PROFILE.baseCity,
      public_note: cleanText(body.publicNote || body.public_note || DEFAULT_PROFILE.publicNote, 2000) || DEFAULT_PROFILE.publicNote,
      // Preserve legacy JSON columns but stop accepting inventory writes.
      service_areas: JSON.stringify(normalizeArray(existing?.service_areas)),
      tools: JSON.stringify(normalizeArray(existing?.tools)),
      travel_days: JSON.stringify(normalizeArray(body.travelDays || body.travel_days)),
      travel_cities: JSON.stringify(normalizeArray(body.travelCities || body.travel_cities)),
      support_email: cleanText(body.supportEmail || body.support_email || '', 255) || null,
      support_phone: cleanText(body.supportPhone || body.support_phone || '', 40) || null,
    };

    await db.query(
      `INSERT INTO direct_service_profiles
         (id, company_name, headline, minimum_price_cents, availability_text, base_city, public_note, service_areas, tools, travel_days, travel_cities, support_email, support_phone, updated_at)
       VALUES
         (1, $1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12, NOW())
       ON CONFLICT (id)
       DO UPDATE SET
         company_name = EXCLUDED.company_name,
         headline = EXCLUDED.headline,
         minimum_price_cents = EXCLUDED.minimum_price_cents,
         availability_text = EXCLUDED.availability_text,
         base_city = EXCLUDED.base_city,
         public_note = EXCLUDED.public_note,
         travel_days = EXCLUDED.travel_days,
         travel_cities = EXCLUDED.travel_cities,
         support_email = EXCLUDED.support_email,
         support_phone = EXCLUDED.support_phone,
         updated_at = NOW()`,
      [
        profile.company_name,
        profile.headline,
        profile.minimum_price_cents,
        profile.availability_text,
        profile.base_city,
        profile.public_note,
        profile.service_areas,
        profile.tools,
        profile.travel_days,
        profile.travel_cities,
        profile.support_email,
        profile.support_phone,
      ]
    );

    const updated = await loadProfileRow();
    return res.json({
      settings: serializeProfile(updated),
      notice: 'Tools and coverage are managed in Catalog and Service Areas.',
    });
  } catch (err) {
    logger.error('updateSettings error', { error: err.message });
    return res.status(500).json({ error: 'Failed to save settings' });
  }
};

exports.getAdminDashboard = async (req, res) => {
  try {
    const requestedFrom = normalizeTimestamp(req.query.from) || new Date().toISOString();
    const requestedTo = normalizeTimestamp(req.query.to);
    const defaultTo = new Date(Date.now() + (60 * 24 * 60 * 60 * 1000)).toISOString();
    const rangeFrom = requestedFrom;
    const rangeTo = requestedTo && new Date(requestedTo).getTime() > new Date(rangeFrom).getTime()
      ? requestedTo
      : defaultTo;
    const status = cleanText(req.query.status, 32).toLowerCase();
    const city = cleanText(req.query.city, 120);
    const search = cleanText(req.query.search || req.query.q, 120);
    const page = Math.min(1000, Math.max(1, normalizeInteger(req.query.page) || 1));
    const pageSize = Math.min(100, Math.max(1, normalizeInteger(req.query.pageSize) || 100));
    const offset = (page - 1) * pageSize;
    const calendarParams = [rangeFrom, rangeTo];
    const calendarFilters = [
      `COALESCE(metadata->>'flow', 'direct') = 'direct'`,
      `scheduled_start_at IS NOT NULL`,
      `scheduled_start_at >= $1`,
      `scheduled_start_at < $2`,
      `status NOT IN ('cancelled', 'closed', 'completed')`,
    ];
    if (status && !DIRECT_CALENDAR_EXCLUDED_STATUSES.has(status)) {
      calendarParams.push(status);
      calendarFilters.push(`status = $${calendarParams.length}`);
    }
    if (city) {
      calendarParams.push(city);
      calendarFilters.push(`LOWER(COALESCE(service_city, service_location, '')) = LOWER($${calendarParams.length})`);
    }
    if (search) {
      calendarParams.push(`%${search}%`);
      calendarFilters.push(`(
        first_name ILIKE $${calendarParams.length}
        OR last_name ILIKE $${calendarParams.length}
        OR service_category ILIKE $${calendarParams.length}
        OR service_city ILIKE $${calendarParams.length}
        OR service_location ILIKE $${calendarParams.length}
      )`);
    }
    const calendarWhere = calendarFilters.join('\n            AND ');
    const calendarListParams = [...calendarParams, pageSize, offset];

    const [{ rows: totals }, { rows: upcoming }, { rows: travelDensity }, { rows: unpaid }, { rows: calendarCount }] = await Promise.all([
      db.query(
        `SELECT
           COUNT(*)::int AS total_requests,
           COUNT(*) FILTER (WHERE status IN ('new', 'reviewing'))::int AS intake_requests,
           COUNT(*) FILTER (WHERE status = 'quoted')::int AS quoted_requests,
           COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled_requests,
           COUNT(*) FILTER (WHERE status IN ('started', 'en_route', 'waiting_customer'))::int AS active_requests,
           COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_requests,
           COUNT(*) FILTER (WHERE payment_status IN ('unpaid', 'proof_submitted'))::int AS unpaid_requests
         FROM quote_requests
        WHERE COALESCE(metadata->>'flow', 'direct') = 'direct'`
      ),
      db.query(
        `SELECT quote_requests.id, quote_requests.user_id, quote_requests.first_name, quote_requests.last_name,
                quote_requests.email, quote_requests.phone, quote_requests.on_site_contact_name,
                quote_requests.on_site_contact_phone, quote_requests.service_category,
                quote_requests.service_city, quote_requests.service_location,
                quote_requests.scheduled_start_at, quote_requests.scheduled_end_at,
                quote_requests.status, quote_requests.payment_status,
                quote_requests.assigned_to, quote_requests.assigned_at,
                assignee.first_name AS assignee_first_name,
                assignee.last_name AS assignee_last_name,
                quote_requests.quote_amount_cents, quote_requests.quote_currency_code
           FROM quote_requests
           LEFT JOIN users assignee ON assignee.id = quote_requests.assigned_to
          WHERE ${calendarWhere}
          ORDER BY scheduled_start_at ASC
          LIMIT $${calendarListParams.length - 1}
         OFFSET $${calendarListParams.length}`,
        calendarListParams
      ),
      db.query(
        `SELECT COALESCE(NULLIF(service_city, ''), NULLIF(service_location, ''), 'Unspecified') AS city,
                COUNT(*)::int AS job_count
           FROM quote_requests
          WHERE ${calendarWhere}
          GROUP BY 1
          ORDER BY job_count DESC, city ASC`,
        calendarParams
      ),
      db.query(
        `SELECT id, first_name, last_name, service_category, service_location, payment_status, status, quote_amount_cents, quote_currency_code
           FROM quote_requests
          WHERE COALESCE(metadata->>'flow', 'direct') = 'direct'
            AND payment_status IN ('unpaid', 'proof_submitted', 'disputed')
          ORDER BY created_at DESC
          LIMIT 10`
      ),
      db.query(
        `SELECT COUNT(*)::int AS total
           FROM quote_requests
          WHERE ${calendarWhere}`,
        calendarParams
      ),
    ]);
    const [serviceAreas, profile] = await Promise.all([
      listServiceAreas({ activeOnly: true }).catch(() => []),
      loadProfileRow().catch(() => null),
    ]);

    return res.json({
      totals: totals[0] || {},
      upcoming: upcoming.rows || [],
      range: { from: rangeFrom, to: rangeTo },
      pagination: {
        page,
        pageSize,
        total: Number(calendarCount[0]?.total || 0),
        hasNext: offset + (upcoming.rows || []).length < Number(calendarCount[0]?.total || 0),
      },
      travelDensity: travelDensity.rows || [],
      routePlan: await buildTravelPlan(upcoming.rows || [], serviceAreas, profile?.base_city || 'Springfield'),
      unpaid: unpaid.rows || [],
    });
  } catch (err) {
    logger.error('getAdminDashboard error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load dashboard' });
  }
};

exports.getAdminCalendarBlocks = async (req, res) => {
  try {
    const requestedFrom = normalizeTimestamp(req.query.from) || new Date().toISOString();
    const requestedTo = normalizeTimestamp(req.query.to);
    const rangeFrom = requestedFrom;
    const rangeTo = requestedTo && new Date(requestedTo).getTime() > new Date(rangeFrom).getTime()
      ? requestedTo
      : new Date(Date.now() + (60 * 24 * 60 * 60 * 1000)).toISOString();
    const { rows } = await db.query(
      `SELECT id, block_type, title, starts_at, ends_at, city, notes,
              created_by, created_at, updated_at
         FROM direct_calendar_blocks
        WHERE starts_at < $2
          AND ends_at > $1
        ORDER BY starts_at ASC
        LIMIT 200`,
      [rangeFrom, rangeTo]
    );

    return res.json({
      blocks: rows.map(serializeCalendarBlock),
      range: { from: rangeFrom, to: rangeTo },
    });
  } catch (err) {
    logger.error('getAdminCalendarBlocks error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load calendar blocks' });
  }
};

exports.getAdminDispatchAssignees = async (_req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.project(['email'])}, role
         FROM users
        WHERE is_active = TRUE
          AND deleted_at IS NULL
          AND role IN ('helper', 'helper_pro', 'broker', 'admin', 'super_admin')
        ORDER BY first_name ASC, last_name ASC, ${contactRead.encrypted ? 'id ASC' : 'email ASC'}
        LIMIT 200`
    );
    return res.json({
      members: rows.map(member => contactRead.hydrate(member, ['email'])).map((member) => ({
        id: String(member.id),
        name: `${member.first_name || ''} ${member.last_name || ''}`.trim() || member.email,
        email: member.email,
        role: member.role,
      })),
    });
  } catch (err) {
    logger.error('getAdminDispatchAssignees error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load dispatch assignees' });
  }
};

exports.exportAdminCalendar = async (req, res) => {
  try {
    const requestedFrom = normalizeTimestamp(req.query.from) || new Date().toISOString();
    const requestedTo = normalizeTimestamp(req.query.to);
    const rangeTo = requestedTo && new Date(requestedTo).getTime() > new Date(requestedFrom).getTime()
      ? requestedTo
      : new Date(Date.now() + (60 * 24 * 60 * 60 * 1000)).toISOString();
    const status = cleanText(req.query.status, 32).toLowerCase();
    const city = cleanText(req.query.city, 120);
    const search = cleanText(req.query.search || req.query.q, 120);
    const params = [requestedFrom, rangeTo];
    const filters = [
      `COALESCE(metadata->>'flow', 'direct') = 'direct'`,
      `scheduled_start_at IS NOT NULL`,
      `scheduled_start_at >= $1`,
      `scheduled_start_at < $2`,
      `status NOT IN ('cancelled', 'closed', 'completed')`,
    ];
    if (status && !DIRECT_CALENDAR_EXCLUDED_STATUSES.has(status)) {
      params.push(status);
      filters.push(`status = $${params.length}`);
    }
    if (city) {
      params.push(city);
      filters.push(`LOWER(COALESCE(service_city, service_location, '')) = LOWER($${params.length})`);
    }
    if (search) {
      params.push(`%${search}%`);
      filters.push(`(
        first_name ILIKE $${params.length}
        OR last_name ILIKE $${params.length}
        OR service_category ILIKE $${params.length}
        OR service_city ILIKE $${params.length}
        OR service_location ILIKE $${params.length}
      )`);
    }
    const { rows } = await db.query(
      `SELECT id, first_name, last_name, service_category, service_city, service_location,
              scheduled_start_at, scheduled_end_at, status
         FROM quote_requests
        WHERE ${filters.join('\n          AND ')}
        ORDER BY scheduled_start_at ASC
        LIMIT 100`,
      params
    );
    const events = rows.map((item) => {
      const start = new Date(item.scheduled_start_at);
      const end = item.scheduled_end_at ? new Date(item.scheduled_end_at) : new Date(start.getTime() + (60 * 60 * 1000));
      const title = `${item.service_category || 'Direct service'} - ${item.first_name || ''} ${item.last_name || ''}`.trim();
      const location = item.service_location || item.service_city || '';
      return [
        'BEGIN:VEVENT',
        `UID:oxsteed-direct-${item.id}@oxsteed.com`,
        `DTSTART:${icsDate(start)}`,
        `DTEND:${icsDate(end)}`,
        `SUMMARY:${icsEscape(title)}`,
        location ? `LOCATION:${icsEscape(location)}` : '',
        `DESCRIPTION:${icsEscape(`OxSteed Direct work order #${item.id}. Status: ${item.status || 'scheduled'}.`)}`,
        `STATUS:${item.status === 'scheduled' ? 'CONFIRMED' : 'TENTATIVE'}`,
        `DTSTAMP:${icsDate(new Date())}`,
        'END:VEVENT',
      ].filter(Boolean).join('\r\n');
    });
    const calendar = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//OxSteed//Direct Dispatch//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      ...events,
      'END:VCALENDAR',
    ].join('\r\n');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="oxsteed-direct-dispatch.ics"');
    return res.send(calendar);
  } catch (err) {
    logger.error('exportAdminCalendar error', { error: err.message, adminId: req.user?.id });
    return res.status(500).json({ error: 'Failed to export calendar' });
  }
};

function parseCalendarBlockInput(body = {}) {
  const blockType = cleanText(body.block_type || body.blockType || 'unavailable', 24).toLowerCase();
  const title = cleanText(body.title, 200);
  const startsAt = normalizeTimestamp(body.starts_at || body.startsAt);
  const endsAt = normalizeTimestamp(body.ends_at || body.endsAt);
  const city = cleanText(body.city, 120) || null;
  const notes = cleanText(body.notes, 5000) || null;
  return { blockType, title, startsAt, endsAt, city, notes };
}

function validateCalendarBlockInput(input) {
  if (!new Set(['availability', 'unavailable', 'holiday', 'blackout']).has(input.blockType)) {
    return 'A valid calendar block type is required';
  }
  if (!input.title) return 'A calendar block title is required';
  if (!input.startsAt || !input.endsAt) return 'Valid start and end times are required';
  if (new Date(input.endsAt).getTime() <= new Date(input.startsAt).getTime()) {
    return 'Calendar block end must be after its start';
  }
  return null;
}

function routeCityLabel(item) {
  return cleanText(item?.service_city || item?.service_location || 'Unspecified', 120).split(',')[0].trim() || 'Unspecified';
}

function routeCityKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function distanceBetweenAreas(from, to) {
  if (!from || !to || !Number.isFinite(Number(from.lat)) || !Number.isFinite(Number(from.lng)) || !Number.isFinite(Number(to.lat)) || !Number.isFinite(Number(to.lng))) return null;
  const toRadians = (number) => Number(number) * Math.PI / 180;
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = toRadians(to.lng) - toRadians(from.lng);
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 3958.7613 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

async function buildTravelPlan(jobs, serviceAreas, baseCity) {
  const areas = (serviceAreas || []).map((area) => ({ ...area, key: routeCityKey(area.label) }));
  const findArea = (city) => {
    const key = routeCityKey(city);
    return areas.find((area) => area.key === key)
      || areas.find((area) => area.key && (area.key.startsWith(key) || key.startsWith(area.key)))
      || null;
  };
  const baseArea = findArea(baseCity) || areas[0] || null;
  const byDate = jobs.reduce((groups, job) => {
    const date = String(job.scheduled_start_at).slice(0, 10);
    groups[date] = groups[date] || [];
    groups[date].push(job);
    return groups;
  }, {});

  return Promise.all(Object.entries(byDate).sort(([left], [right]) => left.localeCompare(right)).map(async ([date, dayJobs]) => {
    const stopMap = new Map();
    dayJobs.forEach((job) => {
      const city = routeCityLabel(job);
      const key = routeCityKey(city);
      if (!stopMap.has(key)) stopMap.set(key, { city, jobCount: 0, area: findArea(city) });
      stopMap.get(key).jobCount += 1;
    });
    const remaining = Array.from(stopMap.values());
    const stops = [];
    const orderedAreas = [];
    let cursor = baseArea;
    let estimatedMiles = 0;
    while (remaining.length) {
      let nextIndex = 0;
      let shortest = Number.POSITIVE_INFINITY;
      remaining.forEach((stop, index) => {
        const distance = distanceBetweenAreas(cursor, stop.area);
        const score = distance == null ? Number.POSITIVE_INFINITY : distance;
        if (score < shortest) {
          shortest = score;
          nextIndex = index;
        }
      });
      const [next] = remaining.splice(nextIndex, 1);
      const distance = distanceBetweenAreas(cursor, next.area);
      if (distance != null) estimatedMiles += distance;
      stops.push({ city: next.city, jobCount: next.jobCount, mapped: Boolean(next.area) });
      if (next.area) {
        orderedAreas.push(next.area);
        cursor = next.area;
      }
    }

    let routeProvider = 'haversine';
    if (baseArea && orderedAreas.length > 0 && orderedAreas.length === stops.length) {
      const [lastArea] = orderedAreas.slice(-1);
      const routedPlan = await calculateRoute({
        origin: [Number(baseArea.lng), Number(baseArea.lat)],
        destination: [Number(lastArea.lng), Number(lastArea.lat)],
        waypoints: orderedAreas.slice(0, -1).map((area) => [Number(area.lng), Number(area.lat)]),
        travelMode: 'Car',
      }).catch(() => null);
      if (routedPlan && Number.isFinite(Number(routedPlan.distanceMeters))) {
        estimatedMiles = Number(routedPlan.distanceMeters) / 1609.344;
        routeProvider = routedPlan.provider || 'aws';
        return {
          date,
          baseCity: baseArea?.label || baseCity || null,
          stops,
          estimatedMiles: Math.round(estimatedMiles),
          estimatedDriveMinutes: Math.max(1, Math.round(Number(routedPlan.durationSeconds || 0) / 60)),
          routeProvider,
          hasUnmappedStops: false,
        };
      }
    }

    return {
      date,
      baseCity: baseArea?.label || baseCity || null,
      stops,
      estimatedMiles: Math.round(estimatedMiles),
      estimatedDriveMinutes: Math.round(estimatedMiles * 2 + (stops.length * 15)),
      routeProvider,
      hasUnmappedStops: stops.some((stop) => !stop.mapped),
    };
  }));
}

exports.createAdminCalendarBlock = async (req, res) => {
  const input = parseCalendarBlockInput(req.body);
  const validationError = validateCalendarBlockInput(input);
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    const { rows } = await db.query(
      `INSERT INTO direct_calendar_blocks
         (block_type, title, starts_at, ends_at, city, notes, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
       RETURNING id, block_type, title, starts_at, ends_at, city, notes,
                 created_by, created_at, updated_at`,
      [input.blockType, input.title, input.startsAt, input.endsAt, input.city, input.notes, req.user?.id || null]
    );
    await recordDirectCalendarAudit({
      blockId: rows[0].id,
      action: 'block_created',
      actorId: req.user?.id,
      afterData: serializeCalendarBlock(rows[0]),
    });
    return res.status(201).json({ block: serializeCalendarBlock(rows[0]) });
  } catch (err) {
    logger.error('createAdminCalendarBlock error', { error: err.message, adminId: req.user?.id });
    return res.status(500).json({ error: 'Failed to create calendar block' });
  }
};

exports.updateAdminCalendarBlock = async (req, res) => {
  const id = normalizeInteger(req.params.id);
  if (!id) return res.status(400).json({ error: 'A valid calendar block id is required' });
  const input = parseCalendarBlockInput(req.body);
  const validationError = validateCalendarBlockInput(input);
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    const beforeResult = await db.query(
      `SELECT id, block_type, title, starts_at, ends_at, city, notes,
              created_by, created_at, updated_at
         FROM direct_calendar_blocks
        WHERE id = $1
        LIMIT 1`,
      [id]
    );
    if (!beforeResult.rows.length) return res.status(404).json({ error: 'Calendar block not found' });
    const { rows } = await db.query(
      `UPDATE direct_calendar_blocks
          SET block_type = $1,
              title = $2,
              starts_at = $3,
              ends_at = $4,
              city = $5,
              notes = $6,
              updated_at = NOW()
        WHERE id = $7
        RETURNING id, block_type, title, starts_at, ends_at, city, notes,
                  created_by, created_at, updated_at`,
      [input.blockType, input.title, input.startsAt, input.endsAt, input.city, input.notes, id]
    );
    await recordDirectCalendarAudit({
      blockId: id,
      action: 'block_updated',
      actorId: req.user?.id,
      beforeData: serializeCalendarBlock(beforeResult.rows[0]),
      afterData: serializeCalendarBlock(rows[0]),
    });
    return res.json({ block: serializeCalendarBlock(rows[0]) });
  } catch (err) {
    logger.error('updateAdminCalendarBlock error', { error: err.message, id, adminId: req.user?.id });
    return res.status(500).json({ error: 'Failed to update calendar block' });
  }
};

exports.deleteAdminCalendarBlock = async (req, res) => {
  const id = normalizeInteger(req.params.id);
  if (!id) return res.status(400).json({ error: 'A valid calendar block id is required' });

  try {
    const beforeResult = await db.query(
      `SELECT id, block_type, title, starts_at, ends_at, city, notes,
              created_by, created_at, updated_at
         FROM direct_calendar_blocks
        WHERE id = $1
        LIMIT 1`,
      [id]
    );
    if (!beforeResult.rows.length) return res.status(404).json({ error: 'Calendar block not found' });
    const result = await db.query('DELETE FROM direct_calendar_blocks WHERE id = $1', [id]);
    await recordDirectCalendarAudit({
      blockId: id,
      action: 'block_deleted',
      actorId: req.user?.id,
      beforeData: serializeCalendarBlock(beforeResult.rows[0]),
    });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('deleteAdminCalendarBlock error', { error: err.message, id, adminId: req.user?.id });
    return res.status(500).json({ error: 'Failed to delete calendar block' });
  }
};

exports.getAdminCalendarAudit = async (req, res) => {
  try {
    const requestedFrom = normalizeTimestamp(req.query.from) || new Date(Date.now() - (90 * 24 * 60 * 60 * 1000)).toISOString();
    const requestedTo = normalizeTimestamp(req.query.to) || new Date(Date.now() + (24 * 60 * 60 * 1000)).toISOString();
    const requestedLimit = normalizeInteger(req.query.limit);
    const limit = Math.min(200, Math.max(1, requestedLimit || 100));
    const { rows } = await db.query(
      `SELECT h.id, h.request_id, h.block_id, h.action, h.before_data, h.after_data,
              h.reason, h.created_at, h.actor_id,
              u.first_name AS actor_first_name, u.last_name AS actor_last_name, ${contactRead.encrypted ? contactRead.projectJoined(DIRECT_ACTOR_CONTACT) : 'u.email AS actor_email'},
              q.service_category, q.first_name AS customer_first_name, q.last_name AS customer_last_name,
              b.title AS block_title
         FROM direct_calendar_audit_history h
         LEFT JOIN users u ON u.id = h.actor_id
         LEFT JOIN quote_requests q ON q.id = h.request_id
         LEFT JOIN direct_calendar_blocks b ON b.id = h.block_id
        WHERE h.created_at >= $1
          AND h.created_at < $2
        ORDER BY h.created_at DESC
        LIMIT $3`,
      [requestedFrom, requestedTo, limit]
    );
    return res.json({
      audit: rows.map(item => contactRead.hydrateJoined(item, DIRECT_ACTOR_CONTACT)).map((item) => ({
        id: String(item.id),
        requestId: item.request_id ? String(item.request_id) : null,
        blockId: item.block_id ? String(item.block_id) : null,
        action: item.action,
        beforeData: item.before_data || {},
        afterData: item.after_data || {},
        reason: item.reason || null,
        createdAt: item.created_at,
        actor: item.actor_id ? {
          name: `${item.actor_first_name || ''} ${item.actor_last_name || ''}`.trim() || item.actor_email || 'Admin',
          email: item.actor_email || null,
        } : null,
        request: item.request_id ? {
          serviceCategory: item.service_category || 'Direct service',
          customerName: `${item.customer_first_name || ''} ${item.customer_last_name || ''}`.trim(),
        } : null,
        blockTitle: item.block_title || null,
      })),
      range: { from: requestedFrom, to: requestedTo },
    });
  } catch (err) {
    logger.error('getAdminCalendarAudit error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load calendar history' });
  }
};

exports.getAdminCustomer = async (req, res) => {
  try {
    const userId = req.params.userId;
    if (!isUuid(userId)) {
      return res.status(400).json({ error: 'A valid customer id is required' });
    }
    const { rows: requests } = await db.query(
      `SELECT *
         FROM quote_requests
        WHERE user_id = $1
          AND COALESCE(metadata->>'flow', 'direct') = 'direct'
        ORDER BY created_at DESC
        LIMIT 50`,
      [userId]
    );
    const { rows: locations } = directSavedAddressActivation.strictRead
      ? { rows: await directSavedAddress.listStrict(db, userId) }
      : await db.query(
        `SELECT *
           FROM direct_customer_locations
          WHERE user_id = $1
          ORDER BY is_default DESC, created_at DESC`,
        [userId]
      );

    return res.json({
      customer: {
        userId,
        requests: await Promise.all(requests.map((request) => presentRequest(request, { includeMessages: false, includeEvents: false }))),
        locations: locations.map((location) => ({
          id: String(location.id),
          label: location.label,
          addressLine1: location.address_line1,
          addressLine2: location.address_line2 || '',
          city: location.city,
          region: location.region || '',
          postalCode: location.postal_code || '',
          countryCode: location.country_code || 'US',
          notes: location.notes || '',
          isDefault: !!location.is_default,
          createdAt: location.created_at,
          updatedAt: location.updated_at,
        })),
      },
    });
  } catch (err) {
    logger.error('getAdminCustomer error', { error: err.message, userId: req.params.userId });
    return res.status(500).json({ error: 'Failed to load customer profile' });
  }
};

exports.getReports = async (_req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT
         COUNT(*)::int AS total_requests,
         COUNT(*) FILTER (WHERE status = 'new')::int AS requested_requests,
         COUNT(*) FILTER (WHERE status = 'quoted')::int AS quoted_requests,
         COUNT(*) FILTER (WHERE status = 'accepted')::int AS accepted_requests,
         COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled_requests,
         COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_requests,
         COUNT(*) FILTER (WHERE payment_status = 'confirmed')::int AS confirmed_payments,
         COUNT(*) FILTER (WHERE payment_status IN ('unpaid', 'proof_submitted'))::int AS outstanding_payments
       FROM quote_requests
      WHERE COALESCE(metadata->>'flow', 'direct') = 'direct'`
    );

    return res.json({ report: rows[0] || {} });
  } catch (err) {
    logger.error('getReports error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load reports' });
  }
};

exports.getTeam = async (_req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.project(['email'])}, role, default_mode, created_at
         FROM users
        WHERE role IN ('admin', 'super_admin')
          AND is_active = true
          AND deleted_at IS NULL
        ORDER BY created_at ASC`
    );
    return res.json({
      members: rows.map(row => contactRead.hydrate(row, ['email'])).map((row) => ({
        id: String(row.id),
        firstName: row.first_name || '',
        lastName: row.last_name || '',
        email: row.email || '',
        role: row.role || '',
        // WP-104: the team list sends the member's intent, not a mode. The
        // Direct team view only renders name, email, and role; no client
        // reads this field for a decision.
        intent: normalizeSignupIntent(row.default_mode),
        createdAt: row.created_at,
      })),
    });
  } catch (err) {
    logger.error('getTeam error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load team list' });
  }
};

exports.getAdminInbox = async (req, res) => {
  const status = cleanText(req.query.status || '', 32).toLowerCase();
  const search = cleanText(req.query.search || '', 120);
  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '20'), 10) || 20, 1), 100);
  const page = Math.max(Number.parseInt(String(req.query.page || '1'), 10) || 1, 1);
  const offset = (page - 1) * limit;

  try {
    const where = [`COALESCE(metadata->>'flow', 'direct') = 'direct'`];
    const params = [];
    let idx = 1;
    if (status) {
      where.push(`status = $${idx++}`);
      params.push(status);
    }
    if (search) {
      where.push(`(
        first_name ILIKE $${idx}
        OR last_name ILIKE $${idx}
        OR email ILIKE $${idx}
        OR company_name ILIKE $${idx}
        OR service_category ILIKE $${idx}
        OR service_location ILIKE $${idx}
        OR service_city ILIKE $${idx}
      )`);
      params.push(`%${search}%`);
      idx++;
    }

    const whereClause = `WHERE ${where.join(' AND ')}`;
    const countResult = await db.query(`SELECT COUNT(*)::int AS total FROM quote_requests ${whereClause}`, params);
    const total = Number(countResult.rows[0]?.total || 0);

    params.push(limit);
    params.push(offset);
    const result = await db.query(
      `SELECT *
         FROM quote_requests
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
      params
    );

    return res.json({
      requests: await Promise.all(result.rows.map((row) => presentRequest(row, { includeMessages: false, includeEvents: false }))),
      total,
      page,
      limit,
    });
  } catch (err) {
    logger.error('getAdminInbox error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load inbox' });
  }
};

function isValidEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

exports.sendAdminTestEmail = async (req, res) => {
  try {
    const recipientEmail = cleanText(req.body?.recipientEmail || req.user?.email || '', 255);
    const subject = cleanText(req.body?.subject || 'OxSteed email test', 180) || 'OxSteed email test';
    const message = cleanText(
      req.body?.message || 'If you received this message, the OxSteed email system is working.',
      4000
    ) || 'If you received this message, the OxSteed email system is working.';
    const senderName = [cleanText(req.user?.first_name || '', 120), cleanText(req.user?.last_name || '', 120)]
      .filter(Boolean)
      .join(' ')
      .trim() || req.user?.email || 'OxSteed staff';

    if (!isValidEmailAddress(recipientEmail)) {
      return res.status(400).json({ error: 'A valid recipient email is required.' });
    }

    const timestamp = new Date().toISOString();
    const result = await sendEmail({
      to: recipientEmail,
      subject,
      text: `${message}\n\nSent by ${senderName} at ${timestamp}.`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
          <div style="font-size: 12px; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: #f97316;">OxSteed email test</div>
          <h1 style="margin: 12px 0 0; font-size: 28px; line-height: 1.2; color: #0f172a;">${escapeHtml(subject)}</h1>
          <p style="margin: 20px 0 0; font-size: 16px; line-height: 1.7; color: #334155; white-space: pre-wrap;">${escapeHtml(message)}</p>
          <div style="margin-top: 24px; padding: 16px; border: 1px solid #e2e8f0; border-radius: 16px; background: #f8fafc;">
            <div style="font-size: 12px; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: #64748b;">Sent by</div>
            <div style="margin-top: 6px; font-size: 15px; color: #0f172a;">${escapeHtml(senderName)}</div>
            <div style="margin-top: 8px; font-size: 13px; color: #64748b;">${timestamp}</div>
          </div>
        </div>
      `,
      fromName: 'OxSteed Direct',
    });

    if (!result?.success) {
      const statusCode = result?.error === 'Email not configured' ? 503 : 502;
      return res.status(statusCode).json({
        error: result?.error || 'Email send failed',
      });
    }

    return res.json({
      success: true,
      recipientEmail,
      subject,
      providerMessageId: result.id || null,
    });
  } catch (err) {
    logger.error('sendAdminTestEmail error', {
      error: err.message,
      adminId: req.user?.id,
      recipientEmail: req.body?.recipientEmail,
    });
    return res.status(500).json({ error: 'Failed to send test email' });
  }
};


// ---------------------------------------------------------------------------
// Bookable slots + capacity (public)
// ---------------------------------------------------------------------------

exports.getServiceSlots = async (req, res) => {
  try {
    await expireHolds().catch(() => {});
    const serviceId = cleanText(String(req.params.id || ''), 80);
    if (!serviceId) return res.status(400).json({ error: 'service id is required' });
    const result = await computeServiceSlots({
      serviceId,
      from: req.query.from,
      to: req.query.to,
    });
    if (result.statusCode === 404) return res.status(404).json({ error: result.error || 'Service not found' });
    return res.json({
      serviceId: result.serviceId,
      slotMinutes: result.slotMinutes,
      assigneePoolSize: result.assigneePoolSize,
      requiredCrewSize: result.requiredCrewSize,
      nextSlotStartsAt: result.nextSlotStartsAt || null,
      slots: result.slots || [],
      reason: result.reason || null,
    });
  } catch (err) {
    logger.error('getServiceSlots error', { error: err.message, id: req.params.id });
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to load slots' });
  }
};

exports.createServiceHold = async (req, res) => {
  try {
    const serviceId = cleanText(String(req.params.id || ''), 80);
    if (!serviceId) return res.status(400).json({ error: 'service id is required' });
    const hold = await createHold({
      serviceId,
      startsAt: req.body?.startsAt || req.body?.start,
      endsAt: req.body?.endsAt || req.body?.end,
      actorUserId: req.user?.id || null,
    });
    return res.status(201).json({ hold });
  } catch (err) {
    logger.error('createServiceHold error', { error: err.message, id: req.params.id });
    return res.status(err.statusCode || 500).json({
      error: err.message || 'Failed to hold slot',
      code: err.code || undefined,
    });
  }
};

exports.bookServiceSlot = async (req, res) => {
  try {
    const serviceId = cleanText(String(req.params.id || ''), 80);
    if (!serviceId) return res.status(400).json({ error: 'service id is required' });
    const body = req.body || {};
    const result = await bookServiceSlot({
      serviceId,
      startsAt: body.startsAt || body.start,
      endsAt: body.endsAt || body.end,
      holdToken: body.holdToken || null,
      actorUserId: req.user?.id || null,
      locale: req.query.lang || req.query.locale || body.locale || 'en',
      contact: {
        firstName: body.firstName || body.first_name,
        lastName: body.lastName || body.last_name,
        email: body.email,
        phone: body.phone,
        companyName: body.companyName || body.company_name,
        serviceLocation: body.serviceLocation || body.service_location,
        serviceCity: body.serviceCity || body.service_city,
        serviceZipCode: body.serviceZipCode || body.service_zip_code,
        details: body.details,
      },
    });
    // Review P1-177: instant bookings now notify the customer, the assigned
    // crew and support like every other Direct transition (best effort).
    const booked = result.request;
    const bookedDetails = [
      ...directRequestSummary(booked),
      { label: 'Scheduled start', value: result.startsAt || '-' },
      { label: 'Scheduled end', value: result.endsAt || '-' },
    ];
    await notifyDirectCustomer(booked, {
      subject: `Your OxSteed Direct booking is confirmed (${publicReferenceFromRow(booked) || booked.id})`,
      eyebrow: 'BOOKING CONFIRMED',
      title: 'Your visit is booked',
      intro: 'Thanks for booking with OxSteed Direct. Your visit details are below.',
      details: bookedDetails,
      idempotencyKey: `direct:book:customer:${booked.id}`,
    });
    // Review P1-4-F05: the dispatch notice goes to every crew member, not
    // just the lead (crew 2..N are persisted in quote_request_crew). Each
    // member also gets an in-app/socket notification via the shared
    // notification service. All best-effort: notification failures never
    // fail the booking.
    const crewIds = [...new Set(
      [...(result.assignedCrew || []), booked.assigned_to].filter(Boolean).map(String)
    )];
    if (crewIds.length) {
      const { rows: crewRows } = await db.query(
        contactRead.encrypted ? `SELECT id, ${contactRead.project(['email'])} FROM users WHERE id = ANY($1::uuid[]) AND is_active = TRUE AND deleted_at IS NULL` : 'SELECT id, email FROM users WHERE id = ANY($1::uuid[])',
        [crewIds]
      ).catch(() => ({ rows: [] }));
      for (const member of crewRows) {
        const memberId = String(member.id);
        let destination;
        try { destination = contactRead.hydrate(member, ['email']).email; }
        catch (_) { logger.warn('Direct crew email contact unavailable', { requestId: booked.id, userId: memberId }); }
        if (!contactRead.encrypted || destination) await sendDirectEmail({
          to: destination,
          kind: 'crew',
          requestId: booked.id,
          subject: `New Direct booking assigned (${publicReferenceFromRow(booked) || booked.id})`,
          eyebrow: 'NEW BOOKING',
          title: 'A Direct visit was booked for you',
          intro: 'A customer booked an instant Direct slot assigned to you.',
          details: bookedDetails,
          idempotencyKey: `direct:book:crew:${booked.id}:${memberId}`,
        });
        try {
          await sendNotification({
            userId: memberId,
            type: 'direct_crew_booking',
            title: 'New Direct booking assigned',
            body: `A customer booked a Direct visit (${publicReferenceFromRow(booked) || booked.id}).`,
            data: {
              quote_request_id: String(booked.id),
              reference: publicReferenceFromRow(booked) || String(booked.id),
            },
            action_url: `/direct/quotes/${booked.id}`,
            idempotencyKey: `direct:book:crew:inapp:${booked.id}:${memberId}`,
          });
        } catch (notifErr) {
          logger.warn('Direct crew in-app notification failed', {
            kind: 'crew-inapp',
            requestId: booked.id,
            userId: memberId,
            error: notifErr.message,
          });
        }
      }
    }
    await notifyDirectSupport(booked, {
      subject: `Direct instant booking (${publicReferenceFromRow(booked) || booked.id})`,
      eyebrow: 'INSTANT BOOKING',
      title: 'A Direct slot was booked',
      intro: 'A customer booked an instant Direct slot.',
      details: bookedDetails,
      idempotencyKey: `direct:book:support:${booked.id}`,
    });

    return res.status(201).json({
      success: true,
      requestId: String(result.request.id),
      startsAt: result.startsAt,
      endsAt: result.endsAt,
      serviceId: result.serviceId,
      serviceName: result.serviceName,
      status: result.request.status,
    });
  } catch (err) {
    logger.error('bookServiceSlot error', { error: err.message, id: req.params.id });
    return res.status(err.statusCode || 500).json({
      error: err.message || 'Failed to book slot',
      code: err.code || undefined,
    });
  }
};

exports.getAdminServiceAssigneePool = async (req, res) => {
  try {
    const serviceId = cleanText(String(req.params.id || ''), 80);
    if (!serviceId) return res.status(400).json({ error: 'service id is required' });
    const pool = await getServiceAssigneePool(serviceId);
    return res.json({ pool });
  } catch (err) {
    logger.error('getAdminServiceAssigneePool error', { error: err.message });
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to load assignee pool' });
  }
};

exports.putAdminServiceAssigneePool = async (req, res) => {
  try {
    const serviceId = cleanText(String(req.params.id || ''), 80);
    if (!serviceId) return res.status(400).json({ error: 'service id is required' });
    const pool = await setServiceAssigneePool(
      serviceId,
      {
        roles: req.body?.roles || req.body?.assigneePool?.roles,
        userIds: req.body?.userIds || req.body?.assigneePool?.userIds,
      },
      req.user?.id || null
    );
    return res.json({ pool, catalog: await getAdminCatalog() });
  } catch (err) {
    logger.error('putAdminServiceAssigneePool error', { error: err.message });
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to save assignee pool' });
  }
};

/**
 * Phase 5 — Credit Everywhere: pay a Direct quote with OxSteed Credit.
 *
 * POST /api/direct/requests/:id/pay-credit
 *
 * The customer pays the quoted amount via the shared Credit spend adapter
 * (surface=direct). Debit only: Direct quotes are fixed-price.
 *
 * The Direct provider is resolved as a business participant: we look up the
 * business owned by the assigned crew member. Fail closed when no business
 * participant exists.
 */
exports.payQuoteWithCredit = async (req, res) => {
  try {
    const request = await loadRequestOr404(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (!(await canAccessRequestDetail(request, req.user))) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    if (request.status !== 'accepted' && request.status !== 'scheduled') {
      return res.status(400).json({ error: 'This request cannot be paid in its current state' });
    }
    if (request.payment_status === 'paid' || request.payment_status === 'confirmed') {
      return res.status(409).json({ error: 'This request is already paid' });
    }
    const amountCents = Number(request.quote_amount_cents);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      return res.status(400).json({ error: 'No quoted amount to pay' });
    }

    // Resolve the Direct provider: business owned by the assigned crew member.
    const { rows: bizRows } = await db.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_active = TRUE LIMIT 1`,
      [request.assigned_to]
    );
    if (!bizRows[0]) {
      return res.status(409).json({
        error: 'This Direct service does not accept OxSteed Credit yet',
        code: 'credit_participant_not_found',
      });
    }

    // Review P1-181: Direct only supports debit (the adapter rejects hold for
    // this surface and 'held' is not a valid payment_status).
    if (req.body?.mode === 'hold') {
      return res.status(400).json({ error: 'Direct quotes are paid in full with Credit', code: 'credit_hold_unsupported' });
    }
    const quoteCurrency = request.quote_currency_code;
    // This is the authoritative persisted quote currency, not a wallet
    // default or a caller-selected currency. Direct amounts are cents, while
    // Credit uses currency-specific minor units. Until Direct defines a
    // different precision contract, refuse anything except verified 2-place
    // currencies rather than converting or guessing the amount.
    if (typeof quoteCurrency !== 'string' || !/^[A-Z]{3}$/.test(quoteCurrency) || PLATFORM_CURRENCY_MINOR_UNITS[quoteCurrency] !== 2) {
      return res.status(400).json({ error: 'Quote currency is unavailable', code: 'direct_quote_currency_unavailable' });
    }
    const mode = 'debit';
    const { spendWithCredit } = require('../services/creditSpendAdapter');
    const result = await spendWithCredit({
      participantRef: { type: 'business', subjectId: String(bizRows[0].id) },
      customerId: req.user.id,
      amountCents,
      currency: quoteCurrency,
      surface: 'direct',
      mode,
      referenceType: 'direct_quote',
      referenceId: String(request.id),
      isImpersonated: Boolean(req.isImpersonated),
      metadata: { quotePublicReference: request.public_reference },
    });

    // The debit has committed; recording it on the request must not turn into
    // a reported failure. Retry, and if it still fails, answer success with
    // recordPending so the customer is not told to pay again (a retry is
    // idempotent and re-runs this update).
    let recorded = false;
    for (let attempt = 0; attempt < 3 && !recorded; attempt += 1) {
      try {
        await updateRequestRecord(
          request.id,
          {
            paymentStatus: 'paid',
            paymentMethod: 'oxsteed_credit',
            paymentReference: result.idempotencyKey,
          },
          { eventType: 'payment_credit', title: 'Paid with OxSteed Credit', details: `Credit debit of ${amountCents}c` },
          req.user
        );
        recorded = true;
      } catch (updateErr) {
        logger.error('payQuoteWithCredit record update failed after debit', { error: updateErr.message, id: request.id, attempt });
      }
    }

    return res.json({ ok: true, mode: result.mode, paymentReference: result.idempotencyKey, recordPending: !recorded });
  } catch (err) {
    logger.error('payQuoteWithCredit error', { error: err.message, id: req.params.id });
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to pay with Credit', code: err.code });
  }
};
