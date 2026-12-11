'use strict';

/**
 * GET /api/me/applications — one inbox of sector access applications and
 * team invitations for the signed-in account.
 *
 * Aggregates progressive-access requests, access grants, team invitations
 * (business_members pending), unfinished signup intents, partner
 * provisioning requests, credit participants and franchise applications.
 * Each source's raw status is mapped to one canonical status:
 *   draft | submitted | in_review | needs_information | approved |
 *   declined | withdrawn | invited
 *
 * badgeCount counts real asks only (D-1935): needs_information and invited.
 * Drafts stay in the action group but never count toward the badge.
 * A failing source is skipped and reported in failedSources (partial: true).
 *
 * Pending sector invites (status 'sent') are deliberately excluded: they are
 * claimed on /access when the email is verified.
 */

const pool = require('../../db');
const logger = require('../../utils/logger');
const signupIntent = require('./signupIntent');
const { PUBLIC_REASON_CODES } = require('./policyRegistry');

// G1-D10: grant status_reason_code values the applicant may see. The
// request-decision codes (PUBLIC_REASON_CODES) plus the grant-specific
// G-33 codes already translated under progressiveAccess.grantReasons.
// Anything else (e.g. 'investor_invite', 'policy_violation') is an
// internal code and stays null: a raw internal reason is never shown.
const PUBLIC_GRANT_REASON_CODES = new Set([
  ...PUBLIC_REASON_CODES,
  'account_deleted',
  'territory_assigned',
  'territory_assignment_ended',
]);

function publicGrantReasonCode(code) {
  return typeof code === 'string' && PUBLIC_GRANT_REASON_CODES.has(code) ? code : null;
}

const CANONICAL = Object.freeze([
  'draft', 'submitted', 'in_review', 'needs_information', 'approved', 'declined', 'withdrawn', 'invited',
]);

const CAPABILITY_SECTOR = Object.freeze({
  'helper.offer_services': 'helper',
  'business.own': 'business_owner',
  'restaurant.own': 'restaurant_owner',
  'consultant.accept_paying_clients': 'consultant',
  'tool_owner.list_equipment': 'tool_rental',
  'logistics.ship': 'logistics',
  'investor.reporting': 'investor',
  'franchise.operate': 'franchise',
});

// Where an approved capability is used day to day (mirrors the client's
// USE_NOW_ROUTES on Settings Access).
const USE_NOW_ROUTES = Object.freeze({
  'helper.offer_services': '/jobs',
  'business.own': '/business-hub',
  'restaurant.own': '/business-hub',
  'tool_owner.list_equipment': '/tool-rentals',
  'consultant.accept_paying_clients': '/consulting/contractor-dashboard',
  'logistics.ship': '/logistics',
  'investor.reporting': '/investments',
  'franchise.operate': '/franchise/territory',
});

const FRANCHISE_IN_PROGRESS = new Set(['inquiry', 'screening', 'application_review', 'diligence', 'agreement_pending']);

function mapAccessRequest(raw) {
  return CANONICAL.includes(raw) ? raw : null;
}

function mapFranchise(raw) {
  if (FRANCHISE_IN_PROGRESS.has(raw)) return 'in_review';
  if (raw === 'approved' || raw === 'launched') return 'approved';
  if (raw === 'rejected') return 'declined';
  if (raw === 'archived') return 'withdrawn';
  return null;
}

function mapCredit(raw) {
  if (raw === 'pending') return 'submitted';
  if (raw === 'active') return 'approved';
  // Suspended is closed for the inbox; the row keeps sourceStatus so the
  // detail view can say "Suspended".
  if (raw === 'suspended') return 'withdrawn';
  if (raw === 'revoked') return 'declined';
  return null;
}

function mapPartner(raw) {
  if (raw === 'pending') return 'submitted';
  if (raw === 'approved') return 'approved';
  if (raw === 'declined') return 'declined';
  return null;
}

function mapGrant(raw) {
  if (raw === 'active') return 'approved';
  if (raw === 'revoked') return 'declined';
  if (raw === 'suspended' || raw === 'expired') return 'withdrawn';
  return null;
}

