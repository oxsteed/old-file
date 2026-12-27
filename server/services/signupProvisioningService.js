'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const applicantContact=[{alias:'u',prefix:'applicant',fields:{email:'applicant_email'},deleted:'null'}];


/**
 * Signup provisioning requests (PR #804 G-4 / G-23 / G-35).
 *
 * Staff, device/service-account, and partner signup intents map to no
 * capability, so no access request can carry them — and until this table
 * existed the ask was recorded nowhere any human reads. A provisioning
 * request is the visible record: created from signup (staff/device) or
 * from the partner invite-only card, listed in the access review queue,
 * and decided by an admin. A decision records who decided and when; it
 * grants nothing by itself. Staff provisioning itself stays out-of-band
 * (a super-admin creates the admin account); a service-account credential
 * is minted only by an explicit admin step, never by this row alone.
 */

const { AsyncLocalStorage } = require('async_hooks');
const pool = require('../db');
const logger = require('../utils/logger');
const triage = require('./access/triage');
const reviewService = require('./access/reviewService');
const privateNotes = require('./access/privateNotes');
const retention = require('./access/retention');
const provisioningTeams = require('./access/provisioningTeams');
const resolver = require('./access/resolver');
const duplicateChain = require('./access/duplicateChain');
const serviceAccountCredentials = require('./serviceAccountCredentials');

// D-1029/D-1032: the kind list lives in triage.js (one definition shared
// by the scope check, the priority derivation and this service).
const KINDS = triage.PROVISIONING_KINDS;

const STATUSES = Object.freeze(['pending', 'approved', 'declined']);

function isKind(value) {
  return KINDS.includes(value);
}

function formatRow(row, { reviewer = null, scope = null } = {}) {
  if (!row) return null;
  if(contactRead.encrypted && Object.hasOwn(row,'__uc_applicant_id'))row=contactRead.hydrateJoined(row,applicantContact);
  // D-1034..D-1038 (Group 17 slice 2): ownership and escalation state,
  // plus what this reviewer may do with the row. The client renders the
  // controls only when the flag is true; the server re-checks on every
  // call. Without a reviewer (the applicant's own list) every flag is
  // false: the applicant never claims, transfers or escalates.
  const assignedId = row.assigned_reviewer_id ? String(row.assigned_reviewer_id) : null;
  const isOwner = !!(reviewer && assignedId && String(reviewer.id) === assignedId);
  const isSuper = !!(scope && scope.isSuper);
  const canAct = row.status === 'pending' && !!reviewer;
  // G17-B6/G19R2-B1: a claim reserves the case past the decision too.
  // Routing an approved case (handoff, manifest, issuance report,
  // acknowledge) belongs to the case owner or a super_admin; an
  // unclaimed case stays routable by any in-scope reviewer, mirroring
  // the decide gate (G17-A1). Render hint only; every routing mutation
  // re-checks with assertCaseOwner under the row lock.
  const ownsCase = !assignedId || isOwner || isSuper;
  // D-1059..D-1062: routing acts on approved cases, where canAct (which
  // gates the pending-case actions) is false by definition.
  const canRoute = row.status === 'approved' && !!reviewer && ownsCase;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    kind: row.kind,
    intent: row.intent,
    status: row.status,
    note: row.note || null,
    // Group 19 second half, items 951/953/954 (D-1391): the structured
    // intake the reviewer decides on. Signup-created rows start empty
    // (signup captures no use-case data) and the applicant completes
    // them while the request is pending; the endpoint re-checks
    // ownership, so canCompleteIntake is a render hint only.
    useCase: row.use_case || null,
    targetSystem: row.target_system || null,
    dataAccessed: row.data_accessed || null,
    justification: row.justification || null,
    capabilitySummary: row.capability_summary || null,
    environment: row.environment || null,
    canCompleteIntake: row.status === 'pending',
    decisionNote: row.decision_note || null,
    decidedBy: row.decided_by ? String(row.decided_by) : null,
    decidedAt: row.decided_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    // D-1051 (Group 17 slice 5, 873): optimistic-locking version,
    // bumped on every mutation; a decide against a stale read 409s.
    version: row.version != null ? Number(row.version) : 1,
    applicantName: row.applicant_name || null,
    applicantEmail: row.applicant_email || null,
    assignedReviewerId: assignedId,
    assignedReviewerName: row.assigned_reviewer_name || null,
    assignedAt: row.assigned_at || null,
    escalatedAt: row.escalated_at || null,
    escalationReason: row.escalation_reason || null,
    escalatedBy: row.escalated_by ? String(row.escalated_by) : null,
    canClaim: canAct && (!assignedId || isOwner),
    // G17-A1: a claim reserves the decision. The owner (or a super_admin)
    // may decide a claimed case; an unclaimed case stays decidable by any
    // in-scope reviewer, mirroring the escalate gate (D-1038). Render hint
    // only; decide() re-checks under the row lock.
    canDecide: canAct && ownsCase,
    canTransfer: canAct && !!assignedId && (isOwner || isSuper),
    canEscalate: canAct && ownsCase,
    // D-1032/D-1033 (Group 17 slice 1): derived live at read time, never
    // stored. Null priority on a decided row.
    priority: triage.provisioningPriority(row),
    ageSeconds: triage.ageSeconds(row.created_at),
    // D-1043 (Group 17 slice 3, 865): the linked duplicate, if any, so a
    // link/unlink response shows the link state without a refetch.
    duplicateOfId: row.duplicate_of_id ? String(row.duplicate_of_id) : null,
    // D-1059..D-1062 (Group 17 slice 7, 881-884): the routing state. The
    // flags say what this reviewer may do next; the server re-checks on
    // every call. An applicant sees the same fields on their own list, so
    // they can watch their case move after approval.
    owningTeam: row.owning_team || null,
    handoffAt: row.handoff_at || null,
    handoffBy: row.handoff_by ? String(row.handoff_by) : null,
    handoffNote: row.handoff_note || null,
    issuanceStatus: row.issuance_status || 'not_started',
    issuedAt: row.issued_at || null,
    issuedBy: row.issued_by ? String(row.issued_by) : null,
    issuedReference: row.issued_reference || null,
    acknowledgedAt: row.acknowledged_at || null,
    acknowledgedBy: row.acknowledged_by ? String(row.acknowledged_by) : null,
    acknowledgementNote: row.acknowledgement_note || null,
    // Group 19 second half, items 959/960 (D-1395): the applicant's
    // acknowledgment of receipt and the activation verification. The
    // reviewer may only acknowledge the case complete once both are
    // recorded (see acknowledge); the applicant sees the same fields on
    // their own list, so they know what is still missing.
    ownerAcknowledgedAt: row.owner_acknowledged_at || null,
    ownerAcknowledgedBy: row.owner_acknowledged_by ? String(row.owner_acknowledged_by) : null,
    ownerAcknowledgementNote: row.owner_acknowledgement_note || null,
    activationVerifiedAt: row.activation_verified_at || null,
    activationVerifiedBy: row.activation_verified_by ? String(row.activation_verified_by) : null,
    activationVerifiedMethod: row.activation_verification_method || null,
    activationVerifiedNote: row.activation_verification_note || null,
    // Group 19 slice 4, 961 (D-1371): the inventory row the issuance
    // was recorded as, once issuance is reported. Null until then.
    serviceAccountCredentialId: row.service_account_credential_id
      ? String(row.service_account_credential_id) : null,
    // Group 19 second half, item 957 (D-1394): the approved scope
    // manifest, recorded at approval or at handoff, and required before
    // any issuance is reported. The reviewer may set it while the
    // request is pending (in the approve step) or while approved when
    // none is recorded yet (at handoff, for legacy rows).
    approvedScope: row.approved_scope || null,
    canSetManifest: !!reviewer && ownsCase && (row.status === 'pending' || (row.status === 'approved' && !row.approved_scope)),
    canHandoff: canRoute && ['not_started', 'failed'].includes(row.issuance_status || 'not_started'),
    canReportIssuance: canRoute && row.issuance_status === 'pending',
    // G17-B21: team attestation is owner-routed like the rest; render
    // hint only, verifyActivationByTeam re-checks with assertCaseOwner.
    canVerifyActivation: canRoute && row.issuance_status === 'issued' && !row.activation_verified_at,
    // Group 19 second half, items 959/960 (D-1395): the reviewer ack is
    // the case-close step, so it waits for the applicant to acknowledge
    // receipt AND for activation to be verified (by the applicant's
    // attestation or the owning team's). The server re-checks both in
    // acknowledge(); this flag is a render hint only.
    // D-2105 (G17-B7 remainder): separation of duties at case close. The
    // reviewer who reported issuance cannot also acknowledge completion;
    // a different reviewer (or a super_admin who did not issue) closes
    // the case, after a claim transfer when the issuer owns the claim.
    canAcknowledge: canRoute && row.issuance_status === 'issued' && !row.acknowledged_at
      && !!row.owner_acknowledged_at && !!row.activation_verified_at
      && !(reviewer && row.issued_by && String(row.issued_by) === String(reviewer.id)),
    acknowledgeBlockedByIssuer: !!(reviewer && row.issued_by
      && String(row.issued_by) === String(reviewer.id)
      && row.status === 'approved' && row.issuance_status === 'issued' && !row.acknowledged_at),
  };
}

/**
 * G17-A15/A11: the applicant-shaped view. The escalation reason is an
 * internal reviewer-to-reviewer explanation (D-1038), the handoff,
 * acknowledgement and activation-verification notes are internal
 * routing records, and reviewer identities (ids and the assigned
 * reviewer's name) are never disclosed to the applicant, matching the
 * access half and the receipt (D-1053). The decision note stays: it is
 * the reason the applicant reads (D-1050). approvedScope stays: it is
 * the manifest of what was granted to the applicant, the receipt's
 * proof of the grant (D-1394), not an internal note. Routing state the
 * applicant is notified about (owning team, issuance status, handoff
 * and acknowledgment times) stays so they can watch the case move.
 * Same keys as formatRow, withheld values nulled, so existing clients
 * keep rendering.
 */
const APPLICANT_WITHHELD = Object.freeze([
  'decidedBy', 'assignedReviewerId', 'assignedReviewerName', 'assignedAt',
  'escalatedAt', 'escalationReason', 'escalatedBy',
  'handoffBy', 'handoffNote', 'issuedBy',
  'acknowledgedBy', 'acknowledgementNote',
  'activationVerifiedBy', 'activationVerifiedNote',
]);

