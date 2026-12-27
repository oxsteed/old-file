'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');

/**
 * Group 17 slice 9 (Manage policy, 891-895; D-1069..D-1073).
 *
 * The capability policy registry is code (policyRegistry.js): a version
 * change is a code change, so this module never edits policy. It manages
 * policy the way slice 8 manages grant changes: as records and reports.
 *
 *   891 Policy change preview: a proposed registry snapshot in, the blast
 *       radius out. Read-only; nothing is written.
 *   892 Reviewer eligibility audit: who can decide each capability, live
 *       from the admin permission grants loadReviewer uses, with decision
 *       counts from the immutable history. Gaps and stale deciders flagged.
 *   893 Approval criteria versioning: snapshots of the registry as it
 *       stands, recorded in access_policy_versions (append-only). Recording
 *       changes no request status; decide() already 409s policy_changed.
 *   894 Applicant copy review: the exact locale key paths the applicant
 *       UI reads for a capability, rendered in all five locales by the
 *       client, with per-locale missing-key reporting from the catalog.
 *   895 Policy rollback plan: a computed record of what a rollback would
 *       touch, saved in access_policy_rollback_plans. No endpoint executes
 *       a rollback: the rollback itself is a registry code change.
 *
 * Scope: every read is bound to the capabilities the reviewer may decide
 * (resolver.canReview on the live reviewer). A super_admin audits all
 * capabilities; an admin audits only their own reviewable set. A reviewer
 * with no review scope reads empty lists, never another reviewer's scope.
 */

const fs = require('fs');
const path = require('path');
const pool = require('../../db');
const registry = require('./policyRegistry');
const resolver = require('./resolver');
const access = require('./accessService');
const { loadReviewer } = require('./reviewService');

const { err } = access._internal;

const LOCALES = Object.freeze(['en', 'es', 'fr', 'ht', 'ar']);
const OPEN_REQUEST_STATUSES = Object.freeze(['submitted', 'in_review', 'needs_information']);
const RECEIPT_LABEL_KEYS = Object.freeze([
  'reference', 'decision', 'decidedAt', 'capability', 'kind', 'subject',
  'reason', 'policyVersion', 'grantId',
]);

function reviewableCapabilities(reviewer) {
  return registry.listCapabilities()
    .filter((c) => resolver.canReview(reviewer, { applicant_id: '__none__', capability: c.key }).allowed)
    .map((c) => c.key);
}

function capabilityOr404(key) {
  const cap = typeof key === 'string' ? registry.getCapability(key) : null;
  if (!cap) throw err(404, 'unknown_capability', 'Unknown capability.');
  return cap;
}

/** The caller's live scope; 403 when they may review nothing at all. */
async function scopedReviewer(user) {
  const reviewer = await loadReviewer(user);
  const caps = reviewableCapabilities(reviewer);
  if (!caps.length) throw err(403, 'decision_not_permitted', 'You cannot review access applications.');
  return { reviewer, caps: new Set(caps) };
}

function requireCapabilityInScope(scoped, key) {
  const cap = capabilityOr404(key);
  if (!scoped.caps.has(cap.key)) throw err(404, 'unknown_capability', 'Unknown capability.');
  return cap;
}

function displayName(u) {
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
  return name || (contactRead.encrypted ? String(u.id||'') || null : u.email || null);
}

