'use strict';

/**
 * Slice B DB tests (Groups 5-6, items R2/R3/R10/R11/R12/R13/R20/R21/R30-R34).
 *
 * DO NOT RUN alongside other suites: every slice shares the disposable
 * credit_statement_test database and concurrent runs corrupt each other.
 * The coordinator runs all *.db.test.js suites serialized at integration.
 *
 * Run with:
 *   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test
 *     npx jest __tests__/group56SliceB.db.test.js --forceExit
 * Without it, the suite skips (fail closed), same pattern as the other
 * Groups 5-6 DB suites.
 */
const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && url.pathname === '/credit_statement_test';
  } catch { return false; }
}
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable credit_statement_test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
}

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/restaurantWorkforceScope', () => ({
  ...jest.requireActual('../services/restaurantWorkforceScope'),
  context: jest.fn(async () => null),
}));

const crypto = require('crypto');
const pool = require('../db');
const notify = require('../services/notificationService');
const bookingController = require('../controllers/bookingController');
const scheduleController = require('../controllers/businessStaffScheduleController');
const accessController = require('../controllers/businessAccessCodesController');
const appointmentsController = require('../controllers/businessAppointmentsController');
const { completeJobCore } = require('../controllers/jobController');
const workComms = require('../services/businessOwner/workCommsService');
const { updateException } = require('../services/businessOwner/workJobsService');

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  res.setHeader = jest.fn((k, v) => { res.headers[k] = v; return res; });
  res.send = jest.fn((body) => { res.body = body; return res; });
  return res;
}
async function call(handler, req) {
  const res = mockRes();
  const next = jest.fn();
  await handler(req, res, next);
  return { res, next, err: next.mock.calls[0] ? next.mock.calls[0][0] : null };
}
async function makeUser(tag) {
  const id = crypto.randomUUID();
  // Run-unique email: the suite's afterAll soft-deletes the business but
  // never removes the users, so a fixed tag email collides on the next run
  // against the same disposable DB (users_email_key). The suffix keeps the
  // suite re-runnable; the tag stays readable in the address.
  await pool.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
     VALUES ($1, $2, 'x', $3, $4, 'customer', TRUE, TRUE)`,
    [id, `g56b-${tag}-${id.slice(0, 8)}@example.invalid`, 'Slice', 'Bee'],
  );
  return id;
}
const futureDate = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const at = (days, hhmm) => `${futureDate(days)} ${hhmm}:00`;

ddescribe('Groups 5-6 slice B (DB)', () => {
  let owner, manager, employee, other, customer;
  let bizId, serviceId, shiftId;
  let bookingId, apptId;

  beforeAll(async () => {
    owner = await makeUser('owner');
    manager = await makeUser('manager');
    employee = await makeUser('employee');
    other = await makeUser('other');
    customer = await makeUser('customer');
    ({ rows: [{ id: bizId }] } = await pool.query(
      "INSERT INTO businesses(user_id,business_name,business_kind,is_active,timezone) VALUES($1,'Slice B Co','service',TRUE,'UTC') RETURNING id",
      [owner]));
    for (const [id, role] of [[manager, 'manager'], [employee, 'employee'], [other, 'employee']]) {
      await pool.query(
        "INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,$5,'active',NOW())",
        [bizId, owner, id, `g56b-${id}@x.invalid`, role]);
    }
    ({ rows: [{ id: serviceId }] } = await pool.query(
      "INSERT INTO business_services(business_id,name,base_price_cents,duration_minutes,is_active) VALUES($1,'Clean',10000,60,TRUE) RETURNING id",
      [bizId]));
    await pool.query(
      'INSERT INTO business_service_staff(service_id,staff_id,is_available) VALUES($1,$2,TRUE),($1,$3,TRUE),($1,$4,TRUE)',
      [serviceId, employee, other, manager]);
    // A future shift owned by the employee, and one overlapping appointment.
    ({ rows: [{ id: shiftId }] } = await pool.query(
      "INSERT INTO business_staff_shifts(business_id,user_id,shift_date,start_time,end_time,role_label,published_at) VALUES($1,$2,$3,'09:00','17:00','Cleaner',NOW()) RETURNING id",
      [bizId, employee, futureDate(3)]));
    ({ rows: [{ id: apptId }] } = await pool.query(
      "INSERT INTO business_appointments(business_id,service_id,staff_id,start_time,end_time,status,customer_name) VALUES($1,$2,$3,$4,$5,'confirmed','Cust') RETURNING id",
      [bizId, serviceId, employee, at(3, '10:00'), at(3, '11:00')]));
    // A pending business booking for the same slot, linked to the appointment.
    // helper_id is NOT NULL since migration 176, so the fixture starts with
    // the appointment's staff (employee); dispatch re-points it. It must
    // not start as `other`: the R2 test dispatches to `other` and the
    // dispatch refuses when the target already holds the booking.
    ({ rows: [{ id: bookingId }] } = await pool.query(
      `INSERT INTO booking_requests(customer_id,helper_id,business_id,business_appointment_id,service_id,service_name,status,
         requested_date,requested_start_time,requested_end_time,expires_at)
       VALUES($1,$2,$3,$4,$5,'Clean','pending',$6,'10:00:00','11:00:00',NOW() + INTERVAL '7 days') RETURNING id`,
      [customer, employee, bizId, apptId, serviceId, futureDate(3)]));
  });

  afterAll(async () => {
    await pool.query('UPDATE businesses SET deleted_at=NOW(), is_active=FALSE WHERE id=$1', [bizId]);
    await pool.end();
  });

  test('R2: dispatch fails closed on approved time-off, override dispatches and audits it', async () => {
    await pool.query(
      "INSERT INTO business_time_off_requests(business_id,user_id,start_date,end_date,status) VALUES($1,$2,$3,$3,'approved')",
      [bizId, other, futureDate(3)]);
    const blocked = await call(bookingController.dispatchBookingRequest, {
      params: { bookingId }, body: { memberId: other }, user: { id: owner },
    });
    expect(blocked.res.statusCode).toBe(409);
    expect(blocked.res.payload.code).toBe('on_time_off');
    const ok = await call(bookingController.dispatchBookingRequest, {
      params: { bookingId }, body: { memberId: other, override_time_off: true }, user: { id: owner },
    });
    expect(ok.res.statusCode).toBe(200);
    const { rows: [audit] } = await pool.query(
      "SELECT action FROM booking_request_audit_log WHERE booking_request_id=$1 AND action='dispatch_time_off_override'",
      [bookingId]);
    expect(audit).toBeTruthy();
    // The override dispatch stands for the R3 test below.
  });

  test('R3: declining a dispatched booking returns it to the queue; the manager is notified', async () => {
    notify.sendNotification.mockClear();
    // The linked visit belongs to the dispatched member, so the return
    // unassigns it instead of cancelling it.
    await pool.query('UPDATE business_appointments SET staff_id=$2 WHERE id=$1', [apptId, other]);
    const declined = await call(bookingController.declineBookingRequest, {
      params: { bookingId }, body: { reason: 'Cannot make it' }, user: { id: other },
    });
    expect(declined.res.statusCode).toBe(200);
    expect(declined.res.payload.returned).toBe(true);
    const { rows: [b] } = await pool.query(
      'SELECT status, helper_id, dispatch_status FROM booking_requests WHERE id=$1', [bookingId]);
    expect(b).toMatchObject({ status: 'pending', helper_id: null, dispatch_status: null });
    const { rows: [a] } = await pool.query('SELECT staff_id FROM business_appointments WHERE id=$1', [apptId]);
    expect(a.staff_id).toBeNull();
    expect(notify.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'booking_dispatch_returned' }));
  });

  test('R10: coverage approval moves the overlapping appointment; a clash blocks it', async () => {
    // The requester's visit is the candidate; the claimer's own overlapping
    // visit is the clash that blocks approval until it is removed.
    await pool.query('UPDATE business_appointments SET staff_id=$2 WHERE id=$1', [apptId, employee]);
    // A fresh claimed coverage request for the employee's shift.
    const { rows: [{ id: covId }] } = await pool.query(
      "INSERT INTO business_shift_coverage_requests(business_id,shift_id,requester_id,claimed_by,status) VALUES($1,$2,$3,$4,'claimed') RETURNING id",
      [bizId, shiftId, employee, other]);
    // Give the claimer their own overlapping appointment to force the block.
    const { rows: [{ id: clashId }] } = await pool.query(
      "INSERT INTO business_appointments(business_id,service_id,staff_id,start_time,end_time,status,customer_name) VALUES($1,$2,$3,$4,$5,'confirmed','Other') RETURNING id",
      [bizId, serviceId, other, at(3, '10:30'), at(3, '11:30')]);
    await expect(workComms.decideCoverage(bizId, manager, covId, { decision: 'approve' }))
      .rejects.toMatchObject({ code: 'coverage_appointment_conflict' });
    await pool.query('DELETE FROM business_appointments WHERE id=$1', [clashId]);
    const decided = await workComms.decideCoverage(bizId, manager, covId, { decision: 'approve' });
    expect(decided.appointments_moved).toContain(apptId);
    const { rows: [moved] } = await pool.query('SELECT staff_id FROM business_appointments WHERE id=$1', [apptId]);
    expect(moved.staff_id).toBe(other);
  });

  test('R11/R12: swap create notifies the target; target accept notifies requester + manager; approve moves the shift', async () => {
    notify.sendNotification.mockClear();
    const { rows: [{ id: shift2 }] } = await pool.query(
      "INSERT INTO business_staff_shifts(business_id,user_id,shift_date,start_time,end_time,role_label,published_at) VALUES($1,$2,$3,'09:00','17:00','Cleaner',NOW()) RETURNING id",
      [bizId, other, futureDate(5)]);
    const created = await call(scheduleController.createShiftSwapRequest, {
      params: { businessId: bizId, shiftId: shift2 },
      body: { target_user_id: employee }, user: { id: other }, businessRole: 'employee',
    });
    expect(created.res.statusCode).toBe(201);
    expect(notify.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'business_shift_swap_requested', userId: employee,
    }));
    const reqId = created.res.payload.request.id;
    const answered = await call(scheduleController.respondShiftSwapRequest, {
      params: { businessId: bizId, requestId: reqId },
      body: { action: 'accept' }, user: { id: employee },
    });
    expect(answered.res.payload.request.status).toBe('target_accepted');
    const types = notify.sendNotification.mock.calls.map((c) => c[0].type);
    expect(types).toContain('business_shift_swap_target_accepted');
    const approved = await call(scheduleController.approveShiftSwapRequest, {
      params: { businessId: bizId, requestId: reqId }, user: { id: manager }, businessRole: 'manager',
    });
    expect(approved.res.statusCode).toBe(200);
    expect(approved.res.payload.request.status).toBe('approved');
    const { rows: [s] } = await pool.query('SELECT user_id FROM business_staff_shifts WHERE id=$1', [shift2]);
    expect(s.user_id).toBe(employee);
  });

  test('R13: coverage requests notify teammates and show in their inbox', async () => {
    notify.sendNotification.mockClear();
    // A fresh shift still owned by the employee (the R10 shift moved to
    // the claimer when its cover was approved).
    const { rows: [{ id: shift3 }] } = await pool.query(
      "INSERT INTO business_staff_shifts(business_id,user_id,shift_date,start_time,end_time,role_label,published_at) VALUES($1,$2,$3,'09:00','17:00','Cleaner',NOW()) RETURNING id",
      [bizId, employee, futureDate(7)]);
    const req = await workComms.requestCoverage(bizId, employee, shift3, { reason: 'Family emergency' });
    const notified = notify.sendNotification.mock.calls.map((c) => c[0]);
    expect(notified.some((n) => n.type === 'business_coverage_requested' && String(n.userId) === String(other))).toBe(true);
    const inbox = await workComms.inbox(bizId, other);
    expect(inbox.items.some((i) => i.kind === 'coverage' && String(i.id) === String(req.id))).toBe(true);
    await workComms.cancelCoverage(bizId, employee, req.id);
  });

  test('R20: completing the job completes the linked business appointment; the detail surfaces the linked job', async () => {
    const { rows: [{ id: jobAppt }] } = await pool.query(
      "INSERT INTO business_appointments(business_id,service_id,staff_id,start_time,end_time,status,customer_name) VALUES($1,$2,$3,$4,$5,'confirmed','Cust') RETURNING id",
      [bizId, serviceId, employee, at(4, '10:00'), at(4, '11:00')]);
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs(client_id,assigned_helper_id,status,job_value_cents,final_price_cents,title,description)
       VALUES($1,$2,'in_progress',10000,NULL,'Clean the shop','Weekly shop cleaning') RETURNING *`,
      [customer, employee]);
    await pool.query(
      `INSERT INTO booking_requests(customer_id,helper_id,business_id,business_appointment_id,service_id,service_name,status,
         requested_date,requested_start_time,requested_end_time,converted_to_job_id)
       VALUES($1,$2,$3,$4,$5,'Clean','accepted',$6,'10:00:00','11:00:00',$7)`,
      [customer, employee, bizId, jobAppt, serviceId, futureDate(4), job.id]);
    const done = await completeJobCore({ job, jobId: job.id, asClient: true, actorUserId: customer });
    expect(done.status).toBe('completed');
    const { rows: [a] } = await pool.query('SELECT status FROM business_appointments WHERE id=$1', [jobAppt]);
    expect(a.status).toBe('completed');
    const got = await call(appointmentsController.getAppointment, {
      params: { businessId: bizId, appointmentId: jobAppt }, user: { id: owner }, businessRole: 'owner',
    });
    expect(got.res.payload.linked_job).toMatchObject({ id: job.id, status: 'completed' });
  });

  test('R21: resolving an appointment reassignment request moves the staff in-transaction', async () => {
    const { rows: [{ id: appt2 }] } = await pool.query(
      "INSERT INTO business_appointments(business_id,service_id,staff_id,start_time,end_time,status,customer_name) VALUES($1,$2,$3,$4,$5,'confirmed','Cust') RETURNING id",
      [bizId, serviceId, employee, at(6, '10:00'), at(6, '11:00')]);
    const { rows: [{ id: excId, version }] } = await pool.query(
      `INSERT INTO business_work_exceptions(business_id,appointment_id,raised_by,request_id,kind,category,severity,description,routed_to,status)
       VALUES($1,$2,$3,gen_random_uuid(),'reassignment_request','workload','normal','Needs a different member',$4,'open') RETURNING id, version`,
      [bizId, appt2, employee, manager]);
    const done = await updateException(bizId, manager, { role: 'manager', permissions: [] }, excId, {
      status: 'resolved', resolution: 'Moved to cover', reassign_to_user_id: other, expectedVersion: version,
    });
    expect(done.status).toBe('resolved');
    expect(done.reassigned_to).toBe(other);
    const { rows: [a] } = await pool.query('SELECT staff_id, dispatch_status FROM business_appointments WHERE id=$1', [appt2]);
    expect(a.staff_id).toBe(other);
    expect(a.dispatch_status).toBe('pending');
  });

  test('R30/R31/R32/R33: removing a clocked-in member is blocked; with override the cleanup runs', async () => {
    // Clock the employee in and give them a future shift + standalone visit.
    await pool.query(
      "INSERT INTO business_time_entries(business_id,user_id,clock_in_at) VALUES($1,$2,NOW())",
      [bizId, employee]);
    // Own shift for this test: the shared shiftId no longer belongs to the
    // employee by now (the R10 coverage approval reassigned it to the
    // claimer), so asserting on it couples this test to R10's outcome.
    const { rows: [{ id: ownShift }] } = await pool.query(
      "INSERT INTO business_staff_shifts(business_id,user_id,shift_date,start_time,end_time,role_label,published_at) VALUES($1,$2,$3,'09:00','17:00','Cleaner',NOW()) RETURNING id",
      [bizId, employee, futureDate(4)]);
    const { rows: [{ id: mrow }] } = await pool.query(
      "SELECT id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'",
      [bizId, employee]);
    const blocked = await call(accessController.removeMembership, {
      params: { membershipId: mrow }, body: {}, user: { id: owner },
      business: { id: bizId, owner_id: owner },
    });
    expect(blocked.res.statusCode).toBe(409);
    expect(blocked.res.payload.code).toBe('remove_blocked');
    const ok = await call(accessController.removeMembership, {
      params: { membershipId: mrow }, body: { override_blockers: true }, user: { id: owner },
      business: { id: bizId, owner_id: owner },
    });
    expect(ok.res.statusCode).toBe(200);
    const { rows: [m] } = await pool.query('SELECT status FROM business_members WHERE id=$1', [mrow]);
    expect(m.status).toBe('revoked');
    const { rows: [shift] } = await pool.query('SELECT cancelled_at FROM business_staff_shifts WHERE id=$1', [ownShift]);
    expect(shift.cancelled_at).toBeTruthy();
    const { rows: [punch] } = await pool.query(
      "SELECT clock_out_at, system_closed_reason FROM business_time_entries WHERE business_id=$1 AND user_id=$2 ORDER BY clock_in_at DESC LIMIT 1",
      [bizId, employee]);
    expect(punch.clock_out_at).toBeTruthy();
    expect(punch.system_closed_reason).toBe('offboarded');
    expect(ok.res.payload.data.offboarding.shiftsCancelled).toBeGreaterThan(0);
    expect(ok.res.payload.data.offboarding.timeEntriesClosed).toBeGreaterThan(0);
  });
});
