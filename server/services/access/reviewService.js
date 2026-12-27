'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');

/**
 * Reviewer side of progressive access (spec: "Review queue design",
 * "Proposed reviewer API contracts", "Proposed decision payload and server
 * ordering"). Queue filters and every read/write are bound server-side to
 * the capabilities the reviewer may decide.
 */

const pool = require('../../db');
const registry = require('./policyRegistry');
const lifecycle = require('./lifecycle');
const resolver = require('./resolver');
const access = require('./accessService');
const triage = require('./triage');
const attachments = require('./requestAttachments');
const templates = require('./questionTemplates');
const rounds = require('./informationRounds');
const privateNotes = require('./privateNotes');
const retention = require('./retention');
const { withdrawOpenDraftsForGrant } = require('./grantReconciliation');
const { lookupGrants } = require('../../middleware/adminAuth');

const { tx, idempotent, writeDecision, enqueue, assertVersion, err, subjectKey } = access._internal;

const REVIEW_PERMISSIONS = Object.freeze([...new Set(registry.listCapabilities().map((c) => c.reviewPermission))]);
// G14-B10 (D-854): `exports` is dropped until a serving route exists
// under /investor — it was grantable with nothing behind it, so the
// dashboard showed it "granted" with a "no route" line.
const INVESTOR_DATASETS = new Set(['overview', 'revenue', 'franchise', 'supply_demand', 'evidence']);

// C-N1: a priority cursor timestamp must be a real calendar date and
// time, not just timestamp-shaped. Postgres text output looks like
// "2026-12-13 20:00:00.123456+00"; offsets are range-checked too.
function isValidCursorTimestamp(value) {
  if (typeof value !== 'string') return false;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)?$/);
  if (!m) return false;
  const [, y, mo, d, h, mi, sec, , offset] = m;
  const year = Number(y); const month = Number(mo); const day = Number(d);
  if (Number(h) > 23 || Number(mi) > 59 || Number(sec) > 59) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return false;
  }
  if (offset && offset !== 'Z') {
    const digits = offset.slice(1).replace(':', '');
    const offHours = Number(digits.slice(0, 2));
    const offMinutes = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
    if (offHours > 15 || offMinutes > 59) return false;
  }
  return true;
}

/** Load the reviewer's live authority (re-read on every call; never cached). */
async function loadReviewer(user, db = pool) {
  const { rows } = await db.query(
    'SELECT id, role, is_active, deleted_at FROM users WHERE id = $1',
    [user.id],
  );
  const u = rows[0];
  if (!u || u.deleted_at || u.is_active === false) return { id: user.id, role: null, permissions: new Set() };
  const permissions = new Set();
  if (u.role === 'admin') {
    for (const perm of REVIEW_PERMISSIONS) {
      const grants = await lookupGrants(u.id, perm);
      if (grants.some((g) => g.region_id == null)) permissions.add(perm);
    }
  }
  return { id: u.id, role: u.role, isSuper: u.role === 'super_admin', permissions };
}

function reviewableCapabilities(reviewer) {
  return registry.listCapabilities()
    .filter((c) => resolver.canReview(reviewer, { applicant_id: '__none__', capability: c.key }).allowed)
    .map((c) => c.key);
}

function toReviewerView(row, { includeAnswers = true } = {}) {
  const view = access._internal.toApplicantView(row);
  delete view.availableActions;
  return {
    ...view,
    answers: includeAnswers ? view.answers : undefined,
    applicant: {
      id: row.applicant_id,
      displayName: row.applicant_name || null,
      emailVerified: row.applicant_email_verified ?? null,
      identityVerified: row.applicant_identity_verified ?? null,
      memberSince: row.applicant_created_at || null,
    },
    assignedReviewerId: row.assigned_reviewer_id || null,
    assignedReviewerName: row.assigned_reviewer_name || null,
    // D-1043 (Group 17 slice 3, 865): the linked duplicate, if any.
    duplicateOfId: row.duplicate_of_id ? String(row.duplicate_of_id) : null,
    // D-1038 (Group 17 slice 2, 860): the escalation flag lives on the
    // row so the queue can show it; the history row keeps the record.
    escalatedAt: row.escalated_at || null,
    escalationReason: row.escalation_reason || null,
    escalatedBy: row.escalated_by ? String(row.escalated_by) : null,
    reviewerActions: lifecycle.availableReviewerActions(row.status),
    // D-1032/D-1033 (Group 17 slice 1): derived live at read time, never
    // stored. Null priority on a non-actionable row.
    priority: triage.accessPriority(row),
    // G17-A7: age from the earlier of created_at/submitted_at, so a
    // resubmission does not reset the wait (see triage.caseAgeStart).
    ageSeconds: triage.ageSeconds(triage.caseAgeStart(row)),
    // D-1046/D-1047 (Group 17 slice 4, 868/869): the open information
    // round's due date and reminder state, from the lateral join in
    // REVIEW_SELECT. Null when no round is open.
    infoDueAt: row.info_due_at || null,
    infoOverdue: row.status === 'needs_information' && row.info_due_at
      ? new Date(row.info_due_at).getTime() < Date.now() : false,
    infoTemplateKey: row.info_template_key || null,
    infoReminderCount: row.info_reminder_count || 0,
  };
}

const REVIEW_SELECT = `
  SELECT r.*,
         NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS applicant_name,
         u.email_verified AS applicant_email_verified,
         u.identity_verified AS applicant_identity_verified,
         u.created_at AS applicant_created_at,
         NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS assigned_reviewer_name,
         b.business_name AS subject_name,
         info.due_at AS info_due_at,
         info.template_key AS info_template_key,
         info.reminder_count AS info_reminder_count,
         info.last_reminder_at AS info_last_reminder_at,
         info.round AS info_round
    FROM access_requests r
    JOIN users u ON u.id = r.applicant_id
    LEFT JOIN users a ON a.id = r.assigned_reviewer_id
    LEFT JOIN businesses b ON r.subject_type = 'business' AND b.id::text = r.subject_id
    -- D-1046/D-1047 (Group 17 slice 4, 868/869): the open information
    -- round, if any, so the queue can show its due date and reminder
    -- state without a second query per row.
    LEFT JOIN LATERAL (
      SELECT due_at, template_key, reminder_count, last_reminder_at, round
        FROM access_information_requests
       WHERE request_id = r.id AND status = 'open'
       ORDER BY round DESC LIMIT 1
    ) info ON TRUE`;

// D-1039 (Group 17 slice 3, 861): structured field review. Every answer
// field against the CURRENT policy form with its validation state — the
// same submit-mode validation an approval runs. Computed at read time,
// never stored; the applicant's answers are unchanged.
function fieldReviewFor(capability, answers) {
  const cap = registry.getCapability(capability);
  const form = cap ? cap.form.fields : [];
  const check = lifecycle.validateAnswers(capability, answers || {}, { mode: 'submit' });
  const issues = check.ok ? {} : (check.fields || {});
  const known = new Set(form.map((f) => f.name));
  const isBlank = (v) => v === undefined || v === null
    || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
  return {
    fields: form.map((f) => {
      const value = (answers || {})[f.name];
      const issue = issues[f.name] || null;
      return {
        name: f.name, type: f.type, required: !!f.required,
        value: value === undefined ? null : value,
        present: !isBlank(value), valid: issue == null, issue,
      };
    }),
    unknownFields: Object.keys(answers || {})
      .filter((k) => !known.has(k))
      .map((k) => ({ name: k, value: answers[k], issue: issues[k] || 'unknown_field' })),
    answersValid: check.ok,
  };
}

// D-1041 (Group 17 slice 3, 863): the policy version the answers were
// submitted under next to the current version. Approval is blocked while
// they differ (decide() 409s policy_changed); the reviewer asks for
// information and the applicant resubmits under the current policy.
function policyVersionFor(row) {
  const current = (registry.getCapability(row.capability) || {}).version || null;
  const submitted = row.policy_version || null;
  return {
    submittedVersion: submitted, currentVersion: current,
    changed: submitted !== current, approvalBlocked: submitted !== current,
  };
}

// D-1042 (Group 17 slice 3, 864): one chronological timeline, derived
// live from the immutable decision history. Draft edits ('update') are
// not review events, so they stay out; everything a reviewer or the
// applicant did to move the case is in. The applicant's other requests
// ride as context entries, oldest first with the rest.
const TIMELINE_ACTIONS = new Set(['create', 'create_and_submit', 'submit', 'resubmit', 'withdraw',
  'claim', 'escalate', 'transfer', 'request_information', 'approve', 'decline',
  'link_duplicate', 'unlink_duplicate', 'attach', 'detach',
  // D-1047 (Group 17 slice 4, 869): a reminder is a reviewer act on the
  // case, so it shows in the timeline like any other.
  'remind',
  // D-1054/D-1056 (Group 17 slice 6, 876/878): a corrected public reason
  // and a restriction change are reviewer acts on the case too.
  'edit_public_reason', 'restrict_attachment', 'unrestrict_attachment']);
function buildTimeline(history, related) {
  const entries = history
    .filter((h) => TIMELINE_ACTIONS.has(h.action))
    .map((h) => ({
      at: h.created_at, kind: h.action,
      actorId: h.actor_id ? String(h.actor_id) : null, actorType: h.actor_type, actorName: h.actor_name || null,
      fromStatus: h.from_status, toStatus: h.to_status, note: h.internal_note || null,
      evidenceRevision: h.evidence_revision ?? null, policyVersion: h.policy_version || null,
    }));
  for (const r of related) {
    entries.push({
      at: r.created_at, kind: 'related_request', requestId: String(r.id),
      capability: r.capability, status: r.status, subjectKey: r.subject_key, decidedAt: r.decided_at || null,
    });
  }
  entries.sort((a, b) => new Date(a.at) - new Date(b.at));
  return entries;
}