// D-1069/D-1073: live counts of what a version touches, bucketed by the
// policy version stamped on the row. Rows stamped with no version (legacy
// grants, pre-version requests) are reported as `unversioned` so the
// reviewer sees them instead of silently dropping them from the blast
// radius.
async function versionCounts(capability) {
  const { rows: reqRows } = await pool.query(
    `SELECT COALESCE(policy_version, 'unversioned') AS version, status, COUNT(*)::int AS n
       FROM access_requests WHERE capability = $1 AND status = ANY($2::text[])
      GROUP BY policy_version, status ORDER BY version, status`,
    [capability, [...OPEN_REQUEST_STATUSES]],
  );
  const { rows: grantRows } = await pool.query(
    `SELECT COALESCE(policy_version, 'unversioned') AS version, status, COUNT(*)::int AS n
       FROM access_grants WHERE capability = $1
      GROUP BY policy_version, status ORDER BY version, status`,
    [capability],
  );
  const { rows: decRows } = await pool.query(
    `SELECT COALESCE(d.policy_version, 'unversioned') AS version, COUNT(*)::int AS n
       FROM access_request_decisions d JOIN access_requests r ON r.id = d.request_id
      WHERE r.capability = $1 GROUP BY d.policy_version ORDER BY version`,
    [capability],
  );
  const byVersion = {};
  const add = (version, kind, status, n) => {
    const b = (byVersion[version] ||= { version, openRequests: {}, activeGrants: {}, decisions: 0 });
    if (kind === 'requests') b.openRequests[status] = n;
    else if (kind === 'grants') b.activeGrants[status] = n;
    else b.decisions = n;
  };
  for (const r of reqRows) add(r.version, 'requests', r.status, r.n);
  for (const r of grantRows) add(r.version, 'grants', r.status, r.n);
  for (const r of decRows) add(r.version, 'decisions', null, r.n);
  for (const b of Object.values(byVersion)) {
    b.openRequestsTotal = Object.values(b.openRequests).reduce((a, n) => a + n, 0);
    b.grantsTotal = Object.values(b.activeGrants).reduce((a, n) => a + n, 0);
  }
  return byVersion;
}

function policySummary(cap, counts) {
  const perVersion = counts[cap.version] || { version: cap.version, openRequests: {}, activeGrants: {}, decisions: 0, openRequestsTotal: 0, grantsTotal: 0 };
  return {
    capability: cap.key,
    version: cap.version,
    reviewPermission: cap.reviewPermission,
    reviewerClass: cap.reviewerClass,
    applicantMayRequest: cap.applicantMayRequest,
    subjectTypes: [...cap.subjectTypes],
    activationRequirements: [...cap.activationRequirements],
    form: { fields: cap.form.fields.map((f) => ({ ...f })) },
    counts: {
      openRequestsUnderCurrentVersion: perVersion.openRequestsTotal,
      openRequestsByStatus: perVersion.openRequests,
      activeGrantsUnderCurrentVersion: perVersion.grantsTotal,
      grantsByStatus: perVersion.activeGrants,
      decisionsUnderCurrentVersion: perVersion.decisions,
    },
  };
}

/** D-1069 (891): the policy list a reviewer works from, with live counts. */
async function listPolicies(user) {
  const scoped = await scopedReviewer(user);
  const out = [];
  for (const cap of registry.listCapabilities()) {
    if (!scoped.caps.has(cap.key)) continue;
    out.push(policySummary(cap, await versionCounts(cap.key)));
  }
  return { policies: out };
}

function validateProposedField(raw, i) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw err(400, 'validation_failed', 'Invalid proposed form.', { fields: { [`capabilities[${i}].form.fields`]: 'invalid' } });
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || typeof raw.type !== 'string' || !raw.type.trim()) {
    throw err(400, 'validation_failed', 'A proposed form field needs a name and a type.', { fields: { [`capabilities[${i}].form.fields`]: 'invalid' } });
  }
  const field = { name: raw.name.trim(), type: raw.type.trim() };
  if (raw.required !== undefined) field.required = raw.required === true;
  if (raw.options !== undefined) {
    if (!Array.isArray(raw.options) || raw.options.some((o) => typeof o !== 'string')) {
      throw err(400, 'validation_failed', 'Proposed field options must be strings.', { fields: { [`capabilities[${i}].form.fields`]: 'invalid' } });
    }
    field.options = [...raw.options];
  }
  for (const k of ['minLength', 'maxLength', 'min', 'max', 'maxItems']) {
    if (raw[k] !== undefined) {
      if (typeof raw[k] !== 'number') throw err(400, 'validation_failed', 'Proposed field limits must be numbers.', { fields: { [`capabilities[${i}].form.fields`]: 'invalid' } });
      field[k] = raw[k];
    }
  }
  return field;
}

/** D-1069 (891): field-level diff between two form field lists. */
function diffForm(oldFields, newFields) {
  const oldByName = new Map((oldFields || []).map((f) => [f.name, f]));
  const newByName = new Map((newFields || []).map((f) => [f.name, f]));
  const added = [];
  const removed = [];
  const changed = [];
  const comparable = (f) => JSON.stringify({
    type: f.type, required: !!f.required, options: f.options || null,
    minLength: f.minLength ?? null, maxLength: f.maxLength ?? null,
    min: f.min ?? null, max: f.max ?? null, maxItems: f.maxItems ?? null,
  });
  for (const [name, f] of newByName) {
    if (!oldByName.has(name)) added.push({ name, type: f.type, required: !!f.required });
    else if (comparable(oldByName.get(name)) !== comparable(f)) {
      changed.push({ name, from: oldByName.get(name), to: { ...f } });
    }
  }
  for (const [name, f] of oldByName) {
    if (!newByName.has(name)) removed.push({ name, type: f.type, required: !!f.required });
  }
  return { added, removed, changed };
}

