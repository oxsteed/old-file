// server/controllers/supportController.js
// Full support ticket lifecycle:
//   Public:    submitSupportRequest
//   User auth: getMyTickets, getMyTicket, replyToMyTicket
//   Admin:     listTickets, getTicketAdmin, claimTicket, unclaimTicket,
//              updateStatus, updatePriority, adminReply, getStats

const db            = require('../db');
const {userContactRead: contactRead}=require('../security/userContactRead');
const BOOKING_CONTACT=[{alias:'cu',prefix:'customer',fields:{email:'customer_email'},deleted:'null'},{alias:'hu',prefix:'helper',fields:{email:'helper_email'},deleted:'null'}];
const TOOL_CONTACT=[{alias:'cu',prefix:'renter',fields:{email:'renter_email'},deleted:'null'},{alias:'ou',prefix:'owner',fields:{email:'owner_email'},deleted:'null'}];
const logger        = require('../utils/logger');
const socketService = require('../services/socketService');
const { sendEmail } = require('../utils/email');
const { maskEmail } = require('../utils/directQuote');
const { AppError } = require('../middleware/errorHandler');
const { resolveScope, userLocationScopeClause } = require('../utils/scopeFilter');
const { userMatchesAnyRegion, resolvePermissionScope } = require('../middleware/regionAuth');
const { absoluteUrl } = require('../utils/publicSiteUrl');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { scheduleSupportMessageNotifications, SUPPORT_STAFF_ALERT_LIMIT } = require('../services/supportNotificationService');
const { MAX_IMAGE_BASE64_CHARS } = require('../constants/supportChatLimits');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const supportEmployerService = require('../services/supportEmployerService');
const { logAdminAction } = require('../services/auditService');
const { supportAreaById, supportSlaHours } = require('../validation/supportAreas');
const {
  createSupportCase,
  generateCaseAccessToken,
  hashCaseAccessToken,
} = require('../services/supportCaseService');
const { getSupportAreas } = require('../services/supportAreaService');

const HANDOFF_IMAGE_RE = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/;

/** Decode the optional chat screenshot (same rules as /api/chat/message). */
function decodeHandoffImage(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const m = HANDOFF_IMAGE_RE.exec(dataUrl);
  if (!m || m[2].length > MAX_IMAGE_BASE64_CHARS) return null;
  const ext = m[1] === 'jpg' ? 'jpeg' : m[1];
  return { buffer: Buffer.from(m[2], 'base64'), mime: `image/${ext}`, filename: `chat-screenshot.${ext === 'jpeg' ? 'jpg' : ext}` };
}

/** Read-only account summary for staff (never blocks the handoff). */
async function handoffSnapshotSummary(userId, language) {
  try {
    const { getSupportAccountSnapshot, formatSnapshotForAI } = require('../services/supportAccountSnapshot');
    const snap = await getSupportAccountSnapshot(userId, { language });
    return formatSnapshotForAI(snap).slice(0, 4000);
  } catch (err) {
    logger.warn('chat handoff snapshot failed', { err: err.message });
    return '';
  }
}

// ─── helpers ─────────────────────────────────────────────────────────────────


  /** Email on-call/support admins whenever a ticket is opened (item 10).
   *  Active/deleted filters were already present; the residual gaps were
   *  the missing preference check and the unbounded fan-out. Admins who
   *  turned off admin email (admin_notification_prefs.email_notifications)
   *  are skipped, and the send is capped at SUPPORT_STAFF_ALERT_LIMIT,
   *  the same cap as the in-app leg.
   *  N4: the cap is applied AFTER ordering on-call staff first (the same
   *  predicate as the in-app leg), so a busy night never spends the 25
   *  slots on off-duty admins while the on-call admin gets no email. */
  async function emailAdminsNewTicket(ticket) {
    try {
      const { rows: admins } = await db.query(
        `SELECT u.id, ${contactRead.encrypted ? '' : 'u.email, '}u.first_name, u.role
           FROM users u
           LEFT JOIN admin_notification_prefs p ON p.admin_id = u.id
          WHERE u.role IN ('admin', 'super_admin')
            AND u.is_active = TRUE
            AND u.deleted_at IS NULL
            AND ${contactRead.emailPresent('u')}
            AND COALESCE(p.email_notifications, TRUE)
          ORDER BY COALESCE(p.safety_on_call, FALSE) DESC, u.id
          LIMIT $1`,
        [SUPPORT_STAFF_ALERT_LIMIT]
      );
      const supportAdmins = [];
      for (const admin of admins) {
        if (admin.role === 'super_admin' || await hasGlobalGrant(admin.id, 'manage_support')) {
          if (!contactRead.encrypted) supportAdmins.push(admin);
          else {
            try {
              const {rows:[row]}=await db.query(`SELECT id, ${contactRead.project(['email'])} FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL`,[admin.id]);
              if(row) supportAdmins.push({...admin,email:contactRead.hydrate(row,['email']).email});
            } catch(err) {logger.warn('Support ticket contact unavailable',{userId:admin.id,code:err.code});}
          }
        }
      }
      // D-2722: branded layout with detail rows. ADM-033 still holds:
      // guest-controlled name/subject/first_name go through the
      // renderer's escaping, never raw interpolation.
      await Promise.all(supportAdmins.map((admin) => {
        const rendered = renderOxSteedEmail({
          eyebrow: 'OXSTEED SUPPORT',
          title: 'New Support Ticket',
          intro: `Hi ${admin.first_name || 'there'},\n\nA new support ticket has been opened and needs review.`,
          details: [
            { label: 'Ticket number', value: `#${ticket.ticket_number}` },
            { label: 'Subject', value: ticket.subject },
            { label: 'Priority', value: ticket.priority },
            { label: 'Requester', value: `${ticket.name} (${ticket.email})` },
          ],
          cta: { label: 'View in Admin Dashboard', url: absoluteUrl('/support/agent') },
        });
        return sendEmail({
          to: admin.email,
          subject: `[Ticket #${ticket.ticket_number}] New support ticket opened`,
          html: rendered.html,
          text: rendered.text,
        }).catch((err) => { logger.error('Failed to email admin about new ticket', { err, admin: maskEmail(admin.email) }); });
      }));
    } catch (err) {
      logger.error('Failed to notify admins by email about new ticket', { err });
    }
  }