// D-1043 (Group 17 slice 3, 865): duplicates are the same ask on the
// same subject — same capability and subject_key, any applicant, any
// status. A reviewer's own application is never shown as someone
// else's duplicate (self-review hiding).
async function listDuplicates(db, row, reviewerId) {
  const { rows } = await db.query(
    `SELECT r.id, r.applicant_id, r.status, r.subject_key, r.submitted_at, r.decided_at, r.created_at,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS applicant_name
       FROM access_requests r JOIN users u ON u.id = r.applicant_id
      WHERE r.capability = $1 AND r.subject_key = $2 AND r.id <> $3 AND r.applicant_id <> $4
      ORDER BY r.created_at DESC, r.id DESC LIMIT 10`,
    [row.capability, row.subject_key, row.id, reviewerId],
  );
  return rows.map((r) => ({
    id: String(r.id), applicantId: String(r.applicant_id), applicantName: r.applicant_name || null,
    status: r.status, sameApplicant: String(r.applicant_id) === String(row.applicant_id),
    submittedAt: r.submitted_at, decidedAt: r.decided_at, createdAt: r.created_at,
  }));
}

async function listQueue(user, { status = 'submitted', capability = null, program = null, assigned = null, priority = null, sort = null, limit = 25, after = null } = {}) {
  const reviewer = await loadReviewer(user);
  const allowed = reviewableCapabilities(reviewer);
  if (!allowed.length) throw err(403, 'decision_not_permitted', 'You cannot review access applications.');
  const statuses = status === 'open' ? ['submitted', 'in_review', 'needs_information'] : [status];
  if (!statuses.every((s) => registry.REQUEST_STATUSES.includes(s))) throw err(400, 'validation_failed', 'Invalid status filter.', { fields: { status: 'invalid' } });
  // D-1030: `program` is the filter name the queue UI uses; a case's
  // program is its capability. `capability` stays as an alias. Both given
  // and different is a client bug, not a silent pick.
  if (program && capability && program !== capability) throw err(400, 'validation_failed', 'Conflicting program and capability filters.', { fields: { program: 'conflicts_with_capability' } });
  const capabilityFilter = program || capability;
  let caps = allowed;
  if (capabilityFilter) {
    if (!allowed.includes(capabilityFilter)) throw err(403, 'decision_not_permitted', 'You cannot review that application type.');
    caps = [capabilityFilter];
  }
  // D-1036 (Group 17 slice 2, 858): the owner filter. 'mine' is my own
  // queue, 'unassigned' is the pool nobody owns yet, 'all' is everything
  // in scope. Anything else is a client bug, not a silent default.
  if (assigned != null && !['mine', 'unassigned', 'all'].includes(assigned)) {
    throw err(400, 'validation_failed', 'Invalid owner filter.', { fields: { assigned: 'invalid' } });
  }
  // G17-A16: priority filter and sort, derived in SQL from the same
  // rules the badge renders (triage.accessPriorityLevelSql). Unknown
  // values are a client bug, not a silent default.
  if (priority != null && !triage.PRIORITY_LEVELS.includes(priority)) {
    throw err(400, 'validation_failed', 'Invalid priority filter.', { fields: { priority: 'invalid' } });
  }
  if (sort != null && !['oldest', 'priority'].includes(sort)) {
    throw err(400, 'validation_failed', 'Invalid sort.', { fields: { sort: 'invalid' } });
  }
  const prioritySort = sort === 'priority';
  const lim = Math.max(1, Math.min(100, Number(limit) || 25));
  const filterParams = [statuses, caps];
  const filterSql = ['r.status = ANY($1::text[])', 'r.capability = ANY($2::text[])'];
  if (assigned === 'mine') {
    filterParams.push(reviewer.id);
    filterSql.push(`r.assigned_reviewer_id = $${filterParams.length}::uuid`);
  } else if (assigned === 'unassigned') {
    filterSql.push('r.assigned_reviewer_id IS NULL');
  }
  if (priority != null) {
    filterParams.push(priority);
    filterSql.push(`${triage.accessPriorityLevelSql('r')} = $${filterParams.length}`);
  }
  const where = filterSql.join(' AND ');
  // D-1031/D-1036: the total is counted under the exact same scope and
  // filters as the page, so the UI can show how many cases match.
  const { rows: countRows } = await pool.query(
    `SELECT COUNT(*)::bigint AS n FROM access_requests r WHERE ${where}`,
    filterParams,
  );
  const params = [...filterParams];
  let cursor = '';
  let orderBy = 'r.id ASC';
  if (prioritySort) {
    // G17-A16: urgent first, then longest waiting, then id. The cursor
    // carries the full sort key (rank, age start, id) so paging never
    // repeats or skips a row when priorities differ; a null age start
    // sorts last inside its rank via the infinity coalesce, mirrored
    // in the cursor comparison.
    const rankSql = triage.accessPriorityRankSql('r');
    const ageSql = `COALESCE(${triage.accessAgeStartSql('r')}, 'infinity'::timestamptz)`;
    orderBy = `${rankSql} ASC, ${ageSql} ASC, r.id ASC`;
    if (after != null) {
      let key = null;
      try { key = JSON.parse(Buffer.from(String(after), 'base64url').toString('utf8')); } catch { key = null; }
      // C-N1: shape alone accepts impossible dates (2026-13-99
      // 99:99:99), which then throw in the timestamptz cast as a 500.
      // Range-check every component so a bad cursor is a 400.
      const cursorDateOk = key && (key.a === null || isValidCursorTimestamp(key.a));
      if (!key || !Number.isInteger(key.r) || key.r < 0 || key.r > 4
        || !cursorDateOk
        || !/^\d{1,18}$/.test(String(key.i))) {
        throw err(400, 'validation_failed', 'Invalid cursor.', { fields: { after: 'invalid' } });
      }
      params.push(key.r, key.a, String(key.i));
      cursor = `AND (${rankSql}, ${ageSql}, r.id) > ($${params.length - 2}::int,`
        + ` COALESCE($${params.length - 1}::timestamptz, 'infinity'::timestamptz), $${params.length}::bigint)`;
    }
  } else if (after != null) {
    if (!/^\d{1,18}$/.test(String(after))) throw err(400, 'validation_failed', 'Invalid cursor.', { fields: { after: 'invalid' } });
    params.push(String(after));
    cursor = `AND r.id > $${params.length}`;
  }
  params.push(lim + 1);
  // G17-A16: priority-sorted pages carry the exact sort key from the
  // database. The age start travels as text because a JS Date would
  // truncate timestamptz microseconds and the cursor would repeat the
  // boundary row.
  const selectSql = prioritySort
    ? REVIEW_SELECT.replace('SELECT r.*,',
      `SELECT r.*, ${triage.accessPriorityRankSql('r')} AS priority_rank,`
      + ` CAST(${triage.accessAgeStartSql('r')} AS text) AS priority_age_start,`)
    : REVIEW_SELECT;
  const { rows } = await pool.query(
    `${selectSql}
      WHERE ${where} ${cursor}
      ORDER BY ${orderBy} LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, lim);
  let nextCursor = null;
  if (rows.length > lim) {
    const last = page[page.length - 1];
    if (prioritySort) {
      nextCursor = Buffer.from(JSON.stringify({
        r: Number(last.priority_rank),
        a: last.priority_age_start || null,
        i: String(last.id),
      }), 'utf8').toString('base64url');
    } else {
      nextCursor = String(last.id);
    }
  }
  return {
    requests: page.map((r) => toReviewerView(r, { includeAnswers: false })),
    nextCursor,
    total: Number(countRows[0].n),
    capabilities: allowed,
  };
}

async function getForReview(user, id) {
  if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
  const reviewer = await loadReviewer(user);
  const { rows } = await pool.query(`${REVIEW_SELECT} WHERE r.id = $1`, [id]);
  const row = rows[0];
  // Resource hiding: an application outside the reviewer's authority is 404.
  if (!row || !resolver.canReview(reviewer, row).allowed) throw err(404, 'access_request_not_found', 'Application not found.');
  const { rows: history } = await pool.query(
    `SELECT d.id, d.action, d.from_status, d.to_status, d.request_version, d.actor_id, d.actor_type, d.reviewer_authority,
            d.evidence_revision, d.policy_version, d.public_reason_code, d.internal_note, d.created_at,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS actor_name
       FROM access_request_decisions d LEFT JOIN users u ON u.id = d.actor_id
      WHERE d.request_id = $1 ORDER BY d.request_version, d.id`,
    [id],
  );
  const { rows: related } = await pool.query(
    `SELECT id, capability, status, subject_key, created_at, decided_at FROM access_requests
      WHERE applicant_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 20`,
    [row.applicant_id, id],
  );
  const facts = await access.loadFacts(row.applicant_id);
  // 740 (D-783): the applicant's current investor.reporting audience,
  // so the reviewer can retain datasets/entities the new request drops.
  // Only an active grant's audience is retainable; a revoked grant's
  // audience is gone, not something to keep.
  let priorAudience = null;
  if (row.capability === 'investor.reporting') {
    const { rows: audienceRows } = await pool.query(
      `SELECT a.datasets, a.entity_ids, a.audience_key, a.grant_id
         FROM investor_reporting_audiences a
         JOIN access_grants g ON g.id = a.grant_id
        WHERE a.user_id = $1 AND g.status = 'active'
        ORDER BY a.updated_at DESC LIMIT 1`,
      [row.applicant_id],
    );
    const audience = audienceRows[0];
    if (audience) {
      const entityIds = (audience.entity_ids || []).map(Number).filter(Number.isFinite);
      let entities = [];
      if (entityIds.length) {
        const { rows: businesses } = await pool.query(
          `SELECT id, business_name FROM businesses WHERE id = ANY($1::bigint[])`,
          [entityIds],
        );
        entities = businesses.map((b) => ({ id: Number(b.id), name: b.business_name }));
      }
      priorAudience = {
        datasets: Array.isArray(audience.datasets) ? audience.datasets : [],
        entityIds,
        entities,
        audienceKey: audience.audience_key,
        grantId: String(audience.grant_id),
      };
    }
  }
  return {
    request: toReviewerView(row),
    // D-1034/D-1035/D-1038 (Group 17 slice 2): transfer and escalation are
    // the owner's acts (or a super_admin's); anyone in scope may escalate
    // an unclaimed case. Claim takes a submitted case, or picks up an
    // escalated case that sits in_review with no owner; an owned in_review
    // case cannot be claimed away. The client renders the controls only
    // when true; the server re-checks on every call.
    canClaim: row.status === 'submitted' || (row.status === 'in_review' && !row.assigned_reviewer_id),
    canTransfer: !!row.assigned_reviewer_id
      && (String(row.assigned_reviewer_id) === String(user.id) || reviewer.isSuper),
    canEscalate: !row.assigned_reviewer_id
      || String(row.assigned_reviewer_id) === String(user.id) || reviewer.isSuper,
    // G17-A1: the claim reserves the decision (see decide). The client
    // hides the decide controls and shows the owner hint when false.
    canDecide: !row.assigned_reviewer_id
      || String(row.assigned_reviewer_id) === String(user.id) || reviewer.isSuper,
    history,
    related: related.map((r) => ({ ...r, id: String(r.id) })),
    currentAccess: resolver.project(facts).personal,
    priorAudience,
    policy: registry.publicPolicy(row.capability),
    currentPolicyVersion: (registry.getCapability(row.capability) || {}).version || null,
    // D-1039/D-1041 (Group 17 slice 3): the answers checked field by
    // field against the current form, and the submitted policy version
    // next to the current one. Both are derived at read time.
    fieldReview: fieldReviewFor(row.capability, row.answers || {}),
    policyVersion: policyVersionFor(row),
    // D-1042 (Group 17 slice 3): one chronological timeline for the case.
    timeline: buildTimeline(history, related),
    // D-1043 (Group 17 slice 3): duplicates on the same subject, and the
    // case this one is linked to, if any.
    duplicates: await listDuplicates(pool, row, reviewer.id),
    duplicateOf: await loadDuplicateOf(row),
    // D-1040 (Group 17 slice 3): supporting files, metadata only.
    // D-1056 (Group 17 slice 6, 878): a restricted file still lists its
    // metadata, but only the assigned reviewer and super_admins may
    // download it; the flag rides the metadata so the UI can say so
    // before the download is attempted.
    attachments: (await attachments.listMetadata(row.id)).map((a) => ({
      ...a,
      canDownload: !a.restricted || reviewer.isSuper
        || (row.assigned_reviewer_id && String(row.assigned_reviewer_id) === String(user.id)),
      // G17-A9: toggling the restriction is the case owner's act (or a
      // super_admin's; anyone in scope while unclaimed), mirroring the
      // decide gate. The client disables the toggle when false; the
      // server re-checks in setAttachmentRestricted.
      canRestrict: !row.assigned_reviewer_id
        || String(row.assigned_reviewer_id) === String(user.id) || reviewer.isSuper,
    })),
    // D-1055 (Group 17 slice 6, 877): the reviewer-only private note.
    // Never present in any applicant view.
    privateNote: await privateNotes.getNote('access', row.id),
    // D-1045/D-1046/D-1047 (Group 17 slice 4, 867/868/869): the latest
    // information round as a response block: the question asked, the due
    // date, the two answer snapshots, and the fields that changed.
    // Null when the case never went through an information round.
    informationRound: rounds.responseView(row.capability, await rounds.latestRound(pool, row.id)),
    // WP-007: explicit approval conditions — the policy's activation
    // requirements next to the applicant's current verification facts.
    readiness: await require('./evidence').readinessFor(row.applicant_id),
  };
}

// D-1043: the linked duplicate's summary, or null. The FK is ON DELETE
// SET NULL, so the link can never dangle; the extra read is still
// guarded.
async function loadDuplicateOf(row) {
  if (!row.duplicate_of_id) return null;
  const { rows } = await pool.query(
    `SELECT r.id, r.applicant_id, r.status, r.submitted_at, r.decided_at, r.created_at,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS applicant_name
       FROM access_requests r JOIN users u ON u.id = r.applicant_id WHERE r.id = $1`,
    [row.duplicate_of_id],
  );
  const d = rows[0];
  if (!d) return null;
  return {
    id: String(d.id), applicantId: String(d.applicant_id), applicantName: d.applicant_name || null,
    status: d.status, submittedAt: d.submitted_at, decidedAt: d.decided_at, createdAt: d.created_at,
  };
}

const DECISION_ACTIONS = Object.freeze(['claim', 'escalate', 'request_information', 'approve', 'decline']);

async function decide(user, id, { action, expectedVersion, reasonCode = null, note = null, informationRequest = null, evidenceRevision = null, retainedScope = null, templateKey = null, dueDate = null } = {}, { idemKey = null } = {}) {
  if (!DECISION_ACTIONS.includes(action)) throw err(400, 'validation_failed', 'Unknown decision.', { fields: { decision: 'invalid' } });
  if (reasonCode != null && !lifecycle.isPublicReasonCode(reasonCode)) throw err(400, 'validation_failed', 'Unknown reason.', { fields: { reasonCode: 'invalid' } });
  // G17-A3: only a decline requires a public reason code. An information
  // request is not a decision, so it must not store one: the client used
  // to default it to review_complete and the applicant read "Review
  // complete." while their case was still open.
  if (action === 'decline' && !reasonCode) throw err(400, 'validation_failed', 'A reason is required.', { fields: { reasonCode: 'required' } });
  if (action === 'request_information' && (typeof informationRequest !== 'string' || !informationRequest.trim() || informationRequest.length > 1000)) {
    throw err(400, 'validation_failed', 'Tell the applicant what to add.', { fields: { informationRequest: 'required' } });
  }
  // D-1046 (Group 17 slice 4, 868): the due date is a calendar date
  // 1-90 days out; parsed up front so a bad date never burns an
  // idempotency key. Template scope is checked inside, against the
  // case's capability.
  const dueAt = action === 'request_information' ? rounds.parseDueDate(dueDate) : null;

  if (note != null && (typeof note !== 'string' || note.length > 2000)) throw err(400, 'validation_failed', 'Note too long.', { fields: { note: 'too_long' } });
  // D-1038: an escalation without a reason is unactionable — the next
  // reviewer would inherit a flag with no explanation. The reason rides
  // the existing internal note (1-1000 chars), not a public reason code.
  if (action === 'escalate' && (typeof note !== 'string' || !note.trim() || note.length > 1000)) {
    throw err(400, 'validation_failed', 'An escalation reason is required.', { fields: { note: 'required' } });
  }
  // 740 (D-783): retained scope is datasets/entities from the prior
  // audience the reviewer explicitly keeps. It is a shape with two
  // arrays, and it only applies to approvals — a decline or an
  // information request retains nothing.
  if (retainedScope != null) {
    if (typeof retainedScope !== 'object' || Array.isArray(retainedScope)
      || !Array.isArray(retainedScope.datasets) || !Array.isArray(retainedScope.entityIds)) {
      throw err(400, 'validation_failed', 'Retained scope must list datasets and entities.', { fields: { retainedScope: 'invalid' } });
    }
    if (action !== 'approve') throw err(400, 'validation_failed', 'Retained scope only applies to approvals.', { fields: { retainedScope: 'approve_only' } });
  }

  return idempotent(user.id, idemKey, `review:${action}`, String(id), { expectedVersion, reasonCode, note, informationRequest, evidenceRevision, retainedScope, templateKey, dueDate }, async (client) => {
    if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
    const { rows } = await client.query('SELECT * FROM access_requests WHERE id = $1 FOR UPDATE', [id]);
    const row = rows[0];
    // Authority re-resolved INSIDE the lock (revoked reviewers lose the write).
    const reviewer = await loadReviewer(user, client);
    const authority = row ? resolver.canReview(reviewer, row) : { allowed: false };
    if (!row || !authority.allowed) {
      if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
      // G17-A14: the capability was retired from the registry after the
      // application was filed. Approving it would dereference a missing
      // capability (and mint a grant for access that no longer exists),
      // so the approve is refused honestly instead of hiding the case
      // behind a 404 or crashing on cap.version.
      if (row && authority.reason === 'unknown_capability' && action === 'approve') {
        throw err(409, 'unknown_capability', 'This application type is no longer available, so it cannot be approved.');
      }
      throw err(404, 'access_request_not_found', 'Application not found.');
    }
    assertVersion(row, expectedVersion);
    const toStatus = lifecycle.reviewerNext(action, row.status);
    if (!toStatus) throw err(409, 'invalid_transition', 'This application cannot do that right now.', { current: access._internal.toApplicantSummary(row) });
    // D-1038: claim from in_review exists only for an escalated case
    // (no owner). Claiming a case someone else owns is a 409, never a
    // steal; the owner transfers it or decides it.
    if (action === 'claim' && row.status === 'in_review' && row.assigned_reviewer_id) {
      throw err(409, 'invalid_transition', 'This case is already claimed by another reviewer.');
    }
    // D-1038: escalation releases the claim, so only the owner (or a
    // super_admin, or anyone when the case is unclaimed) may escalate.
    // Otherwise a reviewer could push someone else's case back to the
    // pool just by escalating it.
    if (action === 'escalate' && row.assigned_reviewer_id
      && String(row.assigned_reviewer_id) !== String(user.id) && !reviewer.isSuper) {
      throw err(403, 'not_case_owner', 'Only the case owner or a super admin can escalate it.');
    }
    // G17-A1: a claim reserves the decision. Only the owner (or a
    // super_admin) may approve, decline or request information on a
    // claimed case; an unclaimed case may be decided by any in-scope
    // reviewer, mirroring the escalate gate above so the pool flow
    // keeps working. Self-review is already forbidden by canReview.
    if (['approve', 'decline', 'request_information'].includes(action) && row.assigned_reviewer_id
      && String(row.assigned_reviewer_id) !== String(user.id) && !reviewer.isSuper) {
      throw err(403, 'not_case_owner', 'Only the case owner or a super admin can decide it.');
    }
    if (evidenceRevision != null && evidenceRevision !== row.evidence_revision) {
      throw err(409, 'request_version_conflict', 'The applicant changed their answers.', { current: access._internal.toApplicantSummary(row) });
    }
    const cap = registry.getCapability(row.capability);
    let audienceChange = null;
    if (action === 'approve') {
      // G17-A14: defense in depth behind the authority check above; the
      // grant insert below reads cap.version, so a retired capability
      // must never reach it.
      if (!cap) throw err(409, 'unknown_capability', 'This application type is no longer available, so it cannot be approved.');
      // Re-validate against the CURRENT policy; a changed policy needs new facts.
      if (row.policy_version !== cap.version) throw err(409, 'policy_changed', 'The policy changed; request updated information first.');
      const check = lifecycle.validateAnswers(row.capability, row.answers || {}, { mode: 'submit' });
      if (!check.ok) throw err(409, 'policy_changed', 'The answers no longer meet the policy.', { fields: check.fields });
      const facts = await access.loadFacts(row.applicant_id, client);
      if (!resolver.accountActive(facts.user)) throw err(409, 'applicant_inactive', 'The applicant account is not active.');
    }

    // G17-A3: the stored public reason belongs to terminal decisions
    // only. An information request (and claim/escalate) stores none,
    // whatever the client sent.
    const publicReasonCode = action === 'approve' ? (reasonCode || 'review_complete')
      : action === 'decline' ? reasonCode : null;
    const decisionId = await writeDecision(client, row, {
      action, toStatus, actorId: user.id, actorType: 'reviewer', authority: authority.reason,
      reasonCode: publicReasonCode, note,
    });
    // D-1044/D-1046 (Group 17 slice 4, 866/868): asking for information
    // opens a round in the same transaction as the decision, so the
    // question, template, due date, and the answers as they stood when
    // asked can never disagree with the status change. The template key
    // is validated against the case's capability here; 'custom' and a
    // missing key both record no template.
    if (action === 'request_information') {
      if (!templates.isValid(templateKey, row.capability)) {
        throw err(400, 'validation_failed', 'Unknown question template.', { fields: { templateKey: 'invalid' } });
      }
      await rounds.createRound(client, {
        requestId: row.id,
        templateKey: templateKey === 'custom' ? null : (templateKey || null),
        question: informationRequest.trim(),
        askedBy: user.id,
        dueAt,
        answersSnapshot: row.answers || {},
      });
    }
    const { rows: updated } = await client.query(
      `UPDATE access_requests
          SET status = $2::varchar, version = version + 1, updated_at = NOW(),
              public_reason_code = $3::varchar,
              information_request = CASE WHEN $2::varchar = 'needs_information' THEN $4::varchar ELSE information_request END,
              assigned_reviewer_id = CASE WHEN $5::varchar = 'claim' THEN $6::uuid WHEN $5::varchar = 'escalate' THEN NULL ELSE assigned_reviewer_id END,
              escalated_at = CASE WHEN $5::varchar = 'escalate' THEN NOW() WHEN $5::varchar = 'claim' THEN NULL ELSE escalated_at END,
              escalation_reason = CASE WHEN $5::varchar = 'escalate' THEN $7::varchar WHEN $5::varchar = 'claim' THEN NULL ELSE escalation_reason END,
              escalated_by = CASE WHEN $5::varchar = 'escalate' THEN $6::uuid WHEN $5::varchar = 'claim' THEN NULL ELSE escalated_by END,
              decided_at = CASE WHEN $2::varchar IN ('approved','declined') THEN NOW() ELSE decided_at END
        WHERE id = $1 RETURNING *`,
      [row.id, toStatus, publicReasonCode,
        informationRequest ? informationRequest.trim() : null, action, user.id,
        action === 'escalate' && note ? note.trim() : null],
    );

    let grantId = null;
    if (action === 'approve') {
      const { rows: g } = await client.query(
        `INSERT INTO access_grants
           (user_id, capability, subject_type, subject_id, subject_key, status, provenance,
            source_request_id, source_decision_id, policy_version, granted_by)
         VALUES ($1,$2,$3,$4,$5,'active','request',$6,$7,$8,$9)
         ON CONFLICT (user_id, capability, subject_key) DO UPDATE
           SET status = 'active', provenance = 'request', source_request_id = EXCLUDED.source_request_id,
               source_decision_id = EXCLUDED.source_decision_id, policy_version = EXCLUDED.policy_version,
               granted_by = EXCLUDED.granted_by, granted_at = NOW(), status_changed_at = NOW(),
               -- G17-B19: a fresh approval clears any past expires_at, or the
               -- resolver keeps denying an approved holder (B12 expiry source
               -- is still Emile's call; no expiry is invented here).
               expires_at = NULL,
               status_changed_by = EXCLUDED.granted_by, status_reason_code = 'review_complete',
               version = access_grants.version + 1, updated_at = NOW()
         RETURNING id`,
        [row.applicant_id, row.capability, row.subject_type, row.subject_id, row.subject_key,
          row.id, decisionId, cap.version, user.id],
      );
      grantId = g[0].id;
      // D-1934: a grant for this capability supersedes any other open draft
      // for it (the approved request itself is already 'approved', so this
      // only ever catches a second draft, e.g. another subject key that the
      // one-open index did not block).
      await withdrawOpenDraftsForGrant(client, {
        userId: row.applicant_id,
        capability: row.capability,
        subjectKey: row.subject_key,
        grantId,
      });
      if (row.capability === 'investor.reporting') {
        const answers = row.answers || {};
        const datasets = (Array.isArray(answers.requestedReports) ? answers.requestedReports : [])
          .map((value) => String(value).trim().toLowerCase())
          .filter((value, index, values) => INVESTOR_DATASETS.has(value) && values.indexOf(value) === index);
        if (!datasets.length) throw err(409, 'policy_changed', 'The investor audience must request at least one supported report.');
        // D-772 (729): remember the previous audience row so the notice
        // can say whether this approval granted access or changed it.
        const { rows: priorAudience } = await client.query(
          `SELECT datasets, entity_ids, audience_key FROM investor_reporting_audiences WHERE grant_id = $1`,
          [grantId],
        );
        // G-45: snapshot the applicant's position scope on the audience row
        // (live positions, commitments, and participation applications).
        // The franchise dataset filters by these ids; a re-approval
        // refreshes the snapshot.
        const scope = await access.resolveInvestorScope(row.applicant_id, client);
        // 740 (D-783): retained scope — datasets/entities from the prior
        // audience the reviewer explicitly keeps. The new audience
        // otherwise comes only from the applicant's requestedReports and
        // live positions, so a dataset the applicant dropped or an entity
        // whose position closed would silently disappear. Retention is an
        // explicit reviewer act: nothing is retained by default, and
        // anything retained must already be in the prior audience.
        let retainedDatasets = [];
        let retainedEntityIds = [];
        if (retainedScope != null) {
          const priorRow = priorAudience[0] || null;
          if (!priorRow) throw err(400, 'validation_failed', 'There is no prior audience to retain scope from.', { fields: { retainedScope: 'no_prior_audience' } });
          const priorDatasets = new Set((priorRow.datasets || []).map((value) => String(value)));
          const priorEntityIds = new Set((priorRow.entity_ids || []).map(Number).filter(Number.isFinite));
          retainedDatasets = retainedScope.datasets.map((value) => String(value).trim().toLowerCase());
          retainedEntityIds = retainedScope.entityIds.map(Number);
          for (const dataset of retainedDatasets) {
            if (!INVESTOR_DATASETS.has(dataset) || !priorDatasets.has(dataset)) throw err(400, 'validation_failed', 'Retained datasets must come from the prior audience.', { fields: { retainedScope: 'invalid_dataset' } });
          }
          for (const entityId of retainedEntityIds) {
            if (!Number.isFinite(entityId) || !priorEntityIds.has(entityId)) throw err(400, 'validation_failed', 'Retained entities must come from the prior audience.', { fields: { retainedScope: 'invalid_entity' } });
          }
        }
        const finalDatasets = [...new Set([...datasets, ...retainedDatasets])];
        const finalEntityIds = [...new Set([...scope.entityIds, ...retainedEntityIds])];
        await client.query(
          `INSERT INTO investor_reporting_audiences (user_id, grant_id, audience_key, datasets, entity_ids, opportunity_ids)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (grant_id) DO UPDATE
             SET user_id = EXCLUDED.user_id, audience_key = EXCLUDED.audience_key,
                 datasets = EXCLUDED.datasets, entity_ids = EXCLUDED.entity_ids,
                 opportunity_ids = EXCLUDED.opportunity_ids, status = 'active', revoked_at = NULL, updated_at = NOW()`,
          [row.applicant_id, grantId, String(answers.audience || '').trim(), finalDatasets, finalEntityIds, scope.opportunityIds],
        );
        const prior = priorAudience[0] || null;
        // pg returns BIGINT[] elements as strings while resolveInvestorScope
        // returns numbers; compare as strings so a re-approval with the
        // same entities does not read as a change (740, D-783).
        const sameIds = (a, b) => JSON.stringify([...(a || [])].map(String).sort()) === JSON.stringify([...(b || [])].map(String).sort());
        const audienceKey = String(answers.audience || '').trim();
        if (!prior) {
          audienceChange = { kind: 'granted', datasets: finalDatasets, entityIds: finalEntityIds, decisionId, userId: row.applicant_id };
        } else if (!sameIds(prior.datasets, finalDatasets) || !sameIds(prior.entity_ids, finalEntityIds) || prior.audience_key !== audienceKey) {
          audienceChange = { kind: 'changed', datasets: finalDatasets, entityIds: finalEntityIds, decisionId, userId: row.applicant_id };
        }
        // An identical re-approval sends no notice: the holder's access
        // did not change, and the approval notice already told them.
        // 739 (D-782): when the audience did change, record the event
        // in the same transaction, so the holder's access history can
        // show what changed and when — the upsert above keeps only the
        // latest snapshot, never the change itself.
        if (audienceChange) {
          await client.query(
            `INSERT INTO investor_reporting_audience_events (user_id, grant_id, kind, datasets, entity_ids, decision_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [row.applicant_id, grantId, audienceChange.kind, JSON.stringify(finalDatasets), finalEntityIds, decisionId],
          );
        }
      }
    }
    if (['approve', 'decline', 'request_information'].includes(action)) {
      await enqueue(client, {
        eventType: `access_request.${toStatus}`,
        userId: row.applicant_id,
        requestId: row.id,
        grantId,
        payload: { capability: row.capability, reasonCode: updated[0].public_reason_code },
        dedupeKey: `decision:${decisionId}`,
      });
    }
    await access.bumpProjection(client, row.applicant_id);
    // The UPDATE ... RETURNING row carries no joined names (assignee,
    // applicant); re-read through REVIEW_SELECT so the response view
    // matches what GET returns.
    const { rows: viewRows } = await client.query(`${REVIEW_SELECT} WHERE r.id = $1`, [row.id]);
    const view = toReviewerView(viewRows[0] || updated[0]);
    // D-1045 (Group 17 slice 4, 867): the decide response carries the
    // open round, so the panel can render the response block without a
    // second read. Null when no round is open.
    const round = await rounds.openRound(client, row.id);
    return { status: 200, body: { request: view, grantId: grantId ? String(grantId) : null, audienceChange, informationRound: round ? rounds.responseView(row.capability, round) : null } };
  });
}

