'use strict';

const db = require('../db');
const logger = require('../utils/logger');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { sendNotification } = require('../services/notificationService');
const { withTransaction } = require('../utils/transaction');
const { requireClearConflictDeclaration } = require('./consultantScreeningController');
// F12/F13 (2026-12-12 audit): an admin approving as the client needs
// the manage_operations grant and a non-impersonated session; sending
// rechecks consultant approval + grant through the shared gate.
const { hasGlobalGrant } = require('../middleware/adminAuth');
const { isImpersonatedRequest } = require('../middleware/rejectImpersonated');
const { checkConsultantEligibility } = require('../services/consultantEligibility');
const { normalizePlatformCurrency } = require('../utils/platformCurrencies');
const { formatMinorUnits } = require('../utils/currencyPrecision');

// Group 10 Slice D (items 521-525): agree on work.
// Engagement proposals on the business-launch referral
// (consulting_requests), the inquiry the consultant actually receives.
// A proposal is a versioned offer: scope, price, deliverable definitions
// and scope exclusions. Versions are immutable once sent; sending a new
// version supersedes the previous sent one, and only one sent version
// exists per referral. Client approval moves the referral to 'engaged'.
// Decisions D-111..D-118 in persona-roadmap-decisions.md.

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DELIVERABLE_TYPES = [
  'sop', 'contract', 'financial_tracker', 'marketing_plan',
  'team_structure', 'operational_manual', 'other',
];
// Referral states a proposal may be sent from. Closed states (engaged,
// won, lost, completed, paused, declined) take no new proposal.
const PROPOSABLE_STATUSES = new Set([
  'assigned', 'intro_pending', 'intro_sent', 'discovery_scheduled', 'proposal_sent',
]);

function validRequestId(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function isDateStr(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime());
}

function isAdmin(req) {
  return req?.user?.role === 'admin' || req?.user?.role === 'super_admin';
}

// The client owner rule, identical to getUserBusinessLaunchRequests: the
// request owner by user_id, or a guest submission recovered by the
// caller's verified email. Admins pass too.
function isClientOwner(req, referral) {
  if (!req?.user || !referral) return false;
  if (isAdmin(req)) return true;
  if (referral.user_id && String(referral.user_id) === String(req.user.id)) return true;
  if (!referral.user_id && req.user.email_verified && referral.email
    && String(referral.email).toLowerCase() === String(req.user.email || '').toLowerCase()) return true;
  return false;
}

function isAssignedConsultant(req, referral) {
  if (!req?.user || !referral) return false;
  if (isAdmin(req)) return true;
  return referral.consultant_assigned_id
    && String(referral.consultant_assigned_id) === String(req.user.id);
}

// The actual client owner, without the admin pass isClientOwner grants.
// Approval authority is decided from this, not from role alone.
function isActualClientOwner(req, referral) {
  if (!req?.user || !referral) return false;
  if (referral.user_id && String(referral.user_id) === String(req.user.id)) return true;
  if (!referral.user_id && req.user.email_verified && referral.email
    && String(referral.email).toLowerCase() === String(req.user.email || '').toLowerCase()) return true;
  return false;
}

// F5: drafts are the consultant's working terms. Only the assigned
// consultant (and an admin doing oversight) may see them; the client
// sees sent terms and history, never an unsent draft.
function canSeeDrafts(req, referral) {
  if (!req?.user || !referral) return false;
  if (isAdmin(req)) return true;
  return Boolean(referral.consultant_assigned_id
    && String(referral.consultant_assigned_id) === String(req.user.id));
}

// F7: a conflict discovered after a write inside withTransaction must
// throw, not return. Returning a 409 from the callback COMMITs the
// writes already made (the approval landed while the client was told
// 409 and could never retry). Throwing rolls back; handlers catch this
// sentinel and return the honest status/body, so a retry is safe.
class TxnConflict extends Error {
  constructor(status, body) {
    super(body?.error || 'Transaction conflict');
    this.status = status;
    this.body = body;
  }
}

// Who may approve or reject the sent version. The client owner decides
// their own proposal. The assigned consultant never decides their own
// proposal, even when they also own the request. An admin deciding for
// a client they do not own needs manage_operations (super-admins pass,
// mirroring requirePermission) and a non-impersonated session.
// Returns true when allowed; otherwise sends the refusal and returns
// false.
async function authorizeClientDecision(req, res, referral, verb) {
  if (referral.consultant_assigned_id
    && String(referral.consultant_assigned_id) === String(req.user.id)) {
    res.status(403).json({
      error: `The assigned consultant cannot ${verb} their own proposal.`,
      code: 'proposal_self_decision',
    });
    return false;
  }
  if (isActualClientOwner(req, referral)) return true;
  if (isAdmin(req)) {
    if (isImpersonatedRequest(req)) {
      res.status(403).json({
        error: 'Impersonated sessions cannot perform this action.',
        code: 'impersonation_blocked',
      });
      return false;
    }
    if (req.user.role === 'super_admin') return true;
    if (await hasGlobalGrant(req.user.id, 'manage_operations')) return true;
    res.status(403).json({
      error: "Permission 'manage_operations' required to decide a proposal for a client.",
      code: 'manage_operations_required',
    });
    return false;
  }
  res.status(403).json({ error: `Only the client ${verb}s a proposal.` });
  return false;
}