function formatApplicantRow(row) {
  const view = formatRow(row);
  if (!view) return view;
  for (const key of APPLICANT_WITHHELD) view[key] = null;
  return view;
}

function err(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  error.code = code;
  return error;
}

/**
 * G17-B6/G19R2-B1: the one claim-owner gate. A claimed case may only be
 * decided or routed (handoff, manifest, issuance report, acknowledge)
 * by its owner or a super_admin; an unclaimed case may be worked by any
 * in-scope reviewer, mirroring the escalate gate (D-1038) so the pool
 * flow keeps working. Callers run this after the scope and self-review
 * checks and before body validation, so a forbidden caller gets the
 * 403, never a validation 400.
 */
function assertCaseOwner(row, reviewerId, scope, verb) {
  if (row.assigned_reviewer_id
    && String(row.assigned_reviewer_id) !== String(reviewerId) && !(scope && scope.isSuper)) {
    throw err(403, 'not_case_owner', `Only the case owner or a super admin can ${verb} it.`);
  }
}

// G17-A5: provisioning mutations honor Idempotency-Key through the same
// wrapper as the access half (access_idempotency_keys, advisory lock,
// fingerprint, stored response). The wrapper opens the transaction and
// stores the response in it; withTx is reentrant through this context
// so the mutation and its idempotency record commit atomically, never
// one without the other.
const txContext = new AsyncLocalStorage();

/**
 * D-1052 (Group 17 slice 5, 874): every mutation runs in one
 * transaction with its history row, so a decision and its record can
 * never disagree. The history insert rides the same client as the row
 * UPDATE; a rollback drops both.
 */
async function withTx(work) {
  const ambient = txContext.getStore();
  if (ambient) return work(ambient);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * G17-A5: run one provisioning mutation once per (actor, Idempotency-Key).
 * Same key + same payload replays the stored response; same key +
 * different payload is a 422. Without a key the mutation still runs in
 * one transaction, exactly as before. Returns { replay, body }.
 */
async function idempotentMutation(actorId, idemKey, action, target, payload, work) {
  const access = require('./access/accessService');
  const result = await access._internal.idempotent(
    actorId, idemKey, action, target, payload,
    async (client) => ({ status: 200, body: await txContext.run(client, work) }),
  );
  return { replay: result.replay, body: result.body };
}

/**
 * D-1052: one append-only history row per mutation. request_version is
 * the row version AFTER the mutation, so (request_id, request_version)
 * is unique per event and the timeline orders by it.
 */
async function writeHistory(client, row, { action, fromStatus = null, toStatus, actorId, actorType, note = null }) {
  const { rows } = await client.query(
    `INSERT INTO signup_provisioning_decisions
       (request_id, action, from_status, to_status, request_version, actor_id, actor_type, decision_note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [row.id, action, fromStatus, toStatus, row.version, actorId, actorType, note],
  );
  return rows[0].id;
}

function conflictError(row, { reviewerId = null, scope = null } = {}) {
  const error = err(409, 'request_version_conflict', 'This request changed since you opened it.');
  error.current = reviewerId
    ? formatRow(row, { reviewer: { id: reviewerId }, scope })
    : formatApplicantRow(row);
  return error;
}

/**
 * Group 19 second half, item 957 (D-1394): the approved scope manifest.
 * The manifest is what the reviewer records as granted: the approved
 * environment, the granted capabilities (reviewer-entered lines, not an
 * invented permission list — D-1371 refused to invent one, and the
 * manifest is the reviewer's words), and a note. It is the receipt's
 * proof of what was granted (958) and the gate before issuance: nothing
 * may be reported issued without one. A manifest needs an environment
 * or at least one capability; an empty manifest is refused, never
 * stored as a blank approval.
 */
function normalizeManifest(input) {
  if (input == null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    const error = err(400, 'validation_failed', 'Scope manifest must be an object.');
    error.fields = { manifest: 'invalid' };
    throw error;
  }
  let environment = null;
  if (input.environment != null) {
    if (!['test', 'production'].includes(input.environment)) {
      const error = err(400, 'validation_failed', 'Manifest environment must be test or production.');
      error.fields = { manifest: 'invalid' };
      throw error;
    }
    environment = input.environment;
  }
  let capabilities = [];
  if (input.capabilities != null) {
    if (!Array.isArray(input.capabilities) || input.capabilities.length > 20
      || input.capabilities.some((c) => typeof c !== 'string' || !c.trim() || c.trim().length > 200)) {
      const error = err(400, 'validation_failed', 'Manifest capabilities must be up to 20 non-empty lines.');
      error.fields = { manifest: 'invalid' };
      throw error;
    }
    capabilities = input.capabilities.map((c) => c.trim());
  }
  let note = null;
  if (input.note != null) {
    if (typeof input.note !== 'string' || input.note.length > 2000) {
      const error = err(400, 'validation_failed', 'Manifest note is too long.');
      error.fields = { manifest: 'invalid' };
      throw error;
    }
    note = input.note.trim() || null;
  }
  if (!environment && !capabilities.length && !note) {
    const error = err(400, 'validation_failed', 'A scope manifest needs an environment or at least one capability.');
    error.fields = { manifest: 'empty' };
    throw error;
  }
  return { environment, capabilities, note };
}

const INTAKE_LIMITS = Object.freeze({
  useCase: 2000,
  targetSystem: 200,
  dataAccessed: 2000,
  justification: 2000,
  capabilitySummary: 2000,
});

const INTAKE_COLUMNS = Object.freeze({
  useCase: 'use_case',
  targetSystem: 'target_system',
  dataAccessed: 'data_accessed',
  justification: 'justification',
  capabilitySummary: 'capability_summary',
});

function normalizeIntake(input) {
  if (input == null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) {
    const error = err(400, 'validation_failed', 'Intake must be an object.');
    error.fields = { intake: 'invalid' };
    throw error;
  }
  const out = {};
  for (const [key, limit] of Object.entries(INTAKE_LIMITS)) {
    if (!(key in input) || input[key] == null) continue;
    if (typeof input[key] !== 'string' || input[key].length > limit) {
      const error = err(400, 'validation_failed', `Intake field ${key} is too long.`);
      error.fields = { [key]: 'too_long' };
      throw error;
    }
    out[key] = input[key].trim() || null;
  }
  if ('environment' in input && input.environment != null) {
    if (!['test', 'production'].includes(input.environment)) {
      const error = err(400, 'validation_failed', 'Environment must be test or production.');
      error.fields = { environment: 'invalid' };
      throw error;
    }
    out.environment = input.environment;
  }
  return out;
}

/**
 * Create a pending request. Idempotent per (user, kind): a second create
 * while one is pending returns the open row instead of a duplicate.
 */
async function createRequest(userId, { kind, intent, note = null, intake = null } = {}) {
  if (!isKind(kind)) throw err(400, 'validation_failed', 'Unknown provisioning kind.');
  const normalizedIntent = typeof intent === 'string' && intent ? intent.slice(0, 80) : kind;
  const cleanNote = note ? String(note).slice(0, 2000) : null;
  const cleanIntake = normalizeIntake(intake);
  // D-1052: the creation is itself a history event, written in the
  // same transaction as the row, so a request is never history-less.
  return withTx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO signup_provisioning_requests
         (user_id, kind, intent, note, use_case, target_system, data_accessed,
          justification, capability_summary, environment)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (user_id, kind) WHERE status = 'pending' DO NOTHING
       RETURNING *`,
      [userId, kind, normalizedIntent, cleanNote,
        cleanIntake.useCase ?? null, cleanIntake.targetSystem ?? null,
        cleanIntake.dataAccessed ?? null, cleanIntake.justification ?? null,
        cleanIntake.capabilitySummary ?? null, cleanIntake.environment ?? null],
    );
    if (rows.length) {
      await writeHistory(client, rows[0], { action: 'create', fromStatus: null, toStatus: 'pending', actorId: userId, actorType: 'applicant', note: cleanNote });
      return { request: formatApplicantRow(rows[0]), created: true };
    }
    const existing = await client.query(
      `SELECT * FROM signup_provisioning_requests
        WHERE user_id = $1 AND kind = $2 AND status = 'pending'
        ORDER BY created_at DESC LIMIT 1`,
      [userId, kind],
    );
    return { request: formatApplicantRow(existing.rows[0]), created: false };
  });
}

/**
 * Group 19 second half, item 951 (D-1391): the applicant completes (or
 * corrects) the structured intake on their own pending request.
 * Signup-created rows start with no intake at all, so without this the
 * reviewer would decide on kind/intent alone forever. Owner-only (a
 * non-owner gets the same 404 as a missing row), pending-only, and each
 * completion writes an `intake_completed` history row under the row lock,
 * so the timeline shows when the reviewer got the full ask.
 */
async function completeIntake({ userId, id, intake }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const cleanIntake = normalizeIntake(intake);
  return withTx(async (client) => {
    const { rows: locked } = await client.query(
      'SELECT * FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE',
      [id],
    );
    const row = locked[0];
    if (!row || String(row.user_id) !== String(userId)) throw err(404, 'not_found', 'Provisioning request not found.');
    if (row.status !== 'pending') {
      const error = err(409, 'invalid_transition', 'Only a pending request can update its intake.');
      error.current = formatApplicantRow(row);
      throw error;
    }
    const sets = [];
    const params = [id];
    for (const [key, column] of Object.entries(INTAKE_COLUMNS)) {
      if (!(key in cleanIntake)) continue;
      params.push(cleanIntake[key]);
      sets.push(`${column} = $${params.length}`);
    }
    if ('environment' in cleanIntake) {
      params.push(cleanIntake.environment);
      sets.push(`environment = $${params.length}`);
    }
    if (!sets.length) return { request: formatApplicantRow(row) };
    sets.push('version = version + 1', 'updated_at = NOW()');
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      params,
    );
    await writeHistory(client, rows[0], {
      action: 'intake_completed', fromStatus: 'pending', toStatus: 'pending',
      actorId: userId, actorType: 'applicant',
    });
    return { request: formatApplicantRow(rows[0]) };
  });
}

async function listMine(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM signup_provisioning_requests WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return rows.map(formatApplicantRow);
}