/**
 * D-1069 (891): preview a proposed registry snapshot. The caller supplies
 * the snapshot (capability, proposed version, proposed form); the service
 * compares it against the live registry and reports the blast radius
 * under the CURRENT version. Read-only: no row is written, and a preview
 * never changes a request, a grant, or a version record.
 */
async function previewChange(user, { capabilities } = {}) {
  const scoped = await scopedReviewer(user);
  if (!Array.isArray(capabilities) || !capabilities.length || capabilities.length > 20) {
    throw err(400, 'validation_failed', 'Propose at least one capability.', { fields: { capabilities: 'invalid' } });
  }
  const previews = [];
  let totals = { openRequestsAffected: 0, activeGrantsAffected: 0, decisionsAffected: 0 };
  for (let i = 0; i < capabilities.length; i += 1) {
    const raw = capabilities[i] || {};
    const cap = requireCapabilityInScope(scoped, raw.capability);
    if (typeof raw.version !== 'string' || !raw.version.trim() || raw.version.trim().length > 80) {
      throw err(400, 'validation_failed', 'A proposed version is required.', { fields: { [`capabilities[${i}].version`]: 'invalid' } });
    }
    const proposedVersion = raw.version.trim();
    let proposedFields = cap.form.fields.map((f) => ({ ...f }));
    if (raw.form !== undefined) {
      if (!raw.form || typeof raw.form !== 'object' || !Array.isArray(raw.form.fields)) {
        throw err(400, 'validation_failed', 'A proposed form needs a fields array.', { fields: { [`capabilities[${i}].form`]: 'invalid' } });
      }
      proposedFields = raw.form.fields.map((f, j) => validateProposedField(f, j));
    }
    const counts = await versionCounts(cap.key);
    const current = counts[cap.version] || { openRequests: {}, activeGrants: {}, decisions: 0, openRequestsTotal: 0, grantsTotal: 0 };
    const fieldDiff = diffForm(cap.form.fields, proposedFields);
    const versionChanged = proposedVersion !== cap.version;
    previews.push({
      capability: cap.key,
      currentVersion: cap.version,
      proposedVersion,
      versionChanged,
      fieldDiff,
      formChanged: fieldDiff.added.length > 0 || fieldDiff.removed.length > 0 || fieldDiff.changed.length > 0,
      // The blast radius is what the CURRENT version still holds: a
      // version change blocks those open requests at decide time
      // (policy_changed) until the applicant resubmits, and those grants
      // were issued under the criteria being replaced.
      affected: {
        openRequests: current.openRequests,
        openRequestsTotal: current.openRequestsTotal,
        activeGrants: current.activeGrants,
        grantsTotal: current.grantsTotal,
        decisions: current.decisions,
        unversionedOpenRequests: (counts.unversioned || {}).openRequestsTotal || 0,
        unversionedGrants: (counts.unversioned || {}).grantsTotal || 0,
      },
    });
    totals.openRequestsAffected += current.openRequestsTotal;
    totals.activeGrantsAffected += current.grantsTotal;
    totals.decisionsAffected += current.decisions;
  }
  return { previews, totals };
}

/**
 * G17-B14: load every admin and their review-permission grants ONCE, then
 * evaluate eligibility for all scoped capabilities in memory. The old
 * audit ran eligibleReviewersFor per capability, and that looped every
 * admin through loadReviewer (one user query plus one lookupGrants query
 * per review permission) and lookupGrants again per eligible admin, so
 * the query count grew with capabilities x admins x permissions.
 *
 * Semantics mirror loadReviewer + lookupGrants (adminAuth
 * GRANT_LOOKUP_SQL) exactly, restricted to the permissions the scoped
 * capabilities actually need (canReview reads no other permission):
 *   - direct grant: active, unrevoked, unexpired, permissions contains
 *     the permission; only a region-free (global) grant puts the
 *     permission in the reviewer's set.
 *   - delegated grant: active, unexpired, scopes contains the
 *     permission, grantor is an active, undeleted admin or super_admin,
 *     and the grantor holds the permission globally themselves (a
 *     super_admin grantor needs no grant row). Delegated grants are
 *     always region-free.
 *   - grantSource: lookupGrants returned a single row (LIMIT 1, global
 *     first), so an eligible admin reported one source; when both a
 *     direct global grant and a delegated grant exist the old pick was
 *     planner-arbitrary. The batch load prefers 'direct' deterministically.
 */
