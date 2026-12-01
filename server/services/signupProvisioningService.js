'use strict';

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

const pool = require('../db');
const logger = require('../utils/logger');
const triage = require('./access/triage');
const reviewService = require('./access/reviewService');
const privateNotes = require('./access/privateNotes');
const retention = require('./access/retention');

// D-1029/D-1032: the kind list lives in triage.js (one definition shared
// by the scope check, the priority derivation and this service).
const KINDS = triage.PROVISIONING_KINDS;

const STATUSES = Object.freeze(['pending', 'approved', 'declined']);

function isKind(value) {
  return KINDS.includes(value);
}

function formatRow(row, { reviewer = null, scope = null } = {}) {
  if (!row) return null;
  // D-1034..D-1038 (Group 17 slice 2): ownership and escalation state,
  // plus what this reviewer may do with the row. The client renders the
  // controls only when the flag is true; the server re-checks on every
  // call. Without a reviewer (the applicant's own list) every flag is
  // false: the applicant never claims, transfers or escalates.
  const assignedId = row.assigned_reviewer_id ? String(row.assigned_reviewer_id) : null;
  const isOwner = !!(reviewer && assignedId && String(reviewer.id) === assignedId);
  const isSuper = !!(scope && scope.isSuper);
  const canAct = row.status === 'pending' && !!reviewer;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    kind: row.kind,
    intent: row.intent,
    status: row.status,
    note: row.note || null,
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
    canTransfer: canAct && !!assignedId && (isOwner || isSuper),
    canEscalate: canAct && (!assignedId || isOwner || isSuper),
    // D-1032/D-1033 (Group 17 slice 1): derived live at read time, never
    // stored. Null priority on a decided row.
    priority: triage.provisioningPriority(row),
    ageSeconds: triage.ageSeconds(row.created_at),
    // D-1043 (Group 17 slice 3, 865): the linked duplicate, if any, so a
    // link/unlink response shows the link state without a refetch.
    duplicateOfId: row.duplicate_of_id ? String(row.duplicate_of_id) : null,
  };
}

function err(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  error.code = code;
  return error;
}

/**
 * D-1052 (Group 17 slice 5, 874): every mutation runs in one
 * transaction with its history row, so a decision and its record can
 * never disagree. The history insert rides the same client as the row
 * UPDATE; a rollback drops both.
 */
async function withTx(work) {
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
  error.current = formatRow(row, { reviewer: reviewerId ? { id: reviewerId } : null, scope });
  return error;
}

/**
 * Create a pending request. Idempotent per (user, kind): a second create
 * while one is pending returns the open row instead of a duplicate.
 */
async function createRequest(userId, { kind, intent, note = null } = {}) {
  if (!isKind(kind)) throw err(400, 'validation_failed', 'Unknown provisioning kind.');
  const normalizedIntent = typeof intent === 'string' && intent ? intent.slice(0, 80) : kind;
  const cleanNote = note ? String(note).slice(0, 2000) : null;
  // D-1052: the creation is itself a history event, written in the
  // same transaction as the row, so a request is never history-less.
  return withTx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO signup_provisioning_requests (user_id, kind, intent, note)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, kind) WHERE status = 'pending' DO NOTHING
       RETURNING *`,
      [userId, kind, normalizedIntent, cleanNote],
    );
    if (rows.length) {
      await writeHistory(client, rows[0], { action: 'create', fromStatus: null, toStatus: 'pending', actorId: userId, actorType: 'applicant', note: cleanNote });
      return { request: formatRow(rows[0]), created: true };
    }
    const existing = await client.query(
      `SELECT * FROM signup_provisioning_requests
        WHERE user_id = $1 AND kind = $2 AND status = 'pending'
        ORDER BY created_at DESC LIMIT 1`,
      [userId, kind],
    );
    return { request: formatRow(existing.rows[0]), created: false };
  });
}

async function listMine(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM signup_provisioning_requests WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return rows.map(formatRow);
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
async function listQueue({ status = 'pending', kind = null, assigned = null, limit = 50, after = null, reviewer = null } = {}) {
  if (!reviewer || !reviewer.id) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
  const scope = await reviewService.loadReviewer(reviewer);
  const visible = triage.visibleProvisioningKinds(scope);
  if (!visible.length) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
  // D-1036 (Group 17 slice 2, 858): the owner filter, same shape as the
  // access half. Anything else is a client bug.
  if (assigned != null && !['mine', 'unassigned', 'all'].includes(assigned)) {
    throw err(400, 'validation_failed', 'Invalid owner filter.', { fields: { assigned: 'invalid' } });
  }
  const lim = Math.max(1, Math.min(100, Number(limit) || 50));
  const params = [];
  const where = ['r.status = $1'];
  params.push(STATUSES.includes(status) ? status : 'pending');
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
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, u.email AS applicant_email,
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
async function decide({ reviewerId, id, decision, note = null, expectedVersion = null }) {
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
    const cleanNote = note ? String(note).slice(0, 2000) : null;
    const { rows } = await client.query(
      `UPDATE signup_provisioning_requests
          SET status = $2, decision_note = $3, decided_by = $4, decided_at = NOW(),
              version = version + 1, updated_at = NOW()
        WHERE id = $1 AND status = 'pending' AND version = $5
        RETURNING *`,
      [id, decision, cleanNote, reviewerId, expectedVersion],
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
    `SELECT id, first_name, last_name, email, role FROM users
      WHERE role IN ('admin', 'super_admin') AND is_active = TRUE AND deleted_at IS NULL
        AND (is_banned IS NULL OR is_banned = FALSE)
      ORDER BY first_name, last_name, email`,
  );
  const out = [];
  for (const u of users) {
    if (existingRow.assigned_reviewer_id && String(u.id) === String(existingRow.assigned_reviewer_id)) continue;
    if (String(u.id) === String(existingRow.user_id)) continue;
    const target = await reviewService.loadReviewer({ id: u.id });
    if (!target.role) continue;
    if (!triage.visibleProvisioningKinds(target).includes(existingRow.kind)) continue;
    const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
    out.push({ id: String(u.id), displayName: name || u.email, role: u.role });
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
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, u.email AS applicant_email,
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
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, u.email AS applicant_email,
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
 * row, and bumps the version. No re-notification: provisioning decisions
 * send no notice to re-send; the receipt is the disclosure surface and
 * it reads the corrected note. Only approved/declined rows have a note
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
 * D-1055 (Group 17 slice 6, 877): save the reviewer-only private note.
 * No version bump, no history row — see the access half's savePrivateNote.
 */
async function savePrivateNote({ reviewerId, id, note }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'not_found', 'Provisioning request not found.');
  const row = await loadJoined(id);
  if (!row) throw err(404, 'not_found', 'Provisioning request not found.');
  await loadProvisioningScope(reviewerId, row);
  const saved = await privateNotes.saveNote('provisioning', row.id, reviewerId, note);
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
    applicantView: formatRow(row, { reviewer: { id: reviewerId }, scope }),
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
    if (target.duplicate_of_id && String(target.duplicate_of_id) === String(row.id)) {
      throw err(409, 'duplicate_cycle', 'Those two requests already link to each other.');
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

module.exports = { KINDS, STATUSES, isKind, createRequest, listMine, listQueue, decide, claim, transfer, escalate, listEligibleReviewers, getForReview, linkDuplicate, unlinkDuplicate, getReceipt, editDecisionNote, savePrivateNote, getDisclosurePreview, getRetention };