function notifyAdmins(event, data) {
  try { socketService.broadcastToAdmins(event, data); } catch { /* socket not ready */ }
}

function notifyUser(userId, event, data) {
  if (!userId) return;
  try { socketService.broadcastToUser(userId, event, data); } catch { /* socket not ready */ }
}

// Ticket languages accepted on support_messages.sender_language. The first
// message's language drives localized ticket emails for guests.
const SUPPORT_TICKET_LANGUAGES = ['en', 'es', 'fr', 'ht', 'ar', 'de', 'it', 'pt', 'nl', 'pl', 'ja', 'zh'];

function safeSupportLanguage(value) {
  const code = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return SUPPORT_TICKET_LANGUAGES.includes(code) ? code : 'en';
}

/**
 * Post-commit side effects for a newly created ticket, shared by the support
 * form and the AI chat handoff so both reach staff the same way: in-app/push
 * notifications, the requester confirmation email, the admin socket
 * broadcast, admin emails and Customer 360 watchers. Never throws.
 */
async function announceNewSupportTicket({ ticket, userId, name, email, messageId, body, title }) {
  try {
    scheduleSupportMessageNotifications({
      ticketId: ticket.id,
      messageId,
      body,
      title,
    });
  } catch (err) {
    logger.warn('Failed to schedule new-ticket notifications', { err: err.message, ticketId: ticket.id });
  }

  // Confirmation email to the user. D-2722: branded layout; ADM-033
  // escaping is the renderer's, and a text part now ships too.
  const receivedRendered = renderOxSteedEmail({
    language: ticket.preferred_language,
    eyebrow: 'OXSTEED SUPPORT',
    title: 'We received your support request',
    intro: `Hi ${name},\n\nWe've received your support request and a member of our team will be in touch soon.`,
    details: [
      { label: 'Ticket number', value: `#${ticket.ticket_number}` },
      { label: 'Subject', value: ticket.subject },
      { label: 'Priority', value: ticket.priority },
    ],
    notice: {
      title: 'Keep this email',
      body: `Ticket #${ticket.ticket_number} is your reference if you need to follow up.`,
      tone: 'neutral',
    },
  });
  sendEmail({
    to: email,
    subject: `[Ticket #${ticket.ticket_number}] We received your support request`,
    html: receivedRendered.html,
    text: receivedRendered.text,
    language: ticket.preferred_language,
  }).catch(() => { /* non-fatal */ });

  // Item 10: the all-admin socket broadcast is dropped. The in-app leg
  // above already pushes a realtime 'notification:new' event to each
  // scoped recipient, and the admin ticket list reloads off that event,
  // so the broadcast was a duplicate channel to every admin socket.
  // Email every on-call/support admin about the new ticket
  emailAdminsNewTicket(ticket).catch(() => { /* logged internally */ });

  logger.info('Support ticket created', {
    ticketId: ticket.id, ticketNumber: ticket.ticket_number,
  });

  // Customer 360 watchlist: notify watching admins (best-effort, skip guests).
  if (userId) {
    try {
      const { notifyWatchers } = require('./customer360Controller');
      await notifyWatchers({
        targetUserIds: [String(userId)],
        eventType: 'ticket',
        refId: ticket.id,
        title: ticket.subject,
      });
    } catch (watchErr) { /* never fail the response */ }
  }
}

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}


// ─── PUBLIC ───────────────────────────────────────────────────────────────────

/** GET /api/support/areas - hub staffing/queue truth (D-2750). */
exports.getSupportAreas = async (req, res) => {
  try {
    return res.json(await getSupportAreas());
  } catch (err) {
    logger.error('getSupportAreas error', { err });
    return res.status(503).json({ error: 'Support areas are temporarily unavailable.', code: 'support_areas_unavailable' });
  }
};

/**
 * POST /api/support/request
 * Creates a ticket + first message.
 * Works for guests (no auth) and logged-in users.
 */
