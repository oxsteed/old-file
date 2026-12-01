'use strict';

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
const { lookupGrants } = require('../../middleware/adminAuth');

const { tx, idempotent, writeDecision, enqueue, assertVersion, err, subjectKey } = access._internal;

const REVIEW_PERMISSIONS = Object.freeze([...new Set(registry.listCapabilities().map((c) => c.reviewPermission))]);
// G14-B10 (D-854): `exports` is dropped until a serving route exists
// under /investor — it was grantable with nothing behind it, so the
// dashboard showed it "granted" with a "no route" line.
const INVESTOR_DATASETS = new Set(['overview', 'revenue', 'franchise', 'supply_demand', 'evidence']);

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
    // D-1038 (Group 17 slice 2, 860): the escalation flag lives on the
    // row so the queue can show it; the history row keeps the record.
    escalatedAt: row.escalated_at || null,
    escalationReason: row.escalation_reason || null,
    escalatedBy: row.escalated_by ? String(row.escalated_by) : null,
    reviewerActions: lifecycle.availableReviewerActions(row.status),
    // D-1032/D-1033 (Group 17 slice 1): derived live at read time, never
    // stored. Null priority on a non-actionable row.
    priority: triage.accessPriority(row),
    ageSeconds: triage.ageSeconds(row.submitted_at),
  };
}

const REVIEW_SELECT = `
  SELECT r.*,
         NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS applicant_name,
         u.email_verified AS applicant_email_verified,
         u.identity_verified AS applicant_identity_verified,
         u.created_at AS applicant_created_at,
         NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS assigned_reviewer_name,
         b.business_name AS subject_name
    FROM access_requests r
    JOIN users u ON u.id = r.applicant_id
    LEFT JOIN users a ON a.id = r.assigned_reviewer_id
    LEFT JOIN businesses b ON r.subject_type = 'business' AND b.id::text = r.subject_id`;