/**
 * D-1031: the provisioning table is keyed by UUID, so a plain id cursor
 * cannot order it oldest-first. The cursor is an opaque base64url encoding
 * of (created_at, id); the page orders by that same tuple, so inserts
 * between pages neither duplicate nor skip a row. Both sides truncate to
 * milliseconds: the driver hands created_at to JS as a millisecond Date,
 * and comparing a truncated cursor against a microsecond stored value
 * would re-surface the cursor row on the next page.
 */
function encodeProvCursor(row) {
  return Buffer.from(`${new Date(row.created_at).toISOString()}|${row.id}`, 'utf8').toString('base64url');
}

function decodeProvCursor(value) {
  try {
    const text = Buffer.from(String(value), 'base64url').toString('utf8');
    const [at, id] = text.split('|');
    if (!at || !id) return null;
    const when = new Date(at);
    if (!Number.isFinite(when.getTime())) return null;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return { at: when.toISOString(), id };
  } catch {
    return null;
  }
}

/**
 * D-1029/D-1031 (Group 17 slice 1): the reviewer queue shows only the
 * kinds in the reviewer's scope, paginated by (created_at, id) cursor
 * (oldest first, same shape as the access-request queue), with a total
 * counted under the exact same scope and filters. No reviewer scope means
 * no cases: 403, never an empty list that looks like "nothing waiting".
 */
async function listQueue({ status = 'pending', kind = null, assigned = null, team = null, limit = 50, after = null, reviewer = null } = {}) {
  if (!reviewer || !reviewer.id) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
  const scope = await reviewService.loadReviewer(reviewer);
  const visible = triage.visibleProvisioningKinds(scope);
  if (!visible.length) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
  // D-1036 (Group 17 slice 2, 858): the owner filter, same shape as the
  // access half. Anything else is a client bug.
  if (assigned != null && !['mine', 'unassigned', 'all'].includes(assigned)) {
    throw err(400, 'validation_failed', 'Invalid owner filter.', { fields: { assigned: 'invalid' } });
  }
  // G17-A12: an unknown status or kind is a client bug, never a silent
  // default to pending / all kinds; the access half 400s the same way.
  // A known kind outside the reviewer's scope stays a 403.
  if (!STATUSES.includes(status)) {
    const error = err(400, 'validation_failed', 'Invalid status filter.');
    error.fields = { status: 'invalid' };
    throw error;
  }
  if (kind != null && kind !== '' && !isKind(kind)) {
    const error = err(400, 'validation_failed', 'Invalid provisioning kind.');
    error.fields = { kind: 'invalid' };
    throw error;
  }
  const lim = Math.max(1, Math.min(100, Number(limit) || 50));
  const params = [];
  const where = ['r.status = $1'];
  params.push(status);
  let kinds = visible;
  if (kind && isKind(kind)) {
    if (!visible.includes(kind)) throw err(403, 'decision_not_permitted', 'You cannot review that provisioning kind.');
    kinds = [kind];
  }
  params.push(kinds);
  where.push(`r.kind = ANY($${params.length}::text[])`);
  if (assigned === 'mine') {
    params.push(reviewer.id);
    where.push(`r.assigned_reviewer_id = $${params.length}::uuid`);
  } else if (assigned === 'unassigned') {
    where.push('r.assigned_reviewer_id IS NULL');
  }
  // D-1060 (Group 17 slice 7, 882): the owning-team filter, so a team
  // finds its handed-off cases. An unknown code is a client bug.
  if (team != null && team !== '') {
    if (!provisioningTeams.isTeam(team)) {
      throw err(400, 'validation_failed', 'Invalid owning team.', { fields: { team: 'invalid' } });
    }
    params.push(team);
    where.push(`r.owning_team = $${params.length}`);
  }
  // The total counts every row matching scope and filters, not just the
  // rows after the cursor: it is the queue size, not the remainder.
  const { rows: countRows } = await pool.query(
    `SELECT COUNT(*)::bigint AS n FROM signup_provisioning_requests r
      WHERE ${where.join(' AND ')}`,
    params,
  );
  if (after != null) {
    const cursor = decodeProvCursor(after);
    if (!cursor) throw err(400, 'validation_failed', 'Invalid cursor.', { fields: { after: 'invalid' } });
    params.push(cursor.at, cursor.id);
    where.push(`(date_trunc('milliseconds', r.created_at), r.id) > ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  params.push(lim + 1);
  const { rows } = await pool.query(
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, ${contactRead.projectJoined(applicantContact)},
            NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS assigned_reviewer_name
       FROM signup_provisioning_requests r
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN users a ON a.id = r.assigned_reviewer_id
      WHERE ${where.join(' AND ')}
      ORDER BY date_trunc('milliseconds', r.created_at) ASC, r.id ASC
      LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, lim);
  return {
    requests: page.map((row) => formatRow(row, { reviewer, scope })),
    nextCursor: rows.length > lim ? encodeProvCursor(page[page.length - 1]) : null,
    total: Number(countRows[0].n),
  };
}

/**
 * Decide a pending request. Approving records the decision; it does not
 * provision anything by itself (see the module header). The signup intent
 * that opened the request is consumed on decision, decided or not: the
 * ask has been answered and the resume card stops offering it.
 *
 * D-1050 (Group 17 slice 5, 872): a decline requires a reason. The
 * decision note is the reason the applicant sees, so declining without
 * one is a 400, never a silent decline. D-1051 (873): the decide is
 * optimistic-locked on the row version: a stale read 409s with the
 * current row instead of silently winning a race. D-1052 (874): the
 * decision writes one history row in the same transaction.
 */
async function decide({ reviewerId, id, decision, note = null, expectedVersion = null, manifest = null }) {
  if (!['approved', 'declined'].includes(decision)) {
    throw err(400, 'validation_failed', 'Decision must be approved or declined.');
  }
  // D-1029: a decision is scoped like the list. The row is read first so
  // an out-of-scope kind 403s even when the row exists and is pending;
  // a missing row stays a 404 and a decided row stays a 409.
  const outcome = await withTx(async (client) => {
    const existingRow = (await client.query('SELECT * FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!existingRow) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await reviewService.loadReviewer({ id: reviewerId }, client);
    if (!triage.visibleProvisioningKinds(scope).includes(existingRow.kind)) {
      throw err(403, 'decision_not_permitted', 'You cannot decide that provisioning kind.');
    }
    // D-1034: a reviewer cannot decide their own provisioning request.
    // The applicant is a different user from the reviewer in practice, but
    // the check is cheap and closes the slice-1 caveat for decide as well
    // as for the new claim/transfer/escalate actions below.
    if (String(existingRow.user_id) === String(reviewerId)) {
      throw err(403, 'self_review_forbidden', 'You cannot decide your own provisioning request.');
    }
    // G17-A1: a claim reserves the decision (see assertCaseOwner).
    assertCaseOwner(existingRow, reviewerId, scope, 'decide');
    // D-1050/D-1051: the body checks run after the authority checks, so
    // a forbidden caller gets the 403, never a validation 400.
    if (decision === 'declined' && (typeof note !== 'string' || !note.trim())) {
      const error = err(400, 'validation_failed', 'A reason is required to decline.');
      error.fields = { note: 'required' };
      throw error;
    }
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    // D-1051: the version is checked under the row lock and again in
    // the guarded UPDATE, so a mutation between the read and the write
    // still 409s with the current row.
    if (existingRow.version !== expectedVersion) throw conflictError(existingRow, { reviewerId, scope });
    // Group 19 second half, item 957 (D-1394): the approved scope
    // manifest rides the approval. A manifest on a decline is refused:
    // a decline grants nothing, so there is nothing to manifest.
    if (decision === 'declined' && manifest != null) {
      const error = err(400, 'validation_failed', 'A scope manifest can only be recorded on approval.');
      error.fields = { manifest: 'invalid' };
      throw error;
    }
    // G17-A8: approving a provisioning request for an inactive applicant
    // (deleted, deactivated, banned, or suspended) records a grant-shaped
    // decision nobody can use; the access half 409s applicant_inactive
    // on approve (reviewService), and this half mirrors it. A decline
    // stays allowed: it is how the case closes. Checked inside the
    // transaction, after the version check, so the account state read
    // is the state the decision commits against.
    if (decision === 'approved') {
      const { rows: applicants } = await client.query(
        `SELECT id, is_active, deleted_at, COALESCE(is_suspended, FALSE) AS is_suspended,
                suspended_until, COALESCE(is_banned, FALSE) AS is_banned
           FROM users WHERE id = $1`,
        [existingRow.user_id],
      );
      if (!resolver.accountActive(applicants[0] || null)) {
        throw err(409, 'applicant_inactive', 'The applicant account is not active.');
      }
    }
    const cleanManifest = decision === 'approved' ? normalizeManifest(manifest) : null;
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET status = $2, decision_note = $3, decided_by = $4, decided_at = NOW(),
              version = version + 1, updated_at = NOW()
              ${cleanManifest ? ', approved_scope = $6' : ''}
        WHERE id = $1 AND status = 'pending' AND version = $5
        RETURNING *`,
      cleanManifest
        ? [id, decision, cleanNote, reviewerId, expectedVersion, JSON.stringify(cleanManifest)]
        : [id, decision, cleanNote, reviewerId, expectedVersion],
    );
    if (!rows.length) {
      const current = (await client.query('SELECT * FROM signup_provisioning_requests WHERE id = $1', [id])).rows[0];
      if (current && current.status !== 'pending') {
        const error = err(409, 'invalid_transition', 'This request has already been decided.');
        error.current = formatRow(current, { reviewer: { id: reviewerId }, scope });
        throw error;
      }
      throw conflictError(current || existingRow, { reviewerId, scope });
    }
    await writeHistory(client, rows[0], {
      action: decision === 'approved' ? 'approve' : 'decline',
      fromStatus: 'pending', toStatus: decision,
      actorId: reviewerId, actorType: 'reviewer', note: cleanNote,
    });
    return { request: formatRow(rows[0], { reviewer: { id: reviewerId }, scope }), userId: rows[0].user_id, intent: rows[0].intent };
  });
  try {
    const signupIntent = require('./access/signupIntent');
    await signupIntent.consumeIntent(outcome.userId, outcome.intent);
  } catch (e) {
    logger.warn('provisioning decide: intent consume failed', { id, error: e.message });
  }
  return { request: outcome.request };
}

