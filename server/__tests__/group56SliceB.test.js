'use strict';

/**
 * Slice B regression tests (Groups 5-6, items R2/R3/R10/R22/R31-R33) — no DB.
 * DB-level coverage lives in server/__tests__/group56SliceB.db.test.js,
 * which the coordinator runs serialized (shared disposable database).
 */

jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../utils/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
}));
jest.mock('../services/socketService', () => ({
  broadcastToUser: jest.fn(),
  broadcastToConversation: jest.fn(),
  broadcastToBusinessCalendar: jest.fn(),
  userHasBusinessPermission: jest.fn().mockResolvedValue(true),
  io: null,
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/helperAvailabilityService', () => ({
  isSlotFree: jest.fn(),
  getHelperTimeZone: jest.fn().mockResolvedValue(null),
}));
jest.mock('../services/checkoutPricing', () => ({
  priceServiceBooking: jest.fn().mockResolvedValue({ basePriceCents: 5000, adjustedPriceCents: 5500 }),
}));

const pool = require('../db');
const lifecycle = require('../services/bookingRequestLifecycle');
const { reassignWindowWork, shiftWindow } = require('../services/businessOwner/teamCommon');
const { applyStaffOffboarding } = require('../services/staffOffboarding');

function txSql() {
  return pool.query.mock.calls.map((c) => String(c[0])).join('\n');
}

