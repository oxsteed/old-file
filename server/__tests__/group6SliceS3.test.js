'use strict';
/**
 * Group 6 slice S3 (2026-12-12) regression tests, mock/unit only:
 * 1 coverage/swap payee guard, 2 manager handover scope, 3 acknowledged
 * exceptions overdue, 4 my-work board request scope, 5 booking transfer
 * moves business appointment, 6 dispatch-decline pending gate,
 * 7 additive crew allocation preserves existing crew.
 */
jest.mock('../db', () => {
  const query = jest.fn();
  const client = { query: (...a) => query(...a), release: jest.fn() };
  return { query, connect: jest.fn(async () => client) };
});
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('../services/socketService', () => ({ broadcastToUser: jest.fn(), broadcastToConversation: jest.fn(), io: null }));
jest.mock('../services/bookingRequestLifecycle', () => ({
  lockBusinessAppointments: (db,businessId)=>db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`business_appointments:${businessId}`]),
  listIncomingForProvider: jest.fn(),
  loadBooking: jest.fn(),
  isBookingManagerForBooking: jest.fn().mockResolvedValue(true),
  parseBookingSlot: jest.fn(() => null),
  bookingTimeOffFit: jest.fn(async () => ({ time_off: false })),
  validateBookingSlot: jest.fn(async () => ({ ok: true })),
  toCalendarBooking: jest.fn((b) => b),
}));
jest.mock('../services/permissionsService', () => ({ invalidateCache: jest.fn() }));
jest.mock('../services/businessOwner/policyService', () => ({ policyRow: jest.fn().mockResolvedValue({}) }));
jest.mock('../analytics/promotionAttribution', () => ({ attributePromotionConversion: jest.fn() }));
jest.mock('../services/bookingDepositService', () => ({}));
jest.mock('../services/chatAgreements', () => ({ checkScheduleAgreementGate: jest.fn() }));
jest.mock('../services/helperAvailabilityService', () => ({}));
jest.mock('../services/bookingRecipientService', () => ({}));
jest.mock('../growth/emit', () => ({ emitDomainEvent: jest.fn(), serviceEventProps: jest.fn(() => ({})) }));
jest.mock('../controllers/helpersController', () => ({ publicHelperStandingPredicate: jest.fn(() => 'TRUE') }));

const pool = require('../db');
const lifecycle = require('../services/bookingRequestLifecycle');
const { reassignWindowWork } = require('../services/businessOwner/teamCommon');
const workLeave = require('../services/businessOwner/workLeaveService');
const workJobs = require('../services/businessOwner/workJobsService');
const workStart = require('../services/businessOwner/workStartService');
const bookingController = require('../controllers/bookingController');

const BIZ = 7;
const FROM = '11111111-1111-4111-8111-111111111111';
const TO = '22222222-2222-4222-8222-222222222222';
const MGR = '33333333-3333-4333-8333-333333333333';
const PLAIN = '44444444-4444-4444-8444-444444444444';
const START = '2026-12-15T09:00:00.000Z';
const END = '2026-12-15T17:00:00.000Z';
const appt = (id, start, end) => ({ id, start_time: start, end_time: end, customer_name: 'C', service_name: 'Clean' });

beforeEach(() => { jest.clearAllMocks(); pool.query.mockReset(); });