/**
 * D-1034 (Group 17 slice 2, 856): claim a pending request. One owner at
 * a time: claiming a case another reviewer owns is 409 already_claimed,
 * re-claiming your own is an idempotent 200. Claiming clears the
 * escalation flag (D-1038): the escalation has been picked up.
 */
async function claim({ reviewerId, id }) {
  return withTx(async (client) => {
    const existingRow = (await client.query('SELECT * FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!existingRow) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await reviewService.loadReviewer({ id: reviewerId }, client);
    if (!triage.visibleProvisioningKinds(scope).includes(existingRow.kind)) {
      throw err(403, 'decision_not_permitted', 'You cannot decide that provisioning kind.');
    }
    if (String(existingRow.user_id) === String(reviewerId)) {
      throw err(403, 'self_review_forbidden', 'You cannot claim your own provisioning request.');
    }
    if (existingRow.status !== 'pending') {
      throw err(409, 'invalid_transition', 'This request has already been decided.');
    }
    if (existingRow.assigned_reviewer_id && String(existingRow.assigned_reviewer_id) !== String(reviewerId)) {
      throw err(409, 'already_claimed', 'This request is already claimed by another reviewer.');
    }
    if (existingRow.assigned_reviewer_id) return { request: formatRow(existingRow, { reviewer: { id: reviewerId }, scope }) };
    // Guarded by assigned_reviewer_id IS NULL: two reviewers claiming at
    // once resolve to exactly one owner, the other gets a 409.
    // D-1051/D-1052: the claim bumps the version and writes one history
    // row in the same transaction.
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET assigned_reviewer_id = $2, assigned_at = NOW(),
              escalated_at = NULL, escalation_reason = NULL, escalated_by = NULL,
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND status = 'pending' AND assigned_reviewer_id IS NULL
        RETURNING *`,
      [id, reviewerId],
    );
    if (!rows.length) {
      const current = (await client.query('SELECT assigned_reviewer_id, status FROM signup_provisioning_requests WHERE id = $1', [id])).rows[0];
      if (current && current.assigned_reviewer_id && String(current.assigned_reviewer_id) !== String(reviewerId)) {
        throw err(409, 'already_claimed', 'This request is already claimed by another reviewer.');
      }
      throw err(409, 'invalid_transition', 'This request has already been decided.');
    }
    await writeHistory(client, rows[0], {
      action: 'claim', fromStatus: 'pending', toStatus: 'pending',
      actorId: reviewerId, actorType: 'reviewer',
    });
    return { request: formatRow(rows[0], { reviewer: { id: reviewerId }, scope }) };
  });
}

/**
 * D-1035 (Group 17 slice 2, 857): move a claimed request to another
 * eligible reviewer. Same rules as the access half: the actor must be
 * the current owner or a super_admin, the target must be an active
 * admin/super_admin who can review the kind and must not be the
 * applicant. The controller notifies the new owner after this returns
 * (D-1037). The guarded UPDATE resolves a concurrent transfer to
 * exactly one new owner.
 */
async function transfer({ reviewerId, id, toReviewerId, note = null }) {
  if (!toReviewerId || !/^[0-9a-f-]{36}$/i.test(String(toReviewerId))) {
    throw err(400, 'validation_failed', 'A new owner is required.', { fields: { toReviewerId: 'required' } });
  }
  if (note != null && (typeof note !== 'string' || note.length > 2000)) {
    throw err(400, 'validation_failed', 'Note too long.', { fields: { note: 'too_long' } });
  }
  return withTx(async (client) => {
    const existingRow = (await client.query('SELECT * FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!existingRow) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await reviewService.loadReviewer({ id: reviewerId }, client);
    if (!triage.visibleProvisioningKinds(scope).includes(existingRow.kind)) {
      throw err(403, 'decision_not_permitted', 'You cannot decide that provisioning kind.');
    }
    if (String(existingRow.user_id) === String(reviewerId)) {
      throw err(403, 'self_review_forbidden', 'You cannot transfer your own provisioning request.');
    }
    if (existingRow.status !== 'pending') {
      throw err(409, 'invalid_transition', 'This request has already been decided.');
    }
    if (!existingRow.assigned_reviewer_id) {
      throw err(409, 'case_unassigned', 'This request has no owner to transfer from. Claim it first.');
    }
    if (String(existingRow.assigned_reviewer_id) !== String(reviewerId) && !scope.isSuper) {
      throw err(403, 'not_case_owner', 'Only the case owner or a super admin can transfer it.');
    }
    if (String(toReviewerId) === String(existingRow.assigned_reviewer_id)) {
      throw err(409, 'already_assigned', 'This request is already assigned to that reviewer.');
    }
    if (String(toReviewerId) === String(existingRow.user_id)) {
      throw err(403, 'self_review_forbidden', 'The new owner cannot be the applicant.');
    }
    const { rows: targetRows } = await client.query(
      `SELECT id FROM users WHERE id = $1 AND role IN ('admin', 'super_admin')
          AND is_active = TRUE AND deleted_at IS NULL AND (is_banned IS NULL OR is_banned = FALSE)`,
      [toReviewerId],
    );
    const target = await reviewService.loadReviewer({ id: toReviewerId }, client);
    if (!targetRows.length || !target.role) {
      throw err(400, 'validation_failed', 'The new owner must be an active reviewer.', { fields: { toReviewerId: 'invalid' } });
    }
    if (!triage.visibleProvisioningKinds(target).includes(existingRow.kind)) {
      throw err(403, 'decision_not_permitted', 'The new owner cannot review this provisioning kind.');
    }
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET assigned_reviewer_id = $2, assigned_at = NOW(), version = version + 1, updated_at = NOW()
        WHERE id = $1 AND status = 'pending' AND assigned_reviewer_id = $3
        RETURNING *`,
      [id, toReviewerId, existingRow.assigned_reviewer_id],
    );
    if (!rows.length) throw err(409, 'invalid_transition', 'This request changed since you opened it.');
    // D-1052: the transfer writes one history row in the same
    // transaction; the note rides it so the next owner sees why.
    await writeHistory(client, rows[0], {
      action: 'transfer', fromStatus: 'pending', toStatus: 'pending',
      actorId: reviewerId, actorType: 'reviewer',
      note: note != null ? String(note).slice(0, 2000) : null,
    });
    return { request: formatRow(rows[0], { reviewer: { id: reviewerId }, scope }) };
  });
}

/**
 * D-1038 (Group 17 slice 2, 860): escalate a pending request with a
 * required reason. The escalation is recorded on the row (when, why, by
 * whom) and the claim is released, so the request returns to the
 * unassigned queue for a senior reviewer to claim. Status does not
 * change. Only the owner (or a super_admin, or anyone when unclaimed)
 * may escalate, so nobody can push someone else's case back to the pool.
 */
async function escalate({ reviewerId, id, reason }) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 1000) {
    throw err(400, 'validation_failed', 'An escalation reason is required.', { fields: { reason: 'required' } });
  }
  return withTx(async (client) => {
    const existingRow = (await client.query('SELECT * FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!existingRow) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await reviewService.loadReviewer({ id: reviewerId }, client);
    if (!triage.visibleProvisioningKinds(scope).includes(existingRow.kind)) {
      throw err(403, 'decision_not_permitted', 'You cannot decide that provisioning kind.');
    }
    if (String(existingRow.user_id) === String(reviewerId)) {
      throw err(403, 'self_review_forbidden', 'You cannot escalate your own provisioning request.');
    }
    if (existingRow.status !== 'pending') {
      throw err(409, 'invalid_transition', 'This request has already been decided.');
    }
    if (existingRow.assigned_reviewer_id && String(existingRow.assigned_reviewer_id) !== String(reviewerId) && !scope.isSuper) {
      throw err(403, 'not_case_owner', 'Only the case owner or a super admin can escalate it.');
    }
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET escalated_at = NOW(), escalation_reason = $2, escalated_by = $3,
              assigned_reviewer_id = NULL, assigned_at = NULL,
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [id, reason.trim(), reviewerId],
    );
    if (!rows.length) throw err(409, 'invalid_transition', 'This request has already been decided.');
    // D-1052: the escalation reason rides the history row, so the next
    // reviewer sees why the case came back to the pool.
    await writeHistory(client, rows[0], {
      action: 'escalate', fromStatus: 'pending', toStatus: 'pending',
      actorId: reviewerId, actorType: 'reviewer', note: reason.trim(),
    });
    return { request: formatRow(rows[0], { reviewer: { id: reviewerId }, scope }) };
  });
}

/**
 * D-1035: reviewers eligible to own this request, for the transfer
 * picker. Active admin/super_admin users who can review the kind,
 * excluding the applicant and the current owner.
 */
async function listEligibleReviewers({ reviewerId, id }) {
  const existingRow = (await pool.query('SELECT * FROM signup_provisioning_requests WHERE id = $1', [id])).rows[0];
  if (!existingRow) throw err(404, 'not_found', 'Provisioning request not found.');
  const scope = await reviewService.loadReviewer({ id: reviewerId });
  if (!triage.visibleProvisioningKinds(scope).includes(existingRow.kind)) {
    throw err(403, 'decision_not_permitted', 'You cannot decide that provisioning kind.');
  }
  const { rows: users } = await pool.query(
    `SELECT id, first_name, last_name, ${contactRead.encrypted?'NULL AS email':'email'}, role FROM users
      WHERE role IN ('admin', 'super_admin') AND is_active = TRUE AND deleted_at IS NULL
        AND (is_banned IS NULL OR is_banned = FALSE)
      ORDER BY first_name, last_name, ${contactRead.encrypted?'id':'email'}`,
  );
  const out = [];
  for (const u of users) {
    if (existingRow.assigned_reviewer_id && String(u.id) === String(existingRow.assigned_reviewer_id)) continue;
    if (String(u.id) === String(existingRow.user_id)) continue;
    const target = await reviewService.loadReviewer({ id: u.id });
    if (!target.role) continue;
    if (!triage.visibleProvisioningKinds(target).includes(existingRow.kind)) continue;
    const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
    out.push({ id: String(u.id), displayName: name || (contactRead.encrypted?String(u.id):u.email), role: u.role });
  }
  return { reviewers: out };
}