// F5: approval binds the exact sent version the client saw. The UI
// posts the version (and id) it rendered; a mismatch means a newer
// version was sent in between and the client must reload, not approve
// terms that were not on screen.
function versionMismatch(req, proposal) {
  const expectedVersion = req.body?.version;
  if (expectedVersion !== undefined && expectedVersion !== null
    && Number(expectedVersion) !== Number(proposal.version)) return true;
  const expectedId = req.body?.proposal_id;
  if (expectedId !== undefined && expectedId !== null
    && Number(expectedId) !== Number(proposal.id)) return true;
  return false;
}

async function loadReferral(client, requestId) {
  const { rows: [referral] } = await client.query(
    `SELECT id, user_id, email, first_name, last_name, business_name,
            consultant_assigned_id, consultant_assignment_status
       FROM consulting_requests WHERE id = $1`,
    [requestId],
  );
  return referral || null;
}

// 2026-12-16 consultant slice: every proposal write locks the referral
// row first, then the proposal row, inside its transaction, and
// re-verifies assignment and status against the locked rows. The
// pre-transaction reads only shape the early 403/404 responses; they
// are never the authority, so a reassignment, a conflict declaration,
// or an eligibility revocation landing between the read and the write
// cannot be raced past. Lock order (referral, then proposal, then
// profile/grant inside the eligibility gate) matches the admin
// reassignment path, so the writers serialize instead of deadlocking.
async function lockReferral(client, requestId) {
  const { rows: [referral] } = await client.query(
    `SELECT id, user_id, email, first_name, last_name, business_name,
            consultant_assigned_id, consultant_assignment_status
       FROM consulting_requests WHERE id = $1 FOR UPDATE`,
    [requestId],
  );
  return referral || null;
}

async function lockProposal(client, proposalId, requestId) {
  const { rows: [proposal] } = await client.query(
    `SELECT * FROM consulting_engagement_proposals WHERE id = $1 AND request_id = $2 FOR UPDATE`,
    [proposalId, requestId],
  );
  return proposal || null;
}

async function loadProposalWithItems(client, proposalId, requestId) {
  const { rows: [proposal] } = await client.query(
    `SELECT * FROM consulting_engagement_proposals WHERE id = $1 AND request_id = $2`,
    [proposalId, requestId],
  );
  if (!proposal) return null;
  const { rows: deliverables } = await client.query(
    `SELECT id, title, description, deliverable_type, due_date, sort_order
       FROM consulting_proposal_deliverables
      WHERE proposal_id = $1 ORDER BY sort_order, id`,
    [proposalId],
  );
  const { rows: exclusions } = await client.query(
    `SELECT id, exclusion_text, sort_order
       FROM consulting_proposal_exclusions
      WHERE proposal_id = $1 ORDER BY sort_order, id`,
    [proposalId],
  );
  return { ...proposal, deliverables, exclusions };
}

function validateDeliverables(deliverables) {
  if (deliverables === undefined) return { ok: true, value: [] };
  if (!Array.isArray(deliverables) || deliverables.length > 50) {
    return { ok: false, error: 'Deliverables must be a list of at most 50 items.' };
  }
  const cleaned = [];
  for (let i = 0; i < deliverables.length; i += 1) {
    const item = deliverables[i];
    if (!item || typeof item !== 'object') {
      return { ok: false, error: 'Each deliverable needs a title.' };
    }
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title || title.length > 255) {
      return { ok: false, error: 'Each deliverable needs a title (255 characters or fewer).' };
    }
    const type = item.deliverable_type ?? item.type ?? 'other';
    if (!DELIVERABLE_TYPES.includes(type)) {
      return { ok: false, error: 'Invalid deliverable type.' };
    }
    if (item.due_date !== undefined && item.due_date !== null && !isDateStr(item.due_date)) {
      return { ok: false, error: 'Deliverable due dates must be YYYY-MM-DD.' };
    }
    const description = item.description === undefined || item.description === null
      ? null
      : String(item.description);
    if (description !== null && description.length > 2000) {
      return { ok: false, error: 'Deliverable descriptions must be 2000 characters or fewer.' };
    }
    cleaned.push({
      title,
      description: description?.trim() || null,
      deliverable_type: type,
      due_date: item.due_date || null,
      sort_order: i,
    });
  }
  return { ok: true, value: cleaned };
}

function validateExclusions(exclusions) {
  if (exclusions === undefined) return { ok: true, value: [] };
  if (!Array.isArray(exclusions) || exclusions.length > 50) {
    return { ok: false, error: 'Exclusions must be a list of at most 50 items.' };
  }
  const cleaned = [];
  for (let i = 0; i < exclusions.length; i += 1) {
    const text = typeof exclusions[i] === 'string'
      ? exclusions[i].trim()
      : (typeof exclusions[i]?.exclusion_text === 'string' ? exclusions[i].exclusion_text.trim() : '');
    if (!text || text.length > 500) {
      return { ok: false, error: 'Each exclusion needs text (500 characters or fewer).' };
    }
    cleaned.push({ exclusion_text: text, sort_order: i });
  }
  return { ok: true, value: cleaned };
}