function grantPermissions(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') return Object.keys(raw);
  return [];
}

async function loadEligibilityContext(caps) {
  const permissions = [...new Set(caps.map((c) => c.reviewPermission))];
  const { rows: users } = await pool.query(
    `SELECT id, first_name, last_name, ${contactRead.encrypted?'':'email, '}role FROM users
      WHERE role IN ('admin', 'super_admin') AND is_active = TRUE AND deleted_at IS NULL
        AND (is_banned IS NULL OR is_banned = FALSE)
      ORDER BY first_name, last_name, ${contactRead.encrypted?'id':'email'}`,
  );
  const adminIds = users.filter((u) => u.role === 'admin').map((u) => u.id);
  // Per admin: permission -> { directGlobal, delegated }.
  const byAdmin = new Map(adminIds.map((id) => [String(id), new Map()]));
  const mark = (adminId, permission, kind) => {
    const perms = byAdmin.get(String(adminId));
    if (!perms) return;
    const entry = perms.get(permission) || { directGlobal: false, delegated: false };
    entry[kind] = true;
    perms.set(permission, entry);
  };
  if (adminIds.length && permissions.length) {
    const { rows: direct } = await pool.query(
      `SELECT grantee_id, permissions, region_id FROM admin_permission_grants
        WHERE grantee_id = ANY($1::uuid[]) AND permissions ?| $2::text[]
          AND expires_at > NOW() AND revoked_at IS NULL`,
      [adminIds, permissions],
    );
    for (const g of direct) {
      if (g.region_id != null) continue; // regional grants never confer review scope
      for (const perm of grantPermissions(g.permissions)) {
        if (permissions.includes(perm)) mark(g.grantee_id, perm, 'directGlobal');
      }
    }
    const { rows: delegated } = await pool.query(
      `SELECT d.grantee_admin_id, d.scopes, d.grantor_admin_id, grantor.role AS grantor_role
         FROM delegation_grants d
         JOIN users grantor ON grantor.id = d.grantor_admin_id
        WHERE d.grantee_admin_id = ANY($1::uuid[])
          AND d.scopes && $2::text[]
          AND d.status = 'active' AND d.expires_at > NOW()
          AND grantor.is_active = TRUE AND grantor.deleted_at IS NULL
          AND grantor.role IN ('admin', 'super_admin')`,
      [adminIds, permissions],
    );
    // Grantor authority: a non-super grantor must hold each delegated
    // permission globally themselves. One batch read for all grantors.
    const grantorIds = [...new Set(delegated
      .filter((d) => d.grantor_role !== 'super_admin')
      .map((d) => d.grantor_admin_id))];
    const grantorGlobal = new Map(); // grantor id -> Set of permissions held globally
    if (grantorIds.length) {
      const { rows: grantorGrants } = await pool.query(
        `SELECT grantee_id, permissions FROM admin_permission_grants
          WHERE grantee_id = ANY($1::uuid[]) AND permissions ?| $2::text[]
            AND expires_at > NOW() AND revoked_at IS NULL AND region_id IS NULL`,
        [grantorIds, permissions],
      );
      for (const g of grantorGrants) {
        const held = grantorGlobal.get(String(g.grantee_id)) || new Set();
        for (const perm of grantPermissions(g.permissions)) {
          if (permissions.includes(perm)) held.add(perm);
        }
        grantorGlobal.set(String(g.grantee_id), held);
      }
    }
    for (const d of delegated) {
      for (const perm of d.scopes || []) {
        if (!permissions.includes(perm)) continue;
        const grantorHolds = d.grantor_role === 'super_admin'
          || (grantorGlobal.get(String(d.grantor_admin_id)) || new Set()).has(perm);
        if (grantorHolds) mark(d.grantee_admin_id, perm, 'delegated');
      }
    }
  }
  // Build the same reviewer shape loadReviewer returns, per admin.
  const reviewers = users.map((u) => {
    const perms = byAdmin.get(String(u.id)) || new Map();
    const held = new Set([...perms.entries()]
      .filter(([, e]) => e.directGlobal || e.delegated)
      .map(([perm]) => perm));
    return {
      user: u,
      reviewer: {
        id: u.id,
        role: u.role,
        isSuper: u.role === 'super_admin',
        permissions: u.role === 'admin' ? held : new Set(),
      },
      grantSourceFor: (permission) => {
        if (u.role !== 'admin') return 'super_admin';
        const entry = perms.get(permission);
        if (!entry) return 'none';
        if (entry.directGlobal) return 'direct';
        if (entry.delegated) return 'delegated';
        return 'none';
      },
    };
  });
  return { reviewers };
}