/**
 * D-1042/D-1043 (Group 17 slice 3, 864/865): the detail read for one
 * provisioning request. There is no history table on this half (slice 4,
 * item 874), so the timeline derives from the row columns — created,
 * latest assignment, escalation, decision — and shows only the latest
 * assignment. Duplicates are earlier requests from the same user for
 * the same kind.
 */
async function loadJoined(id) {
  const { rows } = await pool.query(
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, ${contactRead.projectJoined(applicantContact)},
            NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS assigned_reviewer_name,
            NULLIF(TRIM(COALESCE(e.first_name,'') || ' ' || COALESCE(e.last_name,'')), '') AS escalated_by_name,
            NULLIF(TRIM(COALESCE(d.first_name,'') || ' ' || COALESCE(d.last_name,'')), '') AS decided_by_name
       FROM signup_provisioning_requests r
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN users a ON a.id = r.assigned_reviewer_id
       LEFT JOIN users e ON e.id = r.escalated_by
       LEFT JOIN users d ON d.id = r.decided_by
      WHERE r.id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** D-1052: the same joined read, but on a transaction client so a
 * history write in the same transaction sees the same snapshot. */
async function loadJoinedClient(client, id) {
  const { rows } = await client.query(
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, ${contactRead.projectJoined(applicantContact)},
            NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS assigned_reviewer_name,
            NULLIF(TRIM(COALESCE(e.first_name,'') || ' ' || COALESCE(e.last_name,'')), '') AS escalated_by_name,
            NULLIF(TRIM(COALESCE(d.first_name,'') || ' ' || COALESCE(d.last_name,'')), '') AS decided_by_name
       FROM signup_provisioning_requests r
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN users a ON a.id = r.assigned_reviewer_id
       LEFT JOIN users e ON e.id = r.escalated_by
       LEFT JOIN users d ON d.id = r.decided_by
      WHERE r.id = $1`,
    [id],
  );
  return rows[0] || null;
}

/**
 * D-1052 (Group 17 slice 5, 874): the timeline derives from the
 * immutable history table when rows exist, so an earlier assignment
 * survives an escalate (which clears the row columns) and every
 * transfer, link and decision stays visible in order. History actions
 * map onto the timeline kinds the row-column derivation already used,
 * so the timeline reads the same before and after the history table
 * exists; history only fills the gaps the row columns lose. A row
 * whose history starts after its creation (seeded rows, rows created
 * before the table) still opens with its creation. Rows created before
 * the history table have no history rows at all; the row columns still
 * derive the same events for them.
 */
const PROVISIONING_TIMELINE_KINDS = {
  create: 'created', claim: 'assigned', transfer: 'transfer', escalate: 'escalated',
  approve: 'approved', decline: 'declined',
  link_duplicate: 'link_duplicate', unlink_duplicate: 'unlink_duplicate',
  // D-1054 (Group 17 slice 6, 876): a corrected decision note shows in
  // the timeline like any other reviewer act on the case.
  edit_decision_note: 'decision_note_edited',
  // D-1059..D-1062 (Group 17 slice 7, 881-884): the routing acts show in
  // the timeline like any other reviewer act on the case.
  handoff: 'handoff',
  issuance_reported: 'issuance_reported',
  acknowledge: 'acknowledged',
};

function provisioningTimelineFromHistory(historyRows, row) {
  const entries = historyRows.map((h) => ({
    at: h.created_at,
    kind: PROVISIONING_TIMELINE_KINDS[h.action] || h.action,
    actorId: h.actor_id ? String(h.actor_id) : null,
    actorName: h.actor_name || null,
    note: h.decision_note || null,
    requestVersion: Number(h.request_version),
  }));
  if (!historyRows.some((h) => h.action === 'create')) {
    entries.unshift({ at: row.created_at, kind: 'created', status: row.status });
  }
  entries.sort((a, b) => new Date(a.at) - new Date(b.at));
  return entries;
}

function provisioningTimelineLegacy(row) {
  const entries = [{ at: row.created_at, kind: 'created', status: row.status }];
  if (row.assigned_at) {
    entries.push({
      at: row.assigned_at, kind: 'assigned',
      actorId: row.assigned_reviewer_id ? String(row.assigned_reviewer_id) : null,
      actorName: row.assigned_reviewer_name || null,
    });
  }
  if (row.escalated_at) {
    entries.push({
      at: row.escalated_at, kind: 'escalated',
      actorId: row.escalated_by ? String(row.escalated_by) : null,
      actorName: row.escalated_by_name || null, note: row.escalation_reason || null,
    });
  }
  if (row.decided_at) {
    entries.push({
      at: row.decided_at, kind: row.status,
      actorId: row.decided_by ? String(row.decided_by) : null,
      actorName: row.decided_by_name || null, note: row.decision_note || null,
    });
  }
  entries.sort((a, b) => new Date(a.at) - new Date(b.at));
  return entries;
}

async function provisioningTimeline(row) {
  const { rows } = await pool.query(
    `SELECT d.*, NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS actor_name
       FROM signup_provisioning_decisions d
       LEFT JOIN users u ON u.id = d.actor_id
      WHERE d.request_id = $1
      ORDER BY d.request_version ASC, d.created_at ASC, d.id ASC`,
    [row.id],
  );
  if (rows.length) return provisioningTimelineFromHistory(rows, row);
  return provisioningTimelineLegacy(row);
}

async function loadProvisioningScope(reviewerId, row) {
  const scope = await reviewService.loadReviewer({ id: reviewerId });
  if (!triage.visibleProvisioningKinds(scope).includes(row.kind)) {
    throw err(403, 'decision_not_permitted', 'You cannot review that provisioning kind.');
  }
  if (String(row.user_id) === String(reviewerId)) {
    throw err(403, 'self_review_forbidden', 'You cannot review your own provisioning request.');
  }
  return scope;
}

/** D-1052: the same scope read, but on a transaction client. */
async function loadProvisioningScopeClient(client, reviewerId, row) {
  const scope = await reviewService.loadReviewer({ id: reviewerId }, client);
  if (!triage.visibleProvisioningKinds(scope).includes(row.kind)) {
    throw err(403, 'decision_not_permitted', 'You cannot review that provisioning kind.');
  }
  if (String(row.user_id) === String(reviewerId)) {
    throw err(403, 'self_review_forbidden', 'You cannot review your own provisioning request.');
  }
  return scope;
}

async function getForReview({ reviewerId, id }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const row = await loadJoined(id);
  if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
  const scope = await loadProvisioningScope(reviewerId, row);
  const { rows: dupRows } = await pool.query(
    `SELECT id, status, created_at, decided_at, decision_note FROM signup_provisioning_requests
      WHERE user_id = $1 AND kind = $2 AND id <> $3 ORDER BY created_at DESC, id DESC LIMIT 10`,
    [row.user_id, row.kind, row.id],
  );
  const duplicates = dupRows.map((r) => ({
    id: String(r.id), status: r.status, createdAt: r.created_at,
    decidedAt: r.decided_at, decisionNote: r.decision_note || null,
  }));
  let duplicateOf = null;
  if (row.duplicate_of_id) {
    const target = (await pool.query(
      'SELECT id, status, created_at, decided_at, decision_note FROM signup_provisioning_requests WHERE id = $1',
      [row.duplicate_of_id],
    )).rows[0];
    if (target) {
      duplicateOf = {
        id: String(target.id), status: target.status, createdAt: target.created_at,
        decidedAt: target.decided_at, decisionNote: target.decision_note || null,
      };
    }
  }
  return {
    request: formatRow(row, { reviewer: { id: reviewerId }, scope }),
    duplicates, duplicateOf, timeline: await provisioningTimeline(row),
    // D-1055 (Group 17 slice 6, 877): the reviewer-only private note.
    privateNote: await privateNotes.getNote('provisioning', row.id),
    // D-1063 (Group 17 slice 7, 885): the case's provisioning exceptions.
    exceptions: await listCaseExceptions(row.id),
  };
}

/**
 * D-1053 (Group 17 slice 5, 875): the applicant's receipt for a
 * decided request. It reads the immutable decision history, never the
 * mutable row alone, so the quoted reference and reason are the ones
 * recorded at decision time. No terminal decision yet is a 404. The
 * deciding reviewer is never named to the applicant.
 *
 * D-1054 (Group 17 slice 6, 876): the reason prefers the row's current
 * decision note, so a corrected note is the one the receipt quotes;
 * the reference stays the approve/decline history row.
 *
 * Group 19 slice 4, 961 (D-1371): once issuance is recorded, the
 * receipt carries the inventory row id and its public summary, so the
 * receipt is joinable to the credential inventory. grantId stays null:
 * a grant is an access-control grant, a different concept from an
 * issued credential; the linkage is serviceAccountCredentialId.
 */
async function buildReceipt(row, db = pool) {
  const { rows } = await db.query(
    `SELECT id, action, to_status, request_version, decision_note, created_at
       FROM signup_provisioning_decisions
      WHERE request_id = $1 AND action IN ('approve', 'decline')
      ORDER BY request_version DESC LIMIT 1`,
    [row.id],
  );
  const decisionRow = rows[0] || null;
  let serviceAccountCredential = null;
  if (row.service_account_credential_id) {
    const { rows: credRows } = await db.query(
      'SELECT * FROM service_account_credentials WHERE id = $1',
      [row.service_account_credential_id],
    );
    if (credRows[0]) {
      const cred = serviceAccountCredentials.serialize(credRows[0]);
      serviceAccountCredential = {
        id: cred.id,
        credentialType: cred.credentialType,
        scope: cred.scope,
        fingerprintPrefix: cred.fingerprintPrefix,
        status: cred.status,
        expiresAt: cred.expiresAt,
        expiryUnknown: cred.expiryUnknown,
        lastUsedAt: cred.lastUsedAt,
        issuedAt: cred.issuedAt,
      };
    }
  }
  return {
    reference: decisionRow ? String(decisionRow.id) : String(row.id),
    decision: row.status,
    decidedAt: row.decided_at || (decisionRow ? decisionRow.created_at : null),
    kind: row.kind,
    intent: row.intent,
    subject: null,
    reason: row.decision_note || (decisionRow ? decisionRow.decision_note : null) || null,
    policyVersion: null,
    grantId: null,
    // Group 19 second half, items 954/957/958 (D-1394): the receipt
    // carries what was asked for against what was granted. The requested
    // side is the applicant's intake (capability summary + declared
    // environment); the approved side is the reviewer's manifest. The
    // two can differ, and the difference is the point of the receipt.
    environment: row.environment || null,
    capabilitySummary: row.capability_summary || null,
    approvedScope: row.approved_scope || null,
    serviceAccountCredentialId: row.service_account_credential_id
      ? String(row.service_account_credential_id) : null,
    serviceAccountCredential,
  };
}

async function getReceipt({ userId, id }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const row = (await pool.query('SELECT * FROM signup_provisioning_requests WHERE id = $1', [id])).rows[0];
  if (!row || String(row.user_id) !== String(userId)) throw err(404, 'not_found', 'Provisioning request not found.');
  if (row.status === 'pending') throw err(404, 'not_found', 'This request has not been decided yet.');
  return { receipt: await buildReceipt(row) };
}

/**
 * D-1054 (Group 17 slice 6, 876): correct the decision note on a decided
 * provisioning row. The note is the reason the applicant sees, so the
 * correction writes an `edit_decision_note` history row, updates the
 * row, and bumps the version. No re-notification on a correction: the
 * decide notice (G17-A2) already fired, and the receipt is the
 * disclosure surface that reads the corrected note. Only approved/declined rows have a note
 * to correct.
 */
async function editDecisionNote({ reviewerId, id, note, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    if (typeof note !== 'string' || !note.trim() || note.length > 2000) {
      const error = err(400, 'validation_failed', 'A decision note is required.');
      error.fields = { note: 'required' };
      throw error;
    }
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row, { reviewerId, scope });
    if (row.status !== 'approved' && row.status !== 'declined') {
      const error = err(409, 'invalid_transition', 'Only a decided request has a decision note to correct.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    const cleanNote = note.trim();
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET decision_note = $2, version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $3
        RETURNING *`,
      [id, cleanNote, expectedVersion],
    );
    if (!rows.length) throw conflictError(row, { reviewerId, scope });
    await writeHistory(client, rows[0], {
      action: 'edit_decision_note', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer', note: cleanNote,
    });
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }) };
  });
}

