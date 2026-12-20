'use strict';

// Portal Phase 1 identity/ledger checkpoint (D-2385..D-2388).
//
// One append-only, hash-chained shift ledger dual-written in the same
// transaction as every punch fact, so employee and manager read the
// same history and neither can rewrite it (trigger-enforced in
// 20261220173000_portal_shift_ledger.sql). Canonical JSON is imported
// from runnerOffline, never copied.
//
// D-2385 dual-write scope: online clock in/out, break start/end,
//        attestation, manager manual entry/edit/void, correction
//        requested/approved/rejected, shift published, offline signed
//        punch applied, system close-out/offboarding close. The
//        ledger write shares the fact's transaction: a punch without
//        its event (or an event without its punch) cannot commit.
// D-2386 chain per business+employee, serialized by advisory lock,
//        idempotency-keyed replay returns the existing event, payload
//        minimized to a whitelist (no coordinates, IP, PIN, device
//        label, description, or free-text reason ever enters the
//        ledger: reason text stays in its source table where
//        retention scrubbing can reach it; the event records only
//        reason_present).
// D-2387 a dispute attaches to one ledger event; manager resolution
//        is a new event and moves no pay by itself.
// D-2388 parked: kiosk fast switch/auto sign-out, passkey step-up,
//        historical backfill, projection rebuild, tip/pay events.

const crypto = require('crypto');
const runnerOffline = require('./runnerOffline');

const EVENT_TYPES = new Set([
  'shift_published', 'clock_in', 'clock_out', 'break_start',
  'break_end', 'attestation', 'correction_requested',
  'correction_approved', 'correction_rejected', 'manager_edit',
  'void', 'dispute_opened', 'dispute_resolved',
]);

// Payload minimization (D-2386): only these keys may ride an event.
// Anything else a caller passes (coordinates, IP, PIN, description
// text) is dropped before hashing and storage.
const PAYLOAD_KEYS = new Set([
  'changed_fields', 'break_count', 'open_break_closed',
  'meal_break_premium_hours', 'shift_date', 'start_time', 'end_time',
  'role_label', 'correction_id', 'dispute_id', 'dispute_category',
  'dispute_status', 'system_close_reason', 'entry_source',
  'meal_break_taken', 'rest_break_taken', 'waived', 'offline_sequence',
  'manual_entry', 'clocked_out_on_break', 'reason_present',
]);

function sanitizePayload(payload) {
  const out = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return out;
  for (const key of Object.keys(payload)) {
    if (!PAYLOAD_KEYS.has(key)) continue;
    const value = payload[key];
    if (value === undefined) continue;
    if (key === 'changed_fields') {
      out[key] = (Array.isArray(value) ? value : [])
        .map((v) => String(v).slice(0, 40)).slice(0, 10);
    } else if (typeof value === 'string') {
      out[key] = value.slice(0, 120);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      out[key] = value;
    }
  }
  return out;
}