// D-2291: a proposal price is denominated in a platform-registry
// currency and is above zero unless the explicit free flag is set.
// Validation runs before any write, so a fake currency code is a 400
// here and can never throw later in email construction after a send
// has committed.
function validateProposalPrice({ price_cents: priceCents, currency, is_free: isFree }) {
  const cleanCurrency = currency === undefined || currency === null || currency === ''
    ? 'USD'
    : normalizePlatformCurrency(currency);
  if (!cleanCurrency) {
    return { ok: false, error: 'Currency is not a supported currency.', code: 'proposal_currency_unsupported' };
  }
  if (isFree !== undefined && typeof isFree !== 'boolean') {
    return { ok: false, error: 'is_free must be true or false.', code: 'proposal_free_invalid' };
  }
  const free = isFree === true;
  if (priceCents === undefined || priceCents === null) {
    return free
      ? { ok: true, value: 0, currency: cleanCurrency, isFree: true }
      : { ok: true, value: null, currency: cleanCurrency, isFree: false };
  }
  if (!Number.isInteger(priceCents) || priceCents < 0) {
    return { ok: false, error: 'Price must be a whole number of minor units, zero or more.', code: 'proposal_price_invalid' };
  }
  if (free && priceCents !== 0) {
    return { ok: false, error: 'A free proposal has a price of zero.', code: 'proposal_free_price_conflict' };
  }
  if (!free && priceCents === 0) {
    return { ok: false, error: 'Price must be above zero unless the proposal is marked free.', code: 'proposal_price_must_be_positive' };
  }
  return { ok: true, value: priceCents, currency: cleanCurrency, isFree: free };
}

// A notification is best-effort: a delivery failure is logged and never
// fails the proposal write that already happened.
async function notifyProposalParty({ userId, type, data, actionUrl, idempotencyKey }) {
  if (!userId) return;
  try {
    const result = await sendNotification({
      userId, type, data, action_url: actionUrl, idempotencyKey,
    });
    if (result && result.success !== true) {
      logger.warn('Failed to notify consulting proposal party', { type, userId, error: result.error || 'send_failed' });
    }
  } catch (err) {
    logger.warn('Failed to notify consulting proposal party', { type, userId, error: err.message });
  }
}

// The client also hears about a proposal by email at the referral address,
// which is the address the intake itself used. Best-effort, like the
// screening reply path.
async function emailProposalClient(referral, subject, intro, lines) {
  if (!referral?.email) return;
  try {
    const rendered = renderOxSteedEmail({
      language: 'en',
      preheader: subject,
      eyebrow: 'OXSTEED CONSULTING',
      title: subject,
      intro,
      details: lines,
      footerText: 'The OxSteed Team',
    });
    await sendEmail({ to: referral.email, subject, html: rendered.html, text: rendered.text });
  } catch (err) {
    logger.warn('Failed to email consulting proposal notice', { requestId: referral.id, error: err.message });
  }
}

function fmtPriceCents(priceCents, currency, isFree = false) {
  if (isFree) return 'Free';
  if (priceCents === null || priceCents === undefined) return '—';
  // Precision-aware in the stored currency, and never throws: a legacy
  // row with an unknown code renders as a plain amount, not a crash
  // after the send has committed.
  return formatMinorUnits(priceCents, normalizePlatformCurrency(currency) || 'USD', 'en-US');
}

function clientActionUrl() {
  return '/business-launch-status';
}

function consultantActionUrl() {
  return '/consulting/contractor-dashboard';
}

// ── Reads ────────────────────────────────────────────────────────────

// List every version of the proposal for one referral, newest first.
// Readable by the assigned consultant, the client owner, and admins.
exports.listProposals = async (req, res) => {
  const requestId = req.params.requestId || req.params.id;
  if (!validRequestId(requestId)) return res.status(404).json({ error: 'Referral not found.' });
  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (!isAssignedConsultant(req, referral) && !isClientOwner(req, referral)) {
      return res.status(403).json({ error: 'Not authorized for this referral' });
    }
    // F5: drafts never reach the client. The filter is in the query so
    // a draft's terms, price, and deliverables never leave the server
    // on a client read.
    const { rows } = await db.query(
      `SELECT * FROM consulting_engagement_proposals
        WHERE request_id = $1 AND ($2::boolean OR status <> 'draft')
        ORDER BY version DESC`,
      [requestId, canSeeDrafts(req, referral)],
    );
    const proposals = [];
    for (const proposal of rows) {
      proposals.push(await loadProposalWithItems(db, proposal.id, requestId));
    }
    return res.json({ referral: { id: referral.id, consultant_assignment_status: referral.consultant_assignment_status }, proposals });
  } catch (err) {
    logger.error('listProposals error', { err });
    return res.status(500).json({ error: 'Failed to load proposals.' });
  }
};

exports.getProposal = async (req, res) => {
  const requestId = req.params.requestId || req.params.id;
  const proposalId = Number(req.params.proposalId);
  if (!validRequestId(requestId) || !Number.isInteger(proposalId) || proposalId <= 0) {
    return res.status(404).json({ error: 'Proposal not found.' });
  }
  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (!isAssignedConsultant(req, referral) && !isClientOwner(req, referral)) {
      return res.status(403).json({ error: 'Not authorized for this referral' });
    }
    const proposal = await loadProposalWithItems(db, proposalId, requestId);
    if (!proposal) return res.status(404).json({ error: 'Proposal not found.' });
    if (proposal.status === 'draft' && !canSeeDrafts(req, referral)) {
      return res.status(404).json({ error: 'Proposal not found.' });
    }
    return res.json({ proposal });
  } catch (err) {
    logger.error('getProposal error', { err });
    return res.status(500).json({ error: 'Failed to load proposal.' });
  }
};