async function listQueue(user, { status = 'submitted', capability = null, program = null, assigned = null, limit = 25, after = null } = {}) {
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
  const lim = Math.max(1, Math.min(100, Number(limit) || 25));
  const filterParams = [statuses, caps];
  const filterSql = ['r.status = ANY($1::text[])', 'r.capability = ANY($2::text[])'];
  if (assigned === 'mine') {
    filterParams.push(reviewer.id);
    filterSql.push(`r.assigned_reviewer_id = $${filterParams.length}::uuid`);
  } else if (assigned === 'unassigned') {
    filterSql.push('r.assigned_reviewer_id IS NULL');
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
  if (after != null) {
    if (!/^\d{1,18}$/.test(String(after))) throw err(400, 'validation_failed', 'Invalid cursor.', { fields: { after: 'invalid' } });
    params.push(String(after));
    cursor = `AND r.id > $${params.length}`;
  }
  params.push(lim + 1);
  const { rows } = await pool.query(
    `${REVIEW_SELECT}
      WHERE ${where} ${cursor}
      ORDER BY r.id ASC LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, lim);
  return {
    requests: page.map((r) => toReviewerView(r, { includeAnswers: false })),
    nextCursor: rows.length > lim ? String(page[page.length - 1].id) : null,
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
    `SELECT id, action, from_status, to_status, request_version, actor_id, actor_type, reviewer_authority,
            evidence_revision, policy_version, public_reason_code, internal_note, created_at
       FROM access_request_decisions WHERE request_id = $1 ORDER BY request_version`,
    [id],
  );
  const { rows: related } = await pool.query(
    `SELECT id, capability, status, subject_key, created_at FROM access_requests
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
    history,
    related: related.map((r) => ({ ...r, id: String(r.id) })),
    currentAccess: resolver.project(facts).personal,
    priorAudience,
    policy: registry.publicPolicy(row.capability),
    currentPolicyVersion: (registry.getCapability(row.capability) || {}).version || null,
    // WP-007: explicit approval conditions — the policy's activation
    // requirements next to the applicant's current verification facts.
    readiness: await require('./evidence').readinessFor(row.applicant_id),
  };
}

const DECISION_ACTIONS = Object.freeze(['claim', 'escalate', 'request_information', 'approve', 'decline']);

async function decide(user, id, { action, expectedVersion, reasonCode = null, note = null, informationRequest = null, evidenceRevision = null, retainedScope = null } = {}, { idemKey = null } = {}) {
  if (!DECISION_ACTIONS.includes(action)) throw err(400, 'validation_failed', 'Unknown decision.', { fields: { decision: 'invalid' } });
  if (reasonCode != null && !lifecycle.isPublicReasonCode(reasonCode)) throw err(400, 'validation_failed', 'Unknown reason.', { fields: { reasonCode: 'invalid' } });
  if ((action === 'decline' || action === 'request_information') && !reasonCode) throw err(400, 'validation_failed', 'A reason is required.', { fields: { reasonCode: 'required' } });
  if (action === 'request_information' && (typeof informationRequest !== 'string' || !informationRequest.trim() || informationRequest.length > 1000)) {
    throw err(400, 'validation_failed', 'Tell the applicant what to add.', { fields: { informationRequest: 'required' } });
  }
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

  return idempotent(user.id, idemKey, `review:${action}`, String(id), { expectedVersion, reasonCode, note, informationRequest, evidenceRevision, retainedScope }, async (client) => {
    if (!/^\d{1,18}$/.test(String(id))) throw err(404, 'access_request_not_found', 'Application not found.');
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
    if (evidenceRevision != null && evidenceRevision !== row.evidence_revision) {
      throw err(409, 'request_version_conflict', 'The applicant changed their answers.', { current: access._internal.toApplicantSummary(row) });
    }
    const cap = registry.getCapability(row.capability);
    let audienceChange = null;
    if (action === 'approve') {
      // Re-validate against the CURRENT policy; a changed policy needs new facts.
      if (row.policy_version !== cap.version) throw err(409, 'policy_changed', 'The policy changed; request updated information first.');
      const check = lifecycle.validateAnswers(row.capability, row.answers || {}, { mode: 'submit' });
      if (!check.ok) throw err(409, 'policy_changed', 'The answers no longer meet the policy.', { fields: check.fields });
      const facts = await access.loadFacts(row.applicant_id, client);
      if (!resolver.accountActive(facts.user)) throw err(409, 'applicant_inactive', 'The applicant account is not active.');
    }

    const decisionId = await writeDecision(client, row, {
      action, toStatus, actorId: user.id, actorType: 'reviewer', authority: authority.reason,
      reasonCode: action === 'approve' ? (reasonCode || 'review_complete') : reasonCode, note,
    });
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
      [row.id, toStatus, action === 'approve' ? (reasonCode || 'review_complete') : reasonCode,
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
               status_changed_by = EXCLUDED.granted_by, status_reason_code = 'review_complete',
               version = access_grants.version + 1, updated_at = NOW()
         RETURNING id`,
        [row.applicant_id, row.capability, row.subject_type, row.subject_id, row.subject_key,
          row.id, decisionId, cap.version, user.id],
      );
      grantId = g[0].id;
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
    return { status: 200, body: { request: toReviewerView(viewRows[0] || updated[0]), grantId: grantId ? String(grantId) : null, audienceChange } };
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
    `SELECT id, first_name, last_name, email, role FROM users
      WHERE role IN ('admin', 'super_admin') AND is_active = TRUE AND deleted_at IS NULL
        AND (is_banned IS NULL OR is_banned = FALSE)
      ORDER BY first_name, last_name, email`,
  );
  const out = [];
  for (const u of users) {
    if (row.assigned_reviewer_id && String(u.id) === String(row.assigned_reviewer_id)) continue;
    const target = await loadReviewer({ id: u.id });
    if (!target.role) continue;
    if (!resolver.canReview(target, row).allowed) continue;
    const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
    out.push({ id: String(u.id), displayName: name || u.email, role: u.role });
  }
  return { reviewers: out };
}

const GRANT_TRANSITIONS = Object.freeze({
  revoke: { from: ['active', 'suspended'], to: 'revoked' },
  suspend: { from: ['active'], to: 'suspended' },
  reinstate: { from: ['suspended'], to: 'active' },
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
    const { rows: out } = await client.query(
      `UPDATE access_grants SET status = $2, status_changed_at = NOW(), status_changed_by = $3,
              status_reason_code = $4, version = version + 1, updated_at = NOW()
        WHERE id = $1 RETURNING id, user_id, capability, subject_type, subject_id, status, version, provenance`,
      [g.id, t.to, user.id, reasonCode],
    );
    // G11-A6 (D-610): revoking the equipment-owner grant unpublishes the
    // owner's listings immediately, in the same transaction as the revoke,
    // so a revoked owner cannot keep taking bookings for a recalled tool.
    // Suspension does not flip: it is temporary, the listings stay hidden
    // by the browse/booking grant checks meanwhile, and reinstatement
    // restores them without a re-publish. Reinstatement does not
    // re-publish either: the owner re-publishes explicitly via PUT, which
    // re-runs the return-to-availability checklist.
    if (t.to === 'revoked' && g.capability === 'tool_owner.list_equipment') {
      await client.query(
        `UPDATE tool_rentals SET is_available = FALSE, updated_at = NOW()
          WHERE user_id = $1 AND is_available = TRUE`,
        [g.user_id],
      );
    }
    // 739 (D-782): a suspend / reinstate / revoke of an investor.reporting
    // grant is an audience change too, so it is recorded in the same
    // transaction with the audience snapshot as it stands — the grant
    // table alone keeps only the latest status, never the change.
    if (g.capability === 'investor.reporting') {
      const { rows: audienceRows } = await client.query(
        `SELECT datasets, entity_ids FROM investor_reporting_audiences WHERE grant_id = $1`,
        [g.id],
      );
      const audience = audienceRows[0] || null;
      await client.query(
        `INSERT INTO investor_reporting_audience_events (user_id, grant_id, kind, datasets, entity_ids, reason_code)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [g.user_id, g.id, action === 'revoke' ? 'removed' : action === 'suspend' ? 'suspended' : 'reinstated',
         JSON.stringify(audience ? audience.datasets : []),
         audience ? audience.entity_ids : [], reasonCode],
      );
    }
    await enqueue(client, {
      eventType: `access_grant.${t.to}`, userId: g.user_id, grantId: g.id,
      payload: { capability: g.capability, reasonCode }, dedupeKey: `grant:${g.id}:${out[0].version}`,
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

module.exports = { listQueue, getForReview, decide, transferCase, listEligibleReviewers, changeGrant, listUserGrants, loadReviewer, REVIEW_PERMISSIONS, subjectKey };