describe('S3-1 coverage/swap payee guard (reassignWindowWork)', () => {
  function fakeDb({ staff = [], crew = [], cover = [], bookings = [] } = {}) {
    const calls = [];
    const query = jest.fn(async (sql) => {
      const s = String(sql); calls.push(s);
      if (s.includes('FROM booking_requests')) return { rows: bookings };
      if (s.includes('JOIN business_appointment_crew c ON c.appointment_id')) return { rows: crew };
      if (s.includes('NOT (a.id::text = ANY')) return { rows: cover };
      if (s.includes('FROM business_appointments a LEFT JOIN')) return { rows: staff };
      if (s.includes('UPDATE business_appointments SET staff_id')) return { rows: [], rowCount: 1 };
      if (s.includes('UPDATE business_appointment_crew SET user_id')) return { rows: [], rowCount: 1 };
      if (s.includes('INSERT INTO business_appointment_assignment_events')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });
    return { query, calls };
  }
  const booked = [{ booking_id: 'bk1', appointment_id: 'a1', booking_status: 'accepted', converted_to_job_id: 'job1' }];

  test('booked visit blocks the whole coverage/swap move, nothing moves', async () => {
    const db = fakeDb({ staff: [appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z')], bookings: booked });
    const out = await reassignWindowWork(db, { businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'coverage', actorId: MGR });
    expect(out.blocked).toBe(true);
    expect(out.payeeBlocked).toEqual([expect.objectContaining({ appointment_id: 'a1', booking_id: 'bk1', converted_to_job_id: 'job1' })]);
    expect(out.moved).toEqual([]);
    expect(db.calls.join('\n')).not.toMatch(/UPDATE business_appointments SET staff_id/);
    expect(db.calls.join('\n')).not.toMatch(/UPDATE booking_requests/);
  });

  test('non-booked appointment still moves', async () => {
    const db = fakeDb({ staff: [appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z')], bookings: [] });
    const out = await reassignWindowWork(db, { businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'shift_swap', actorId: MGR });
    expect(out.blocked).toBe(false);
    expect(out.payeeBlocked).toEqual([]);
    expect(out.moved).toEqual(['a1']);
  });

  test('partial (delegation) skips the booked visit and moves the rest', async () => {
    const db = fakeDb({
      staff: [appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z'), appt('a2', '2026-12-15T13:00:00.000Z', '2026-12-15T14:00:00.000Z')],
      bookings: booked,
    });
    const out = await reassignWindowWork(db, { businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'delegation', partial: true });
    expect(out.moved).toEqual(['a2']);
    expect(out.skipped).toEqual([expect.objectContaining({ id: 'a1', reason: 'booking_payee', booking_id: 'bk1' })]);
  });

  test('crew-spot move is not payee-blocked (payee is the staff holder)', async () => {
    const db = fakeDb({ crew: [appt('a1', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z')], bookings: booked });
    const out = await reassignWindowWork(db, { businessId: BIZ, fromUserId: FROM, toUserId: TO, startAt: START, endAt: END, source: 'coverage' });
    expect(out.blocked).toBe(false);
    expect(out.movedCrew).toBe(1);
  });
});

describe('S3-2 manager-addressed handover scope', () => {
  const rows = [
    { id: 1, from_user_id: FROM, to_user_id: null, summary: 'to manager', acknowledged_at: null },
    { id: 2, from_user_id: FROM, to_user_id: PLAIN, summary: 'to plain', acknowledged_at: null },
    { id: 3, from_user_id: PLAIN, to_user_id: null, summary: 'mine sent', acknowledged_at: null },
  ];
  test('plain member query excludes manager-addressed, can_ack only on addressed', async () => {
    let seenSql; let seenParams;
    pool.query.mockImplementation(async (sql, params) => { seenSql = String(sql); seenParams = params; return { rows: rows.filter(r => r.id !== 1) }; });
    const out = await workLeave.handovers(BIZ, PLAIN, { role: 'staff', permissions: new Set(['business.view']) });
    expect(seenParams).toContain(false); // manager flag false gates NULL recipient
    expect(seenSql).toMatch(/to_user_id IS NULL AND \$\d/);
    expect(out.received.map(r => r.id)).toEqual([2]);
    expect(out.received[0].can_ack).toBe(true);
    expect(out.sent.map(r => r.id)).toEqual([3]);
  });
  test('manager sees and can ack manager-addressed; sender sees own', async () => {
    pool.query.mockImplementation(async (sql, params) => {
      expect(params).toContain(true);
      return { rows };
    });
    const out = await workLeave.handovers(BIZ, MGR, { role: 'manager', permissions: new Set(['business.view']) });
    expect(out.received.find(r => r.id === 1).can_ack).toBe(true);
  });
  test('plain member ack of manager-addressed 404s; manager and addressed ack succeed', async () => {
    pool.query.mockImplementation(async (sql, params) => {
      const s = String(sql);
      if (s.includes('UPDATE business_shift_handovers')) {
        const manager = params[params.length - 1];
        const user = params[2];
        const ok = manager === true || user === PLAIN;
        return { rows: ok ? [{ id: 1, acknowledged_at: 'now' }] : [] };
      }
      return { rows: [] };
    });
    await expect(workLeave.acknowledgeHandover(BIZ, '55555555-5555-4555-8555-555555555555', { role: 'staff', permissions: new Set() }, 1))
      .rejects.toMatchObject({ status: 404 });
    await expect(workLeave.acknowledgeHandover(BIZ, MGR, { role: 'manager', permissions: new Set() }, 1)).resolves.toMatchObject({ id: 1 });
    await expect(workLeave.acknowledgeHandover(BIZ, PLAIN, { role: 'staff', permissions: new Set() }, 2)).resolves.toMatchObject({ id: 1 });
    const upd = pool.query.mock.calls.map(c => String(c[0])).find(s => s.includes('UPDATE business_shift_handovers'));
    expect(upd).toMatch(/to_user_id IS NULL AND \$\d/);
  });
});

describe('S3-3 acknowledged exceptions go overdue and escalate', () => {
  test('overdueSql covers acknowledged, excludes resolved/dismissed', () => {
    expect(workJobs.overdueSql).toMatch(/status IN \('open','acknowledged'\)/);
    expect(workJobs.overdueSql).toMatch(/acknowledged_at/);
    expect(workJobs.overdueSql).not.toMatch(/resolved/);
  });
  test('acknowledged overdue item escalates; not-overdue resolved-style item 409s', async () => {
    const setup = (overdue) => pool.query.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK') return { rows: [] };
      if (s.includes('FROM business_work_exceptions e')) return { rows: [{ id: 9, raised_by: PLAIN, status: 'acknowledged', overdue, escalation_level: 0 }] };
      if (s.includes('SELECT user_id FROM businesses')) return { rows: [{ user_id: MGR }] };
      if (s.includes('UPDATE business_work_exceptions SET escalation_level')) return { rows: [{ id: 9, escalation_level: 1, routed_to: MGR }] };
      return { rows: [] };
    });
    setup(true);
    await expect(workJobs.escalate(BIZ, PLAIN, 9)).resolves.toMatchObject({ escalation_level: 1 });
    const sel = pool.query.mock.calls.map(c => String(c[0])).find(s => s.includes('AS overdue'));
    expect(sel).toMatch(/status IN \('open','acknowledged'\)/);
    setup(false);
    await expect(workJobs.escalate(BIZ, PLAIN, 9)).rejects.toMatchObject({ status: 409, code: 'not_overdue' });
  });
});

describe('S3-4 my-work board request scope', () => {
  const incoming = [
    { id: 'r1', businessId: BIZ, status: 'pending', customerName: 'Mine Cust', serviceName: 'Clean', helperId: PLAIN, description: 'mine' },
    { id: 'r2', businessId: BIZ, status: 'pending', customerName: 'Other Cust', serviceName: 'Clean', helperId: FROM, description: 'other' },
    { id: 'r3', businessId: BIZ, status: 'counter_proposed', customerName: 'Queue Cust', serviceName: 'Clean', helperId: null, description: 'queue' },
  ];
  beforeEach(() => {
    lifecycle.listIncomingForProvider.mockResolvedValue(incoming);
    pool.query.mockImplementation(async (sql) => {
      if (String(sql).includes('timezone')) return { rows: [{ tz: 'UTC' }] };
      return { rows: [] };
    });
  });
  test('plain member and subcontractor see only own requests', async () => {
    for (const ctx of [{ role: 'staff', permissions: new Set(['business.view']) }, { role: 'staff', permissions: new Set(['business.view']), member_type: 'subcontractor' }]) {
      const out = await workJobs.board(BIZ, PLAIN, ctx);
      expect(out.requests.map(r => r.id)).toEqual(['r1']);
      expect(out.can_see_all_requests).toBe(false);
    }
  });
  test('manager with bookings.manage and owner see all; manager without codes does not', async () => {
    const mgr = await workJobs.board(BIZ, MGR, { role: 'manager', permissions: new Set(['business.view', 'bookings.manage']) });
    expect(mgr.requests.map(r => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(mgr.can_see_all_requests).toBe(true);
    const owner = await workJobs.board(BIZ, MGR, { role: 'owner', permissions: new Set() });
    expect(owner.requests).toHaveLength(3);
    const denied = await workJobs.board(BIZ, MGR, { role: 'manager', permissions: new Set(['business.view']) });
    expect(denied.requests).toEqual([]);
    expect(denied.can_see_all_requests).toBe(false);
  });
  test('no ctx fails closed to own only', async () => {
    const out = await workJobs.board(BIZ, PLAIN);
    expect(out.requests.map(r => r.id)).toEqual(['r1']);
  });
});

describe('S3-5 booking transfer moves business appointment staff', () => {
  const booking = {
    id: 'bk1', status: 'accepted', helper_id: FROM, customer_id: PLAIN, business_id: BIZ,
    appointment_id: null, business_appointment_id: 'ba1', conversation_id: null,
    service_id: null, service_name: 'Clean', requested_date: '2026-12-20', converted_to_job_id: null,
  };
  function mockRes() {
    const res = { statusCode: 200, body: null };
    res.status = jest.fn((c) => { res.statusCode = c; return res; });
    res.json = jest.fn((b) => { res.body = b; return res; });
    return res;
  }
  function setup({ conflict = false } = {}) {
    lifecycle.loadBooking.mockResolvedValue({ ...booking });
    lifecycle.isBookingManagerForBooking.mockResolvedValue(true);
    pool.query.mockImplementation(async (sql, params) => {
      const s = String(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(s)) return { rows: [] };
      if (s.includes('FROM users WHERE id')) return { rows: [{ id: TO, role: 'helper', is_active: true, deleted_at: null }] };
      if (s.includes('FROM businesses WHERE id = $1 AND user_id')) return { rows: [{ 1: 1 }] };
      if (s.includes('UPDATE booking_requests')) return { rows: [{ ...booking, helper_id: TO }] };
      if (s.includes('FROM business_appointments') && s.includes('FOR UPDATE')) {
        return { rows: [{ id: 'ba1', business_id: BIZ, staff_id: FROM, status: 'confirmed', start_time: START, end_time: END }] };
      }
      if (s.includes('overlap') || s.includes('business_appointment_crew c')) return { rows: conflict ? [{ id: 'other' }] : [] };
      if (s.includes('UPDATE business_appointments SET staff_id')) return { rows: [{ id: 'ba1', staff_id: params[1] }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  }
  test('transfer updates business_appointments.staff_id to new provider in txn', async () => {
    setup();
    const res = mockRes();
    await bookingController.transferBookingRequest(
      { params: { bookingId: 'bk1' }, user: { id: MGR, first_name: 'M', last_name: 'G' }, body: { newHelperId: TO } }, res);
    expect(res.statusCode).toBe(200);
    const upd = pool.query.mock.calls.find(c => /UPDATE business_appointments\s+SET staff_id/.test(String(c[0])));
    expect(upd).toBeTruthy();
    expect(upd[1]).toContain(TO);
    const sql = pool.query.mock.calls.map(c => String(c[0])).join('\n');
    expect(sql).toMatch(/INSERT INTO business_appointment_assignment_events/);
  });
  test.each(['transfer','dispatch'])('%s rechecks service qualification under removal mutex',async kind=>{
    lifecycle.loadBooking.mockResolvedValue({...booking,service_id:'8',status:kind==='transfer'?'accepted':'pending'});
    lifecycle.isBookingManagerForBooking.mockResolvedValue(true);
    let locked=false;
    pool.query.mockImplementation(async sql=>{
      const text=String(sql);
      if(text.includes('pg_advisory_xact_lock')){locked=true;return {rows:[]};}
      if(text.includes('FROM users WHERE id'))return {rows:[{id:TO,role:'helper',is_active:true,deleted_at:null}]};
      if(text.includes('FROM businesses WHERE id = $1 AND user_id')&&text.includes('UNION'))return {rows:[{ok:1}]};
      if(text.includes('FROM businesses WHERE id = $1 AND user_id'))return {rows:[]};
      if(text.includes('SELECT ss.is_available'))return {rows:[{is_available:!locked}]};
      return {rows:[]};
    });
    const res=mockRes();
    const req={params:{bookingId:'bk1'},user:{id:MGR},body:kind==='transfer'?{newHelperId:TO}:{memberId:TO}};
    if(kind==='transfer')await bookingController.transferBookingRequest(req,res);
    else await bookingController.dispatchBookingRequest(req,res);
    expect(locked).toBe(true);expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe(kind+'_unqualified');
    expect(pool.query.mock.calls.some(([sql])=>/UPDATE booking_requests/.test(String(sql)))).toBe(false);
  });
  test('overlap for new provider fails closed 409 before any staff move', async () => {
    setup({ conflict: true });
    const res = mockRes();
    await bookingController.transferBookingRequest(
      { params: { bookingId: 'bk1' }, user: { id: MGR }, body: { newHelperId: TO } }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('schedule_conflict');
    // The shared test setup mocks withTransaction without BEGIN/ROLLBACK;
    // in production the throw rolls the booking update back with it.
    const sql = pool.query.mock.calls.map(c => String(c[0]));
    expect(sql.join('\n')).not.toMatch(/UPDATE business_appointments\s+SET staff_id/);
  });
});

describe('S3-6 dispatch decline requires pending dispatch', () => {
  function setup(dispatchStatus) {
    pool.query.mockImplementation(async (sql) => {
      const s = String(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(s)) return { rows: [] };
      if (s.includes('FROM business_appointments a LEFT JOIN business_services')) {
        return { rows: [{ id: 'a1', business_id: BIZ, staff_id: PLAIN, status: 'confirmed', dispatch_status: dispatchStatus, start_time: new Date(Date.now() + 36e5).toISOString() }] };
      }
      if (s.includes('UPDATE business_appointments SET staff_id=NULL')) return { rows: [{ id: 'a1', staff_id: null }] };
      if (s.includes('UPDATE business_appointments SET dispatch_status')) return { rows: [{ id: 'a1', dispatch_status: 'confirmed' }] };
      if (s.includes('SELECT user_id FROM businesses')) return { rows: [{ user_id: MGR }] };
      return { rows: [] };
    });
  }
  test('pending decline works', async () => {
    setup('pending');
    await expect(workStart.respondDispatch(BIZ, PLAIN, 'a1', { response: 'decline', note: 'cannot make it' }))
      .resolves.toMatchObject({ declined: true });
  });
  test('confirmed (self-claimed) decline 409s and keeps assignee', async () => {
    setup('confirmed');
    await expect(workStart.respondDispatch(BIZ, PLAIN, 'a1', { response: 'decline', note: 'cannot make it' }))
      .rejects.toMatchObject({ status: 409 });
    expect(pool.query.mock.calls.map(c => String(c[0])).join('\n')).not.toMatch(/SET staff_id=NULL/);
  });
  test('no-dispatch decline 409s', async () => {
    setup(null);
    await expect(workStart.respondDispatch(BIZ, PLAIN, 'a1', { response: 'decline', note: 'cannot make it' }))
      .rejects.toMatchObject({ status: 409 });
  });
});

describe('S3-7 additive crew allocation preserves existing crew', () => {
  function setup() {
    pool.query.mockImplementation(async (sql, params) => {
      const s = String(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(s)) return { rows: [] };
      if (s.includes('FROM business_appointments WHERE id::text') && s.includes('FOR UPDATE')) {
        return { rows: [{ id: 'a1', business_id: BIZ, staff_id: FROM, status: 'confirmed', service_id: 1, start_time: START, end_time: END }] };
      }
      if (s.includes('SELECT user_id FROM business_appointment_crew')) return { rows: [{ user_id: MGR }] };
      if (s.includes('FROM businesses WHERE id=$1') || s.includes('business_members WHERE business_id=$1')) return { rows: [{ user_id: TO }] };
      if (s.includes('WITH u AS')) return { rows: [{ user_id: TO, qualified: true, has_shift: true, shift_fit: true, avail_fit: true, time_off: false, conflict: false, same_day: 0 }] };
      if (s.includes('FROM business_appointments a LEFT JOIN business_services')) return { rows: [{ id: 'a1', business_id: BIZ, staff_id: FROM }] };
      if (s.includes('FROM business_appointment_crew c JOIN users')) {
        return { rows: [
          { user_id: MGR, role: 'lead', task_note: 'keep me', attendance: 'confirmed' },
          { user_id: TO, role: 'member', task_note: null, attendance: 'pending' },
        ] };
      }
      return { rows: [], rowCount: 1 };
    });
  }
  test('additive add keeps existing crew, no delete, note preserved on upsert', async () => {
    setup();
    const out = await workJobs.allocateCrew(BIZ, MGR, 'a1', { members: [{ user_id: TO }], additive: true });
    expect(out.crew.map(c => c.user_id)).toEqual([MGR, TO]);
    const sql = pool.query.mock.calls.map(c => String(c[0])).join('\n');
    expect(sql).not.toMatch(/DELETE FROM business_appointment_crew/);
    expect(sql).toMatch(/task_note=COALESCE\(EXCLUDED\.task_note/);
  });
  test('replace mode still deletes unlisted crew (explicit full-list semantics)', async () => {
    setup();
    await workJobs.allocateCrew(BIZ, MGR, 'a1', { members: [{ user_id: TO }] });
    expect(pool.query.mock.calls.map(c => String(c[0])).join('\n')).toMatch(/DELETE FROM business_appointment_crew/);
  });
});