// ── 521: create a draft ──────────────────────────────────────────────

// The assigned consultant drafts a new version. A draft is not a forward
// move, so an open conflict does not block drafting (D-105 blocks sends).
exports.createProposal = async (req, res) => {
  const requestId = req.params.requestId;
  if (!validRequestId(requestId)) return res.status(404).json({ error: 'Referral not found.' });
  const { title, scope_summary, price_cents, currency, is_free, deliverables, exclusions } = req.body || {};
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle || cleanTitle.length > 255) {
    return res.status(400).json({ error: 'A proposal title is required (255 characters or fewer).' });
  }
  const cleanScope = scope_summary === undefined || scope_summary === null ? null : String(scope_summary);
  if (cleanScope !== null && cleanScope.length > 5000) {
    return res.status(400).json({ error: 'Scope must be 5000 characters or fewer.' });
  }
  const price = validateProposalPrice({ price_cents, currency, is_free });
  if (!price.ok) return res.status(400).json({ error: price.error, code: price.code });
  const cleanCurrency = price.currency;
  const cleanDeliverables = validateDeliverables(deliverables);
  if (!cleanDeliverables.ok) return res.status(400).json({ error: cleanDeliverables.error });
  const cleanExclusions = validateExclusions(exclusions);
  if (!cleanExclusions.ok) return res.status(400).json({ error: cleanExclusions.error });

  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (isAdmin(req) || String(referral.consultant_assigned_id) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Only the assigned consultant drafts a proposal.' });
    }
    if (!PROPOSABLE_STATUSES.has(referral.consultant_assignment_status)) {
      return res.status(409).json({ error: 'Referral is closed to new proposals.' });
    }

    const proposal = await withTransaction(db, async (client) => {
      const { rows: [{ max_version }] } = await client.query(
        `SELECT COALESCE(MAX(version), 0) AS max_version
           FROM consulting_engagement_proposals WHERE request_id = $1`,
        [requestId],
      );
      const version = Number(max_version) + 1;
      const { rows: [created] } = await client.query(
        `INSERT INTO consulting_engagement_proposals
           (request_id, consultant_id, version, title, scope_summary, price_cents, currency, is_free, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $2)
         RETURNING *`,
        [requestId, req.user.id, version, cleanTitle, cleanScope?.trim() || null, price.value, cleanCurrency, price.isFree],
      );
      for (const item of cleanDeliverables.value) {
        await client.query(
          `INSERT INTO consulting_proposal_deliverables
             (proposal_id, title, description, deliverable_type, due_date, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [created.id, item.title, item.description, item.deliverable_type, item.due_date, item.sort_order],
        );
      }
      for (const item of cleanExclusions.value) {
        await client.query(
          `INSERT INTO consulting_proposal_exclusions (proposal_id, exclusion_text, sort_order)
           VALUES ($1, $2, $3)`,
          [created.id, item.exclusion_text, item.sort_order],
        );
      }
      return created;
    }, 'create_consulting_proposal');

    const full = await loadProposalWithItems(db, proposal.id, requestId);
    return res.status(201).json({ proposal: full });
  } catch (err) {
    logger.error('createProposal error', { err });
    return res.status(500).json({ error: 'Failed to create proposal.' });
  }
};

// Edit a draft in place. A sent version is immutable: a change means a
// new version, so edits to anything but a draft are a 409.
exports.updateProposal = async (req, res) => {
  const requestId = req.params.requestId;
  const proposalId = Number(req.params.proposalId);
  if (!validRequestId(requestId) || !Number.isInteger(proposalId) || proposalId <= 0) {
    return res.status(404).json({ error: 'Proposal not found.' });
  }
  const { title, scope_summary, price_cents, currency, is_free, deliverables, exclusions } = req.body || {};
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle || cleanTitle.length > 255) {
    return res.status(400).json({ error: 'A proposal title is required (255 characters or fewer).' });
  }
  const cleanScope = scope_summary === undefined || scope_summary === null ? null : String(scope_summary);
  if (cleanScope !== null && cleanScope.length > 5000) {
    return res.status(400).json({ error: 'Scope must be 5000 characters or fewer.' });
  }
  const price = validateProposalPrice({ price_cents, currency, is_free });
  if (!price.ok) return res.status(400).json({ error: price.error, code: price.code });
  const cleanCurrency = price.currency;
  const cleanDeliverables = validateDeliverables(deliverables);
  if (!cleanDeliverables.ok) return res.status(400).json({ error: cleanDeliverables.error });
  const cleanExclusions = validateExclusions(exclusions);
  if (!cleanExclusions.ok) return res.status(400).json({ error: cleanExclusions.error });

  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (isAdmin(req) || String(referral.consultant_assigned_id) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Only the assigned consultant edits a proposal.' });
    }
    const existing = await loadProposalWithItems(db, proposalId, requestId);
    if (!existing) return res.status(404).json({ error: 'Proposal not found.' });
    if (existing.status !== 'draft') {
      return res.status(409).json({ error: 'Only a draft proposal can be edited. Send a new version instead.' });
    }

    await withTransaction(db, async (client) => {
      // Draft-edit race: the status check above ran outside the
      // transaction, so a concurrent send could land between it and
      // this write, and the item delete/reinsert below would then
      // rewrite a sent proposal's deliverables. Lock and re-verify
      // first; a proposal that is no longer this consultant's draft
      // throws before any item is touched.
      const lockedReferral = await lockReferral(client, requestId);
      if (!lockedReferral
        || String(lockedReferral.consultant_assigned_id) !== String(req.user.id)) {
        throw new TxnConflict(403, { error: 'Only the assigned consultant edits a proposal.' });
      }
      const locked = await lockProposal(client, proposalId, requestId);
      if (!locked) throw new TxnConflict(404, { error: 'Proposal not found.' });
      if (String(locked.consultant_id) !== String(req.user.id)) {
        throw new TxnConflict(403, { error: 'Only the assigned consultant edits a proposal.' });
      }
      if (locked.status !== 'draft') {
        throw new TxnConflict(409, { error: 'Only a draft proposal can be edited. Send a new version instead.' });
      }
      const { rows: updatedRows } = await client.query(
        `UPDATE consulting_engagement_proposals
            SET title = $1, scope_summary = $2, price_cents = $3, currency = $4, is_free = $6, updated_at = NOW()
          WHERE id = $5 AND status = 'draft'
          RETURNING id`,
        [cleanTitle, cleanScope?.trim() || null, price.value, cleanCurrency, proposalId, price.isFree],
      );
      if (updatedRows.length === 0) {
        throw new TxnConflict(409, { error: 'Only a draft proposal can be edited. Send a new version instead.' });
      }
      await client.query(`DELETE FROM consulting_proposal_deliverables WHERE proposal_id = $1`, [proposalId]);
      await client.query(`DELETE FROM consulting_proposal_exclusions WHERE proposal_id = $1`, [proposalId]);
      for (const item of cleanDeliverables.value) {
        await client.query(
          `INSERT INTO consulting_proposal_deliverables
             (proposal_id, title, description, deliverable_type, due_date, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [proposalId, item.title, item.description, item.deliverable_type, item.due_date, item.sort_order],
        );
      }
      for (const item of cleanExclusions.value) {
        await client.query(
          `INSERT INTO consulting_proposal_exclusions (proposal_id, exclusion_text, sort_order)
           VALUES ($1, $2, $3)`,
          [proposalId, item.exclusion_text, item.sort_order],
        );
      }
    }, 'update_consulting_proposal');

    const full = await loadProposalWithItems(db, proposalId, requestId);
    return res.json({ proposal: full });
  } catch (err) {
    if (err instanceof TxnConflict) return res.status(err.status).json(err.body);
    logger.error('updateProposal error', { err });
    return res.status(500).json({ error: 'Failed to update proposal.' });
  }
};