/**
 * D-1059..D-1062 (Group 17 slice 7, 881-884): route an approved request
 * to the team that will provision it out of band, track the issuance the
 * team reports, and acknowledge completion. Every routing mutation runs
 * in one transaction with its history row (D-1052's pattern) under the
 * row lock with an expectedVersion check (D-1051's pattern), so a stale
 * read 409s with the current row. Nothing here provisions anything: the
 * system mints no credential and creates no account; the owning team's
 * report is only recorded (G-4 still holds).
 */
async function handoff({ reviewerId, id, team = null, note = null, expectedVersion, manifest = null }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    // G17-B6/G19R2-B1: a claimed case is handed off by its owner (or a
    // super_admin) only; see assertCaseOwner.
    assertCaseOwner(row, reviewerId, scope, 'hand off');
    // D-1060: an omitted team falls back to the kind's default team; an
    // unknown code is a 400, never a stored typo.
    const cleanTeam = team == null || team === '' ? provisioningTeams.defaultTeamForKind(row.kind) : String(team);
    if (!provisioningTeams.isTeam(cleanTeam)) {
      const error = err(400, 'validation_failed', 'Unknown owning team.');
      error.fields = { team: 'invalid' };
      throw error;
    }
    if (note != null && (typeof note !== 'string' || note.length > 2000)) {
      const error = err(400, 'validation_failed', 'Note too long.');
      error.fields = { note: 'too_long' };
      throw error;
    }
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row, { reviewerId, scope });
    if (row.status !== 'approved') {
      const error = err(409, 'invalid_transition', 'Only an approved request can be handed off for provisioning.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    if (!['not_started', 'failed'].includes(row.issuance_status)) {
      const error = err(409, 'invalid_transition', 'This request has already been handed off.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    // Group 19 second half, item 957 (D-1394): handoff carries the
    // manifest when the reviewer records it here. The manifest may be
    // set or replaced any time before issuance (see setManifest); the
    // handoff rides the same UPDATE, so the row version bumps once.
    const cleanManifest = normalizeManifest(manifest);
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET owning_team = $2, handoff_at = NOW(), handoff_by = $3, handoff_note = $4,
              issuance_status = 'pending', version = version + 1, updated_at = NOW()
              ${cleanManifest ? ', approved_scope = $6' : ''}
        WHERE id = $1 AND version = $5
        RETURNING *`,
      cleanManifest
        ? [id, cleanTeam, reviewerId, cleanNote, expectedVersion, JSON.stringify(cleanManifest)]
        : [id, cleanTeam, reviewerId, cleanNote, expectedVersion],
    );
    if (!rows.length) throw conflictError(row, { reviewerId, scope });
    await writeHistory(client, rows[0], {
      action: 'handoff', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer', note: cleanNote,
    });
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }) };
  });
}

/**
 * Group 19 second half, item 957 (D-1394): record (or replace) the
 * approved scope manifest on an approved request. The manifest may be
 * set any time between approval and issuance — at approve, at handoff,
 * or here, which is the escape hatch for a row handed off before any
 * manifest was recorded. Once issuance is reported, the manifest is
 * the receipt's proof and freezes: a later change 409s. Every set bumps
 * the version and writes a `manifest_recorded` history row.
 */
async function setManifest({ reviewerId, id, manifest, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const cleanManifest = normalizeManifest(manifest);
  if (!cleanManifest) {
    const error = err(400, 'validation_failed', 'A scope manifest is required.');
    error.fields = { manifest: 'required' };
    throw error;
  }
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    // G19R2-B1: a claimed case's manifest is set by its owner (or a
    // super_admin) only; see assertCaseOwner.
    assertCaseOwner(row, reviewerId, scope, 'record a scope manifest for');
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row, { reviewerId, scope });
    if (row.status !== 'approved') {
      const error = err(409, 'invalid_transition', 'Only an approved request can record a scope manifest.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    if (row.issuance_status === 'issued') {
      const error = err(409, 'invalid_transition', 'The scope manifest is frozen once issuance is reported.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET approved_scope = $2, version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $3
        RETURNING *`,
      [id, JSON.stringify(cleanManifest), expectedVersion],
    );
    if (!rows.length) throw conflictError(row, { reviewerId, scope });
    await writeHistory(client, rows[0], {
      action: 'manifest_recorded', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer',
    });
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }) };
  });
}

/**
 * D-1061: record what the owning team reports about the issuance. Issued
 * records the reference the team reports (the account or credential id);
 * failed records the note and auto-opens an exception (D-1063) so a failed
 * issuance is never a silent dead end. The auto-opened exception writes
 * no history row: the issuance_reported history row already records the
 * failure, and the exception carries its own audit.
 * D-1292 (G17-B7): the reference is REQUIRED for an issued report; the
 * D-1061 "optional" reading is overruled for that outcome.
 */
async function reportIssuance({ reviewerId, id, outcome, reference = null, note = null, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  if (!['issued', 'failed'].includes(outcome)) {
    const error = err(400, 'validation_failed', 'Outcome must be issued or failed.');
    error.fields = { outcome: 'invalid' };
    throw error;
  }
  if (reference != null && (typeof reference !== 'string' || reference.length > 200)) {
    const error = err(400, 'validation_failed', 'Reference too long.');
    error.fields = { reference: 'too_long' };
    throw error;
  }
  if (note != null && (typeof note !== 'string' || note.length > 2000)) {
    const error = err(400, 'validation_failed', 'Note too long.');
    error.fields = { note: 'too_long' };
    throw error;
  }
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    // G17-B6/G19R2-B1: a claimed case's issuance is reported by its
    // owner (or a super_admin) only; see assertCaseOwner.
    assertCaseOwner(row, reviewerId, scope, 'report issuance for');
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row, { reviewerId, scope });
    if (row.status !== 'approved' || row.issuance_status !== 'pending') {
      const error = err(409, 'invalid_transition', 'Only a handed-off request can report its issuance.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    // Group 19 second half, item 957 (D-1394): nothing may be reported
    // issued without a recorded approved scope manifest. The manifest is
    // the proof of what was granted; an issuance without one would leave
    // the receipt proving a decision and nothing else (the G19-A16 gap).
    // A failed report needs no manifest: nothing was granted.
    if (outcome === 'issued' && !row.approved_scope) {
      const error = err(400, 'manifest_required', 'A scope manifest is required before issuance can be reported.');
      error.fields = { manifest: 'required' };
      throw error;
    }
    // D-1292 (G17-B7): an issued report requires a reference (the account
    // or credential id the team reports). An issuance without one is
    // unauditable, so it is refused; a failed report keeps the reference
    // optional. Checked after the transition so a not-yet-handed-off
    // request still 409s instead of 400ing on the missing reference.
    if (outcome === 'issued' && !(reference != null && String(reference).trim())) {
      const error = err(400, 'validation_failed', 'A reference is required when the report is issued.');
      error.fields = { reference: 'required' };
      throw error;
    }
    const cleanReference = reference ? String(reference).trim().slice(0, 200) || null : null;
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET issuance_status = $2, issued_at = CASE WHEN $2 = 'issued' THEN NOW() ELSE issued_at END,
              issued_by = CASE WHEN $2 = 'issued' THEN $3 ELSE issued_by END,
              issued_reference = CASE WHEN $2 = 'issued' THEN $4 ELSE issued_reference END,
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $5
        RETURNING *`,
      [id, outcome, reviewerId, cleanReference, expectedVersion],
    );
    if (!rows.length) throw conflictError(row, { reviewerId, scope });
    // Group 19 slice 4, 961 (D-1371): an issued report records the
    // credential in the inventory in the same transaction, and links
    // the request row to it, so the receipt joins to the inventory
    // row. A failed report records no credential: nothing was issued.
    if (outcome === 'issued') {
      const credential = await serviceAccountCredentials.createFromIssuance(client, {
        request: rows[0], reference: cleanReference, reviewerId,
      });
      await client.query(
        `UPDATE signup_provisioning_requests
            SET service_account_credential_id = $2
          WHERE id = $1`,
        [id, credential.id],
      );
    }
    await writeHistory(client, rows[0], {
      action: 'issuance_reported', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer', note: cleanNote,
    });
    let exception = null;
    if (outcome === 'failed') {
      const { rows: exRows } = await client.query(
        `INSERT INTO provisioning_exceptions (request_id, reason, detail, reported_by)
         VALUES ($1, 'issuance_failed', $2, $3)
         RETURNING *`,
        [id, cleanNote, reviewerId],
      );
      exception = formatException(exRows[0]);
    }
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }), exception };
  });
}

/**
 * D-1062: acknowledge that the reported issuance is actually complete.
 * Once only: a second acknowledgment 409s, so the completion record can
 * never be overwritten by a later click.
 */
/**
 * Group 19 second half, item 959 (D-1395): the applicant acknowledges
 * receipt of the issued credential. Applicant-only (a non-owner 404s,
 * so the row's existence does not leak), once-only, and only once
 * issuance was reported. The reviewer ack in acknowledge() waits for
 * this step, so a case cannot close while the applicant never saw the
 * credential.
 */
async function acknowledgeOwner({ userId, id, note = null, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  if (note != null && (typeof note !== 'string' || note.length > 2000)) {
    const error = err(400, 'validation_failed', 'Note too long.');
    error.fields = { note: 'too_long' };
    throw error;
  }
  return withTx(async (client) => {
    const { rows: locked } = await client.query(
      'SELECT * FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE',
      [id],
    );
    const row = locked[0];
    if (!row || String(row.user_id) !== String(userId)) throw err(404, 'not_found', 'Provisioning request not found.');
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row);
    if (row.issuance_status !== 'issued') {
      const error = err(409, 'invalid_transition', 'Only a request whose issuance was reported can be acknowledged.');
      error.current = formatApplicantRow(row);
      throw error;
    }
    if (row.owner_acknowledged_at) {
      const error = err(409, 'invalid_transition', 'Receipt has already been acknowledged.');
      error.current = formatApplicantRow(row);
      throw error;
    }
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET owner_acknowledged_at = NOW(), owner_acknowledged_by = $2, owner_acknowledgement_note = $3,
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $4
        RETURNING *`,
      [id, userId, cleanNote, expectedVersion],
    );
    if (!rows.length) throw conflictError(row);
    await writeHistory(client, rows[0], {
      action: 'owner_acknowledged', fromStatus: row.status, toStatus: row.status,
      actorId: userId, actorType: 'applicant', note: cleanNote,
    });
    return { request: formatApplicantRow(rows[0]) };
  });
}