function isoOrNull(value) {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function dateOrNull(value) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

// The exact hashed field set (v:1). recorded_at/created_at are
// database-assigned and excluded; occurred_at is the fact's time.
function hashFields(row) {
  return {
    v: 1,
    business_id: Number(row.business_id),
    restaurant_id: row.restaurant_id == null ? null : Number(row.restaurant_id),
    location_id: row.location_id == null ? null : Number(row.location_id),
    employee_user_id: String(row.employee_user_id),
    shift_id: row.shift_id == null ? null : Number(row.shift_id),
    time_entry_id: row.time_entry_id == null ? null : Number(row.time_entry_id),
    event_type: row.event_type,
    actor_user_id: row.actor_user_id == null ? null : String(row.actor_user_id),
    actor_role: row.actor_role,
    occurred_at: isoOrNull(row.occurred_at),
    work_date: dateOrNull(row.work_date),
    store_timezone: row.store_timezone || null,
    before_clock_in_at: isoOrNull(row.before_clock_in_at),
    before_clock_out_at: isoOrNull(row.before_clock_out_at),
    after_clock_in_at: isoOrNull(row.after_clock_in_at),
    after_clock_out_at: isoOrNull(row.after_clock_out_at),
    hours_worked: row.hours_worked == null ? null : Number(row.hours_worked),
    reason: row.reason || null,
    source: row.source,
    client_event_id: row.client_event_id || null,
    idempotency_key: row.idempotency_key,
    payload: sanitizePayload(row.payload),
    prev_event_hash: row.prev_event_hash || null,
  };
}

function computeEventHash(row) {
  return crypto.createHash('sha256')
    .update(runnerOffline.canonicalJson(hashFields(row)))
    .digest('hex');
}

// Verify one employee chain in id order: every prev link matches the
// previous event hash and every hash recomputes from stored fields.
// A missing, reordered, or edited event breaks verification.
function verifyChain(rows) {
  const ordered = [...(rows || [])].sort((a, b) => Number(a.id) - Number(b.id));
  let prev = null;
  for (const row of ordered) {
    if ((row.prev_event_hash || null) !== prev) {
      return { valid: false, count: ordered.length, head_hash: prev, broken_event_id: Number(row.id) };
    }
    if (computeEventHash(row) !== row.event_hash) {
      return { valid: false, count: ordered.length, head_hash: prev, broken_event_id: Number(row.id) };
    }
    prev = row.event_hash;
  }
  return { valid: true, count: ordered.length, head_hash: prev, broken_event_id: null };
}

// Append one event inside the caller's transaction (client must be a
// transaction client; pool also works for single-statement callers).
// location_ids scope note: callers resolve and assert store scope
// before appending; the event records that resolved location_id.
async function appendShiftLedgerEvent(client, event) {
  if (!EVENT_TYPES.has(event.eventType)) {
    throw new Error(`Unknown shift ledger event type: ${event.eventType}`);
  }
  if (!event.idempotencyKey) throw new Error('Shift ledger event requires an idempotency key');
  const row = {
    business_id: Number(event.businessId),
    restaurant_id: event.restaurantId == null ? null : Number(event.restaurantId),
    location_id: event.locationId == null ? null : Number(event.locationId),
    employee_user_id: event.employeeUserId,
    shift_id: event.shiftId == null ? null : Number(event.shiftId),
    time_entry_id: event.timeEntryId == null ? null : Number(event.timeEntryId),
    event_type: event.eventType,
    actor_user_id: event.actorUserId || null,
    actor_role: event.actorRole || 'employee',
    occurred_at: isoOrNull(event.occurredAt) || new Date().toISOString(),
    work_date: dateOrNull(event.workDate),
    store_timezone: event.storeTimezone || null,
    before_clock_in_at: isoOrNull(event.beforeClockInAt),
    before_clock_out_at: isoOrNull(event.beforeClockOutAt),
    after_clock_in_at: isoOrNull(event.afterClockInAt),
    after_clock_out_at: isoOrNull(event.afterClockOutAt),
    hours_worked: event.hoursWorked == null ? null : Number(event.hoursWorked),
    // Reason text never enters the immutable ledger (D-2386).
    reason: null,
    source: event.source || 'portal',
    client_event_id: event.clientEventId || null,
    idempotency_key: String(event.idempotencyKey).slice(0, 160),
    payload: sanitizePayload({
      ...(event.payload || {}),
      ...(event.reason ? { reason_present: true } : {}),
    }),
    prev_event_hash: null,
  };
  // Serialize one employee chain so concurrent punches (phone +
  // kiosk) cannot fork the prev-hash link.
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtext($1))',
    [`shift-ledger:${row.business_id}:${row.employee_user_id}`]
  );
  const { rows: [existing] } = await client.query(
    `SELECT * FROM restaurant_shift_ledger_events
      WHERE business_id = $1 AND idempotency_key = $2`,
    [row.business_id, row.idempotency_key]
  );
  if (existing) return { event: existing, replayed: true };
  const { rows: [head] } = await client.query(
    `SELECT event_hash FROM restaurant_shift_ledger_events
      WHERE business_id = $1 AND employee_user_id = $2
      ORDER BY id DESC LIMIT 1`,
    [row.business_id, row.employee_user_id]
  );
  row.prev_event_hash = head?.event_hash || null;
  const eventHash = computeEventHash(row);
  const { rows: [inserted] } = await client.query(
    `INSERT INTO restaurant_shift_ledger_events
       (business_id, restaurant_id, location_id, employee_user_id,
        shift_id, time_entry_id, event_type, actor_user_id, actor_role,
        occurred_at, work_date, store_timezone, before_clock_in_at,
        before_clock_out_at, after_clock_in_at, after_clock_out_at,
        hours_worked, reason, source, client_event_id,
        idempotency_key, payload, prev_event_hash, event_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,
             $17,$18,$19,$20,$21,$22::jsonb,$23,$24)
     RETURNING *`,
    [
      row.business_id, row.restaurant_id, row.location_id,
      row.employee_user_id, row.shift_id, row.time_entry_id,
      row.event_type, row.actor_user_id, row.actor_role,
      row.occurred_at, row.work_date, row.store_timezone,
      row.before_clock_in_at, row.before_clock_out_at,
      row.after_clock_in_at, row.after_clock_out_at,
      row.hours_worked, row.reason, row.source, row.client_event_id,
      row.idempotency_key, JSON.stringify(row.payload),
      row.prev_event_hash, eventHash,
    ]
  );
  return { event: inserted, replayed: false };
}

function presentLedgerEvent(row) {
  if (!row) return row;
  return {
    id: Number(row.id),
    business_id: Number(row.business_id),
    restaurant_id: row.restaurant_id == null ? null : Number(row.restaurant_id),
    location_id: row.location_id == null ? null : Number(row.location_id),
    employee_user_id: row.employee_user_id,
    employee_name: row.employee_name || null,
    shift_id: row.shift_id == null ? null : Number(row.shift_id),
    time_entry_id: row.time_entry_id == null ? null : Number(row.time_entry_id),
    event_type: row.event_type,
    actor_user_id: row.actor_user_id || null,
    actor_name: row.actor_name || null,
    actor_role: row.actor_role,
    occurred_at: isoOrNull(row.occurred_at),
    recorded_at: isoOrNull(row.recorded_at),
    work_date: dateOrNull(row.work_date),
    store_timezone: row.store_timezone || null,
    before_clock_in_at: isoOrNull(row.before_clock_in_at),
    before_clock_out_at: isoOrNull(row.before_clock_out_at),
    after_clock_in_at: isoOrNull(row.after_clock_in_at),
    after_clock_out_at: isoOrNull(row.after_clock_out_at),
    hours_worked: row.hours_worked == null ? null : Number(row.hours_worked),
    reason: row.reason || null,
    source: row.source,
    payload: sanitizePayload(row.payload),
    prev_event_hash: row.prev_event_hash || null,
    event_hash: row.event_hash,
  };
}

module.exports = {
  EVENT_TYPES,
  PAYLOAD_KEYS,
  sanitizePayload,
  computeEventHash,
  verifyChain,
  appendShiftLedgerEvent,
  presentLedgerEvent,
};