// ── 521/524: send ────────────────────────────────────────────────────

// Send a draft to the client. Requires a scope, a price, and at least one
// deliverable, so a sent proposal is always a complete offer. An open
// conflict blocks the send (D-105: a forward move). Sending supersedes
// the previous sent version and moves the referral to 'proposal_sent'.
exports.sendProposal = async (req, res) => {
  const requestId = req.params.requestId;
  const proposalId = Number(req.params.proposalId);
  if (!validRequestId(requestId) || !Number.isInteger(proposalId) || proposalId <= 0) {
    return res.status(404).json({ error: 'Proposal not found.' });
  }
  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (isAdmin(req) || String(referral.consultant_assigned_id) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Only the assigned consultant sends a proposal.' });
    }
    // Every gate below runs inside the transaction against locked
    // rows (2026-12-16 consultant slice): the conflict declaration and
    // the eligibility recheck used to run on the pool before the
    // transaction, so a conflict declared, a grant revoked, or a
    // reassignment landing in between was raced past, and the referral
    // update itself carried no status guard at all.
    const sent = await withTransaction(db, async (client) => {
      const lockedReferral = await lockReferral(client, requestId);
      if (!lockedReferral
        || String(lockedReferral.consultant_assigned_id) !== String(req.user.id)) {
        throw new TxnConflict(403, { error: 'Only the assigned consultant sends a proposal.' });
      }
      if (!PROPOSABLE_STATUSES.has(lockedReferral.consultant_assignment_status)) {
        throw new TxnConflict(409, { error: 'Referral is closed to new proposals.' });
      }
      // D-2065: a conflict declaration is mandatory before forward
      // progress; no declaration blocks exactly like an open conflict.
      const conflictGate = await requireClearConflictDeclaration(client, requestId, req.user.id);
      if (!conflictGate.ok) {
        throw new TxnConflict(409, { error: conflictGate.code, message: conflictGate.error });
      }
      // F13: sending is a forward, money-facing move, so approval and
      // the paying-client grant are rechecked here like booking does.
      // A consultant whose approval or grant was revoked after
      // assignment cannot put new terms in front of the client. The
      // profile and grant rows are locked through the send.
      const eligibility = await checkConsultantEligibility(client, req.user.id, {
        lockProfile: true,
        lockGrant: true,
      });
      if (!eligibility.eligible) {
        throw new TxnConflict(409, {
          error: 'This consultant is not eligible to send a proposal.',
          code: eligibility.code,
        });
      }
      const locked = await lockProposal(client, proposalId, requestId);
      if (!locked) throw new TxnConflict(404, { error: 'Proposal not found.' });
      if (String(locked.consultant_id) !== String(req.user.id)) {
        throw new TxnConflict(403, { error: 'Only the assigned consultant sends a proposal.' });
      }
      if (locked.status !== 'draft') {
        throw new TxnConflict(409, { error: 'Only a draft proposal can be sent.' });
      }
      if (!locked.scope_summary || !locked.scope_summary.trim()) {
        throw new TxnConflict(400, { error: 'A scope summary is required before sending.' });
      }
      if (locked.price_cents === null || locked.price_cents === undefined) {
        throw new TxnConflict(400, { error: 'A price is required before sending.' });
      }
      // D-2291: revalidate the stored denomination inside the
      // transaction, before any write. A legacy draft with a fake
      // currency code or a zero price without the free flag cannot
      // send, so email construction after commit never sees it.
      const sendPrice = validateProposalPrice({
        price_cents: locked.price_cents,
        currency: locked.currency,
        is_free: locked.is_free === true,
      });
      if (!sendPrice.ok) {
        throw new TxnConflict(400, { error: sendPrice.error, code: sendPrice.code });
      }
      const { rows: deliverableRows } = await client.query(
        `SELECT id FROM consulting_proposal_deliverables WHERE proposal_id = $1 LIMIT 1`,
        [proposalId],
      );
      if (deliverableRows.length === 0) {
        throw new TxnConflict(400, { error: 'At least one deliverable is required before sending.' });
      }

      await client.query(
        `UPDATE consulting_engagement_proposals
            SET status = 'superseded', updated_at = NOW()
          WHERE request_id = $1 AND status = 'sent' AND id <> $2`,
        [requestId, proposalId],
      );
      const { rows: [updated] } = await client.query(
        `UPDATE consulting_engagement_proposals
            SET status = 'sent', updated_at = NOW()
          WHERE id = $1 AND status = 'draft'
          RETURNING *`,
        [proposalId],
      );
      if (!updated) {
        // The supersede above already ran in this transaction; throwing
        // rolls it back instead of committing a supersede with no send.
        throw new TxnConflict(409, { error: 'Proposal is no longer a draft.' });
      }
      const { rows: moved } = await client.query(
        `UPDATE consulting_requests
            SET consultant_assignment_status = 'proposal_sent', updated_at = NOW()
          WHERE id = $1 AND consultant_assigned_id = $2
            AND consultant_assignment_status = $3
          RETURNING id`,
        [requestId, req.user.id, lockedReferral.consultant_assignment_status],
      );
      if (moved.length === 0) {
        throw new TxnConflict(409, { error: 'Referral changed. Please reload.' });
      }
      return { proposal: updated, referral: lockedReferral };
    }, 'send_consulting_proposal');

    const full = await loadProposalWithItems(db, proposalId, requestId);
    await notifyProposalParty({
      userId: sent.referral.user_id,
      type: 'consulting_proposal_sent',
      data: { request_id: requestId, proposal_id: proposalId, version: full.version },
      actionUrl: clientActionUrl(),
      idempotencyKey: `consulting-proposal-sent:${proposalId}`,
    });
    await emailProposalClient(
      sent.referral,
      'Your engagement proposal is ready to review',
      `Your consultant sent an engagement proposal (version ${full.version}) for your business-launch inquiry. Review the scope, deliverables, and price, then approve it or ask for changes.`,
      [
        { label: 'Proposal', value: full.title },
        { label: 'Price', value: fmtPriceCents(full.price_cents, full.currency, full.is_free === true) },
        { label: 'Deliverables', value: String(full.deliverables.length) },
      ],
    );
    return res.json({ proposal: full });
  } catch (err) {
    if (err instanceof TxnConflict) return res.status(err.status).json(err.body);
    logger.error('sendProposal error', { err });
    return res.status(500).json({ error: 'Failed to send proposal.' });
  }
};

