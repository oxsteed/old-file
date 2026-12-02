'use strict';

/**
 * Group 17 slice 4 (Request information; D-1044..D-1048): the
 * information rounds on an access request. One round is one question:
 * the template key and final text, the due date, the answers as they
 * stood when asked, and the answers as resubmitted, plus the reminder
 * count. At most one round is open per request (partial unique index);
 * a resubmission answers the open round on the same case (D-1048).
 *
 * Reminders ride the existing access outbox as a re-send of the
 * needs-information notice (same copy, new dedupe key), so no new
 * notification type or locale copy is needed for them. The owner
 * notification on resubmission is a separate type (review_case_response)
 * in server/services/reviewCaseResponseNotifications.js.
 */

const registry = require('./policyRegistry');

const REMINDER_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const DUE_MIN_DAYS = 1;
const DUE_MAX_DAYS = 90;

function fail(status, code, message, fields) {
  const e = new Error(message);
  e.statusCode = status;
  e.code = code;
  if (fields) e.fields = fields;
  return e;
}

/** A due date is a calendar date 1-90 days in the future; stored as end of that day UTC. */
function parseDueDate(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw fail(400, 'validation_failed', 'The due date must be a calendar date.', { fields: { dueDate: 'invalid' } });
  }
  const [y, m, d] = value.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) {
    throw fail(400, 'validation_failed', 'The due date must be a calendar date.', { fields: { dueDate: 'invalid' } });
  }
  const now = new Date();
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const min = new Date(todayStart.getTime() + DUE_MIN_DAYS * 24 * 60 * 60 * 1000);
  const max = new Date(todayStart.getTime() + DUE_MAX_DAYS * 24 * 60 * 60 * 1000);
  if (day < min || day > max) {
    throw fail(400, 'validation_failed', 'The due date must be 1 to 90 days from today.', { fields: { dueDate: 'out_of_range' } });
  }
  return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));
}

function rowToRound(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    round: row.round,
    templateKey: row.template_key || null,
    question: row.question,
    askedBy: row.asked_by ? String(row.asked_by) : null,
    askedByName: row.asked_by_name || null,
    askedAt: row.asked_at,
    dueAt: row.due_at || null,
    answersAtAsk: row.answers_at_ask || {},
    respondedAt: row.responded_at || null,
    answersAtResponse: row.answers_at_response || null,
    reminderCount: row.reminder_count || 0,
    lastReminderAt: row.last_reminder_at || null,
    status: row.status,
  };
}

async function openRound(db, requestId) {
  const { rows } = await db.query(
    `SELECT r.*, NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS asked_by_name
       FROM access_information_requests r LEFT JOIN users u ON u.id = r.asked_by
      WHERE r.request_id = $1 AND r.status = $2 ORDER BY r.round DESC LIMIT 1`,
    [requestId, 'open'],
  );
  return rowToRound(rows[0]);
}

async function latestRound(db, requestId) {
  const { rows } = await db.query(
    `SELECT r.*, NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS asked_by_name
       FROM access_information_requests r LEFT JOIN users u ON u.id = r.asked_by
      WHERE r.request_id = $1 ORDER BY r.round DESC LIMIT 1`,
    [requestId],
  );
  return rowToRound(rows[0]);
}

async function createRound(db, { requestId, templateKey, question, askedBy, dueAt, answersSnapshot }) {
  const { rows: maxRows } = await db.query(
    'SELECT COALESCE(MAX(round), 0) AS n FROM access_information_requests WHERE request_id = $1',
    [requestId],
  );
  const { rows } = await db.query(
    `INSERT INTO access_information_requests
       (request_id, round, template_key, question, asked_by, due_at, answers_at_ask)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [requestId, maxRows[0].n + 1, templateKey || null, question, askedBy, dueAt, JSON.stringify(answersSnapshot || {})],
  );
  return rowToRound(rows[0]);
}

/** D-1048: a resubmission answers the open round on the same case. */
async function answerRound(db, requestId, answersSnapshot) {
  const { rows } = await db.query(
    `UPDATE access_information_requests
        SET status = 'answered', responded_at = NOW(), answers_at_response = $2::jsonb
      WHERE request_id = $1 AND status = 'open' RETURNING *`,
    [requestId, JSON.stringify(answersSnapshot || {})],
  );
  return rowToRound(rows[0]);
}

/** D-1047: record one reminder on the open round. */
async function recordReminder(db, requestId) {
  const { rows } = await db.query(
    `UPDATE access_information_requests
        SET reminder_count = reminder_count + 1, last_reminder_at = NOW()
      WHERE request_id = $1 AND status = 'open' RETURNING *`,
    [requestId],
  );
  return rowToRound(rows[0]);
}

/** When the next reminder is allowed: 24h after the later of the ask and the last reminder. */
function nextReminderAt(round) {
  if (!round) return null;
  const base = Math.max(
    new Date(round.askedAt).getTime(),
    round.lastReminderAt ? new Date(round.lastReminderAt).getTime() : 0,
  );
  return new Date(base + REMINDER_COOLDOWN_MS);
}

/** D-1045: the fields whose answers changed between ask and response. */
function changedFields(capability, before, after) {
  const cap = registry.getCapability(capability);
  const form = cap ? cap.form.fields : [];
  const names = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const out = [];
  for (const name of names) {
    const b = (before || {})[name];
    const a = (after || {})[name];
    if (JSON.stringify(b ?? null) === JSON.stringify(a ?? null)) continue;
    const field = form.find((f) => f.name === name);
    out.push({
      field: name, type: field ? field.type : null, required: field ? !!field.required : false,
      before: b === undefined ? null : b, after: a === undefined ? null : a,
    });
  }
  // Form order first, then anything outside the form.
  const order = new Map(form.map((f, i) => [f.name, i]));
  out.sort((x, y) => (order.get(x.field) ?? 999) - (order.get(y.field) ?? 999));
  return out;
}

/**
 * D-1045: the response block for the reviewer detail. The latest round,
 * with the question, the due date, the two answer snapshots, and the
 * fields that changed. Null when the case never went through an
 * information round.
 */
function responseView(capability, round) {
  if (!round) return null;
  const answered = round.status === 'answered';
  return {
    round: round.round,
    status: round.status,
    templateKey: round.templateKey,
    question: round.question,
    askedBy: round.askedBy,
    askedByName: round.askedByName || null,
    askedAt: round.askedAt,
    dueAt: round.dueAt,
    overdue: round.status === 'open' && round.dueAt ? new Date(round.dueAt).getTime() < Date.now() : false,
    respondedAt: round.respondedAt,
    reminderCount: round.reminderCount,
    lastReminderAt: round.lastReminderAt,
    nextReminderAt: round.status === 'open' ? nextReminderAt(round) : null,
    answersAtAsk: round.answersAtAsk,
    answersAtResponse: round.answersAtResponse,
    changedFields: answered ? changedFields(capability, round.answersAtAsk, round.answersAtResponse) : [],
  };
}

module.exports = {
  REMINDER_COOLDOWN_MS, DUE_MIN_DAYS, DUE_MAX_DAYS,
  parseDueDate, openRound, latestRound, createRound, answerRound, recordReminder,
  nextReminderAt, changedFields, responseView,
};