function groupFor(status) {
  if (status === 'draft' || status === 'needs_information' || status === 'invited') return 'action';
  if (status === 'submitted' || status === 'in_review') return 'in_review';
  if (status === 'approved') return 'approved';
  return 'closed';
}

function needsAction(status) {
  return groupFor(status) === 'action';
}

// D-1935: the menu badge counts real asks only. A draft is not an update:
// drafts are opened by the system at signup and by the legacy backfill, so
// counting them presents an unfinished form the user never asked for as
// something needing attention. needs_information (a reviewer asked) and
// invited (a team invitation is waiting) are the only statuses where
// someone is actually waiting on this user. Drafts stay in the inbox under
// the action group; they just stop presenting as an alert.
function badgeCountFor(items) {
  return (items || []).filter(
    (item) => item && item.needsAction && (item.status === 'needs_information' || item.status === 'invited'),
  ).length;
}

function iso(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function timelineFor({ createdAt, submittedAt, status, decidedAt, needsAt }) {
  const steps = [
    { key: 'start', at: iso(createdAt) },
    { key: 'submit', at: iso(submittedAt) },
    { key: 'review', at: null },
  ];
  if (status === 'needs_information') steps.push({ key: 'needs', at: iso(needsAt) });
  else steps.push({ key: 'decision', at: iso(decidedAt) });
  const currentKey = status === 'draft' ? 'start'
    : status === 'submitted' ? 'submit'
      : status === 'in_review' ? 'review'
        : status === 'needs_information' ? 'needs'
          : 'decision';
  return steps.map((s) => ({ ...s, current: s.key === currentKey }));
}

async function safeSource(label, fn, failed) {
  try {
    return await fn();
  } catch (err) {
    failed.push(label);
    logger.warn?.('myApplications: source failed', { source: label, error: err.message });
    return [];
  }
}

async function loadAccessRequests(userId) {
  const { rows } = await pool.query(
    `SELECT ar.id, ar.capability, ar.status, ar.public_reason_code, ar.information_request,
            ar.submitted_at, ar.decided_at, ar.created_at, ar.updated_at, ar.reapply_after,
            ar.subject_type, launch.status AS business_launch_status,
            (SELECT ir.due_at FROM access_information_requests ir
              WHERE ir.request_id = ar.id AND ir.status = 'open'
              ORDER BY ir.round DESC LIMIT 1) AS response_due_at,
            (SELECT ir.question FROM access_information_requests ir
              WHERE ir.request_id = ar.id AND ir.status = 'open'
              ORDER BY ir.round DESC LIMIT 1) AS reviewer_question,
            (SELECT ir.template_key FROM access_information_requests ir
              WHERE ir.request_id = ar.id AND ir.status = 'open'
              ORDER BY ir.round DESC LIMIT 1) AS reviewer_question_template_key
       FROM access_requests ar
       LEFT JOIN LATERAL (
         SELECT cr.status FROM consulting_requests cr
          WHERE cr.access_request_id = ar.id AND cr.user_id = ar.applicant_id AND cr.status <> 'archived'
          ORDER BY cr.created_at DESC, cr.id DESC LIMIT 1
       ) launch ON TRUE
      WHERE ar.applicant_id = $1
      ORDER BY ar.updated_at DESC NULLS LAST, ar.id DESC
      LIMIT 100`,
    [userId],
  );
  return rows;
}

async function loadGrants(userId) {
  const { rows } = await pool.query(
    `SELECT id, capability, status, source_request_id, granted_at, status_reason_code
       FROM access_grants
      WHERE user_id = $1
      ORDER BY granted_at DESC
      LIMIT 100`,
    [userId],
  );
  return rows;
}

async function loadInvitations(userId, email) {
  const { rows } = await pool.query(
    `SELECT bm.id, bm.role, bm.status, bm.invited_at, bm.expires_at,
            b.id AS business_id, b.business_name
       FROM business_members bm
       JOIN businesses b ON b.id = bm.business_id
      WHERE (bm.member_id = $1 OR LOWER(bm.invite_email) = LOWER($2))
        AND bm.status = 'pending'
        AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
      ORDER BY bm.invited_at DESC
      LIMIT 50`,
    [userId, email || ''],
  );
  return rows;
}

async function loadProvisioning(userId) {
  const { rows } = await pool.query(
    `SELECT id, kind, status, created_at, updated_at
       FROM signup_provisioning_requests
      WHERE user_id = $1 AND kind = 'partner_application'
      ORDER BY created_at DESC
      LIMIT 20`,
    [userId],
  );
  return rows;
}

async function loadCredit(userId) {
  const { rows } = await pool.query(
    `SELECT id, status, created_at, updated_at
       FROM credit_participants
      WHERE user_id = $1 OR business_id IN (SELECT id FROM businesses WHERE user_id = $1)
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 20`,
    [userId],
  );
  return rows;
}

async function loadFranchise(userId) {
  const { rows } = await pool.query(
    `SELECT id, status, submitted_at, created_at, updated_at, desired_brand_name
       FROM franchise_applications
      WHERE applicant_user_id = $1 OR owner_user_id = $1
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 20`,
    [userId],
  );
  return rows;
}

function requestHref(id) {
  return `/settings/access?request=${encodeURIComponent(String(id))}`;
}

function buildItems({ requests, grants, invitations, provisioning, credit, franchise, resumes }) {
  const items = [];
  const requestCapabilities = new Set();
  // D-1934: a grant is the live fact for a capability, so it is only hidden
  // behind a request that is itself live: submitted, in review, waiting on
  // information, or already approved (which renders as approved anyway). A
  // draft is unsubmitted intent, and withdrawn/declined are terminal, so
  // neither hides the grant row: without this, a grant that superseded a
  // draft kept rendering as the draft application instead of approved.
  const liveRequestCapabilities = new Set();
  const LIVE_REQUEST_STATUSES = new Set(['submitted', 'in_review', 'needs_information', 'approved']);

  for (const r of requests) {
    const status = mapAccessRequest(r.status);
    if (!status) continue;
    requestCapabilities.add(r.capability);
    if (LIVE_REQUEST_STATUSES.has(status)) liveRequestCapabilities.add(r.capability);
    const sector = CAPABILITY_SECTOR[r.capability] || null;
    const reapplyAfter = iso(r.reapply_after);
    const canReapply = status === 'declined' || status === 'withdrawn'
      ? (!reapplyAfter || new Date(reapplyAfter).getTime() <= Date.now())
      : false;
    items.push({
      id: `req_${r.id}`,
      source: 'access_request',
      sourceId: String(r.id),
      capability: r.capability,
      sector,
      titleKey: sector ? `access.areas.${sector}.title` : `progressiveAccess.capabilities.${r.capability}`,
      status,
      sourceStatus: r.status,
      group: groupFor(status),
      needsAction: needsAction(status),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
      submittedAt: iso(r.submitted_at),
      decidedAt: iso(r.decided_at),
      reapplyAfter,
      canReapply,
      // G17-A3 defensive read: a needs_information case has no decision
      // reason, whatever a pre-fix row stored.
      publicReasonCode: r.status === 'needs_information' ? null : (r.public_reason_code || null),
      reviewerPrompt: r.reviewer_question || r.information_request || null,
      // G17-A4: the template key lets the client render the question in
      // the applicant's language; reviewerPrompt stays the fallback.
      reviewerPromptTemplateKey: r.reviewer_question_template_key || null,
      responseDueAt: iso(r.response_due_at),
      href: requestHref(r.id),
      openHref: status === 'approved' ? (USE_NOW_ROUTES[r.capability] || null) : null,
      // A linked Business Launch intake keeps its independent status, and a
      // new-business owner without one can still start it from the row.
      businessLaunch: r.business_launch_status ? { status: r.business_launch_status } : null,
      subjectType: r.subject_type || null,
      timeline: timelineFor({
        createdAt: r.created_at,
        submittedAt: r.submitted_at,
        status,
        decidedAt: r.decided_at,
        needsAt: r.updated_at,
      }),
    });
  }

  for (const g of grants) {
    if (liveRequestCapabilities.has(g.capability)) continue;
    const status = mapGrant(g.status);
    if (!status) continue;
    requestCapabilities.add(g.capability);
    const sector = CAPABILITY_SECTOR[g.capability] || null;
    items.push({
      id: `grant_${g.id}`,
      source: 'access_grant',
      sourceId: String(g.id),
      capability: g.capability,
      sector,
      titleKey: sector ? `access.areas.${sector}.title` : `progressiveAccess.capabilities.${g.capability}`,
      status,
      sourceStatus: g.status,
      group: groupFor(status),
      needsAction: false,
      createdAt: iso(g.granted_at),
      updatedAt: iso(g.granted_at),
      submittedAt: null,
      decidedAt: iso(g.granted_at),
      reapplyAfter: null,
      canReapply: false,
      // G1-D10: surface the public revocation reason instead of nulling
      // it; non-public codes are filtered to null by publicGrantReasonCode.
      publicReasonCode: publicGrantReasonCode(g.status_reason_code),
      reviewerPrompt: null,
      responseDueAt: null,
      href: '/settings/access',
      openHref: status === 'approved' ? (USE_NOW_ROUTES[g.capability] || null) : null,
      timeline: [],
    });
  }

  for (const inv of invitations) {
    items.push({
      id: `inv_${inv.id}`,
      source: 'team_invitation',
      sourceId: String(inv.id),
      capability: null,
      sector: 'restaurant_team',
      titleKey: null,
      title: inv.business_name || null,
      status: 'invited',
      sourceStatus: inv.status,
      group: 'action',
      needsAction: true,
      role: inv.role || null,
      createdAt: iso(inv.invited_at),
      updatedAt: iso(inv.invited_at),
      submittedAt: null,
      decidedAt: null,
      reapplyAfter: null,
      canReapply: false,
      publicReasonCode: null,
      reviewerPrompt: null,
      responseDueAt: null,
      href: '/settings/access',
      openHref: null,
      timeline: [],
    });
  }

  const resumeRequestIds = new Set(requests.map((r) => String(r.id)));
  for (const resume of resumes) {
    if (resume.requestId && resumeRequestIds.has(String(resume.requestId))) continue;
    if (resume.capability && requestCapabilities.has(resume.capability)) continue;
    const sector = resume.capability ? (CAPABILITY_SECTOR[resume.capability] || null) : null;
    items.push({
      id: `resume_${resume.intent}`,
      source: 'signup_resume',
      sourceId: resume.intent,
      capability: resume.capability || null,
      sector,
      titleKey: sector ? `access.areas.${sector}.title` : null,
      status: 'draft',
      sourceStatus: 'draft',
      group: 'action',
      needsAction: true,
      createdAt: iso(resume.createdAt),
      updatedAt: iso(resume.createdAt),
      submittedAt: null,
      decidedAt: null,
      reapplyAfter: null,
      canReapply: false,
      publicReasonCode: null,
      reviewerPrompt: null,
      responseDueAt: null,
      href: resume.capability
        ? `/settings/access?apply=${encodeURIComponent(resume.capability)}`
        : (resume.statusPath || '/settings/access'),
      openHref: null,
      timeline: timelineFor({ createdAt: resume.createdAt, status: 'draft' }),
    });
  }

  for (const p of provisioning) {
    const status = mapPartner(p.status);
    if (!status) continue;
    items.push({
      id: `prov_${p.id}`,
      source: 'provisioning_request',
      sourceId: String(p.id),
      capability: null,
      sector: 'partner_affiliate',
      titleKey: 'access.areas.partner_affiliate.title',
      status,
      sourceStatus: p.status,
      group: groupFor(status),
      needsAction: needsAction(status),
      createdAt: iso(p.created_at),
      updatedAt: iso(p.updated_at),
      submittedAt: iso(p.created_at),
      decidedAt: status === 'approved' || status === 'declined' ? iso(p.updated_at) : null,
      reapplyAfter: null,
      canReapply: false,
      publicReasonCode: null,
      reviewerPrompt: null,
      responseDueAt: null,
      href: '/settings/access',
      openHref: status === 'approved' ? '/affiliate' : null,
      timeline: [],
    });
  }

  for (const c of credit) {
    const status = mapCredit(c.status);
    if (!status) continue;
    items.push({
      id: `credit_${c.id}`,
      source: 'credit_participant',
      sourceId: String(c.id),
      capability: null,
      sector: 'oxsteed_credit',
      titleKey: 'access.areas.oxsteed_credit.title',
      status,
      sourceStatus: c.status,
      group: groupFor(status),
      needsAction: needsAction(status),
      createdAt: iso(c.created_at),
      updatedAt: iso(c.updated_at),
      submittedAt: iso(c.created_at),
      decidedAt: status === 'approved' ? iso(c.updated_at) : null,
      reapplyAfter: null,
      canReapply: false,
      publicReasonCode: null,
      reviewerPrompt: null,
      responseDueAt: null,
      href: '/credit/apply',
      openHref: status === 'approved' ? '/oxsteed-credit' : null,
      timeline: [],
    });
  }

  for (const f of franchise) {
    const status = mapFranchise(f.status);
    if (!status) continue;
    items.push({
      id: `franchise_${f.id}`,
      source: 'franchise_application',
      sourceId: String(f.id),
      capability: 'franchise.operate',
      sector: 'franchise',
      titleKey: 'access.areas.franchise.title',
      title: f.desired_brand_name || null,
      status,
      sourceStatus: f.status,
      group: groupFor(status),
      needsAction: needsAction(status),
      createdAt: iso(f.created_at),
      updatedAt: iso(f.updated_at),
      submittedAt: iso(f.submitted_at),
      decidedAt: ['approved', 'declined', 'withdrawn'].includes(status) ? iso(f.updated_at) : null,
      reapplyAfter: null,
      canReapply: false,
      publicReasonCode: null,
      reviewerPrompt: null,
      responseDueAt: null,
      href: status === 'approved' ? '/franchise/territory' : '/franchise/status',
      openHref: status === 'approved' ? '/franchise/territory' : null,
      timeline: timelineFor({
        createdAt: f.created_at,
        submittedAt: f.submitted_at,
        status,
        decidedAt: f.updated_at,
      }),
    });
  }

  return items;
}

const FILTERS = new Set(['all', 'action', 'in_review', 'approved', 'closed']);

async function listMyApplications(user, { filter = 'all' } = {}) {
  const userId = user.id;
  const failedSources = [];
  const [requests, grants, invitations, provisioning, credit, franchise, resumes] = await Promise.all([
    safeSource('access_requests', () => loadAccessRequests(userId), failedSources),
    safeSource('access_grants', () => loadGrants(userId), failedSources),
    safeSource('team_invitations', () => loadInvitations(userId, user.email), failedSources),
    safeSource('provisioning_requests', () => loadProvisioning(userId), failedSources),
    safeSource('credit_participants', () => loadCredit(userId), failedSources),
    safeSource('franchise_applications', () => loadFranchise(userId), failedSources),
    safeSource('signup_resumes', () => signupIntent.pendingIntents(userId), failedSources),
  ]);

  const all = buildItems({ requests, grants, invitations, provisioning, credit, franchise, resumes });
  const counts = { all: all.length, action: 0, in_review: 0, approved: 0, closed: 0 };
  for (const item of all) counts[item.group] += 1;
  const badgeCount = badgeCountFor(all);
  const normalizedFilter = FILTERS.has(filter) ? filter : 'all';
  const items = normalizedFilter === 'all' ? all : all.filter((item) => item.group === normalizedFilter);

  return {
    items,
    counts,
    badgeCount,
    partial: failedSources.length > 0,
    failedSources,
  };
}

module.exports = {
  listMyApplications,
  buildItems,
  publicGrantReasonCode,
  badgeCountFor,
  CANONICAL,
  mapAccessRequest,
  mapFranchise,
  mapCredit,
  mapPartner,
  mapGrant,
  groupFor,
};
