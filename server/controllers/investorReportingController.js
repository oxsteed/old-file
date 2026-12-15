'use strict';

/**
 * investorReportingController.js — Slice 5f, "View entity reporting"
 * (roadmap items 726-730).
 *
 * The investor reporting dashboard's entity surfaces. All routes are
 * read-only (Group 14 is READ-ONLY, D-408): nothing here moves money.
 *
 * Scope follows the audience model (G-45, D-750): a holder with an
 * investor.reporting grant sees exactly the entities on their latest
 * active audience row, and an audience with no entities sees nothing —
 * never the platform. Admins and legacy investor roles reach these
 * routes without an audience (routes/investor.js allowInvestor) and see
 * the platform-wide picture, labeled as such. A holder with no audience
 * row at all reaches nothing: requireInvestorCapability refuses the
 * request before it gets here, and reportingScope below fails closed a
 * second time (position scope, empty) for any non-admin caller without
 * an audience.
 *
 * G14-B4 (D-851): queries fail LOUD, never open. Missing tables are
 * the only empty case, guarded explicitly by tableExists — a query
 * that fails for any other reason (a missing column, a dead ledger)
 * throws, and the handler answers 500, so the dashboard's per-section
 * error state renders instead of an empty list a bookkeeper would read
 * as "no entities in your audience". The old "fail open" header was
 * the bug: it made "the ledger is unreadable" indistinguishable from
 * "nothing to report".
 *
 * Routes (all under /api/investor/reporting):
 *   GET /entities                       — 726 entity summary
 *   GET /datasets                       — 727 authorized KPI dataset
 *   GET /documents                      — 728 reporting document library
 *   GET /entities/:entityId/contact     — 730 entity reporting contact
 */

const pool = require('../db');
const logger = require('../utils/logger');

const safeInt = (v) => parseInt(v ?? 0, 10) || 0;

// G14-B4 (D-851): a failed query throws. Only a table that does not
// exist at all is an empty list, and that is decided explicitly by
// tableExists before the query runs — never by swallowing the error
// here. A swallowed failure used to render as "no entities", "no
// documents", indistinguishable from a genuinely empty audience.
const safeQuery = async (sql, params = []) => {
  try {
    const { rows } = await pool.query(sql, params);
    return rows;
  } catch (e) {
    logger.warn('[investor-reporting] query failed', { msg: e.message });
    throw e;
  }
};