describe('G5-R10/R22: reassignWindowWork', () => {
  const BIZ = 7;
  const FROM = '11111111-1111-4111-8111-111111111111';
  const TO = '22222222-2222-4222-8222-222222222222';
  const START = '2026-12-15T09:00:00.000Z';
  const END = '2026-12-15T17:00:00.000Z';
  const appt = (id, start, end) => ({
    id, start_time: start, end_time: end, customer_name: 'C', service_name: 'Clean',
  });

  function fakeDb({ staff = [], crew = [], cover = [], holder = null } = {}) {
    const calls = [];
    const query = jest.fn(async (sql) => {
      calls.push(String(sql));
      if (sql.includes('SELECT staff_id, EXISTS (SELECT 1 FROM business_appointment_crew')) return { rows: holder ? [holder] : [] };
      if (sql.includes('JOIN business_appointment_crew c ON c.appointment_id')) return { rows: crew };
      if (sql.includes('NOT (a.id::text = ANY')) return { rows: cover };
      if (sql.includes('FROM business_appointments a LEFT JOIN')) return { rows: staff };
      if (sql.includes('UPDATE business_appointments SET staff_id')) return { rows: [], rowCount: 1 };
      if (sql.includes('UPDATE business_appointment_crew SET user_id')) return { rows: [], rowCount: 1 };
      if (sql.includes('DELETE FROM business_appointment_crew')) return { rows: [], rowCount: 1 };
      if (sql.includes('INSERT INTO business_appointment_crew')) return { rows: [], rowCount: 1 };
      if (sql.includes('INSERT INTO business_appointment_assignment_events')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });
    return { query, calls };
  }

  test('moves staff + crew appointments and resets a pending dispatch', async () => {
    const db = fakeDb({
      staff: [appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z')],
      crew: [appt('a2', '2026-12-15T13:00:00.000Z', '2026-12-15T14:00:00.000Z')],
    });
    const out = await reassignWindowWork(db, {
      businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'coverage', actorId: 'm1',
    });
    expect(out.moved).toEqual(['a1']);
    expect(out.movedCrew).toBe(1);
    expect(out.blocked).toBe(false);
    expect(db.calls.join('\n')).toMatch(/UPDATE business_appointments SET staff_id/);
    expect(db.calls.join('\n')).toMatch(/INSERT INTO business_appointment_assignment_events/);
  });

  test('partial=false refuses the whole move when the cover is double-booked', async () => {
    const db = fakeDb({
      staff: [appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z')],
      cover: [appt('c1', '2026-12-15T10:30:00.000Z', '2026-12-15T11:30:00.000Z')],
    });
    const out = await reassignWindowWork(db, {
      businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'shift_swap',
    });
    expect(out.blocked).toBe(true);
    expect(out.conflicts).toEqual([expect.objectContaining({ id: 'c1' })]);
    expect(out.moved).toEqual([]);
    expect(db.calls.join('\n')).not.toMatch(/UPDATE business_appointments SET staff_id/);
  });

  test('partial=true moves the rest and skips only the clashing visit', async () => {
    const db = fakeDb({
      staff: [
        appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z'),
        appt('a2', '2026-12-15T13:00:00.000Z', '2026-12-15T14:00:00.000Z'),
      ],
      cover: [appt('c1', '2026-12-15T10:30:00.000Z', '2026-12-15T11:30:00.000Z')],
    });
    const out = await reassignWindowWork(db, {
      businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'delegation', partial: true,
    });
    expect(out.moved).toEqual(['a2']);
    expect(out.skipped).toEqual([expect.objectContaining({ id: 'a1' })]);
  });

  test('a crew spot is dropped, not duplicated, when the cover already holds the visit as staff', async () => {
    const db = fakeDb({
      staff: [],
      crew: [appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z')],
      // The cover query excludes the candidate itself, so no clash is
      // reported; the holder lookup then shows the cover is already staff.
      cover: [],
      holder: { staff_id: TO, already_crew: false },
    });
    const out = await reassignWindowWork(db, {
      businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'coverage', partial: true,
    });
    expect(out.moved).toEqual([]);
    expect(out.movedCrew).toBe(0);
    expect(db.calls.join('\n')).toMatch(/DELETE FROM business_appointment_crew WHERE appointment_id/);
    expect(db.calls.join('\n')).not.toMatch(/UPDATE business_appointment_crew SET user_id/);
  });
});

describe('G5-R31/R32/R33: applyStaffOffboarding', () => {
  test('cancels future shifts, closes open punches, mirrors leave() cleanups, reassigns standalone appointments', async () => {
    const TARGET = '33333333-3333-4333-8333-333333333333';
    const OWNER = '44444444-4444-4444-8444-444444444444';
    const LEAVER = '55555555-5555-4555-8555-555555555555';
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        calls.push(String(sql));
        if (sql.includes('SELECT 1 FROM business_members')) return { rows: [{ 1: 1 }] };
        if (sql.includes('SELECT user_id FROM businesses')) return { rows: [{ user_id: OWNER }] };
        if (sql.includes('UPDATE business_staff_shifts SET cancelled_at')) return { rows: [], rowCount: 2 };
        // G6 finding 8: open punches are selected (with their shift-end
        // bound) and closed one by one at the capped close time.
        if (sql.includes('FROM business_time_entries te')) return { rows: [{
          id: 21, clock_in_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
          breaks: [], containing_close_at: null, fallback_close_at: null,
        }] };
        if (sql.includes('UPDATE business_time_entries')) return { rows: [{ id: 21 }], rowCount: 1 };
        if (sql.includes('UPDATE business_appointments SET staff_id')) return { rows: [{ id: 11, staff_id: TARGET }] };
        if (sql.includes('UPDATE business_shift_coverage_requests SET status')) return { rows: [], rowCount: 1 };
        if (sql.includes('UPDATE business_work_exceptions SET routed_to')) return { rows: [], rowCount: 2 };
        if (sql.includes('DELETE FROM business_appointment_crew')) return { rows: [], rowCount: 1 };
        if (sql.includes('UPDATE business_absence_delegations SET status')) return { rows: [], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
    };
    const counts = await applyStaffOffboarding(client, {
      businessId: 7, userId: LEAVER, reassignToUserId: TARGET, removedBy: OWNER,
    });
    expect(counts.shiftsCancelled).toBe(2);
    expect(counts.timeEntriesClosed).toBe(1);
    expect(counts.coverageCancelled).toBe(1);
    expect(counts.exceptionsRerouted).toBe(2);
    expect(counts.crewSpotsRemoved).toBe(1);
    expect(counts.delegationsCancelled).toBe(1);
    expect(counts.standaloneAppointmentsReassigned).toBe(1);
    expect(counts.reassignedToUserId).toBe(TARGET);
    const sql = calls.join('\n');
    expect(sql).toMatch(/system_closed_reason='offboarded'/);
    expect(sql).toMatch(/INSERT INTO business_appointment_assignment_events/);
    expect(sql).toMatch(/'offboarding'/);
  });
});

describe('G5-R2/R3: booking dispatch time-off + dispatch return', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pool.query.mockResolvedValue({ rows: [] });
  });

  test('bookingTimeOffFit returns null for a request-only booking with no agreed slot', async () => {
    const fit = await lifecycle.bookingTimeOffFit(pool, {
      id: 'br-ro', business_id: 7, status: 'pending', service_id: null,
    }, '11111111-1111-4111-8111-111111111111');
    expect(fit).toBeNull();
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('returnDispatchToQueue unassigns the booking and its appointments and audits the return', async () => {
    const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    const booking = {
      id: 'br-ret', helper_id: 'h1', customer_id: 'c1', business_id: 7,
      business_appointment_id: 'ba-9', appointment_id: 55,
      status: 'pending', dispatch_status: 'pending',
      requested_date: future, requested_start_time: '09:00:00', requested_end_time: '10:00:00',
      service_name: 'Clean',
    };
    pool.query
      .mockResolvedValueOnce({ rows: [{ ...booking, helper_id: null, dispatch_status: null }] }) // UPDATE booking_requests
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // unassign business appointment
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // unassign helper appointment
      .mockResolvedValueOnce({ rows: [] }); // logAudit
    const result = await lifecycle.returnDispatchToQueue({ booking, actorId: 'h1' });
    expect(result.booking.status).toBe('pending');
    expect(result.booking.helper_id).toBeNull();
    expect(result.previousHelperId).toBe('h1');
    expect(txSql()).toMatch(/dispatch_status = NULL/);
    expect(txSql()).toMatch(/UPDATE business_appointments SET staff_id = NULL/);
    const auditCall = pool.query.mock.calls.find((c) => String(c[0]).includes('booking_request_audit_log'));
    expect(auditCall[1]).toContain('dispatch_returned');
  });

  test('declining a dispatched booking returns it to the queue instead of declining', async () => {
    const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    const booking = {
      id: 'br-dec-ret', helper_id: 'h1', customer_id: 'c1', business_id: 7,
      business_appointment_id: 'ba-9', appointment_id: 55,
      status: 'pending', dispatch_status: 'pending',
      requested_date: future, requested_start_time: '09:00:00', requested_end_time: '10:00:00',
      service_name: 'Clean',
    };
    pool.query
      .mockResolvedValueOnce({ rows: [{ ...booking, helper_id: null, dispatch_status: null }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });
    const result = await lifecycle.declineBookingRequest({ booking, actorId: 'h1', reason: 'Cannot make it' });
    expect(result.returned).toBe(true);
    expect(result.booking.status).toBe('pending');
    expect(txSql()).not.toMatch(/status = 'declined'/);
  });

  test('returnDispatchToQueue refuses a non-dispatched booking', async () => {
    const booking = {
      id: 'br-nodisp', helper_id: null, customer_id: 'c1', business_id: 7,
      status: 'pending', dispatch_status: null, service_name: 'Clean',
    };
    await expect(lifecycle.returnDispatchToQueue({ booking, actorId: 'h1' }))
      .rejects.toMatchObject({ code: 'invalid_status', status: 409 });
  });
});