exports.submitSupportRequest = async (req, res, next) => {
  try {
    const { name: suppliedName, email: suppliedEmail, subject, message, category = 'general', priority = 'normal', sender_language = 'en' } = req.body;
    // D-2942: a signed-in session is the identity. Name and email come
    // from the account, never from client-supplied fields, so a ticket
    // linked to one person cannot carry another person's contact
    // details (or be filed as them from a shared device). Guests type
    // their own and stay unlinked (ADM-033 below).
    const sessionName = req.user
      ? [req.user.first_name, req.user.last_name].filter(Boolean).join(' ').trim()
      : '';
    const name = req.user ? (sessionName || suppliedName) : suppliedName;
    const email = req.user ? (req.user.email || suppliedEmail) : suppliedEmail;
    if (typeof name !== 'string' || typeof email !== 'string') {
      throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required', email: 'Email is required' });
    }
    const jobId = req.body?.job_id || req.body?.jobId || null;
    const clientRequestId = req.get('Idempotency-Key')
      || req.body.clientRequestId
      || req.body.client_request_id
      || null;
    if (clientRequestId && !isUuid(clientRequestId)) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed');
    }

    const fields = {};
    if (!name?.trim()) fields.name = 'Name is required';
    if (!email?.trim()) fields.email = 'Email is required';
    if (!message?.trim()) fields.message = 'Message content is required';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      fields.email = 'Please enter a valid email address';
    }
    if (Object.keys(fields).length > 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', fields);
    }

    // One Case (Phase 2): priority is derived, never user-chosen. The
    // approved design removed the priority selector; safety and dispute
    // areas start high, everything else normal, and staff reprioritize
    // in the workspace. A client-sent priority is ignored on purpose.

    // Group 1, item 40: accessibility assistance requests are a first-class
    // category, not silently downgraded to 'general'.
    const allowedCategory = ['general', 'billing', 'technical', 'account', 'dispute', 'verification', 'other', 'chat_escalation', 'accessibility'];
    // D-2749: hub area wins when chosen; category stores the area id so
    // queue, SLA, macros, and staffing all read one truth.
    const hubArea = supportAreaById(req.body.area);
    const safeCategory = hubArea ? hubArea.id
      : allowedCategory.includes(category?.toLowerCase?.()) ? category.toLowerCase() : 'general';
    const safePriority = (safeCategory === 'safety' || safeCategory === 'dispute')
      ? 'high'
      : 'normal';

    // Review P1-3-F08 / P1-17-F01: complaint barrier, support-ticket entry.
    // A signed work agreement is the first stop for work-quality complaints:
    // a 'dispute'-category ticket about a job with a signed agreement and no
    // warranty claim is refused (409 warranty_claim_required) so the parties
    // use the agreement first. Mirrors disputeController.openDispute.
    //
    // G18-A17 (D-1962): the job link itself is party-checked for EVERY
    // category, not only dispute. The link is recorded only when the
    // authenticated caller is a party to the job. A guest cannot prove
    // party status (a claimed email is not proof, ADM-033), and an
    // authenticated non-party may not attach someone else's job, so in
    // both cases the ticket is still created but carries no job link;
    // the response says job_linked: false so the UI can be honest about
    // it. The complaint barrier below still consults the email-matched
    // account for guests, so dropping the link never bypasses it.
    let linkedJobId = null;
    if (jobId && isUuid(String(jobId))) {
      const requestedJobId = String(jobId);
      let gateUserId = req.user?.id || null;
      if (!gateUserId) {
        const lookup=contactRead.emailLookup(email.trim(),{legacyLower:true,legacyLowerValue:true});
        const { rows: linkRows } = await db.query(
          `SELECT id${contactRead.encrypted?', '+contactRead.project(['email']):''} FROM users WHERE ${lookup.where} LIMIT 1`,lookup.params
        );
        if (linkRows.length) gateUserId = contactRead.encrypted ? contactRead.hydrate(linkRows[0],['email'],{matchedEmail:email.trim()}).id : linkRows[0].id;
      }
      if (req.user?.id) {
        const { rows: partyRows } = await db.query(
          'SELECT id FROM jobs WHERE id = $1 AND (client_id = $2 OR assigned_helper_id = $2)',
          [requestedJobId, req.user.id]
        );
        if (partyRows.length) linkedJobId = requestedJobId;
      }
      if (gateUserId && safeCategory === 'dispute') {
        const { rows: jobRows } = await db.query(
          'SELECT id FROM jobs WHERE id = $1 AND (client_id = $2 OR assigned_helper_id = $2)',
          [requestedJobId, gateUserId]
        );
        if (jobRows.length) {
          const { rows: agreementRows } = await db.query(
            `SELECT a.id FROM work_agreements a
               WHERE a.job_id = $1 AND a.status IN ('active', 'completed')
               ORDER BY a.created_at DESC LIMIT 1`,
            [requestedJobId]
          );
          if (agreementRows[0]) {
            const { rows: claimRows } = await db.query(
              'SELECT id FROM work_agreement_warranty_claims WHERE agreement_id = $1 LIMIT 1',
              [agreementRows[0].id]
            );
            if (!claimRows.length) {
              throw new AppError(
                'This job has a signed work agreement. File a warranty claim on the agreement first, then contact support if it is not resolved there.',
                409,
                'warranty_claim_required',
                { agreement_id: agreementRows[0].id }
              );
            }
          }
        }
      }
    }

    // Validate and sanitize language code.
    const safeLanguage = safeSupportLanguage(sender_language);

    const client = await db.connect();
    try {
      await client.query('BEGIN');

    // ADM-033: link the case to a user account ONLY when the request is
    // authenticated. Matching a guest-supplied email against the users table
    // lets anyone plant cases on somebody else's account (the victim then
    // sees the case under "my cases" and follow-up emails go out in the
    // platform's name). Guests stay unlinked; email ownership is proven by
    // the session, not by claiming an address.
    const userId = req.user?.id || null;

    // One Case (Phase 2): the one door writes through the single case
    // creation path. The ticket-era response fields stay as aliases of
    // the case identity until Phase 4 removes them.
    const created = await createSupportCase(client, {
      userId,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      subject: subject?.trim() ? subject.trim().slice(0, 500) : null,
      message: message.trim(),
      area: hubArea ? hubArea.id : null,
      category: safeCategory,
      priority: safePriority,
      linkedType: linkedJobId ? 'job' : null,
      linkedId: linkedJobId,
      metadata: {
        ...(linkedJobId ? { job_id: linkedJobId } : {}),
        // Contextual-door context (One Case): an access request id is
        // a digit string the handoff validated; booking ids ride as
        // context only. The job link above is the one verified link.
        ...(/^\d{1,18}$/.test(String(req.body?.accessRequestId || ''))
          ? { access_request_id: String(req.body.accessRequestId) }
          : {}),
        ...(isUuid(String(req.body?.bookingId || ''))
          ? { booking_id: String(req.body.bookingId) }
          : {}),
        ...(/^\d{1,18}$/.test(String(req.body?.toolBookingId || ''))
          ? { tool_booking_id: String(req.body.toolBookingId) }
          : {}),
        sender_language: safeLanguage,
      },
      clientRequestId,
      clientMessageId: clientRequestId,
      channel: 'web_chat',
    });

    if (created.replayed) {
      // D-2944: an idempotency key only replays for its owner. The
      // same key under a different account, or a guest case claimed
      // with a different email, is a conflict and leaks no case
      // number to the wrong person.
      const { rows: ownerRows } = await client.query(
        `SELECT customer_id, guest_email, metadata FROM support_conversations WHERE id = $1`,
        [created.id]
      );
      const owner = ownerRows[0] || {};
      const replayOwned = owner.customer_id
        ? Boolean(req.user?.id) && String(owner.customer_id) === String(req.user.id)
        : !req.user?.id && String(owner.guest_email || '').toLowerCase() === email.trim().toLowerCase();
      if (!replayOwned) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'This support request could not be retried. Please send it again.',
          code: 'support_request_conflict',
        });
      }
      await client.query('COMMIT');
      return res.status(200).json({
        ticket_id: created.id,
        ticket_number: created.caseNumber,
        case_id: created.id,
        case_number: created.caseNumber,
        job_linked: Boolean(owner.metadata?.job_id),
        replayed: true,
        message: 'Your support request has already been received.',
      });
    }

    // Guests get an emailed case link (One Case): the token is shown
    // once, in that email; only its hash is stored on the case.
    let guestAccessToken = null;
    if (!userId) {
      guestAccessToken = generateCaseAccessToken();
      await client.query(
        `UPDATE support_conversations SET access_token_hash = $2 WHERE id = $1`,
        [created.id, hashCaseAccessToken(guestAccessToken)]
      );
    }

    await client.query('COMMIT');

    const caseTicketShape = {
      id: created.id,
      ticket_number: created.caseNumber,
      subject: subject?.trim()
        ? subject.trim().slice(0, 500)
        : message.trim().split('\n').map((line) => line.trim()).find(Boolean)?.slice(0, 255) || 'Support request',
      priority: safePriority,
      preferred_language: safeLanguage,
    };
    await announceNewSupportTicket({
      ticket: caseTicketShape,
      userId,
      name: name.trim(),
      email: email.trim(),
      messageId: created.messageId,
      body: message,
      title: 'New support request',
    });

    if (guestAccessToken) {
      const caseUrl = absoluteUrl(`/support/guest/cases/${created.id}?t=${guestAccessToken}`);
      const linkRendered = renderOxSteedEmail({
        language: safeLanguage,
        eyebrow: 'OXSTEED SUPPORT',
        title: 'Your support case link',
        intro: `Hi ${name.trim()},\n\nYour case #${created.caseNumber} is open. Use this link to read replies and continue the same conversation:`,
        cta: { label: 'Open your case', url: caseUrl },
        notice: {
          title: 'Keep this email',
          body: `Case #${created.caseNumber} is your reference. The link above is the only way to reopen this conversation as a guest, so do not share it.`,
          tone: 'neutral',
        },
      });
      sendEmail({
        to: email.trim().toLowerCase(),
        subject: `[Case #${created.caseNumber}] Your OxSteed support case link`,
        html: linkRendered.html,
        text: linkRendered.text,
        language: safeLanguage,
      }).catch(() => { /* non-fatal */ });
    }

      return res.status(201).json({
        ticket_id:     created.id,
        ticket_number: created.caseNumber,
        case_id:       created.id,
        case_number:   created.caseNumber,
        job_linked:    Boolean(linkedJobId),
        message: 'Your support request has been received. Check your email for confirmation.',
      });
    } catch (err) {
      await client.query('ROLLBACK');
      logger.error('Failed to create support case', { err });
      throw new AppError('Failed to submit support request', 500, 'support_request_failed');
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
};