/**
 * Group 19 second half, item 960 (D-1395): activation verification.
 * The credential itself cannot be probed (D-1373: provisioning-issued
 * credentials have no presenting auth path yet), so verification is a
 * recorded attestation, not a silent pass: the applicant attests they
 * used the credential (method applicant_attestation), or the owning
 * team attests they verified it (method team_attestation). Once-only;
 * the reviewer ack waits for this step alongside the owner ack.
 */
async function verifyActivation({ userId, id, note = null, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  if (note != null && (typeof note !== 'string' || note.length > 2000)) {
    const error = err(400, 'validation_failed', 'Note too long.');
    error.fields = { note: 'too_long' };
    throw error;
  }
  return withTx(async (client) => {
    const { rows: locked } = await client.query(
      'SELECT * FROM signup_provisioning_requests WHERE id = $1 FOR UPDATE',
      [id],
    );
    const row = locked[0];
    if (!row || String(row.user_id) !== String(userId)) throw err(404, 'not_found', 'Provisioning request not found.');
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row);
    if (row.issuance_status !== 'issued') {
      const error = err(409, 'invalid_transition', 'Only a request whose issuance was reported can be verified.');
      error.current = formatApplicantRow(row);
      throw error;
    }
    if (row.activation_verified_at) {
      const error = err(409, 'invalid_transition', 'Activation has already been verified.');
      error.current = formatApplicantRow(row);
      throw error;
    }
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET activation_verified_at = NOW(), activation_verified_by = $2,
              activation_verification_method = 'applicant_attestation', activation_verification_note = $3,
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $4
        RETURNING *`,
      [id, userId, cleanNote, expectedVersion],
    );
    if (!rows.length) throw conflictError(row);
    await writeHistory(client, rows[0], {
      action: 'activation_verified', fromStatus: row.status, toStatus: row.status,
      actorId: userId, actorType: 'applicant', note: cleanNote,
    });
    return { request: formatApplicantRow(rows[0]) };
  });
}

async function verifyActivationByTeam({ reviewerId, id, note = null, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  if (note != null && (typeof note !== 'string' || note.length > 2000)) {
    const error = err(400, 'validation_failed', 'Note too long.');
    error.fields = { note: 'too_long' };
    throw error;
  }
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    // G17-B21: team activation attestation is a routing act like handoff,
    // manifest, issuance, and acknowledge, so a claimed case is attested
    // only by its owner (or a super_admin); see assertCaseOwner.
    assertCaseOwner(row, reviewerId, scope, 'verify activation for');
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row, { reviewerId, scope });
    if (row.status !== 'approved' || row.issuance_status !== 'issued') {
      const error = err(409, 'invalid_transition', 'Only a request whose issuance was reported can be verified.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    if (row.activation_verified_at) {
      const error = err(409, 'invalid_transition', 'Activation has already been verified.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET activation_verified_at = NOW(), activation_verified_by = $2,
              activation_verification_method = 'team_attestation', activation_verification_note = $3,
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $4
        RETURNING *`,
      [id, reviewerId, cleanNote, expectedVersion],
    );
    if (!rows.length) throw conflictError(row, { reviewerId, scope });
    await writeHistory(client, rows[0], {
      action: 'activation_verified', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer', note: cleanNote,
    });
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }) };
  });
}

