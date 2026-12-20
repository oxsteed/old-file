'use strict';
// Portal Phase 1 ledger checkpoint (D-2385..D-2388): hash chain,
// tamper/gap detection, payload minimization, route permission scan,
// dual-write call-site scan.
const fs = require('fs');
const path = require('path');
const ledger = require('../services/restaurantShiftLedger');

const EMP = '11111111-1111-4111-8111-111111111111';

function row(id, prev, overrides = {}) {
  const base = {
    id,
    business_id: 42,
    restaurant_id: 7,
    location_id: 71,
    employee_user_id: EMP,
    shift_id: null,
    time_entry_id: 900 + id,
    event_type: 'clock_in',
    actor_user_id: EMP,
    actor_role: 'employee',
    occurred_at: '2026-12-20T14:00:00.000Z',
    work_date: '2026-12-20',
    store_timezone: 'America/New_York',
    before_clock_in_at: null,
    before_clock_out_at: null,
    after_clock_in_at: '2026-12-20T14:00:00.000Z',
    after_clock_out_at: null,
    hours_worked: null,
    reason: null,
    source: 'portal',
    client_event_id: null,
    idempotency_key: `clock-in:${900 + id}`,
    payload: { entry_source: 'web' },
    prev_event_hash: prev,
    ...overrides,
  };
  base.event_hash = ledger.computeEventHash(base);
  return base;
}

test('chain verifies in order and names the head', () => {
  const a = row(1, null);
  const b = row(2, a.event_hash, { event_type: 'clock_out', idempotency_key: 'clock-out:901' });
  expect(ledger.verifyChain([b, a])).toEqual({
    valid: true, count: 2, head_hash: b.event_hash, broken_event_id: null,
  });
  expect(ledger.verifyChain([])).toEqual({
    valid: true, count: 0, head_hash: null, broken_event_id: null,
  });
});

test('edited, missing, or reordered events break verification', () => {
  const a = row(1, null);
  const b = row(2, a.event_hash, { event_type: 'clock_out', idempotency_key: 'clock-out:901' });
  const c = row(3, b.event_hash, { event_type: 'manager_edit', idempotency_key: 'manager-edit:901:x' });
  const tampered = { ...b, hours_worked: 99 };
  expect(ledger.verifyChain([a, tampered, c]).valid).toBe(false);
  expect(ledger.verifyChain([a, tampered, c]).broken_event_id).toBe(2);
  expect(ledger.verifyChain([a, c]).valid).toBe(false);
  expect(ledger.verifyChain([a, c]).broken_event_id).toBe(3);
});

test('payload minimization drops coordinates, IP, PIN, description', () => {
  const clean = ledger.sanitizePayload({
    entry_source: 'web',
    latitude: 40.1,
    longitude: -73.9,
    ip: '203.0.113.9',
    staff_pin: '1234',
    description: 'named a customer',
    device_label: 'Sara phone',
    break_count: 1,
    changed_fields: ['clock_in_at', 'description'],
  });
  expect(clean).toEqual({
    entry_source: 'web',
    break_count: 1,
    changed_fields: ['clock_in_at', 'description'],
  });
});

test('hash is stable across payload key order and numeric strings', () => {
  const a = row(1, null, { payload: { entry_source: 'web', break_count: 1 }, hours_worked: '2.50' });
  const b = row(1, null, { payload: { break_count: 1, entry_source: 'web' }, hours_worked: 2.5 });
  expect(a.event_hash).toBe(b.event_hash);
});

test('routes gate own timeline, manager timeline/export, dispute resolve', () => {
  const routes = fs.readFileSync(
    path.join(__dirname, '..', 'routes', 'businessStaff.js'), 'utf8'
  );
  expect(routes).toMatch(/shift-ledger\/mine'.*minRole: 'any'.*calendar\.view_self.*listMyShiftLedger/);
  expect(routes).toMatch(/shift-ledger'.*minRole: 'manager'.*calendar\.view_all.*listShiftLedger/);
  expect(routes).toMatch(/shift-ledger\/export'.*minRole: 'manager'.*payroll\.view.*exportShiftLedger/);
  expect(routes).toMatch(/shift-ledger\/:eventId\/disputes'.*rejectImpersonated.*calendar\.manage_self.*createShiftLedgerDispute/);
  expect(routes).toMatch(/shift-ledger-disputes\/:disputeId\/resolve'.*rejectImpersonated.*minRole: 'manager'.*calendar\.manage_all.*resolveShiftLedgerDispute/);
});

test('every punch fact dual-writes a ledger event', () => {
  const ctrl = fs.readFileSync(
    path.join(__dirname, '..', 'controllers', 'businessStaffScheduleController.js'), 'utf8'
  );
  for (const type of [
    'clock_in', 'clock_out', 'attestation',
    'correction_requested', 'correction_approved', 'correction_rejected',
    'manager_edit', 'void', 'shift_published', 'dispute_opened',
    'dispute_resolved',
  ]) {
    expect(ctrl).toContain(`eventType: '${type}'`);
  }
  expect(ctrl).toContain("eventType: action === 'start' ? 'break_start' : 'break_end'");
  const offline = fs.readFileSync(
    path.join(__dirname, '..', 'services', 'portalOfflinePunch.js'), 'utf8'
  );
  expect(offline).toContain('appendShiftLedgerEvent');
  expect(offline).toContain("source: 'offline_sync'");
  for (const file of ['restaurantPunchCloseout.js', 'staffOffboarding.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', file), 'utf8');
    expect(src).toContain('appendShiftLedgerEvent');
    expect(src).toContain("actorRole: 'system'");
  }
});

test('migration is append-only with one open dispute per event', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'migrations', '20261220173000_portal_shift_ledger.sql'), 'utf8'
  );
  expect(sql).toMatch(/BEFORE UPDATE OR DELETE ON restaurant_shift_ledger_events/);
  expect(sql).toMatch(/uq_shift_ledger_idempotency/);
  expect(sql).toMatch(/uq_shift_ledger_dispute_open[\s\S]*WHERE status = 'open'/);
});