// ─── USER (authenticated) ─────────────────────────────────────────────────────

/**
 * POST /api/support/chat-escalation
 * Gap #8: one-click handoff from the AI support chat. Creates a ticket with
 * category 'chat_escalation' carrying the conversation transcript, so the
 * user does not start over with support. Requires auth: identity comes from
 * the session, never from client-supplied name/email.
 */
exports.createChatEscalation = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError('Sign in required', 401, 'unauthorized');

    const { subject, transcript, page } = req.body || {};
    // Idempotency: the widget keeps one clientRequestId per conversation in
    // localStorage, so a double click, a retry or a reload never opens a
    // second high-priority ticket for the same handoff.
    const clientRequestId = req.get('Idempotency-Key')
      || req.body?.clientRequestId
      || req.body?.client_request_id
      || null;
    if (clientRequestId && !isUuid(clientRequestId)) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed');
    }
    const senderLanguage = safeSupportLanguage(req.body?.sender_language ?? req.body?.language);

    const turns = Array.isArray(transcript) ? transcript.slice(-20) : [];
    const transcriptText = turns
      .map((t) => {
        const who = t?.role === 'user' ? 'User' : 'Ox';
        return `${who}: ${String(t?.content || '').slice(0, 1500)}`;
      })
      .filter((line) => line.length > 4)
      .join('\n\n')
      .slice(0, 12000);

    const { rows: urows } = await db.query(
      contactRead.encrypted ? `SELECT id, first_name, last_name, ${contactRead.project(['email'])} FROM users WHERE id = $1 AND deleted_at IS NULL` : 'SELECT first_name, last_name, email FROM users WHERE id = $1',
      [userId]
    );
    const u = contactRead.hydrate(urows[0],['email']) || {};
    // Item 3: the handoff carries the page, a read-only account summary and
    // the screenshot the user attached in chat, so staff never re-ask.
    const pagePath = typeof page === 'string' ? page.slice(0, 200) : null;
    const image = decodeHandoffImage(req.body?.image);
    const snapshotSummary = await handoffSnapshotSummary(userId, senderLanguage);
    const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || 'OxSteed user';
    const email = (u.email || '').trim().toLowerCase();
    if (!email) throw new AppError('Account email is required', 400, 'validation_failed');

    // One Case (Phase 2): the chat handoff opens a case through the
    // single creation path, transcript as the first message and the
    // staff context as a system note on the same thread.
    const client = await db.connect();
    let created;
    try {
      await client.query('BEGIN');
      created = await createSupportCase(client, {
        userId,
        name,
        email,
        subject: String(subject || 'Chat escalation').slice(0, 500),
        message: transcriptText || '(no transcript captured)',
        category: 'chat_escalation',
        priority: 'high',
        metadata: {
          source: 'chat_escalation',
          page: pagePath,
          transcript: transcriptText || '(no transcript captured)',
          language: senderLanguage,
          snapshot_summary: snapshotSummary || null,
        },
        clientRequestId,
        clientMessageId: clientRequestId,
        channel: 'web_chat',
      });
      if (created.replayed) {
        // Replay: return the case this handoff already opened. Scoped
        // to the caller so a guessed id never reveals someone else's.
        const { rows: ownerRows } = await client.query(
          'SELECT customer_id FROM support_conversations WHERE id = $1',
          [created.id]
        );
        await client.query('COMMIT');
        if (!ownerRows[0] || String(ownerRows[0].customer_id) !== String(userId)) {
          throw new AppError('Chat handoff retry could not be recovered', 409, 'escalation_retry_failed');
        }
        return res.status(200).json({
          ticket_id: created.id,
          ticket_number: created.caseNumber,
          case_id: created.id,
          case_number: created.caseNumber,
          replayed: true,
          message: 'Your chat was already handed off to support.',
        });
      }
      // Staff-only context note: page, account summary, screenshot flag.
      // A system message on the case thread; customer loaders read
      // text messages only, so it never renders for the customer.
      const contextLines = [`Chat handoff context`, `Page: ${pagePath || '(unknown)'}`];
      if (snapshotSummary) contextLines.push('', snapshotSummary);
      if (image) contextLines.push('', 'The user attached a screenshot in chat (see Handoff screenshot).');
      await client.query(
        `INSERT INTO support_conversation_messages
           (conversation_id, sender_id, sender_name, sender_email, content,
            is_agent, message_type, created_at, updated_at)
         VALUES ($1, NULL, 'OxSteed AI', NULL, $2, TRUE, 'system', NOW(), NOW())`,
        [created.id, contextLines.join('\n').slice(0, 5000)]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err instanceof AppError) throw err;
      logger.error('Failed to create chat escalation case', { err });
      throw new AppError('Failed to hand off to support', 500, 'escalation_failed');
    } finally {
      client.release();
    }

    // Item 5: mark the reply the user handed off from (quality metrics).
    if (typeof req.body?.reply_id === 'string') {
      require('../services/supportChatFeedback').markHandoffFollowed({ replyId: req.body.reply_id, userId });
    }

    // The screenshot is stored after commit (a replay never re-uploads
    // it) and linked from the case metadata; staff get a signed URL.
    if (image) {
      let imageKey = null;
      try {
        const { uploadFile } = require('../utils/storage');
        imageKey = await uploadFile(image.buffer, 'support-tickets', image.filename, image.mime);
        if (!imageKey) throw new Error('Screenshot storage unavailable');
        await db.query(
          `UPDATE support_conversations
              SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('image_key', $2::text, 'image_mime', $3::text)
            WHERE id = $1`,
          [created.id, imageKey, image.mime]
        );
        imageKey = null;
      } catch (err) {
        if (imageKey) {
          const { deleteFile } = require('../utils/storage');
          await deleteFile(imageKey).catch(() => {});
        }
        logger.warn('chat handoff image upload failed', { err: err.message, caseId: created.id });
      }
    }

    // Same staff notifications and confirmation email as the support form.
    await announceNewSupportTicket({
      ticket: {
        id: created.id,
        ticket_number: created.caseNumber,
        subject: String(subject || 'Chat escalation').slice(0, 500),
        priority: 'high',
        preferred_language: senderLanguage,
      },
      userId,
      name,
      email,
      messageId: created.messageId,
      body: transcriptText || '(no transcript captured)',
      title: 'Chat handed off to support',
    });

    return res.status(201).json({
      ticket_id: created.id,
      ticket_number: created.caseNumber,
      case_id: created.id,
      case_number: created.caseNumber,
      message: 'Handed off to support with your chat attached.',
    });
  } catch (error) {
    next(error);
  }
};