const tableExists = async (name) => {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1 LIMIT 1`,
    [name],
  );
  return rows.length > 0;
};

function reportingScope(req) {
  const audience = req.investorAudience;
  if (audience) {
    const entityIds = (Array.isArray(audience.entity_ids) ? audience.entity_ids : [])
      .map(Number)
      .filter((n) => Number.isFinite(n));
    return { type: 'position', entityIds };
  }
  // Platform-wide is an admin/legacy view only. A granted holder whose
  // audience row is missing or expired must see nothing, never the
  // platform: the middleware's activation hold normally refuses such a
  // caller before it gets here, and this is the second lock on the door.
  // (investorController.js's reportingScope trusts the middleware alone;
  // this controller does not.)
  if (['admin', 'super_admin'].includes(req.user?.role)) return { type: 'platform_wide' };
  return { type: 'position', entityIds: [] };
}

function audienceView(req) {
  const audience = req.investorAudience;
  if (!audience) return null;
  return {
    key: audience.audience_key || null,
    datasets: Array.isArray(audience.datasets) ? audience.datasets : [],
    expiresAt: audience.expires_at || null,
  };
}

// Live opportunities are the post-approval states a reporting viewer can
// reason about; drafts and withdrawn/cancelled raises are not reporting.
const LIVE_OPPORTUNITY_STATUSES = ['published', 'paused', 'closing', 'closed'];
const DEAD_OPPORTUNITY_STATUSES = ['cancelled', 'withdrawn'];

// ── GET /api/investor/reporting/datasets — 727 authorized KPI dataset ──
// The five canonical datasets (reviewService.INVESTOR_DATASETS), each with
// whether this viewer's audience grants it and the API route that serves
// it. This makes the authorization explicit: the dashboard today hides
// withheld sections silently (datasetAllowed), so a holder cannot tell a
// withheld dataset from a broken one. G14-B10 (D-854): `exports` was
// grantable with no serving route under /investor (apiRoute null), so the
// dashboard showed it "granted" with a "no route" line. It is dropped
// from the grantable list until a real export route exists; the `export`
// documents a holder already has are served by the getDocuments library
// (728), a different thing.
const DATASETS = Object.freeze([
  { id: 'overview', apiRoute: '/investor/kpis' },
  { id: 'revenue', apiRoute: '/investor/revenue-chart' },
  { id: 'franchise', apiRoute: '/investor/franchise' },
  { id: 'supply_demand', apiRoute: '/investor/supply-demand' },
  { id: 'evidence', apiRoute: '/investor/evidence/:metric' },
]);

exports.getDatasets = async (req, res) => {
  try {
    const scope = reportingScope(req);
    const audience = audienceView(req);
    const granted = new Set(audience ? audience.datasets : []);
    const all = scope.type === 'platform_wide' || granted.has('all');
    res.json({
      datasets: DATASETS.map((d) => ({
        id: d.id,
        granted: all || granted.has(d.id),
        apiRoute: d.apiRoute,
      })),
      scope,
      audience,
    });
  } catch (err) {
    logger.error('[investor-reporting] getDatasets error', { err: err.message });
    res.status(500).json({ error: 'Failed to load authorized datasets' });
  }
};
// One card per entity in the viewer's scope: the business identity, how
// many raises it has (live vs total), and the viewer's own live stakes in
// it (active positions, reserved/completed commitments, live participation
// applications) — the same UNION resolveInvestorScope uses (G-45).
exports.getEntities = async (req, res) => {
  try {
    const scope = reportingScope(req);
    const audience = audienceView(req);
    // G14-B13 (D-858): the admin list paginates like the snapshots list
    // — limit/offset + total, instead of a silent LIMIT 50.
    const limit = Math.min(Math.max(Number(req.query?.limit) || 50, 1), 100);
    const offset = Math.max(Number(req.query?.offset) || 0, 0);
    if (scope.type === 'position' && !scope.entityIds.length) {
      return res.json({ entities: [], total: 0, limit, offset, scope, audience });
    }
    const [hasBusinesses, hasOpportunities, hasPositions, hasCommitments, hasApplications] = await Promise.all([
      tableExists('businesses'),
      tableExists('investment_opportunities'),
      tableExists('investment_positions'),
      tableExists('investment_commitments'),
      tableExists('investment_participation_applications'),
    ]);
    if (!hasBusinesses) return res.json({ entities: [], total: 0, limit, offset, scope, audience });

    const where = scope.type === 'position' ? 'WHERE b.id = ANY($1::bigint[])' : '';
    const whereParams = scope.type === 'position' ? [scope.entityIds] : [];
    const userParam = scope.type === 'position' ? whereParams.length + 1 : 1;
    const userParams = [...whereParams, req.user.id];

    // Platform-wide lists only businesses with at least one raise that is
    // not dead; a position holder's list is exactly their audience, even
    // when an entity currently has no live raise.
    const having = scope.type === 'platform_wide' && hasOpportunities
      ? `HAVING COUNT(DISTINCT o.id) FILTER (WHERE o.status NOT IN (${DEAD_OPPORTUNITY_STATUSES.map((_, i) => `$${userParams.length + 1 + i}`).join(', ')})) > 0`
      : '';
    const havingParams = scope.type === 'platform_wide' && hasOpportunities
      ? DEAD_OPPORTUNITY_STATUSES : [];

    const baseQuery = `
      SELECT
        b.id AS entity_id,
        b.business_name,
        b.business_type,
        b.is_active,
        ${hasOpportunities ? `
        COUNT(DISTINCT o.id) AS total_opportunities,
        COUNT(DISTINCT o.id) FILTER (WHERE o.status = ANY($${userParams.length + 1 + havingParams.length}::varchar[])) AS live_opportunities,` : `
        0 AS total_opportunities,
        0 AS live_opportunities,`}
        ${hasPositions ? `
        COUNT(DISTINCT p.id) FILTER (WHERE p.status = 'active') AS positions,` : `
        0 AS positions,`}
        ${hasCommitments ? `
        COUNT(DISTINCT c.id) FILTER (WHERE c.status IN ('reserved', 'completed')) AS commitments,` : `
        0 AS commitments,`}
        ${hasApplications ? `
        COUNT(DISTINCT a.id) FILTER (WHERE a.status IN ('submitted', 'under_review', 'approved')) AS applications` : `
        0 AS applications`}
      FROM businesses b
      ${hasOpportunities ? 'LEFT JOIN investment_opportunities o ON o.business_id = b.id' : ''}
      ${hasPositions ? `LEFT JOIN investment_positions p ON p.opportunity_id IN (SELECT id FROM investment_opportunities WHERE business_id = b.id) AND p.user_id = $${userParam}::uuid` : ''}
      ${hasCommitments ? `LEFT JOIN investment_commitments c ON c.opportunity_id IN (SELECT id FROM investment_opportunities WHERE business_id = b.id) AND c.user_id = $${userParam}::uuid` : ''}
      ${hasApplications ? `LEFT JOIN investment_participation_applications a ON a.opportunity_id IN (SELECT id FROM investment_opportunities WHERE business_id = b.id) AND a.user_id = $${userParam}::uuid` : ''}
      ${where}
      GROUP BY b.id, b.business_name, b.business_type, b.is_active
      ${having}
    `;
    const baseParams = [...userParams, ...havingParams, LIVE_OPPORTUNITY_STATUSES];
    const rows = await safeQuery(
      `${baseQuery} ORDER BY b.business_name ASC LIMIT $${baseParams.length + 1} OFFSET $${baseParams.length + 2}`,
      [...baseParams, limit, offset],
    );
    const [{ total }] = await safeQuery(
      `SELECT COUNT(*)::int AS total FROM (${baseQuery}) AS grouped`,
      baseParams,
    );

    res.json({
      total: safeInt(total),
      limit,
      offset,
      entities: rows.map((row) => ({
        entityId: Number(row.entity_id),
        businessName: row.business_name,
        businessType: row.business_type || null,
        isActive: row.is_active !== false,
        opportunities: {
          total: safeInt(row.total_opportunities),
          live: safeInt(row.live_opportunities),
        },
        stakes: {
          positions: safeInt(row.positions),
          commitments: safeInt(row.commitments),
          applications: safeInt(row.applications),
        },
      })),
      scope,
      audience,
    });
  } catch (err) {
    logger.error('[investor-reporting] getEntities error', { err: err.message });
    res.status(500).json({ error: 'Failed to load entity summary' });
  }
};

// ── GET /api/investor/reporting/documents — 728 document library ─────
// One list of the reporting documents the viewer can open, most recent
// first. Three kinds, all viewer-scoped by construction:
//   evidence_share — the viewer's active audit evidence shares
//     (auditor = viewer, unrevoked, unexpired; 716-720), with the audit
//     title and expiry; the link opens the audit requests list.
//   export — the viewer's own statement export jobs (711-715), with
//     product/format/state; the link opens that product's archive page.
//   opportunity_document — G14-B3: per-opportunity reporting documents
//     (investment_documents), scoped to the viewer's audience entities
//     AND to the document's own visibility, exactly as the opportunity
//     detail page gates them (investApi.documentAccess): admins and
//     entity representatives see all; everyone else sees documents of
//     public-status opportunities only (public, or applicants with a
//     live application, or committed with a commitment or position).
//     The link opens the opportunity detail.
// No audience filter is needed for the first two kinds: a share names
// its auditor and a job names its requester, so another user's
// documents can never appear — including for admins, who see only
// their own. Nothing here invents a document: every entry links to a
// surface that already exists.
// G14-B9: paginated (limit/offset + total). Each kind is fetched with
// limit+offset rows, merged, sorted, and sliced to the page window —
// any item on the page is within the first offset+limit rows of its
// kind — and total is the sum of the three per-kind counts.
const EXPORT_ARCHIVE_URL = Object.freeze({
  oxsteed: '/oxsteed-credit/statements/archive',
  restaurant: '/restaurant-credit/statements/archive',
  restaurant_settlement: '/restaurant-settlement/statements',
  helper_earnings: '/helper-earnings/statements',
  business: '/business/statements',
});

exports.getDocuments = async (req, res) => {
  try {
    const userId = req.user.id;
    const scope = reportingScope(req);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const fetchLimit = offset + limit;
    const isAdmin = ['admin', 'super_admin'].includes(req.user?.role);
    const [hasShares, hasRequests, hasExports, hasOppDocs, hasOpportunities, hasBusinesses] = await Promise.all([
      tableExists('audit_request_shares'),
      tableExists('audit_requests'),
      tableExists('statement_export_jobs'),
      tableExists('investment_documents'),
      tableExists('investment_opportunities'),
      tableExists('businesses'),
    ]);
    const documents = [];
    let total = 0;
    if (hasShares && hasRequests) {
      const sharesWhere = `FROM audit_request_shares s
         JOIN audit_requests r ON r.id = s.audit_request_id
         WHERE s.auditor_user_id = $1::uuid
           AND s.revoked_at IS NULL
           AND s.expires_at > NOW()`;
      const shareCountRows = await safeQuery(`SELECT COUNT(*)::int AS n ${sharesWhere}`, [userId]);
      total += shareCountRows[0]?.n || 0;
      const shares = await safeQuery(`
        SELECT s.id, s.audit_request_id, s.expires_at, s.created_at,
               r.title AS audit_title, r.status AS audit_status
          ${sharesWhere}
         ORDER BY s.created_at DESC
         LIMIT $2`, [userId, fetchLimit]);
      for (const row of shares) {
        documents.push({
          kind: 'evidence_share',
          id: row.id,
          title: row.audit_title,
          auditRequestId: row.audit_request_id,
          auditStatus: row.audit_status,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          url: '/statements/audit-requests',
        });
      }
    }
    if (hasExports) {
      const jobsWhere = `FROM statement_export_jobs j
         LEFT JOIN statement_export_cancellations c ON c.job_id = j.id
         WHERE j.requested_by = $1::uuid`;
      const jobCountRows = await safeQuery(`SELECT COUNT(*)::int AS n ${jobsWhere}`, [userId]);
      total += jobCountRows[0]?.n || 0;
      const jobs = await safeQuery(`
        SELECT j.id, j.product, j.format, j.state, j.created_at, j.completed_at, j.updated_at,
               EXISTS (SELECT 1 FROM statement_export_cancellations c WHERE c.job_id = j.id) AS cancel_requested,
               c.created_at AS cancel_requested_at
          ${jobsWhere}
         ORDER BY j.created_at DESC
         LIMIT $2`, [userId, fetchLimit]);
      for (const row of jobs) {
        documents.push({
          kind: 'export',
          id: row.id,
          product: row.product,
          format: String(row.format || '').toUpperCase(),
          state: row.state,
          createdAt: row.created_at,
          completedAt: row.completed_at,
          // 738 (D-781): cancellation status. A cancelled job's date is
          // the cancellation date (updated_at when the state flipped),
          // not its creation date; an in-flight job with a cancellation
          // request keeps its state while the request is pending, and
          // says so instead of looking merely slow.
          cancelRequested: row.cancel_requested === true,
          cancelRequestedAt: row.cancel_requested_at || null,
          cancelledAt: row.state === 'cancelled' ? row.updated_at : null,
          url: EXPORT_ARCHIVE_URL[row.product] || '/statements',
        });
      }
    }
    if (hasOppDocs && hasOpportunities && hasBusinesses) {
      // Placeholders: $1 is the viewer; $2 is the audience entity list
      // for position scope, or the admin flag for platform-wide (where
      // there is no audience list). The admin flag is $3 for position
      // scope and $2 for platform-wide, so every bound parameter is
      // referenced in the SQL — an unreferenced parameter makes
      // Postgres fail the query ("could not determine data type").
      const isPosition = scope.type === 'position';
      const scopeFilter = isPosition ? 'o.business_id = ANY($2::bigint[])' : 'TRUE';
      const adminParam = isPosition ? '$3' : '$2';
      const whereParams = isPosition ? [userId, scope.entityIds, isAdmin] : [userId, isAdmin];
      // The visibility rule mirrors investApi.documentAccess exactly
      // (INV-03): admin / entity representative see everything;
      // otherwise the opportunity must be in a public status
      // (published, paused, closing, closed, cancelled, unsuccessful)
      // and the document public, or applicants with a live
      // application, or committed with a live commitment or position.
      // A 'reviewers' document, and any document of an unpublished
      // opportunity, is visible only through the
      // admin/representative branches, never to a holder.
      const docsWhere = `FROM investment_documents d
         JOIN investment_opportunities o ON o.id = d.opportunity_id
         JOIN businesses b ON b.id = o.business_id
         WHERE ${scopeFilter}
           AND (
             ${adminParam}::boolean
             OR EXISTS (SELECT 1 FROM businesses WHERE id = o.business_id AND user_id = $1::uuid AND deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM business_members WHERE business_id = o.business_id AND member_id = $1::uuid AND status = 'active' AND role IN ('manager', 'representative'))
             OR (o.status IN ('published', 'paused', 'closing', 'closed', 'cancelled', 'unsuccessful') AND (
               d.visibility = 'public'
               OR (d.visibility = 'applicants' AND EXISTS (SELECT 1 FROM investment_participation_applications WHERE user_id = $1::uuid AND opportunity_id = d.opportunity_id AND status IN ('draft', 'submitted', 'under_review', 'needs_information', 'approved')))
               OR (d.visibility = 'committed' AND (
                 EXISTS (SELECT 1 FROM investment_commitments WHERE user_id = $1::uuid AND opportunity_id = d.opportunity_id AND status IN ('reserved', 'completed'))
                 OR EXISTS (SELECT 1 FROM investment_positions WHERE user_id = $1::uuid AND opportunity_id = d.opportunity_id AND status = 'active')
               ))
             ))
           )`;
      const docCountRows = await safeQuery(`SELECT COUNT(*)::int AS n ${docsWhere}`, whereParams);
      total += docCountRows[0]?.n || 0;
      const oppDocs = await safeQuery(`
        SELECT d.id, d.opportunity_id, d.title, d.visibility, d.confidential, d.created_at,
               o.business_id AS entity_id, b.business_name AS entity_name
          ${docsWhere}
         ORDER BY d.created_at DESC
         LIMIT $${whereParams.length + 1}`, [...whereParams, fetchLimit]);
      for (const row of oppDocs) {
        documents.push({
          kind: 'opportunity_document',
          id: row.id,
          title: row.title,
          opportunityId: row.opportunity_id,
          entityId: Number(row.entity_id),
          entityName: row.entity_name,
          visibility: row.visibility,
          confidential: row.confidential === true,
          createdAt: row.created_at,
          url: `/invest/opportunities/${row.opportunity_id}`,
        });
      }
    }
    documents.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({
      documents: documents.slice(offset, offset + limit),
      total,
      limit,
      offset,
      scope,
      audience: audienceView(req),
    });
  } catch (err) {
    logger.error('[investor-reporting] getDocuments error', { err: err.message });
    res.status(500).json({ error: 'Failed to load reporting documents' });
  }
};

// ── GET /api/investor/reporting/entities/:entityId/contact — 730 entity reporting contact ──
// Who to contact about an entity's reporting. Two contacts, each labeled
// by what they are for, and no email is ever exposed:
//   business_owner — the entity's business owner (businesses.user_id):
//     questions about the entity and its raises.
//   reporting_admin — the admin who granted the viewer's audience
//     (access_grants.granted_by on the holder's investor.reporting
//     grant): questions about the audience and datasets. Admin callers
//     get no reporting admin: they are the admin.
// Scope is the same as 726: a holder sees only entities on their audience
// (entity_ids); an admin sees any entity with a non-dead raise. Anything
// else is a 404 that does not say whether the entity exists. There is no
// message deep link: Messages has no ?to= route, so the card links to the
// inbox (/messages) and says so plainly instead of promising a thread
// with this person.
const displayNameOf = (user) => {
  if (!user) return null;
  const name = [user.first_name, user.last_name].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
  return name || null;
};

exports.getEntityContact = async (req, res) => {
  try {
    const entityId = Number(req.params.entityId);
    if (!Number.isFinite(entityId) || entityId <= 0) return res.status(404).json({ error: 'Entity not found' });
    const scope = reportingScope(req);
    const businesses = await safeQuery(
      `SELECT id, business_name, business_type, user_id FROM businesses WHERE id = $1`,
      [entityId],
    );
    const business = businesses[0];
    if (!business) return res.status(404).json({ error: 'Entity not found' });
    if (scope.type === 'position') {
      if (!scope.entityIds.includes(entityId)) return res.status(404).json({ error: 'Entity not found' });
    } else {
      const raises = await safeQuery(
        `SELECT 1 FROM investment_opportunities WHERE business_id = $1 AND status NOT IN ('cancelled', 'withdrawn') LIMIT 1`,
        [entityId],
      );
      if (!raises.length) return res.status(404).json({ error: 'Entity not found' });
    }
    const contacts = [];
    const owners = await safeQuery(`SELECT first_name, last_name FROM users WHERE id = $1`, [business.user_id]);
    contacts.push({ kind: 'business_owner', displayName: displayNameOf(owners[0]) });
    if (scope.type === 'position') {
      const grants = await safeQuery(
        `SELECT granted_by FROM access_grants WHERE user_id = $1 AND capability = 'investor.reporting' AND status = 'active' ORDER BY granted_at DESC LIMIT 1`,
        [req.user.id],
      );
      const grantedBy = grants[0] && grants[0].granted_by;
      if (grantedBy) {
        const admins = await safeQuery(`SELECT first_name, last_name FROM users WHERE id = $1`, [grantedBy]);
        contacts.push({ kind: 'reporting_admin', displayName: displayNameOf(admins[0]) });
      } else {
        // G14-B11 (D-856): a legacy/backfilled grant has no granting
        // admin on record. Say so explicitly instead of omitting the
        // contact — the holder cannot tell a missing admin from a slow
        // load. The client renders the no-admin line for a null name.
        contacts.push({ kind: 'reporting_admin', displayName: null });
      }
    }
    res.json({
      entity: { id: Number(business.id), businessName: business.business_name, businessType: business.business_type },
      contacts,
      scope,
      audience: audienceView(req),
    });
  } catch (err) {
    logger.error('[investor-reporting] getEntityContact error', { err: err.message });
    res.status(500).json({ error: 'Failed to load reporting contact' });
  }
};