// ── 524: client approval ─────────────────────────────────────────────

// Approve the sent version. The client owner (or an admin acting for
// them) approves; the consultant never approves their own proposal.
// Approval moves the referral to 'engaged': the work is agreed.
exports.approveProposal = async (req, res) => {
  const requestId = req.params.requestId || req.params.id;
  const proposalId = Number(req.params.proposalId);
  if (!validRequestId(requestId) || !Number.isInteger(proposalId) || proposalId <= 0) {
    return res.status(404).json({ error: 'Proposal not found.' });
  }
  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (!(await authorizeClientDecision(req, res, referral, 'approve'))) return undefined;
    const existing = await loadProposalWithItems(db, proposalId, requestId);
    if (!existing) return res.status(404).json({ error: 'Proposal not found.' });
    if (existing.status !== 'sent') {
      return res.status(409).json({ error: 'Only a sent proposal can be approved.' });
    }
    if (versionMismatch(req, existing)) {
      return res.status(409).json({
        error: 'This proposal changed since you loaded it. Please reload and review the current version.',
        code: 'proposal_version_mismatch',
      });
    }
    // The gates that can change under the client run inside the
    // transaction against locked rows (2026-12-16 consultant slice):
    // the conflict check used to run on the pool before the
    // transaction and eligibility was never rechecked at approval at
    // all, so a conflict declared, a grant revoked, or a reassignment
    // landing in between engaged a consultant who should have been
    // stopped. Approval is the forward, money-facing move, so the
    // assigned consultant must still be eligible here, exactly as at
    // send.
    const approved = await withTransaction(db, async (client) => {
      const lockedReferral = await lockReferral(client, requestId);
      if (!lockedReferral) throw new TxnConflict(404, { error: 'Referral not found.' });
      // Re-verify the decision authority against the locked referral:
      // a reassignment must not turn the approver into the assigned
      // consultant deciding their own proposal.
      if (lockedReferral.consultant_assigned_id
        && String(lockedReferral.consultant_assigned_id) === String(req.user.id)) {
        throw new TxnConflict(403, {
          error: 'The assigned consultant cannot approve their own proposal.',
          code: 'proposal_self_decision',
        });
      }
      if (!isActualClientOwner(req, lockedReferral)) {
        if (!isAdmin(req)) {
          throw new TxnConflict(403, { error: 'Only the client approves a proposal.' });
        }
        if (isImpersonatedRequest(req)) {
          throw new TxnConflict(403, {
            error: 'Impersonated sessions cannot perform this action.',
            code: 'impersonation_blocked',
          });
        }
        // The manage_operations grant itself was verified by
        // authorizeClientDecision before the transaction; it is not
        // re-read here because that lookup runs on the pool, and a
        // pool query while holding the referral lock can starve the
        // pool. The facts that can change under the lock (assignment,
        // ownership) are the ones re-verified above.
      }
      const locked = await lockProposal(client, proposalId, requestId);
      if (!locked) throw new TxnConflict(404, { error: 'Proposal not found.' });
      if (locked.status !== 'sent') {
        throw new TxnConflict(409, { error: 'Only a sent proposal can be approved.' });
      }
      if (versionMismatch(req, locked)) {
        throw new TxnConflict(409, {
          error: 'This proposal changed since you loaded it. Please reload and review the current version.',
          code: 'proposal_version_mismatch',
        });
      }
      if (lockedReferral.consultant_assignment_status !== 'proposal_sent') {
        throw new TxnConflict(409, { error: 'Referral changed. Please reload.' });
      }
      // The sent terms must belong to the currently assigned
      // consultant; a proposal left behind by a prior consultant is
      // never approvable into an engagement with someone else.
      if (!lockedReferral.consultant_assigned_id
        || String(locked.consultant_id) !== String(lockedReferral.consultant_assigned_id)) {
        throw new TxnConflict(409, { error: 'Referral changed. Please reload.' });
      }
      // A conflict declared after the proposal was sent blocks
      // approval: engaging the referral is the forward move the
      // conflict gate exists to stop. Fail closed on the declared
      // state, read on the transaction client.
      const conflictGate = await requireClearConflictDeclaration(
        client, requestId, lockedReferral.consultant_assigned_id,
      );
      if (!conflictGate.ok) {
        throw new TxnConflict(409, { error: conflictGate.code, message: conflictGate.error });
      }
      const eligibility = await checkConsultantEligibility(
        client, lockedReferral.consultant_assigned_id,
        { lockProfile: true, lockGrant: true },
      );
      if (!eligibility.eligible) {
        throw new TxnConflict(409, {
          error: 'This consultant is not eligible to be engaged on this proposal.',
          code: eligibility.code,
        });
      }

      const { rows: [updated] } = await client.query(
        `UPDATE consulting_engagement_proposals
            SET status = 'approved', decided_by = $1, decided_at = NOW(),
                decision_reason = $2, updated_at = NOW()
          WHERE id = $3 AND status = 'sent' AND version = $4
          RETURNING *`,
        [req.user.id, (req.body?.reason || '').trim() || null, proposalId, locked.version],
      );
      if (!updated) {
        throw new TxnConflict(409, { error: 'Proposal is no longer open.' });
      }
      const { rows: moved } = await client.query(
        `UPDATE consulting_requests
            SET consultant_assignment_status = 'engaged', updated_at = NOW()
          WHERE id = $1 AND consultant_assignment_status = 'proposal_sent'
            AND consultant_assigned_id = $2
          RETURNING id`,
        [requestId, lockedReferral.consultant_assigned_id],
      );
      if (moved.length === 0) {
        // The approval above already ran in this transaction. Throwing
        // rolls it back, so the 409 is honest and the client can retry
        // once the referral state is sorted out.
        throw new TxnConflict(409, { error: 'Referral changed. Please reload.' });
      }
      return { proposal: updated, referral: lockedReferral };
    }, 'approve_consulting_proposal');

    const full = await loadProposalWithItems(db, proposalId, requestId);
    await notifyProposalParty({
      userId: approved.referral.consultant_assigned_id,
      type: 'consulting_proposal_approved',
      data: { request_id: requestId, proposal_id: proposalId, version: full.version },
      actionUrl: consultantActionUrl(),
      idempotencyKey: `consulting-proposal-approved:${proposalId}`,
    });
    return res.json({ proposal: full });
  } catch (err) {
    if (err instanceof TxnConflict) return res.status(err.status).json(err.body);
    logger.error('approveProposal error', { err });
    return res.status(500).json({ error: 'Failed to approve proposal.' });
  }
};