// ─── ADMIN ────────────────────────────────────────────────────────────────────

/** GET /api/admin/support/stats */
exports.getStats = async (req, res) => {
  if (!['admin', 'super_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Admin access required.' });
  try {
    // D-2746: stats carry the same region scope as the ticket list,
    // so the header counts and the inbox can never disagree (stats
    // used to be global while the list was scoped). resolved_today
    // is real now; the card used to render a permanent dash.
    const scope = resolveScope(req);
    const scopeParams = [];
    let scopeClause = '';
    if (scope.type !== 'global') {
      const frag = userLocationScopeClause('u', scope.type === 'regions' ? scope.regions : [], 1);
      scopeClause = ` AND (u.id IS NOT NULL AND ${frag.clause})`;
      scopeParams.push(...frag.values);
    }
    const scopedFrom = `FROM support_conversations t LEFT JOIN users u ON t.customer_id = u.id WHERE TRUE${scopeClause}`;
    const { rows: byStatus } = await db.query(
      `SELECT t.status, COUNT(*) AS count ${scopedFrom} GROUP BY t.status`, scopeParams
    );
    const { rows: byPriority } = await db.query(
      `SELECT t.priority, COUNT(*) AS count ${scopedFrom}
       AND t.status NOT IN ('resolved','closed') GROUP BY t.priority`, scopeParams
    );
    const { rows: [myLoad] } = await db.query(
      `SELECT COUNT(*) AS count FROM support_conversations
       WHERE agent_id IN (SELECT id FROM support_agents WHERE user_id = $1) AND status NOT IN ('resolved','closed')`,
      [req.user.id]
    );
    const { rows: [unassigned] } = await db.query(
      `SELECT COUNT(*) AS count ${scopedFrom}
       AND t.agent_id IS NULL AND t.status NOT IN ('resolved','closed')`, scopeParams
    );
    const { rows: [resolvedToday] } = await db.query(
      `SELECT COUNT(*) AS count ${scopedFrom}
       AND t.resolved_at >= CURRENT_DATE`, scopeParams
    );

    const statusMap   = {};
    const priorityMap = {};
    byStatus.forEach(r   => { statusMap[r.status]     = parseInt(r.count); });
    byPriority.forEach(r => { priorityMap[r.priority] = parseInt(r.count); });

    return res.json({
      by_status:   statusMap,
      by_priority: priorityMap,
      my_open:     parseInt(myLoad.count),
      unassigned:  parseInt(unassigned.count),
      resolved_today: parseInt(resolvedToday.count),
    });
  } catch (err) {
    if (err && err.code === 'SCOPE_UNAVAILABLE') {
      return res.status(err.statusCode || 503).json({
        error: 'Request scope is temporarily unavailable. Please retry.',
        code: err.code,
      });
    }
    logger.error('getStats error', { err });
    return res.status(500).json({ error: 'Failed to fetch stats.' });
  }
};