async function acknowledge({ reviewerId, id, note = null, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  if (note != null && (typeof note !== 'string' || note.length > 2000)) {
    const error = err(400, 'validation_failed', 'Note too long.');
    error.fields = { note: 'too_long' };
    throw error;
  }
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    // G17-B6: a claimed case is acknowledged complete by its owner (or
    // a super_admin) only; see assertCaseOwner.
    assertCaseOwner(row, reviewerId, scope, 'acknowledge');
    if (!Number.isInteger(expectedVersion)) {
      const error = err(400, 'validation_failed', 'expectedVersion is required.');
      error.fields = { expectedVersion: 'required' };
      throw error;
    }
    if (row.version !== expectedVersion) throw conflictError(row, { reviewerId, scope });
    if (row.status !== 'approved' || row.issuance_status !== 'issued') {
      const error = err(409, 'invalid_transition', 'Only a request whose issuance was reported can be acknowledged.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    // Group 19 second half, items 959/960 (D-1395): the reviewer ack
    // closes the case, so it waits for the applicant to acknowledge
    // receipt AND for activation to be verified. Either step missing
    // 409s with the current row, so the queue can say which one.
    if (!row.owner_acknowledged_at || !row.activation_verified_at) {
      const missing = !row.owner_acknowledged_at
        ? 'the applicant has not acknowledged receipt yet'
        : 'activation has not been verified yet';
      const error = err(409, 'invalid_transition', `This request cannot be acknowledged complete: ${missing}.`);
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    if (row.acknowledged_at) {
      const error = err(409, 'invalid_transition', 'This request has already been acknowledged.');
      error.current = formatRow(row, { reviewer: { id: reviewerId }, scope });
      throw error;
    }
    // D-2105 (G17-B7 remainder, superseding the omission in D-1292):
    // the acknowledger must differ from the reviewer who reported
    // issuance, so one reviewer cannot issue and close the same case.
    // Fail closed: transfer the claim to another reviewer, or a
    // super_admin who did not issue acknowledges. Acknowledgement is
    // the bookkeeping close; issuance and access already happened, so
    // waiting for a second reviewer blocks nothing the applicant uses.
    if (row.issued_by && String(row.issued_by) === String(reviewerId)) {
      throw err(403, 'acknowledger_is_issuer',
        'The reviewer who reported issuance cannot acknowledge this case complete. Transfer it to another reviewer to close it.');
    }
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET acknowledged_at = NOW(), acknowledged_by = $2, acknowledgement_note = $3,
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $4
        RETURNING *`,
      [id, reviewerId, cleanNote, expectedVersion],
    );
    if (!rows.length) throw conflictError(row, { reviewerId, scope });
    await writeHistory(client, rows[0], {
      action: 'acknowledge', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer', note: cleanNote,
    });
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }) };
  });
}

function formatException(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    reason: row.reason,
    detail: row.detail || null,
    status: row.status,
    reportedBy: row.reported_by ? String(row.reported_by) : null,
    reportedAt: row.reported_at || null,
    resolvedBy: row.resolved_by ? String(row.resolved_by) : null,
    resolvedAt: row.resolved_at || null,
    resolution: row.resolution || null,
  };
}

async function listCaseExceptions(requestId, db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM provisioning_exceptions WHERE request_id = $1 ORDER BY reported_at ASC, id ASC`,
    [requestId],
  );
  return rows.map(formatException);
}

/**
 * D-1063: file an exception on an approved case. Exceptions are child
 * records with their own audit; they write no history row and bump no
 * request version (D-1055's reasoning), so filing one never invalidates
 * an in-progress decision.
 */
async function fileException({ reviewerId, id, reason, detail = null }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 200) {
    const error = err(400, 'validation_failed', 'An exception reason is required.');
    error.fields = { reason: 'required' };
    throw error;
  }
  if (detail != null && (typeof detail !== 'string' || detail.length > 2000)) {
    const error = err(400, 'validation_failed', 'Detail too long.');
    error.fields = { detail: 'too_long' };
    throw error;
  }
  const row = await loadJoined(id);
  if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
  await loadProvisioningScope(reviewerId, row);
  if (row.status !== 'approved') {
    throw err(409, 'invalid_transition', 'Only an approved request can carry a provisioning exception.');
  }
  const { rows } = await pool.query(
    `INSERT INTO provisioning_exceptions (request_id, reason, detail, reported_by)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [id, reason.trim(), detail ? String(detail).slice(0, 2000) : null, reviewerId],
  );
  return { exception: formatException(rows[0]) };
}

/** D-1063: resolve an open exception with a resolution note. */
async function resolveException({ reviewerId, exceptionId, resolution }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(exceptionId))) throw err(404, 'not_found', 'Provisioning exception not found.');
  if (typeof resolution !== 'string' || !resolution.trim() || resolution.length > 2000) {
    const error = err(400, 'validation_failed', 'A resolution is required.');
    error.fields = { resolution: 'required' };
    throw error;
  }
  return withTx(async (client) => {
    const existing = (await client.query('SELECT * FROM provisioning_exceptions WHERE id = $1 FOR UPDATE', [exceptionId])).rows[0];
    if (!existing) throw err(404, 'not_found', 'Provisioning exception not found.');
    const row = await loadJoinedClient(client, existing.request_id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    await loadProvisioningScopeClient(client, reviewerId, row);
    if (existing.status !== 'open') {
      throw err(409, 'invalid_transition', 'This exception has already been resolved.');
    }
    const { rows } = await client.query(
      `UPDATE provisioning_exceptions
          SET status = 'resolved', resolved_by = $2, resolved_at = NOW(),
              resolution = $3, updated_at = NOW()
        WHERE id = $1 AND status = 'open'
        RETURNING *`,
      [exceptionId, reviewerId, resolution.trim()],
    );
    if (!rows.length) throw err(409, 'invalid_transition', 'This exception has already been resolved.');
    return { exception: formatException(rows[0]) };
  });
}

/**
 * D-1063: the exception tracker. Open exceptions on in-scope cases, plus
 * cases stalled in pending issuance for more than 7 days since handoff
 * (STALLED_DAYS mirrors the triage escalation window in triage.js),
 * derived live from stored facts. Scoped to the kinds the reviewer may
 * see; a reviewer with no visible kinds gets a 403, never an empty
 * tracker that looks like "nothing is stuck".
 */
const STALLED_DAYS = 7;

async function listExceptions({ reviewer = null } = {}) {
  if (!reviewer || !reviewer.id) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
  const scope = await reviewService.loadReviewer(reviewer);
  const visible = triage.visibleProvisioningKinds(scope);
  if (!visible.length) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
  // G17-B22: totals count the full scoped set (the B15 report pattern)
  // so the 100-row page cap is labelled, never silent. Past the cap the
  // tracker shows the oldest rows and says how many more exist.
  const { rows: exRows } = await pool.query(
    `SELECT e.*, r.kind, r.status AS request_status, r.issuance_status,
            u.first_name || ' ' || u.last_name AS applicant_name,
            COUNT(*) OVER ()::bigint AS total_count
       FROM provisioning_exceptions e
       JOIN signup_provisioning_requests r ON r.id = e.request_id
       LEFT JOIN users u ON u.id = r.user_id
      WHERE e.status = 'open' AND r.kind = ANY($1::text[])
      ORDER BY e.reported_at ASC, e.id ASC
      LIMIT 100`,
    [visible],
  );
  const { rows: stalledRows } = await pool.query(
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, ${contactRead.projectJoined(applicantContact)},
            COUNT(*) OVER ()::bigint AS total_count
       FROM signup_provisioning_requests r
       LEFT JOIN users u ON u.id = r.user_id
      WHERE r.status = 'approved' AND r.issuance_status = 'pending'
        AND r.handoff_at < NOW() - ($1 || ' days')::interval
        AND r.kind = ANY($2::text[])
      ORDER BY r.handoff_at ASC, r.id ASC
      LIMIT 100`,
    [String(STALLED_DAYS), visible],
  );
  const exceptionsTotal = exRows.length ? Number(exRows[0].total_count) : 0;
  const stalledTotal = stalledRows.length ? Number(stalledRows[0].total_count) : 0;
  return {
    exceptions: exRows.map((r) => ({
      ...formatException(r),
      kind: r.kind, requestStatus: r.request_status, issuanceStatus: r.issuance_status,
      applicantName: r.applicant_name || null,
    })),
    exceptionsTotal,
    exceptionsTruncated: exceptionsTotal > exRows.length,
    stalled: stalledRows.map((r) => formatRow(r, { reviewer, scope })),
    stalledTotal,
    stalledTruncated: stalledTotal > stalledRows.length,
    stalledDays: STALLED_DAYS,
  };
}

/**
 * D-1055 (Group 17 slice 6, 877): save the reviewer-only private note.
 * No version bump, no history row — see the access half's savePrivateNote.
 */
async function savePrivateNote({ reviewerId, id, note, expectedVersion }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const row = await loadJoined(id);
  if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
  await loadProvisioningScope(reviewerId, row);
  const saved = await privateNotes.saveNote('provisioning', row.id, reviewerId, note, undefined, { expectedVersion });
  return { privateNote: saved };
}

/**
 * D-1057 (Group 17 slice 6, 879): the disclosure preview — exactly what
 * the applicant will see, built from the same row and receipt the
 * applicant reads, plus a withheld list naming what stays private.
 */
async function getDisclosurePreview({ reviewerId, id }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const row = await loadJoined(id);
  if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
  const scope = await loadProvisioningScope(reviewerId, row);
  const receipt = row.status === 'pending' ? null : await buildReceipt(row);
  const { rows: historyRows } = await pool.query(
    `SELECT COUNT(*)::bigint AS n,
            COUNT(*) FILTER (WHERE action NOT IN ('approve', 'decline'))::bigint AS internal
       FROM signup_provisioning_decisions WHERE request_id = $1`,
    [row.id],
  );
  const note = await privateNotes.getNote('provisioning', row.id);
  return {
    applicantView: formatApplicantRow(row),
    receipt,
    withheld: {
      privateNotePresent: note != null,
      reviewerIdentity: true,
      historyRows: Number(historyRows[0].n),
      // The applicant sees only the receipt, never the timeline: every
      // history row that is not the decision itself is withheld.
      internalHistoryRows: Number(historyRows[0].internal),
      restrictedAttachments: 0,
    },
  };
}

/** D-1058 (Group 17 slice 6, 880): the retention summary for the case. */
async function getRetention({ reviewerId, id }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const row = await loadJoined(id);
  if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
  await loadProvisioningScope(reviewerId, row);
  return retention.summary(await retention.provisioningCounts(row.id));
}

/**
 * D-1043: link this request to one of its duplicates (same user, same
 * kind). The link lives on the row only — this half has no history
 * table. The guarded UPDATE resolves a concurrent link to one winner.
 */
async function linkDuplicate({ reviewerId, id, duplicateOfId }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    if (!duplicateOfId || !/^[0-9a-f-]{36}$/i.test(String(duplicateOfId))) {
      throw err(400, 'validation_failed', 'A duplicate request is required.', { fields: { duplicateOfId: 'required' } });
    }
    if (String(duplicateOfId) === String(row.id)) {
      throw err(400, 'validation_failed', 'A request cannot be its own duplicate.', { fields: { duplicateOfId: 'invalid' } });
    }
    const target = (await client.query('SELECT * FROM signup_provisioning_requests WHERE id = $1', [duplicateOfId])).rows[0];
    if (!target) throw err(404, 'not_found', 'Duplicate request not found.');
    if (String(target.user_id) !== String(row.user_id) || target.kind !== row.kind) {
      throw err(400, 'validation_failed', 'A duplicate must be the same kind of request from the same user.', { fields: { duplicateOfId: 'not_a_duplicate' } });
    }
    // G17-A13: walk the target's whole duplicate chain, not just the
    // direct 2-cycle. A -> B, B -> C, then C -> A would otherwise close
    // a loop with no original. The idempotent re-link below is checked
    // first by construction: re-linking row -> target where the chain
    // already reaches row only happens when a cycle already exists.
    if (!(row.duplicate_of_id && String(row.duplicate_of_id) === String(duplicateOfId))) {
      const reaches = await duplicateChain.chainReaches(async (currentId) => {
        if (String(currentId) === String(target.id)) return target.duplicate_of_id;
        const next = (await client.query(
          'SELECT duplicate_of_id FROM signup_provisioning_requests WHERE id = $1', [currentId],
        )).rows[0];
        return next ? next.duplicate_of_id : null;
      }, target.id, row.id);
      if (reaches) {
        throw err(409, 'duplicate_cycle', 'Those requests already link to each other through a chain of duplicates.');
      }
    }
    if (row.duplicate_of_id && String(row.duplicate_of_id) === String(duplicateOfId)) {
      return { request: formatRow(row, { reviewer: { id: reviewerId }, scope }) };
    }
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET duplicate_of_id = $2, version = version + 1, updated_at = NOW()
        WHERE id = $1 AND duplicate_of_id IS NOT DISTINCT FROM $3
        RETURNING *`,
      [row.id, duplicateOfId, row.duplicate_of_id],
    );
    if (!rows.length) throw err(409, 'invalid_transition', 'This request changed since you opened it.');
    // D-1052: the link writes one history row in the same transaction.
    await writeHistory(client, rows[0], {
      action: 'link_duplicate', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer',
    });
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }) };
  });
}

/** D-1043: clear the duplicate link. A request with no link 409s. */
async function unlinkDuplicate({ reviewerId, id }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  return withTx(async (client) => {
    const row = await loadJoinedClient(client, id);
    if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
    const scope = await loadProvisioningScopeClient(client, reviewerId, row);
    if (!row.duplicate_of_id) throw err(409, 'not_linked', 'This request is not linked to a duplicate.');
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET duplicate_of_id = NULL, version = version + 1, updated_at = NOW()
        WHERE id = $1 AND duplicate_of_id IS NOT NULL
        RETURNING *`,
      [row.id],
    );
    if (!rows.length) throw err(409, 'invalid_transition', 'This request changed since you opened it.');
    await writeHistory(client, rows[0], {
      action: 'unlink_duplicate', fromStatus: row.status, toStatus: row.status,
      actorId: reviewerId, actorType: 'reviewer',
    });
    return { request: formatRow(await loadJoinedClient(client, id), { reviewer: { id: reviewerId }, scope }) };
  });
}

module.exports = { KINDS, STATUSES, isKind, idempotentMutation, createRequest, completeIntake, listMine, listQueue, decide, claim, transfer, escalate, listEligibleReviewers, getForReview, linkDuplicate, unlinkDuplicate, getReceipt, editDecisionNote, savePrivateNote, getDisclosurePreview, getRetention, handoff, setManifest, reportIssuance, acknowledgeOwner, verifyActivation, verifyActivationByTeam, acknowledge, fileException, resolveException, listExceptions, STALLED_DAYS };