// Reject the sent version. A reason is required so the consultant knows
// what to change; the referral stays 'proposal_sent' so a new version
// can follow without re-opening the whole inquiry.
exports.rejectProposal = async (req, res) => {
  const requestId = req.params.requestId || req.params.id;
  const proposalId = Number(req.params.proposalId);
  if (!validRequestId(requestId) || !Number.isInteger(proposalId) || proposalId <= 0) {
    return res.status(404).json({ error: 'Proposal not found.' });
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 10 || reason.length > 2000) {
    return res.status(400).json({ error: 'A rejection reason of at least 10 characters is required.' });
  }
  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (!(await authorizeClientDecision(req, res, referral, 'reject'))) return undefined;
    const existing = await loadProposalWithItems(db, proposalId, requestId);
    if (!existing) return res.status(404).json({ error: 'Proposal not found.' });
    if (existing.status !== 'sent') {
      return res.status(409).json({ error: 'Only a sent proposal can be rejected.' });
    }
    if (versionMismatch(req, existing)) {
      return res.status(409).json({
        error: 'This proposal changed since you loaded it. Please reload and review the current version.',
        code: 'proposal_version_mismatch',
      });
    }

    const { rows: [rejected] } = await db.query(
      `UPDATE consulting_engagement_proposals
          SET status = 'rejected', decided_by = $1, decided_at = NOW(),
              decision_reason = $2, updated_at = NOW()
        WHERE id = $3 AND status = 'sent'
        RETURNING *`,
      [req.user.id, reason, proposalId],
    );
    if (!rejected) return res.status(409).json({ error: 'Proposal is no longer open.' });

    const full = await loadProposalWithItems(db, proposalId, requestId);
    await notifyProposalParty({
      userId: referral.consultant_assigned_id,
      type: 'consulting_proposal_rejected',
      data: { request_id: requestId, proposal_id: proposalId, version: full.version },
      actionUrl: consultantActionUrl(),
      idempotencyKey: `consulting-proposal-rejected:${proposalId}`,
    });
    return res.json({ proposal: full });
  } catch (err) {
    logger.error('rejectProposal error', { err });
    return res.status(500).json({ error: 'Failed to reject proposal.' });
  }
};