// —— Admin live-support availability toggle ——

/** GET /api/admin/support/availability */
exports.getMyAvailability = async (req, res) => {
  if (!['admin', 'super_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Admin access required.' });
  try {
    const { rows } = await db.query(
      `SELECT
         is_available_for_support
           AND support_available_at > NOW() - INTERVAL '2 minutes' AS is_available_for_support,
         support_available_at
       FROM users
       WHERE id = $1`,
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });
    const { rows: agentRows } = await db.query(
      `SELECT sa.id
       FROM support_agents sa
       JOIN support_employers se ON se.id = sa.employer_id
       WHERE sa.user_id = $1 AND se.kind = 'platform'
       LIMIT 1`,
      [req.user.id]
    );
    return res.json({
      is_available_for_support: rows[0].is_available_for_support,
      support_available_at: rows[0].support_available_at,
      agent_id: agentRows[0]?.id || null,
      expires_in_seconds: 120,
    });
  } catch (err) {
    logger.error('getMyAvailability error', { err });
    return res.status(500).json({ error: 'Failed to fetch availability.' });
  }
};

/** PUT /api/admin/support/availability */
exports.setMyAvailability = async (req, res) => {
  if (!['admin', 'super_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Admin access required.' });
  let client;
  try {
    const { is_available_for_support } = req.body;
    if (typeof is_available_for_support !== 'boolean') {
      return res.status(400).json({ error: 'is_available_for_support must be a boolean.' });
    }

    client = await db.connect();
    await client.query('BEGIN');
    const { rows: employerRows } = await client.query(
      `INSERT INTO support_employers (kind, display_name)
       VALUES ('platform', 'OxSteed Platform')
       ON CONFLICT (kind) WHERE kind = 'platform'
       DO UPDATE SET updated_at = NOW()
       RETURNING id`
    );
    const employerId = employerRows[0].id;

    const { rows: agentRows } = await client.query(
      `INSERT INTO support_agents (
         employer_id, business_id, user_id, status, role, department,
         max_concurrent_chats, is_available, updated_at
       )
       VALUES ($1, NULL, $2, 'active', 'admin', 'platform', 8, $3, NOW())
       ON CONFLICT (employer_id, user_id)
       DO UPDATE SET
         status = 'active',
         role = 'admin',
         department = 'platform',
         is_available = EXCLUDED.is_available,
         updated_at = NOW()
       RETURNING id, is_available`,
      [employerId, req.user.id, is_available_for_support]
    );

    const { rows } = await client.query(
      `UPDATE users
       SET is_available_for_support = $1,
           support_available_at = CASE WHEN $1 THEN NOW() ELSE NULL END
       WHERE id = $2
       RETURNING is_available_for_support, support_available_at`,
      [is_available_for_support, req.user.id]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found.' });
    }
    await client.query('COMMIT');
    logger.info('Admin support availability updated', { userId: req.user.id, is_available_for_support });
    return res.json({
      is_available_for_support: rows[0].is_available_for_support,
      support_available_at: rows[0].support_available_at,
      agent_id: agentRows[0].id,
      expires_in_seconds: 120,
    });
  } catch (err) {
    await client?.query('ROLLBACK').catch(() => {});
    logger.error('setMyAvailability error', { err });
    return res.status(500).json({ error: 'Failed to update availability.' });
  } finally {
    client?.release();
  }
};

/**
 * ADMIN-B6: who may read scoped booking context (booking and
 * tool-booking detail), on both the admin routes and the non-admin
 * support routes that share these handlers.
 *
 * Admin leg: role alone is not enough. A super-admin reads globally;
 * any other admin needs a manage_support grant, and a regional grant
 * scopes the read to bookings whose customer sits in the region (the
 * anchor check runs in the handler once the row is loaded). On the
 * admin routes loadAssignedRegions has already resolved the scope; on
 * the non-admin support routes it has not run, so the scope is
 * resolved from the grants here. An admin without manage_support no
 * longer shortcuts through the agent route.
 *
 * Agent leg: a platform support agent reads only inside a case, for
 * tool bookings exactly as for bookings (G18-A2): ?conversation_id=
 * naming a conversation whose channel_metadata links this booking,
 * unassigned, assigned to that agent, or actively assigned to them.
 *
 * Returns { via, scope, conversationId }, or null after sending the
 * refusal. Throws on lookup failure; the caller fails closed.
 */
async function authorizeSupportContextRead(req, res, { metadataKey, contextId, caseRequiredCode, label }) {
  const conversationId = typeof req.query?.conversation_id === 'string'
    && isUuid(req.query.conversation_id)
    ? req.query.conversation_id
    : null;
  const isAdmin = ['admin', 'super_admin'].includes(req.user?.role);
  if (isAdmin) {
    let scope;
    if (req.user.role === 'super_admin' || req.isSuper) {
      scope = { type: 'global' };
    } else if (req.assigned_regions !== undefined) {
      try {
        scope = resolveScope(req);
      } catch (err) {
        if (err && err.code === 'SCOPE_UNAVAILABLE') {
          res.status(503).json({
            error: 'Request scope is temporarily unavailable. Please retry.',
            code: err.code,
          });
          return null;
        }
        throw err;
      }
    } else {
      scope = await resolvePermissionScope(req.user.id, 'manage_support');
      if (!scope) {
        res.status(403).json({
          error: "Permission 'manage_support' required. Contact a super-admin to request access.",
          code: 'support_grant_required',
        });
        return null;
      }
    }
    return { via: 'admin', scope, conversationId };
  }
  const platformAgent = await supportEmployerService.findPlatformAgent(req.user?.id);
  if (!platformAgent) {
    res.status(403).json({ error: 'Admin access required.' });
    return null;
  }
  if (!conversationId) {
    res.status(403).json({
      error: `Open this ${label} from its support conversation.`,
      code: caseRequiredCode,
    });
    return null;
  }
  // metadataKey is an internal constant ('booking_id' or
  // 'tool_booking_id'), never caller input.
  const { rows: caseRows } = await db.query(
    `SELECT sc.id
       FROM support_conversations sc
      WHERE sc.id = $1
        AND sc.channel_metadata->>'${metadataKey}' = $2
        AND (sc.agent_id IS NULL
             OR sc.agent_id = $3
             OR EXISTS (
                  SELECT 1 FROM conversation_assignments ca
                   WHERE ca.conversation_id = sc.id
                     AND ca.agent_id = $3
                     AND ca.status = 'active'
                ))`,
    [conversationId, String(contextId), platformAgent.id]
  );
  if (!caseRows.length) {
    res.status(403).json({
      error: `This ${label} is not linked to a support case you are handling.`,
      code: caseRequiredCode,
    });
    return null;
  }
  return { via: 'platform_agent_case', scope: { type: 'global' }, conversationId };
}

