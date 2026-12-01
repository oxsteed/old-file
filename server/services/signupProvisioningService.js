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

// D-1029/D-1032: the kind list lives in triage.js (one definition shared
// by the scope check, the priority derivation and this service).
const KINDS = triage.PROVISIONING_KINDS;

const STATUSES = Object.freeze(['pending', 'approved', 'declined']);

function isKind(value) {
  return KINDS.includes(value);
}

function formatRow(row) {
  if (!row) return null;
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
    applicantName: row.applicant_name || null,
    applicantEmail: row.applicant_email || null,
    // D-1032/D-1033 (Group 17 slice 1): derived live at read time, never
    // stored. Null priority on a decided row.
    priority: triage.provisioningPriority(row),
    ageSeconds: triage.ageSeconds(row.created_at),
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
 * Create a pending request. Idempotent per (user, kind): a second create
 * while one is pending returns the open row instead of a duplicate.
 */
async function createRequest(userId, { kind, intent, note = null } = {}) {
  if (!isKind(kind)) throw err(400, 'validation_failed', 'Unknown provisioning kind.');
  const normalizedIntent = typeof intent === 'string' && intent ? intent.slice(0, 80) : kind;
  const { rows } = await pool.query(
    `INSERT INTO signup_provisioning_requests (user_id, kind, intent, note)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, kind) WHERE status = 'pending' DO NOTHING
     RETURNING *`,
    [userId, kind, normalizedIntent, note ? String(note).slice(0, 2000) : null],
  );
  if (rows.length) return { request: formatRow(rows[0]), created: true };
  const existing = await pool.query(
    `SELECT * FROM signup_provisioning_requests
      WHERE user_id = $1 AND kind = $2 AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1`,
    [userId, kind],
  );
  return { request: formatRow(existing.rows[0]), created: false };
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
async function listQueue({ status = 'pending', kind = null, limit = 50, after = null, reviewer = null } = {}) {
  if (!reviewer || !reviewer.id) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
  const scope = await reviewService.loadReviewer(reviewer);
  const visible = triage.visibleProvisioningKinds(scope);
  if (!visible.length) throw err(403, 'decision_not_permitted', 'You cannot review provisioning requests.');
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
  if (after != null) {
    const cursor = decodeProvCursor(after);
    if (!cursor) throw err(400, 'validation_failed', 'Invalid cursor.', { fields: { after: 'invalid' } });
    params.push(cursor.at, cursor.id);
    where.push(`(date_trunc('milliseconds', r.created_at), r.id) > ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  // The total counts every row matching scope and filters, not just the
  // rows after the cursor: it is the queue size, not the remainder.
  const { rows: countRows } = await pool.query(
    `SELECT COUNT(*)::bigint AS n FROM signup_provisioning_requests r
      WHERE r.status = $1 AND r.kind = ANY($2::text[])`,
    [params[0], kinds],
  );
  params.push(lim + 1);
  const { rows } = await pool.query(
    `SELECT r.*, u.first_name || ' ' || u.last_name AS applicant_name, u.email AS applicant_email
       FROM signup_provisioning_requests r
       LEFT JOIN users u ON u.id = r.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY date_trunc('milliseconds', r.created_at) ASC, r.id ASC
      LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, lim);
  return {
    requests: page.map(formatRow),
    nextCursor: rows.length > lim ? encodeProvCursor(page[page.length - 1]) : null,
    total: Number(countRows[0].n),
  };
}

/**
 * Decide a pending request. Approving records the decision; it does not
 * provision anything by itself (see the module header). The signup intent
 * that opened the request is consumed on decision, decided or not: the
 * ask has been answered and the resume card stops offering it.
 */
async function decide({ reviewerId, id, decision, note = null }) {
  if (!['approved', 'declined'].includes(decision)) {
    throw err(400, 'validation_failed', 'Decision must be approved or declined.');
  }
  // D-1029: a decision is scoped like the list. The row is read first so
  // an out-of-scope kind 403s even when the row exists and is pending;
  // a missing row stays a 404 and a decided row stays a 409.
  const existingRow = (await pool.query('SELECT * FROM signup_provisioning_requests WHERE id = $1', [id])).rows[0];
  if (!existingRow) throw err(404, 'not_found', 'Provisioning request not found.');
  const scope = await reviewService.loadReviewer({ id: reviewerId });
  if (!triage.visibleProvisioningKinds(scope).includes(existingRow.kind)) {
    throw err(403, 'decision_not_permitted', 'You cannot decide that provisioning kind.');
  }
  const { rows } = await pool.query(
    `UPDATE signup_provisioning_requests
        SET status = $2, decision_note = $3, decided_by = $4, decided_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND status = 'pending'
      RETURNING *`,
    [id, decision, note ? String(note).slice(0, 2000) : null, reviewerId],
  );
  if (!rows.length) {
    throw err(409, 'invalid_transition', 'This request has already been decided.');
  }
  const request = formatRow(rows[0]);
  try {
    const signupIntent = require('./access/signupIntent');
    await signupIntent.consumeIntent(request.userId, request.intent);
  } catch (e) {
    logger.warn('provisioning decide: intent consume failed', { id, error: e.message });
  }
  return { request };
}

module.exports = { KINDS, STATUSES, isKind, createRequest, listMine, listQueue, decide };