/**
 * D-1035 (Group 17 slice 2, 857): move a claimed case to another eligible
 * reviewer. The actor must be the current owner or a super_admin; the
 * target must be an active admin/super_admin who can review the case and
 * must not be the applicant. Status does not change; the transfer is
 * written to the immutable decision history with the actor's note, and
 * the controller notifies the new owner after this commits (D-1037).
 */
async function transferCase(user, id, { toReviewerId, expectedVersion, note = null } = {}, { idemKey = null } = {}) {
  return idempotent(user.id, idemKey, 'review:transfer', String(id), { toReviewerId, expectedVersion, note }, async (client) => {
    if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
    if (!toReviewerId || !/^[0-9a-f-]{36}$/i.test(String(toReviewerId))) {
      throw err(400, 'validation_failed', 'A new owner is required.', { fields: { toReviewerId: 'required' } });
    }
    if (note != null && (typeof note !== 'string' || note.length > 2000)) throw err(400, 'validation_failed', 'Note too long.', { fields: { note: 'too_long' } });
    const { rows } = await client.query('SELECT * FROM access_requests WHERE id = $1 FOR UPDATE', [id]);
    const row = rows[0];
    // Authority re-resolved INSIDE the lock (revoked reviewers lose the write).
    const reviewer = await loadReviewer(user, client);
    const authority = row ? resolver.canReview(reviewer, row) : { allowed: false };
    if (!row || !authority.allowed) {
      if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
      throw err(404, 'access_request_not_found', 'Application not found.');
    }
    assertVersion(row, expectedVersion);
    if (!['submitted', 'in_review'].includes(row.status)) {
      throw err(409, 'invalid_transition', 'This application cannot be transferred right now.', { current: access._internal.toApplicantSummary(row) });
    }
    if (!row.assigned_reviewer_id) {
      throw err(409, 'case_unassigned', 'This case has no owner to transfer from. Claim it first.');
    }
    if (String(row.assigned_reviewer_id) !== String(user.id) && !reviewer.isSuper) {
      throw err(403, 'not_case_owner', 'Only the case owner or a super admin can transfer it.');
    }
    if (String(toReviewerId) === String(row.assigned_reviewer_id)) {
      throw err(409, 'already_assigned', 'This case is already assigned to that reviewer.');
    }
    // The target must be a live reviewer for this case: an active
    // admin/super_admin with the capability's review permission, never
    // the applicant. canReview answers scope and self-review together.
    const { rows: targetRows } = await client.query(
      `SELECT id FROM users WHERE id = $1 AND role IN ('admin', 'super_admin')
          AND is_active = TRUE AND deleted_at IS NULL AND (is_banned IS NULL OR is_banned = FALSE)`,
      [toReviewerId],
    );
    if (!targetRows.length) throw err(400, 'validation_failed', 'The new owner must be an active reviewer.', { fields: { toReviewerId: 'invalid' } });
    const target = await loadReviewer({ id: toReviewerId }, client);
    const targetAuthority = resolver.canReview(target, row);
    if (!targetAuthority.allowed) {
      if (targetAuthority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'The new owner cannot be the applicant.');
      throw err(403, 'decision_not_permitted', 'The new owner cannot review this case.');
    }
    const decisionId = await writeDecision(client, row, {
      action: 'transfer', toStatus: row.status, actorId: user.id, actorType: 'reviewer',
      authority: authority.reason, note: note ? note.trim() : null,
    });
    const { rows: updated } = await client.query(
      `UPDATE access_requests
          SET assigned_reviewer_id = $2::uuid, version = version + 1, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [row.id, toReviewerId],
    );
    // Same joined re-read as decide(): the UPDATE row carries no
    // assigned_reviewer_name, and the controller notifies the new owner
    // from this view.
    const { rows: viewRows } = await client.query(`${REVIEW_SELECT} WHERE r.id = $1`, [row.id]);
    return { status: 200, body: { request: toReviewerView(viewRows[0] || updated[0]), decisionId } };
  });
}

/**
 * D-1035: reviewers eligible to own this case, for the transfer picker.
 * Active admin/super_admin users who can review the case, excluding the
 * applicant (canReview) and the current owner (transferring to the same
 * owner is a 409, so the picker never offers it).
 */
async function listEligibleReviewers(user, id) {
  if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
  const reviewer = await loadReviewer(user);
  const { rows } = await pool.query('SELECT * FROM access_requests WHERE id = $1', [id]);
  const row = rows[0];
  if (!row || !resolver.canReview(reviewer, row).allowed) throw err(404, 'access_request_not_found', 'Application not found.');
  const { rows: users } = await pool.query(
    `SELECT id, first_name, last_name, ${contactRead.encrypted?'':'email, '}role FROM users
      WHERE role IN ('admin', 'super_admin') AND is_active = TRUE AND deleted_at IS NULL
        AND (is_banned IS NULL OR is_banned = FALSE)
      ORDER BY first_name, last_name, ${contactRead.encrypted?'id':'email'}`,
  );
  const out = [];
  for (const u of users) {
    if (row.assigned_reviewer_id && String(u.id) === String(row.assigned_reviewer_id)) continue;
    const target = await loadReviewer({ id: u.id });
    if (!target.role) continue;
    if (!resolver.canReview(target, row).allowed) continue;
    const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
    out.push({ id: String(u.id), displayName: name || (contactRead.encrypted?String(u.id):u.email), role: u.role });
  }
  return { reviewers: out };
}

/**
 * D-1047 (Group 17 slice 4, 869): remind the applicant that their case
 * waits on information. Only the case owner (or a super_admin) may
 * nudge, only while the case is needs_information with an open round,
 * and only once per 24 hours counted from the later of the ask and the
 * last reminder. The reminder is recorded on the round and in the
 * immutable decision history as a 'remind' action, and the applicant is
 * re-sent the needs-information notice through the access outbox (same
 * copy, a dedupe key binding this round and count, so a replay never
 * double-sends). The row version bumps so a reviewer holding the case
 * open re-reads before deciding.
 */
async function remind(user, id, { expectedVersion } = {}, { idemKey = null } = {}) {
  return idempotent(user.id, idemKey, 'review:remind', String(id), { expectedVersion }, async (client) => {
    if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
    const { rows } = await client.query('SELECT * FROM access_requests WHERE id = $1 FOR UPDATE', [id]);
    const row = rows[0];
    const reviewer = await loadReviewer(user, client);
    const authority = row ? resolver.canReview(reviewer, row) : { allowed: false };
    if (!row || !authority.allowed) {
      if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
      throw err(404, 'access_request_not_found', 'Application not found.');
    }
    assertVersion(row, expectedVersion);
    if (row.status !== 'needs_information') {
      throw err(409, 'invalid_transition', 'This application is not waiting on information.', { current: access._internal.toApplicantSummary(row) });
    }
    // Like escalation, a reminder is the owner's act: another reviewer
    // cannot nudge someone else's case.
    if (row.assigned_reviewer_id && String(row.assigned_reviewer_id) !== String(user.id) && !reviewer.isSuper) {
      throw err(403, 'not_case_owner', 'Only the case owner or a super admin can send a reminder.');
    }
    const round = await rounds.openRound(client, row.id);
    if (!round) throw err(409, 'no_open_round', 'This case has no open information request to remind about.');
    const nextAt = rounds.nextReminderAt(round);
    if (nextAt && nextAt.getTime() > Date.now()) {
      throw err(409, 'reminder_too_soon', 'A reminder was already sent recently.', { fields: { nextAllowedAt: nextAt.toISOString() } });
    }
    await writeDecision(client, row, {
      action: 'remind', toStatus: row.status, actorId: user.id, actorType: 'reviewer',
      authority: authority.reason,
    });
    const reminded = await rounds.recordReminder(client, row.id);
    await client.query(
      'UPDATE access_requests SET version = version + 1, updated_at = NOW() WHERE id = $1',
      [row.id],
    );
    await enqueue(client, {
      eventType: 'access_request.needs_information',
      userId: row.applicant_id,
      requestId: row.id,
      payload: { capability: row.capability },
      dedupeKey: `info-reminder:${round.id}:${reminded.reminderCount}`,
    });
    const { rows: viewRows } = await client.query(`${REVIEW_SELECT} WHERE r.id = $1`, [row.id]);
    const view = toReviewerView(viewRows[0] || row);
    // D-1045 (Group 17 slice 4, 867): the remind response carries the
    // round with its new count, so the panel can render it without a
    // second read.
    const refreshed = await rounds.openRound(client, row.id);
    return { status: 200, body: { request: view, reminderCount: reminded.reminderCount, nextReminderAt: rounds.nextReminderAt(reminded).toISOString(), informationRound: refreshed ? rounds.responseView(row.capability, refreshed) : null } };
  });
}

/**
 * D-1054 (Group 17 slice 6, 876): correct the public reason on a decided
 * case. The applicant was already told a reason, so the correction is
 * recorded in the immutable history, bumps the version (stale views
 * re-read), and re-notifies the applicant with the corrected reason —
 * same decided event, a new dedupe key, so the notice is never a silent
 * rewrite of what the applicant was told. Only approved/declined cases
 * have a reason to correct.
 */
async function editPublicReason(user, id, { reasonCode, expectedVersion } = {}, { idemKey = null } = {}) {
  if (reasonCode != null && !lifecycle.isPublicReasonCode(reasonCode)) throw err(400, 'validation_failed', 'Unknown reason.', { fields: { reasonCode: 'invalid' } });
  if (!reasonCode) throw err(400, 'validation_failed', 'A reason is required.', { fields: { reasonCode: 'required' } });
  return idempotent(user.id, idemKey, 'review:edit-public-reason', String(id), { reasonCode, expectedVersion }, async (client) => {
    if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
    const { rows } = await client.query('SELECT * FROM access_requests WHERE id = $1 FOR UPDATE', [id]);
    const row = rows[0];
    const reviewer = await loadReviewer(user, client);
    const authority = row ? resolver.canReview(reviewer, row) : { allowed: false };
    if (!row || !authority.allowed) {
      if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
      throw err(404, 'access_request_not_found', 'Application not found.');
    }
    assertVersion(row, expectedVersion);
    if (row.status !== 'approved' && row.status !== 'declined') {
      throw err(409, 'invalid_transition', 'Only a decided application has a public reason to correct.', { current: access._internal.toApplicantSummary(row) });
    }
    const decisionId = await writeDecision(client, row, {
      action: 'edit_public_reason', toStatus: row.status, actorId: user.id, actorType: 'reviewer',
      authority: authority.reason, reasonCode,
    });
    const { rows: updated } = await client.query(
      `UPDATE access_requests
          SET public_reason_code = $2::varchar, version = version + 1, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [row.id, reasonCode],
    );
    await enqueue(client, {
      eventType: `access_request.${row.status}`,
      userId: row.applicant_id,
      requestId: row.id,
      payload: { capability: row.capability, reasonCode },
      dedupeKey: `reason-edit:${decisionId}`,
    });
    await access.bumpProjection(client, row.applicant_id);
    const { rows: viewRows } = await client.query(`${REVIEW_SELECT} WHERE r.id = $1`, [row.id]);
    const view = toReviewerView(viewRows[0] || updated[0]);
    return { status: 200, body: { request: view, decisionId: String(decisionId) } };
  });
}