/** D-1070 (892): the eligibility audit. Read-only. */
async function auditEligibility(user) {
  const scoped = await scopedReviewer(user);
  const caps = registry.listCapabilities().filter((c) => scoped.caps.has(c.key));
  const { reviewers } = await loadEligibilityContext(caps);
  // One decision-count read for every scoped capability, not one per
  // capability. Order within a capability matches the old per-capability
  // query (decision count descending).
  const { rows: decRows } = caps.length ? await pool.query(
    `SELECT r.capability, d.actor_id, COUNT(*)::int AS n, MAX(d.created_at) AS last_at
       FROM access_request_decisions d JOIN access_requests r ON r.id = d.request_id
      WHERE r.capability = ANY($1::text[]) AND d.actor_type = 'reviewer' AND d.actor_id IS NOT NULL
      GROUP BY r.capability, d.actor_id ORDER BY r.capability, n DESC`,
    [caps.map((c) => c.key)],
  ) : { rows: [] };
  const decisionsByCap = new Map(caps.map((c) => [c.key, []]));
  for (const r of decRows) decisionsByCap.get(r.capability)?.push(r);

  // Eligible sets first, so stale deciders (actors no longer eligible)
  // can be named with one batched user read instead of one query each.
  const eligibleByCap = new Map();
  for (const cap of caps) {
    const eligible = [];
    for (const entry of reviewers) {
      if (!entry.reviewer.role) continue;
      if (!resolver.canReview(entry.reviewer, { applicant_id: '__none__', capability: cap.key }).allowed) continue;
      eligible.push({
        id: String(entry.user.id),
        displayName: displayName(entry.user),
        role: entry.user.role,
        grantSource: entry.grantSourceFor(cap.reviewPermission),
      });
    }
    eligibleByCap.set(cap.key, eligible);
  }
  const staleActorIds = new Set();
  for (const cap of caps) {
    const eligibleIds = new Set(eligibleByCap.get(cap.key).map((r) => r.id));
    for (const d of decisionsByCap.get(cap.key)) {
      if (!eligibleIds.has(String(d.actor_id))) staleActorIds.add(d.actor_id);
    }
  }
  const staleUsers = new Map();
  if (staleActorIds.size) {
    const { rows: uRows } = await pool.query(
      `SELECT id, first_name, last_name, ${contactRead.encrypted?'':'email, '}role FROM users WHERE id = ANY($1::uuid[])`,
      [[...staleActorIds]],
    );
    for (const u of uRows) staleUsers.set(String(u.id), u);
  }

  const out = [];
  for (const cap of caps) {
    const eligible = eligibleByCap.get(cap.key);
    const eligibleIds = new Set(eligible.map((r) => r.id));
    const capDecisions = decisionsByCap.get(cap.key);
    const byActor = new Map(capDecisions.map((r) => [String(r.actor_id), r]));
    const reviewerRows = eligible.map((r) => {
      const d = byActor.get(r.id);
      return { ...r, decisions: d ? d.n : 0, lastDecisionAt: d ? d.last_at : null };
    });
    // Stale deciders: decided cases on this capability but hold no live
    // eligibility for it now (permission lost, grant expired or revoked,
    // role changed, account gone). Their decisions stand; the flag says
    // they cannot decide the next one.
    const stale = [];
    for (const d of capDecisions) {
      if (eligibleIds.has(String(d.actor_id))) continue;
      const u = staleUsers.get(String(d.actor_id));
      stale.push({
        id: String(d.actor_id),
        displayName: u ? displayName(u) : null,
        role: u ? u.role : null,
        decisions: d.n,
        lastDecisionAt: d.last_at,
      });
    }
    out.push({
      capability: cap.key,
      reviewPermission: cap.reviewPermission,
      applicantMayRequest: cap.applicantMayRequest,
      eligibleReviewers: reviewerRows,
      staleDeciders: stale,
      gap: eligible.length === 0,
    });
  }
  return { capabilities: out };
}