/** ADMIN-B6: regional scope check on the booking's anchor user. */
async function anchorUserInScope(scope, anchorUserId) {
  if (!scope || scope.type === 'global') return true;
  if (scope.type !== 'regions' || !anchorUserId) return false;
  const { rows } = await db.query(
    `SELECT id, city, state, zip_code, country, latitude, longitude
       FROM users WHERE id = $1`,
    [anchorUserId]
  );
  return rows.length > 0 && userMatchesAnyRegion(rows[0], scope.regions || []);
}

/**
 * G-36: read-only booking detail for support staff.
 *
 * Support could not open a booking to help: GET /api/bookings/:id is
 * customer/provider only by design and is NOT widened here. This route is
 * admin-gated (requireAdmin + manage_support in server/routes/admin.js)
 * and returns the booking, its appointment, and payment status.
 *
 * G1-B7 / D-15: the same read is extended to the platform's own support
 * agents (non-admin): an active support_agents row for the caller under
 * the platform employer (supportEmployerService.findPlatformAgent).
 * Business agents stay out — they answer their own employer's queue, not
 * platform bookings. Admin permission grants cannot authorize a non-admin
 * (grants are issued to regular admins only), so no grant check is part
 * of this gate. The query and its redaction are unchanged for agents.
 *
 * Payment internals are redacted by construction: columns are selected
 * explicitly and stripe_payment_intent_id / stripe_refund_id are never
 * selected, so they cannot leak through a shape change. Amounts and
 * payment status ARE shown: support needs them to answer "was I
 * charged?" without opening the payments ledger.
 *
 * G18-A2 (D-1959): the payload carries recipient/site-contact phones, so
 * a platform agent may read it only inside a case: the caller passes
 * ?conversation_id= for a support conversation whose channel_metadata
 * links this booking, and the conversation must be unassigned, assigned
 * to that agent, or actively assigned to them in conversation_assignments.
 * Any other agent read fails closed (403 booking_case_required). Admins
 * (manage_support on the admin route) keep the direct read. Every
 * successful read, admin or agent, writes an audit row first and fails
 * closed if the audit write fails: phones are never served unaudited.
 */
exports.getSupportBooking = async (req, res) => {
  const bookingId = String(req.params.bookingId || '');
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) {
    return res.status(404).json({ error: 'Booking not found.' });
  }
  let auth;
  try {
    auth = await authorizeSupportContextRead(req, res, {
      metadataKey: 'booking_id', contextId: bookingId,
      caseRequiredCode: 'booking_case_required', label: 'booking',
    });
  } catch (err) {
    logger.error('getSupportBooking authorization error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load booking.' });
  }
  if (!auth) return undefined;
  try {
    let { rows: [booking] } = await db.query(
      `SELECT b.id, b.status, b.service_name, b.description,
              b.requested_date, b.requested_start_time, b.requested_end_time,
              b.service_location, b.created_at, b.updated_at,
              b.accepted_at, b.declined_at, b.helper_response_reason,
              b.converted_to_job_id, b.appointment_id, b.source,
              b.booked_by_user_id, b.customer_id, b.helper_id,
              b.recipient_user_id, b.recipient_name, b.recipient_phone,
              b.site_contact_name, b.site_contact_phone,
              b.counter_proposed_at, b.counter_date, b.counter_start_time,
              b.counter_end_time, b.counter_message, b.counter_status,
              b.payment_requirement, b.payment_amount_cents,
              b.gross_amount_cents, b.promo_discount_cents,
              b.payment_status, b.refunded_at,
              cu.first_name AS customer_first_name, cu.last_name AS customer_last_name,
              ${contactRead.projectJoined(BOOKING_CONTACT)},
              hu.first_name AS helper_first_name, hu.last_name AS helper_last_name
         FROM booking_requests b
         LEFT JOIN users cu ON cu.id = b.customer_id
         LEFT JOIN users hu ON hu.id = b.helper_id
        WHERE b.id = $1`,
      [bookingId]
    );
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });

    // ADMIN-B6: a regional manage_support admin reads only bookings
    // whose customer sits in their region.
    if (!(await anchorUserInScope(auth.scope, booking.customer_id))) {
      return res.status(403).json({
        error: 'Access denied: booking is outside your assigned region.',
        code: 'region_access_denied',
      });
    }

    // G18-A2: audit before serving contact details; fail closed.
    await logAdminAction({
      adminId: req.user.id,
      action: 'support_booking_viewed',
      targetType: 'booking_request',
      targetId: bookingId,
      description: 'Support booking detail viewed (includes recipient/site contact phones).',
      after: { conversation_id: auth.conversationId, via: auth.via },
      req,
      throwOnError: true,
    });

    booking=contactRead.hydrateJoined(booking,BOOKING_CONTACT);
    let appointment = null;
    if (booking.appointment_id) {
      const { rows: [row] } = await db.query(
        `SELECT id, status, scheduled_start_time, scheduled_end_time,
                location_address, service_description,
                cancellation_reason, cancelled_by, cancelled_at
           FROM appointments WHERE id = $1`,
        [booking.appointment_id]
      );
      appointment = row || null;
    }

    let job = null;
    if (booking.converted_to_job_id) {
      const { rows: [row] } = await db.query(
        'SELECT id, status, title FROM jobs WHERE id = $1',
        [booking.converted_to_job_id]
      );
      job = row || null;
    }

    return res.json({
      booking: {
        id: booking.id,
        status: booking.status,
        serviceName: booking.service_name,
        description: booking.description,
        requestedDate: booking.requested_date,
        requestedStartTime: booking.requested_start_time,
        requestedEndTime: booking.requested_end_time,
        serviceLocation: booking.service_location,
        createdAt: booking.created_at,
        updatedAt: booking.updated_at,
        acceptedAt: booking.accepted_at,
        declinedAt: booking.declined_at,
        helperResponseReason: booking.helper_response_reason,
        convertedToJobId: booking.converted_to_job_id,
        appointmentId: booking.appointment_id,
        source: booking.source,
        bookedByUserId: booking.booked_by_user_id,
        counter: {
          proposedAt: booking.counter_proposed_at,
          date: booking.counter_date,
          startTime: booking.counter_start_time,
          endTime: booking.counter_end_time,
          message: booking.counter_message,
          status: booking.counter_status,
        },
        customer: {
          id: booking.customer_id,
          name: [booking.customer_first_name, booking.customer_last_name].filter(Boolean).join(' ') || null,
          email: booking.customer_email || null,
        },
        helper: booking.helper_id ? {
          id: booking.helper_id,
          name: [booking.helper_first_name, booking.helper_last_name].filter(Boolean).join(' ') || null,
          email: booking.helper_email || null,
        } : null,
        recipient: {
          userId: booking.recipient_user_id,
          name: booking.recipient_name,
          phone: booking.recipient_phone,
        },
        siteContact: {
          name: booking.site_contact_name,
          phone: booking.site_contact_phone,
        },
      },
      appointment,
      // Payment status only. Stripe intent/refund ids are never selected.
      payment: {
        requirement: booking.payment_requirement,
        amountCents: booking.payment_amount_cents,
        grossAmountCents: booking.gross_amount_cents,
        promoDiscountCents: booking.promo_discount_cents,
        status: booking.payment_status,
        refundedAt: booking.refunded_at,
      },
      job,
    });
  } catch (err) {
    logger.error('getSupportBooking error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load booking.' });
  }
};