// Withdraw a sent proposal. The referral falls back to
// 'discovery_scheduled', the stage before a proposal goes out, so the
// consultant can rework and send a new version.
exports.withdrawProposal = async (req, res) => {
  const requestId = req.params.requestId;
  const proposalId = Number(req.params.proposalId);
  if (!validRequestId(requestId) || !Number.isInteger(proposalId) || proposalId <= 0) {
    return res.status(404).json({ error: 'Proposal not found.' });
  }
  try {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const referral = await loadReferral(db, requestId);
    if (!referral) return res.status(404).json({ error: 'Referral not found.' });
    if (isAdmin(req) || String(referral.consultant_assigned_id) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Only the assigned consultant withdraws a proposal.' });
    }
    const existing = await loadProposalWithItems(db, proposalId, requestId);
    if (!existing) return res.status(404).json({ error: 'Proposal not found.' });
    if (existing.status !== 'sent') {
      return res.status(409).json({ error: 'Only a sent proposal can be withdrawn.' });
    }

    const withdrawn = await withTransaction(db, async (client) => {
      const { rows: [updated] } = await client.query(
        `UPDATE consulting_engagement_proposals
            SET status = 'withdrawn', decided_by = $1, decided_at = NOW(), updated_at = NOW()
          WHERE id = $2 AND status = 'sent'
          RETURNING *`,
        [req.user.id, proposalId],
      );
      if (!updated) return null;
      await client.query(
        `UPDATE consulting_requests
            SET consultant_assignment_status = 'discovery_scheduled', updated_at = NOW()
          WHERE id = $1 AND consultant_assignment_status = 'proposal_sent'
            AND NOT EXISTS (
              SELECT 1 FROM consulting_engagement_proposals
               WHERE request_id = $1 AND status = 'sent'
            )`,
        [requestId],
      );
      return updated;
    }, 'withdraw_consulting_proposal');
    if (!withdrawn) return res.status(409).json({ error: 'Proposal is no longer open.' });

    const full = await loadProposalWithItems(db, proposalId, requestId);
    await notifyProposalParty({
      userId: referral.user_id,
      type: 'consulting_proposal_withdrawn',
      data: { request_id: requestId, proposal_id: proposalId, version: full.version },
      actionUrl: clientActionUrl(),
      idempotencyKey: `consulting-proposal-withdrawn:${proposalId}`,
    });
    await emailProposalClient(
      referral,
      'Your engagement proposal was withdrawn',
      `Your consultant withdrew engagement proposal version ${full.version}. They may send a revised version, or reach out with next steps.`,
      [{ label: 'Proposal', value: full.title }],
    );
    return res.json({ proposal: full });
  } catch (err) {
    logger.error('withdrawProposal error', { err });
    return res.status(500).json({ error: 'Failed to withdraw proposal.' });
  }
};

exports.DELIVERABLE_TYPES = DELIVERABLE_TYPES;