function versionView(row, previous) {
  return {
    id: String(row.id),
    capability: row.capability,
    version: row.version,
    form: row.form,
    activationRequirements: row.activation_requirements,
    recordedBy: row.recorded_by ? String(row.recorded_by) : null,
    recordedByName: row.recorded_by_name || null,
    note: row.note || null,
    recordedAt: row.recorded_at,
    diffVsPrevious: previous ? diffForm(previous.form.fields, row.form.fields) : null,
  };
}

/**
 * D-1071 (893): record the current registry entry for a capability as a
 * version snapshot. Idempotent: recording the same version again returns
 * the existing row. Recording changes no request status.
 */
async function recordVersion(user, { capability, note = null } = {}) {
  const scoped = await scopedReviewer(user);
  const cap = requireCapabilityInScope(scoped, capability);
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 1000)) {
    throw err(400, 'validation_failed', 'Note is too long.', { fields: { note: 'invalid' } });
  }
  // G17-B17: insert-first with ON CONFLICT DO NOTHING. The old
  // check-then-insert raced: two concurrent recorders both saw no row,
  // and the loser hit the (capability, version) unique constraint as a
  // 500. Now the loser re-reads the winner's row and reports
  // recorded:false, the same answer a sequential repeat gets.
  const { rows: inserted } = await pool.query(
    `INSERT INTO access_policy_versions (capability, version, form, activation_requirements, recorded_by, note)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6)
     ON CONFLICT (capability, version) DO NOTHING
     RETURNING id`,
    [cap.key, cap.version, JSON.stringify({ fields: cap.form.fields }), JSON.stringify(cap.activationRequirements), user.id, note],
  );
  const { rows: named } = await pool.query(
    `SELECT v.*, NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS recorded_by_name
       FROM access_policy_versions v LEFT JOIN users u ON u.id = v.recorded_by
      WHERE v.capability = $1 AND v.version = $2`,
    [cap.key, cap.version],
  );
  if (!named[0]) throw err(409, 'version_record_conflict', 'That version could not be recorded. Try again.');
  return { recorded: inserted.length > 0, version: versionView(named[0], null) };
}

/** D-1071 (893): recorded version history for a capability, newest first. */
async function listVersions(user, capability) {
  const scoped = await scopedReviewer(user);
  const cap = requireCapabilityInScope(scoped, capability);
  const { rows } = await pool.query(
    `SELECT v.*, NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS recorded_by_name
       FROM access_policy_versions v LEFT JOIN users u ON u.id = v.recorded_by
      WHERE v.capability = $1 ORDER BY v.recorded_at DESC, v.id DESC`,
    [cap.key],
  );
  // Diff each version against the next older one, so the history reads
  // as a changelog from the oldest snapshot forward.
  const views = rows.map((r, i) => versionView(r, rows[i + 1] || null));
  return { capability: cap.key, currentVersion: cap.version, versions: views };
}