/**
 * D-1055 (Group 17 slice 6, 877): save the reviewer-only private note.
 * No version bump, no history row: the note is working text, not a case
 * transition, and a history row would force a version bump on every
 * save. The notes table's updated_by/updated_at is the audit trail.
 */
async function savePrivateNote(user, id, { note, expectedVersion } = {}) {
  if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
  const reviewer = await loadReviewer(user);
  const { rows } = await pool.query('SELECT * FROM access_requests WHERE id = $1', [id]);
  const row = rows[0];
  if (!row || !resolver.canReview(reviewer, row).allowed) {
    if (row && resolver.canReview(reviewer, row).reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
    throw err(404, 'access_request_not_found', 'Application not found.');
  }
  // G17-B11: expectedVersion is the note version the reviewer read
  // (null when there was no note). A mismatch 409s with the current
  // note instead of silently overwriting another reviewer's save.
  const saved = await privateNotes.saveNote('access', row.id, user.id, note, pool, { expectedVersion });
  return { status: 200, body: { privateNote: saved } };
}

/**
 * D-1056 (Group 17 slice 6, 878): mark an attachment restricted, or
 * lift the restriction. A restricted file downloads only for the
 * assigned reviewer and super_admins; the metadata still lists for
 * every in-scope reviewer, with the flag. The change is recorded in
 * the immutable history and bumps the case version, like attach/detach.
 */
async function setAttachmentRestricted(user, requestId, attachmentId, { restricted } = {}, { idemKey = null } = {}) {
  if (typeof restricted !== 'boolean') throw err(400, 'validation_failed', 'restricted must be true or false.', { fields: { restricted: 'invalid' } });
  return idempotent(user.id, idemKey, 'review:attachment-restrict', `${requestId}:${attachmentId}`, { restricted }, async (client) => {
    if (!/^\d{1,18}$/.test(String(requestId))) throw err(404, 'access_request_not_found', 'Application not found.');
    const { rows } = await client.query('SELECT * FROM access_requests WHERE id = $1 FOR UPDATE', [requestId]);
    const row = rows[0];
    const reviewer = await loadReviewer(user, client);
    const authority = row ? resolver.canReview(reviewer, row) : { allowed: false };
    if (!row || !authority.allowed) {
      if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
      throw err(404, 'access_request_not_found', 'Application not found.');
    }
    // G17-A9: the restriction toggle bumps the case version and writes
    // history, so it is the case owner's act like decide/escalate. A
    // non-owner in scope could otherwise churn another reviewer's case
    // (and lock the owner out of a restricted file's download by
    // restricting it, or expose it by lifting the restriction).
    if (row.assigned_reviewer_id
      && String(row.assigned_reviewer_id) !== String(user.id) && !reviewer.isSuper) {
      throw err(403, 'not_case_owner', 'Only the case owner or a super admin can change file restrictions.');
    }
    const attachment = await attachments.getRow(requestId, attachmentId, client);
    if (!attachment) throw err(404, 'attachment_not_found', 'File not found.');
    if (!!attachment.restricted === restricted) {
      return { status: 200, body: { attachment: attachments.toMetadata(attachment) } };
    }
    await writeDecision(client, row, {
      action: restricted ? 'restrict_attachment' : 'unrestrict_attachment',
      toStatus: row.status, actorId: user.id, actorType: 'reviewer',
      authority: authority.reason, note: attachment.file_name,
    });
    const { rows: updated } = await client.query(
      `UPDATE access_request_attachments
          SET restricted = $2, restricted_by = $3, restricted_at = CASE WHEN $2 THEN NOW() ELSE NULL END
        WHERE id = $1 RETURNING *`,
      [attachment.id, restricted, restricted ? user.id : null],
    );
    await client.query(
      'UPDATE access_requests SET version = version + 1, updated_at = NOW() WHERE id = $1',
      [row.id],
    );
    const meta = attachments.toMetadata(updated[0]);
    return { status: 200, body: { attachment: { ...meta, canDownload: !meta.restricted || reviewer.isSuper || (row.assigned_reviewer_id && String(row.assigned_reviewer_id) === String(user.id)) } } };
  });
}

/**
 * D-1057 (Group 17 slice 6, 879): the disclosure preview — exactly what
 * the applicant will see, built from the same applicant view and receipt
 * the applicant reads, plus a withheld list naming what stays private.
 * Read-only: nothing is written, nothing is notified.
 */
async function getDisclosurePreview(user, id) {
  if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
  const reviewer = await loadReviewer(user);
  const { rows } = await pool.query('SELECT * FROM access_requests WHERE id = $1', [id]);
  const row = rows[0];
  if (!row || !resolver.canReview(reviewer, row).allowed) throw err(404, 'access_request_not_found', 'Application not found.');
  const view = access._internal.toApplicantView(row);
  const receipt = (row.status === 'approved' || row.status === 'declined')
    ? await access._internal.buildReceipt(row) : null;
  const { rows: historyRows } = await pool.query(
    `SELECT COUNT(*)::bigint AS n,
            COUNT(*) FILTER (WHERE internal_note IS NOT NULL)::bigint AS notes
       FROM access_request_decisions WHERE request_id = $1`,
    [row.id],
  );
  const { rows: attRows } = await pool.query(
    'SELECT COUNT(*) FILTER (WHERE restricted)::bigint AS n FROM access_request_attachments WHERE request_id = $1',
    [row.id],
  );
  const note = await privateNotes.getNote('access', row.id);
  return {
    applicantView: view,
    receipt,
    withheld: {
      privateNotePresent: note != null,
      reviewerIdentity: true,
      historyRows: Number(historyRows[0].n),
      // The applicant sees every history action but never the note text:
      // the count of history rows carrying an internal note.
      internalHistoryRows: Number(historyRows[0].notes),
      restrictedAttachments: Number(attRows[0].n),
    },
  };
}

/** D-1058 (Group 17 slice 6, 880): the retention summary for the case. */
async function getRetention(user, id) {
  if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
  const reviewer = await loadReviewer(user);
  const { rows } = await pool.query('SELECT * FROM access_requests WHERE id = $1', [id]);
  const row = rows[0];
  if (!row || !resolver.canReview(reviewer, row).allowed) throw err(404, 'access_request_not_found', 'Application not found.');
  return retention.summary(await retention.accessCounts(row.id));
}

/** D-1044 (Group 17 slice 4, 866): the question templates for a capability. */
async function listQuestionTemplates(user, capability) {
  const reviewer = await loadReviewer(user);
  const allowed = reviewableCapabilities(reviewer);
  if (!allowed.length) throw err(403, 'decision_not_permitted', 'You cannot review access applications.');
  if (!capability || !registry.getCapability(capability)) throw err(400, 'validation_failed', 'Unknown capability.', { fields: { capability: 'invalid' } });
  if (!allowed.includes(capability)) throw err(403, 'decision_not_permitted', 'You cannot review that application type.');
  return { templates: templates.listFor(capability) };
}

/**
 * D-1043 (Group 17 slice 3, 865): link this case to one of its
 * duplicates. The target must be the same kind of application on the
 * same subject — a duplicate is the same ask, not a lookalike. The link
 * is recorded on the row and in the immutable decision history, and it
 * bumps the case version, so a reviewer who opened the case before the
 * link gets a version conflict and re-reads. Linking is metadata, not
 * a decision, so it is allowed in any status.
 */
async function linkDuplicate(user, id, { duplicateOfId, expectedVersion, note = null } = {}, { idemKey = null } = {}) {
  return idempotent(user.id, idemKey, 'review:link-duplicate', String(id), { duplicateOfId, expectedVersion, note }, async (client) => {
    if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
    if (!/^\d{1,18}$/.test(String(duplicateOfId))) {
      throw err(400, 'validation_failed', 'A duplicate case is required.', { fields: { duplicateOfId: 'required' } });
    }
    if (note != null && (typeof note !== 'string' || note.length > 2000)) throw err(400, 'validation_failed', 'Note too long.', { fields: { note: 'too_long' } });
    const { rows } = await client.query('SELECT * FROM access_requests WHERE id = $1 FOR UPDATE', [id]);
    const row = rows[0];
    // Authority re-resolved INSIDE the lock (revoked reviewers lose the write).
    const reviewer = await loadReviewer(user, client);
    const authority = row ? resolver.canReview(reviewer, row) : { allowed: false };
    if (!row || !authority.allowed) {
      if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
      throw err(404, 'access_request_not_found', 'Application not found.');
    }
    assertVersion(row, expectedVersion);
    if (String(duplicateOfId) === String(row.id)) {
      throw err(400, 'validation_failed', 'A case cannot be its own duplicate.', { fields: { duplicateOfId: 'invalid' } });
    }
    const { rows: targetRows } = await client.query('SELECT * FROM access_requests WHERE id = $1', [duplicateOfId]);
    const target = targetRows[0];
    if (!target) throw err(404, 'access_request_not_found', 'Duplicate case not found.');
    if (target.capability !== row.capability || target.subject_key !== row.subject_key) {
      throw err(400, 'validation_failed', 'A duplicate must be the same kind of application on the same subject.', { fields: { duplicateOfId: 'not_a_duplicate' } });
    }
    // G17-A13: refuse any link that closes a circle, not only a direct
    // 2-cycle. Walk the target's duplicate chain (A -> B -> C); linking
    // this case to the target closes a cycle when the walk reaches this
    // case. UNION (not UNION ALL) deduplicates, so a pre-existing cycle
    // in stored data terminates instead of recursing forever.
    const { rows: chain } = await client.query(
      `WITH RECURSIVE chain AS (
         SELECT id, duplicate_of_id FROM access_requests WHERE id = $1
         UNION
         SELECT r.id, r.duplicate_of_id FROM access_requests r
           JOIN chain c ON r.id = c.duplicate_of_id
       ) SELECT id FROM chain`,
      [duplicateOfId],
    );
    if (chain.some((r) => String(r.id) === String(row.id))) {
      throw err(409, 'duplicate_cycle', 'Those cases already link in a circle.');
    }
    // Linking to the same target twice is a no-op, not a second history row.
    if (row.duplicate_of_id && String(row.duplicate_of_id) === String(duplicateOfId)) {
      const { rows: viewRows } = await client.query(`${REVIEW_SELECT} WHERE r.id = $1`, [row.id]);
      return { status: 200, body: { request: toReviewerView(viewRows[0] || row) } };
    }
    await writeDecision(client, row, {
      action: 'link_duplicate', toStatus: row.status, actorId: user.id, actorType: 'reviewer',
      authority: authority.reason, note: note ? note.trim() : null,
    });
    await client.query(
      `UPDATE access_requests SET duplicate_of_id = $2::bigint, version = version + 1, updated_at = NOW() WHERE id = $1`,
      [row.id, duplicateOfId],
    );
    const { rows: viewRows } = await client.query(`${REVIEW_SELECT} WHERE r.id = $1`, [row.id]);
    return { status: 200, body: { request: toReviewerView(viewRows[0]) } };
  });
}

/** D-1043: clear the duplicate link. Same guards as linking; a case with no link 409s. */
async function unlinkDuplicate(user, id, { expectedVersion } = {}, { idemKey = null } = {}) {
  return idempotent(user.id, idemKey, 'review:unlink-duplicate', String(id), { expectedVersion }, async (client) => {
    if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
    const { rows } = await client.query('SELECT * FROM access_requests WHERE id = $1 FOR UPDATE', [id]);
    const row = rows[0];
    const reviewer = await loadReviewer(user, client);
    const authority = row ? resolver.canReview(reviewer, row) : { allowed: false };
    if (!row || !authority.allowed) {
      if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own application.');
      throw err(404, 'access_request_not_found', 'Application not found.');
    }
    assertVersion(row, expectedVersion);
    if (!row.duplicate_of_id) throw err(409, 'not_linked', 'This case is not linked to a duplicate.');
    await writeDecision(client, row, {
      action: 'unlink_duplicate', toStatus: row.status, actorId: user.id, actorType: 'reviewer',
      authority: authority.reason,
    });
    await client.query(
      `UPDATE access_requests SET duplicate_of_id = NULL, version = version + 1, updated_at = NOW() WHERE id = $1`,
      [row.id],
    );
    const { rows: viewRows } = await client.query(`${REVIEW_SELECT} WHERE r.id = $1`, [row.id]);
    return { status: 200, body: { request: toReviewerView(viewRows[0]) } };
  });
}

/**
 * D-1040 (Group 17 slice 3, 862): a reviewer downloads one supporting
 * file. Scope-checked like the detail read; the signed URL is minted
 * here, never stored, and the storage key never reaches the client.
 */
async function authorizedAttachment(user, requestId, attachmentId) {
  if (!/^\d{1,18}$/.test(String(requestId))) throw err(404, 'access_request_not_found', 'Application not found.');
  const reviewer = await loadReviewer(user);
  const { rows } = await pool.query('SELECT * FROM access_requests WHERE id = $1', [requestId]);
  const row = rows[0];
  if (!row || !resolver.canReview(reviewer, row).allowed) throw err(404, 'access_request_not_found', 'Application not found.');
  const attachment = await attachments.getRow(requestId, attachmentId);
  if (!attachment) throw err(404, 'attachment_not_found', 'File not found.');
  // Existing restricted-file rule: only the assigned reviewer or super admin.
  if (attachment.restricted && !reviewer.isSuper
    && String(row.assigned_reviewer_id || '') !== String(user.id)) {
    throw err(403, 'attachment_restricted', 'This file is restricted to the assigned reviewer.');
  }
  return attachment;
}

async function attachmentDownload(user, requestId, attachmentId, {content=false}={}) {
  const encryption=require('../../security/accessRequestAttachmentEncryption');
  if(content && !encryption.READ_ACCESS_REQUEST_ATTACHMENT) throw err(404,'attachment_not_found','File not found.');
  const attachment=await authorizedAttachment(user,requestId,attachmentId);
  const metadata={fileName:attachment.file_name,mimeType:attachment.mime_type,sizeBytes:Number(attachment.size_bytes)};
  if(!encryption.READ_ACCESS_REQUEST_ATTACHMENT) {
    return {...metadata,downloadUrl:await attachments.getSignedDownloadUrl(attachment.storage_key)};
  }
  if(!encryption.metadataReady(attachment)) throw encryption.failure();
  if(!content)return {...metadata,downloadUrl:null,downloadAuthenticated:true};
  const stream=await encryption.downloadShadow({
    row:attachment,storage:require('../../utils/storage'),
    authorizeRelease:async()=>{
      const current=await authorizedAttachment(user,requestId,attachmentId);
      for(const field of ['id','request_id','uploaded_by','storage_key','file_name','mime_type','size_bytes','encrypted_storage_key','encrypted_payload_format','encrypted_at']) {
        if(String(current[field])!==String(attachment[field]))throw encryption.failure();
      }
    },
  });
  return {...metadata,stream};
}

const GRANT_TRANSITIONS = Object.freeze({
  revoke: { from: ['active', 'suspended'], to: 'revoked' },
  suspend: { from: ['active'], to: 'suspended' },
  reinstate: { from: ['suspended'], to: 'active' },
  // D-1066 (Group 17 slice 8, 888): marking a grant expired only aligns
  // the stored status with what the resolver already enforces (a grant
  // past expires_at is denied at read time). D-1434 (G17-B1): it is still
  // not a removal, but it now notifies the holder and unpublishes the
  // holder's tool listings, mirroring revoke, because the listings would
  // otherwise go live again on a later re-grant without the
  // return-to-availability checklist.
  expire: { from: ['active', 'suspended'], to: 'expired' },
});

async function changeGrant(user, grantId, { action, expectedVersion, reasonCode } = {}, { idemKey = null } = {}) {
  const t = GRANT_TRANSITIONS[action];
  if (!t) throw err(400, 'validation_failed', 'Unknown action.', { fields: { action: 'invalid' } });
  if (!reasonCode || !lifecycle.isPublicReasonCode(reasonCode)) throw err(400, 'validation_failed', 'A reason is required.', { fields: { reasonCode: 'required' } });
  return idempotent(user.id, idemKey, `grant:${action}`, String(grantId), { expectedVersion, reasonCode }, async (client) => {
    if (!/^\d{1,18}$/.test(String(grantId))) throw err(404, 'access_grant_not_found', 'Not found.');
    const { rows } = await client.query('SELECT * FROM access_grants WHERE id = $1 FOR UPDATE', [grantId]);
    const g = rows[0];
    const reviewer = await loadReviewer(user, client);
    const authority = g ? resolver.canReview(reviewer, { applicant_id: g.user_id, capability: g.capability }) : { allowed: false };
    if (!g || !authority.allowed) {
      if (g && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot change your own access.');
      throw err(404, 'access_grant_not_found', 'Not found.');
    }
    if (g.version !== expectedVersion) throw err(409, 'grant_version_conflict', 'This access changed since you opened it.');
    if (!t.from.includes(g.status)) throw err(409, 'invalid_transition', 'This access cannot do that right now.');
    // D-1283 (G17-B1): marking a grant expired only aligns the stored
    // status with what the resolver already enforces. Expiring a live
    // grant would be a silent soft-revoke, so expire is gated on a past
    // expires_at; to end a live grant, revoke it instead.
    if (action === 'expire' && !(g.expires_at && new Date(g.expires_at).getTime() <= Date.now())) {
      throw err(409, 'grant_not_expired', 'Only a grant past its expiry can be marked expired; revoke a live grant instead.');
    }
    // D-2106 (G17-B20): reinstating a suspended grant that is already
    // past expires_at used to report success and notify "access
    // restored" while the resolver kept denying it. Refuse truthfully
    // and direct the reviewer to expire it and re-grant through the
    // normal approval path. expires_at is never silently cleared
    // here: that would resurrect expired access by guess.
    if (action === 'reinstate' && g.expires_at && new Date(g.expires_at).getTime() <= Date.now()) {
      throw err(409, 'grant_expired', 'This access has passed its expiry date and cannot be reinstated. Mark it expired and grant access again through a new approval.');
    }
    const { rows: out } = await client.query(
      `UPDATE access_grants SET status = $2, status_changed_at = NOW(), status_changed_by = $3,
              status_reason_code = $4, version = version + 1, updated_at = NOW()
        WHERE id = $1 RETURNING id, user_id, capability, subject_type, subject_id, status, version, provenance`,
      [g.id, t.to, user.id, reasonCode],
    );
    // G11-A6 (D-610): revoking the equipment-owner grant unpublishes the
    // owner's listings immediately, in the same transaction as the revoke,
    // so a revoked owner cannot keep taking bookings for a recalled tool.
    // D-1434 (G17-B1): expiring does the same. An expired grant's listings
    // used to stay is_available = TRUE (hidden only by the grant check),
    // so a later re-grant put them live again without the
    // return-to-availability checklist a revoked owner must pass.
    // Suspension does not flip: it is temporary, the listings stay hidden
    // by the browse/booking grant checks meanwhile (ownerGrantFilterSql
    // requires an active grant), and reinstatement restores their
    // visibility without a re-publish (G17-B2: the follow-up hint says
    // exactly this). Listings unpublished by a revoke/expire stay
    // unpublished after a later re-grant: the owner re-publishes
    // explicitly via PUT, which re-runs the return-to-availability
    // checklist.
    if ((t.to === 'revoked' || t.to === 'expired') && g.capability === 'tool_owner.list_equipment') {
      await client.query(
        `UPDATE tool_rentals SET is_available = FALSE, updated_at = NOW()
          WHERE user_id = $1 AND is_available = TRUE`,
        [g.user_id],
      );
    }
    // 739 (D-782): a suspend / reinstate / revoke / expire of an
    // investor.reporting grant is an audience change too, so it is
    // recorded in the same transaction with the audience snapshot as it
    // stands. The grant table alone keeps only the latest status, never
    // the change. G17-B4: expire records kind 'expired' (migration
    // 20261211081500 widens the CHECK); it used to fall through to
    // 'reinstated', so holder history claimed a reinstatement on expiry.
    if (g.capability === 'investor.reporting') {
      const { rows: audienceRows } = await client.query(
        `SELECT datasets, entity_ids FROM investor_reporting_audiences WHERE grant_id = $1`,
        [g.id],
      );
      const audience = audienceRows[0] || null;
      await client.query(
        `INSERT INTO investor_reporting_audience_events (user_id, grant_id, kind, datasets, entity_ids, reason_code)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [g.user_id, g.id, { revoke: 'removed', suspend: 'suspended', reinstate: 'reinstated', expire: 'expired' }[action],
         JSON.stringify(audience ? audience.datasets : []),
         audience ? audience.entity_ids : [], reasonCode],
      );
    }
    // D-1434 (G17-B1): expire notifies like every other grant change.
    // D-1066's no-notice rationale ("expiry changes nothing the holder
    // experiences") held only while expire was a silent bookkeeping
    // alignment; it no longer holds now that expire unpublishes the
    // holder's listings. The holder is told their access expired, with
    // the same dedupe-key shape as the other transitions, so the outbox
    // renders access_grant.expired from the copy in outboxWorker.js.
    await enqueue(client, {
      eventType: `access_grant.${t.to}`, userId: g.user_id, grantId: g.id,
      payload: { capability: g.capability, reasonCode }, dedupeKey: `grant:${g.id}:${out[0].version}`,
    });
    // D-1064 (Group 17 slice 8, 886): every grant change writes one
    // append-only history row in the same transaction, so the change
    // queue reads the same record the change itself wrote. A reinstate
    // also opens a pending follow-up (D-1067). Required lazily: the
    // grant-changes module reads loadReviewer from this file.
    await require('./grantChanges').recordGrantChange(client, {
      grantId: g.id, userId: g.user_id, capability: g.capability, action,
      fromStatus: g.status, toStatus: t.to, actorId: user.id, reasonCode,
    });
    await access.bumpProjection(client, g.user_id);
    return { status: 200, body: { grant: { ...out[0], id: String(out[0].id) } } };
  });
}

async function listUserGrants(user, userId) {
  const reviewer = await loadReviewer(user);
  if (!reviewableCapabilities(reviewer).length) throw err(403, 'decision_not_permitted', 'You cannot review access.');
  const { rows } = await pool.query(
    `SELECT id, capability, subject_type, subject_id, status, provenance, provenance_reason, granted_at,
            status_changed_at, status_reason_code, version
       FROM access_grants WHERE user_id = $1 ORDER BY id`,
    [userId],
  );
  return rows
    .filter((g) => resolver.canReview(reviewer, { applicant_id: userId, capability: g.capability }).allowed)
    .map((g) => ({ ...g, id: String(g.id) }));
}

module.exports = { listQueue, getForReview, decide, remind, listQuestionTemplates, transferCase, listEligibleReviewers, linkDuplicate, unlinkDuplicate, attachmentDownload, changeGrant, listUserGrants, loadReviewer, REVIEW_PERMISSIONS, subjectKey, editPublicReason, savePrivateNote, setAttachmentRestricted, getDisclosurePreview, getRetention, _internal: { isValidCursorTimestamp } };