// G1-D14 (D-1900): the tool-rental booking linked to a conversation
// (channel_metadata.tool_booking_id), for the support workspace.
// ADMIN-B6: the gate is now the same as getSupportBooking in full:
// admin with manage_support (region-scoped when the grant is
// regional), or a platform support agent inside a linked case; the
// read is audit-logged fail-closed on both legs. Business agents stay
// out; the read is the booking's own parties and price only (no
// payment internals exist on the row).
exports.getSupportToolBooking = async (req, res) => {
  const toolBookingId = String(req.params.toolBookingId || '');
  if (!/^\d{1,18}$/.test(toolBookingId)) {
    return res.status(404).json({ error: 'Tool booking not found.' });
  }
  let auth;
  try {
    auth = await authorizeSupportContextRead(req, res, {
      metadataKey: 'tool_booking_id', contextId: toolBookingId,
      caseRequiredCode: 'tool_booking_case_required', label: 'tool booking',
    });
  } catch (err) {
    logger.error('getSupportToolBooking authorization error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load tool booking.' });
  }
  if (!auth) return undefined;
  try {
    let { rows: [tb] } = await db.query(
      `SELECT b.id, b.tool_id, b.status, b.start_date, b.end_date,
              b.total_price, b.created_at,
              b.customer_id, b.owner_id,
              t.name AS tool_name, t.category AS tool_category,
              cu.first_name AS renter_first_name, cu.last_name AS renter_last_name,
              ${contactRead.projectJoined(TOOL_CONTACT)},
              ou.first_name AS owner_first_name, ou.last_name AS owner_last_name
         FROM tool_rentals_bookings b
         JOIN tool_rentals t ON t.id = b.tool_id
         LEFT JOIN users cu ON cu.id = b.customer_id
         LEFT JOIN users ou ON ou.id = b.owner_id
        WHERE b.id = $1`,
      [toolBookingId]
    );
    if (!tb) return res.status(404).json({ error: 'Tool booking not found.' });

    // ADMIN-B6: regional scope on the renter, then fail-closed audit
    // before party emails are served, on both legs.
    if (!(await anchorUserInScope(auth.scope, tb.customer_id))) {
      return res.status(403).json({
        error: 'Access denied: tool booking is outside your assigned region.',
        code: 'region_access_denied',
      });
    }
    await logAdminAction({
      adminId: req.user.id,
      action: 'support_tool_booking_viewed',
      targetType: 'tool_rental_booking',
      targetId: toolBookingId,
      description: 'Support tool booking detail viewed (includes renter/owner emails).',
      after: { conversation_id: auth.conversationId, via: auth.via },
      req,
      throwOnError: true,
    });

    tb=contactRead.hydrateJoined(tb,TOOL_CONTACT);
    return res.json({
      toolBooking: {
        id: tb.id,
        toolId: tb.tool_id,
        toolName: tb.tool_name,
        toolCategory: tb.tool_category,
        status: tb.status,
        startDate: tb.start_date,
        endDate: tb.end_date,
        totalPrice: tb.total_price,
        createdAt: tb.created_at,
        renter: {
          id: tb.customer_id,
          name: [tb.renter_first_name, tb.renter_last_name].filter(Boolean).join(' ') || null,
          email: tb.renter_email || null,
        },
        owner: {
          id: tb.owner_id,
          name: [tb.owner_first_name, tb.owner_last_name].filter(Boolean).join(' ') || null,
          email: tb.owner_email || null,
        },
      },
    });
  } catch (err) {
    logger.error('getSupportToolBooking error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load tool booking.' });
  }
};