function getNested(obj, parts) {
  let cur = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

/** D-1072 (894): read the locale catalogs, best-effort (they live under client/). */
function readLocaleCatalog(locale) {
  try {
    const file = path.join(__dirname, '..', '..', '..', 'client', 'src', 'i18n', 'locales', locale, 'common.json');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * D-1072 (894): the applicant copy for a capability, as the exact locale
 * key paths the applicant UI reads. The server returns structure and key
 * paths; the client renders the localized strings, so the reviewer sees
 * the same copy the applicant reads. Per-locale missing keys are
 * reported from the catalog when it is readable.
 */
async function getApplicantCopy(user, capability) {
  const scoped = await scopedReviewer(user);
  const cap = requireCapabilityInScope(scoped, capability);
  const dotted = cap.key; // e.g. helper.offer_services
  const fields = cap.form.fields.map((f) => ({
    name: f.name,
    type: f.type,
    required: !!f.required,
    labelKey: `progressiveAccess.fields.${f.name}`,
    // service_area answers render country/region/city/postal sub-labels.
    subLabelKeys: f.type === 'service_area'
      ? {
          country: 'progressiveAccess.fields.area.country',
          region: 'progressiveAccess.fields.area.region',
          city: 'progressiveAccess.fields.area.city',
          postalCode: 'progressiveAccess.fields.area.postalCode',
        }
      : null,
    optionKeys: f.type === 'enum' && Array.isArray(f.options)
      ? f.options.map((o) => ({ option: o, key: `progressiveAccess.options.${o}` }))
      : null,
  }));
  const keys = [
    `progressiveAccess.capabilities.${dotted}`,
    `progressiveAccess.capabilityHelp.${dotted}`,
    ...fields.map((f) => f.labelKey),
    ...fields.flatMap((f) => (f.subLabelKeys ? Object.values(f.subLabelKeys) : [])),
    ...fields.flatMap((f) => (f.optionKeys ? f.optionKeys.map((o) => o.key) : [])),
    ...registry.PUBLIC_REASON_CODES.map((c) => `progressiveAccess.reasons.${c}`),
    ...registry.REQUEST_STATUSES.map((s) => `progressiveAccess.status.${s}`),
    ...Object.keys({
      required: 1, invalid: 1, too_many: 1, unknown_field: 1,
    }).map((c) => `progressiveAccess.fieldErrors.${c}`),
    ...RECEIPT_LABEL_KEYS.map((k) => `progressiveAccess.receipt.${k}`),
  ];
  const localeCoverage = {};
  let coverageChecked = false;
  for (const locale of LOCALES) {
    const catalog = readLocaleCatalog(locale);
    if (!catalog) { localeCoverage[locale] = null; continue; }
    coverageChecked = true;
    const missing = keys.filter((k) => getNested(catalog, k.split('.')) === undefined);
    localeCoverage[locale] = { checked: keys.length, missing };
  }
  return {
    capability: cap.key,
    policyVersion: cap.version,
    applicantMayRequest: cap.applicantMayRequest,
    capabilityLabelKey: `progressiveAccess.capabilities.${dotted}`,
    capabilityHelpKey: `progressiveAccess.capabilityHelp.${dotted}`,
    fields,
    reasonKeys: registry.PUBLIC_REASON_CODES.map((c) => ({ code: c, key: `progressiveAccess.reasons.${c}` })),
    statusKeys: registry.REQUEST_STATUSES.map((s) => ({ status: s, key: `progressiveAccess.status.${s}` })),
    fieldErrorKeys: ['required', 'invalid', 'too_many', 'unknown_field'].map((c) => ({ code: c, key: `progressiveAccess.fieldErrors.${c}` })),
    receiptKeys: RECEIPT_LABEL_KEYS.map((k) => ({ label: k, key: `progressiveAccess.receipt.${k}` })),
    localeCoverage,
    coverageChecked,
  };
}

/**
 * D-1073 (895): compute a rollback plan for a capability and a recorded
 * earlier version. The plan is a report: what the current version holds,
 * what would need re-review, and the steps in order. It states plainly
 * that the rollback itself is a registry code change plus a re-record;
 * nothing here executes one.
 */
async function computeRollbackPlan(user, capability, targetVersion) {
  const scoped = await scopedReviewer(user);
  const cap = requireCapabilityInScope(scoped, capability);
  const { rows } = await pool.query(
    'SELECT * FROM access_policy_versions WHERE capability = $1 AND version = $2',
    [cap.key, targetVersion],
  );
  if (!rows[0]) throw err(404, 'unknown_version', 'That version was never recorded for this capability.');
  if (targetVersion === cap.version) {
    throw err(400, 'validation_failed', 'The target version is already the current version.', { fields: { targetVersion: 'invalid' } });
  }
  const counts = await versionCounts(cap.key);
  const current = counts[cap.version] || { openRequests: {}, activeGrants: {}, decisions: 0, openRequestsTotal: 0, grantsTotal: 0 };
  const target = counts[targetVersion] || { openRequests: {}, activeGrants: {}, decisions: 0, openRequestsTotal: 0, grantsTotal: 0 };
  const plan = {
    capability: cap.key,
    currentVersion: cap.version,
    targetVersion,
    targetRecordedAt: rows[0].recorded_at,
    fieldDiff: diffForm(cap.form.fields, (rows[0].form || {}).fields || []),
    affected: {
      openRequestsUnderCurrentVersion: current.openRequests,
      openRequestsTotal: current.openRequestsTotal,
      activeGrantsUnderCurrentVersion: current.activeGrants,
      grantsTotal: current.grantsTotal,
      decisionsUnderCurrentVersion: current.decisions,
      alreadyUnderTargetVersion: {
        openRequests: target.openRequestsTotal,
        grants: target.grantsTotal,
        decisions: target.decisions,
      },
    },
    steps: [
      { order: 1, title: 'Revert the registry entry to the target version in code', detail: 'Change the version and form for this capability in policyRegistry.js back to the recorded snapshot; no database row is edited.' },
      { order: 2, title: 'Record the reverted version', detail: 'Record the current version after the deploy; the snapshot already exists, so re-recording returns it.' },
      { order: 3, title: 'Ask affected applicants to resubmit', detail: 'Open requests submitted under the current version 409 with policy_changed at decide time until the applicant resubmits under the restored version.' },
      { order: 4, title: 'Re-check grants issued under the newer version', detail: 'Active grants issued under the current version stay in force; a reviewer re-checks each against the restored criteria and suspends or revokes where it no longer fits.' },
      { order: 5, title: 'No notice is sent by the plan', detail: 'Applicants learn of the change when their case asks for information or their decision arrives; the plan itself notifies nobody.' },
    ],
    execution: 'A rollback is a registry code change plus a re-record. This plan records the intent; it executes nothing.',
  };
  return { plan };
}

/**
 * D-1073 (895): save a computed rollback plan. Idempotent per target.
 * G17-B17: insert-first with ON CONFLICT DO NOTHING, so concurrent
 * savers cannot race the (capability, target_version) unique constraint
 * into a 500; the loser re-reads the winner's plan. A plan saved against
 * an older current version is returned flagged stale (its affected
 * counts describe that older version, not the live one), never silently
 * presented as current.
 */
async function saveRollbackPlan(user, { capability, targetVersion, note = null } = {}) {
  const scoped = await scopedReviewer(user);
  const cap = requireCapabilityInScope(scoped, capability);
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 1000)) {
    throw err(400, 'validation_failed', 'Note is too long.', { fields: { note: 'invalid' } });
  }
  const { plan } = await computeRollbackPlan(user, capability, targetVersion);
  const { rows: inserted } = await pool.query(
    `INSERT INTO access_policy_rollback_plans (capability, target_version, current_version, plan, planned_by, note)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     ON CONFLICT (capability, target_version) DO NOTHING
     RETURNING *`,
    [cap.key, targetVersion, cap.version, JSON.stringify(plan), user.id, note],
  );
  if (inserted[0]) return { saved: true, stale: false, plan: planView(inserted[0], cap.version) };
  const { rows: existing } = await pool.query(
    'SELECT * FROM access_policy_rollback_plans WHERE capability = $1 AND target_version = $2',
    [cap.key, targetVersion],
  );
  if (!existing[0]) throw err(409, 'rollback_plan_conflict', 'That plan could not be saved. Try again.');
  const view = planView(existing[0], cap.version);
  return { saved: false, stale: view.stale, plan: view };
}

function planView(row, liveCurrentVersion = null) {
  return {
    id: String(row.id),
    capability: row.capability,
    targetVersion: row.target_version,
    // currentVersion is the version the plan was computed against (the
    // stored row), kept for backward compatibility. liveCurrentVersion
    // is the registry version now; stale flags a mismatch between them.
    currentVersion: row.current_version,
    liveCurrentVersion,
    stale: liveCurrentVersion != null && row.current_version !== liveCurrentVersion,
    plan: row.plan,
    plannedBy: row.planned_by ? String(row.planned_by) : null,
    note: row.note || null,
    plannedAt: row.planned_at,
  };
}

/** D-1073 (895): saved rollback plans for a capability, newest first. */
async function listRollbackPlans(user, capability) {
  const scoped = await scopedReviewer(user);
  const cap = requireCapabilityInScope(scoped, capability);
  const { rows } = await pool.query(
    'SELECT * FROM access_policy_rollback_plans WHERE capability = $1 ORDER BY planned_at DESC, id DESC',
    [cap.key],
  );
  return { capability: cap.key, currentVersion: cap.version, plans: rows.map((r) => planView(r, cap.version)) };
}

module.exports = {
  listPolicies,
  previewChange,
  auditEligibility,
  recordVersion,
  listVersions,
  getApplicantCopy,
  computeRollbackPlan,
  saveRollbackPlan,
  listRollbackPlans,
};
