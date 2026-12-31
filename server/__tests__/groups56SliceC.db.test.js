'use strict';
// Groups 5+6 slice C (items 11, 12, 15, 16, 20): unit-contact read
// scoping, intake unit resolution, emergency auto-route, turnover/revoke/
// consent guards, transfer re-point, reserve ledger, vendor sweeper,
// account-less occupant notices.
const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const parsed = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || !/^\/(credit_statement_test|pa_g\d+|g56)$/.test(parsed.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => { const id = req.get('x-user'); if (!id) return res.sendStatus(401); req.user = { id }; next(); };
  return { authenticate, requireAuth: authenticate };
});
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('../utils/email', () => ({ sendEmail: jest.fn().mockResolvedValue({ success: true }), sendBusinessInviteEmail: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('../services/smsNotificationService', () => ({ sendTransactionalSMS: jest.fn().mockResolvedValue({ success: true }) }));
jest.unmock('pg'); jest.unmock('../db'); jest.unmock('../utils/transaction');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const pool = require('../db');
const { sendNotification } = require('../services/notificationService');
const { sendEmail } = require('../utils/email');
const { sendTransactionalSMS } = require('../services/smsNotificationService');
const { sweepDueVendorSchedules } = require('../services/propertyManager/upkeepService');
const { clearLapsedEntryPermissions } = require('../services/propertyManager/workService');
const describeDb = raw ? describe : describe.skip;
const owner = crypto.randomUUID(), manager = crypto.randomUUID(), staff = crypto.randomUUID(), contact = crypto.randomUUID(), other = crypto.randomUUID(), tenant = crypto.randomUUID(), invitee = crypto.randomUUID();
let app, bizA, bizB;
const as = (u) => ({ 'x-user': u });
const sent = (type, userId) => sendNotification.mock.calls.filter(c => c[0].type === type && (!userId || c[0].userId === userId));
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
// The emergency auto-route runs fire-and-forget after the intake commits
// and needs real DB round-trips (plus a fresh pool connection), so a few
// setImmediate ticks are not enough: poll until the condition holds.
const waitFor = async (fn, timeoutMs = 8000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) { if (fn()) return true; await new Promise(r => setTimeout(r, 50)); }
  return fn();
};

describeDb('Groups 5+6 slice C: G6-R3/R26/R27/R25/R22/R45/R21/R24/R29/R30/R31', () => {
  beforeAll(async () => {
    for (const [id, onb] of [[owner, true], [manager, false], [staff, false], [contact, false], [other, false], [tenant, false], [invitee, false]]) {
      await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,phone,onboarding_completed) VALUES($1,$2,'x','Slice','C','customer',TRUE,TRUE,'555-0100',$3)", [id, `g56c-${id}@example.invalid`, onb]);
    }
    ({ rows: [{ id: bizA }] } = await pool.query("INSERT INTO businesses(user_id,business_name,business_kind,is_active,is_listed,setup_status,timezone) VALUES($1,'Slice C Co','service',TRUE,TRUE,'active','UTC') RETURNING id", [owner]));
    ({ rows: [{ id: bizB }] } = await pool.query("INSERT INTO businesses(user_id,business_name,business_kind,is_active,is_listed,setup_status,timezone) VALUES($1,'Slice C Co 2','service',TRUE,TRUE,'active','UTC') RETURNING id", [owner]));
    for (const [id, role] of [[manager, 'manager'], [staff, 'employee'], [contact, 'employee'], [other, 'employee']]) await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,$5,'active',NOW())", [bizA, owner, id, `g56c-${id}@x.invalid`, role]);
    const { router, meRouter } = require('../routes/propertyManager');
    const maintenanceRequests = require('../routes/maintenanceRequests');
    const propertyOperations = require('../routes/propertyOperations');
    app = express(); app.use(express.json());
    app.use('/api/businesses', router); app.use('/api/me/property', meRouter); app.use('/api/maintenance-requests', maintenanceRequests); app.use('/api/property-operations', propertyOperations);
    app.use((err, req, res, next) => (process.env.G7DBG && console.log(err.code, err.message)) || res.status(err.statusCode || err.status || 500).json({ code: err.code, message: err.message })); // eslint-disable-line no-unused-vars
  });
  afterAll(async () => { await pool.query('DELETE FROM businesses WHERE id IN ($1,$2)', [bizA, bizB]); await pool.end(); });
  const B = (biz = bizA) => `/api/businesses/${biz}/properties`;
  let pid, unitA, unitB, reqA, reqB;
  const mkReq = (overrides = {}) => pool.query(`INSERT INTO property_maintenance_requests(business_id,owner_id,requester_id,status,urgency,issue_category,title,description,property_label,unit_label,property_id,unit_id,contact_email,contact_phone,template_intake,sla_target_at)
    VALUES($1,$2,$3,$4,$5,'plumbing',$6,'d','Elm Court',$7,$8,$9,$10,$11,$12::jsonb,$13) RETURNING id`,
  [bizA, owner, overrides.requester === undefined ? tenant : overrides.requester, overrides.status || 'reported', overrides.urgency || 'normal', overrides.title || 'Tap', overrides.unitLabel || '2A', pid, overrides.unitId === undefined ? unitA : overrides.unitId,
    overrides.contactEmail || null, overrides.contactPhone || null, JSON.stringify(overrides.templateIntake || {}), new Date(Date.now() + 864e5).toISOString()]).then(r => r.rows[0].id);

  test('setup: property, units, assignments', async () => {
    pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Elm Court C', property_type: 'multi_family' }).expect(201)).body.id;
    unitA = (await request(app).post(`${B()}/p/${pid}/units`).set(as(manager)).send({ unit_label: '2A', occupancy_status: 'occupied' }).expect(201)).body.id;
    unitB = (await request(app).post(`${B()}/p/${pid}/units`).set(as(manager)).send({ unit_label: '2B', occupancy_status: 'occupied' }).expect(201)).body.id;
    await request(app).post(`${B()}/p/${pid}/assignments`).set(as(manager)).send({ role: 'building_staff', user_id: staff }).expect(201);
    await request(app).post(`${B()}/p/${pid}/assignments`).set(as(manager)).send({ role: 'unit_contact', user_id: contact, unit_id: unitA }).expect(201);
    reqA = await mkReq({ title: 'Tap 2A', unitLabel: '2A', unitId: unitA });
    reqB = await mkReq({ title: 'Tap 2B', unitLabel: '2B', unitId: unitB });
    await pool.query('UPDATE property_maintenance_requests SET actual_cost=12.50 WHERE id IN ($1,$2)', [reqA, reqB]);
  });

  test('11 G6-R3: unit_contact reads only their unit; staff never reads finance', async () => {
    const prof = (await request(app).get(`${B()}/p/${pid}`).set(as(contact)).expect(200)).body;
    expect(prof.units.map(u => u.unit_label)).toEqual(['2A']);
    expect(prof.history.map(h => h.unit_label)).toEqual(['2A']);
    // Merge note: the coordinator kept slice A's G6-R42 nulling semantics
    // in profile() (actual_cost: null for readers without finance read),
    // combined with slice C's unit scoping. The value is not leaked; the
    // panel renders a null cost as a dash.
    expect(prof.history[0].actual_cost).toBeNull();
    const staffProf = (await request(app).get(`${B()}/p/${pid}`).set(as(staff)).expect(200)).body;
    expect(staffProf.units.map(u => u.unit_label).sort()).toEqual(['2A', '2B']);
    expect(staffProf.history.length).toBe(2);
    expect(staffProf.history.every(h => h.actual_cost === null)).toBe(true);
    const mgrProf = (await request(app).get(`${B()}/p/${pid}`).set(as(manager)).expect(200)).body;
    expect(mgrProf.history.find(h => h.id === reqA).actual_cost).toBe('12.50');
    await request(app).get(`${B()}/requests/${reqB}/entry`).set(as(contact)).expect(404);
    await request(app).get(`${B()}/requests/${reqA}/entry`).set(as(contact)).expect(200);
    const emA = await mkReq({ title: 'Burst 2A', urgency: 'emergency', unitLabel: '2A', unitId: unitA });
    const emB = await mkReq({ title: 'Burst 2B', urgency: 'emergency', unitLabel: '2B', unitId: unitB });
    const tri = (await request(app).get(`${B()}/emergencies`).set(as(contact)).expect(200)).body;
    expect(tri.emergencies.map(r => r.id)).toContain(emA);
    expect(tri.emergencies.map(r => r.id)).not.toContain(emB);
    expect((await request(app).get(`${B()}/emergencies`).set(as(staff)).expect(200)).body.emergencies.map(r => r.id)).toEqual(expect.arrayContaining([emA, emB]));
    const cal = (await request(app).get(`${B()}/calendar`).set(as(contact)).expect(200)).body;
    expect(Array.isArray(cal.items)).toBe(true);
    // A property-wide schedule (no unit) and a 2B schedule stay hidden
    // from the 2A contact; the 2A schedule is visible.
    const vendor = (await request(app).post(`${B()}/vendors`).set(as(manager)).send({ name: 'Sweep Co', trade: 'plumbing', insurance_expires_on: '2099-01-01' }).expect(201)).body.id;
    await request(app).patch(`${B()}/vendors/${vendor}`).set(as(manager)).send({ status: 'approved' }).expect(200);
    await request(app).post(`${B()}/p/${pid}/schedules`).set(as(manager)).send({ kind: 'vendor', title: 'Wide visit', vendor_id: vendor, interval_days: 30, next_due_on: '2099-06-01' }).expect(201);
    const schedB = (await request(app).post(`${B()}/p/${pid}/schedules`).set(as(manager)).send({ kind: 'vendor', title: 'Visit 2B', vendor_id: vendor, interval_days: 30, next_due_on: '2099-06-01', unit_id: unitB }).expect(201)).body.id;
    const schedA = (await request(app).post(`${B()}/p/${pid}/schedules`).set(as(manager)).send({ kind: 'vendor', title: 'Visit 2A', vendor_id: vendor, interval_days: 30, next_due_on: '2099-06-01', unit_id: unitA }).expect(201)).body.id;
    const cal2 = (await request(app).get(`${B()}/calendar?from=2099-01-01&to=2099-12-31`).set(as(contact)).expect(200)).body;
    expect(cal2.items.map(i => i.id)).toContain(schedA);
    expect(cal2.items.map(i => i.id)).not.toContain(schedB);
    expect(cal2.items.filter(i => i.title === 'Wide visit')).toEqual([]);
    const tvB = (await request(app).post(`${B()}/p/${pid}/turnovers`).set(as(manager)).send({ unit_id: unitB, move_out_on: '2026-12-10', move_in_on: '2026-12-20' }).expect(201)).body.id;
    const board = (await request(app).get(`${B()}/turnovers`).set(as(contact)).expect(200)).body;
    expect(board.turnovers.map(t => t.id)).not.toContain(tvB);
    await request(app).post(`${B()}/turnovers/${tvB}/close`).set(as(manager)).send({ status: 'cancelled' }).expect(200);
  });

  test('12 G6-R26: intake resolves unit_id from the label; ambiguous and unmatched stay NULL', async () => {
    const intake = (overrides) => request(app).post(`/api/maintenance-requests/public/${bizA}`).set(as(tenant)).send({
      title: 'Leaking tap here', description: 'The kitchen tap leaks badly all day long.', issue_category: 'Plumbing', urgency: 'normal', property_id: pid, unit_label: '2A', ...overrides,
    });
    const matched = (await intake({}).expect(201)).body.request;
    expect(matched.unit_id).toBe(unitA);
    expect(matched.template_intake.unit_resolution).toBe('matched');
    const unmatched = (await intake({ unit_label: '9Z' }).expect(201)).body.request;
    expect(unmatched.unit_id).toBeNull();
    expect(unmatched.template_intake.unit_resolution).toBe('unmatched');
    await request(app).post(`${B()}/p/${pid}/units`).set(as(manager)).send({ unit_label: '2A', occupancy_status: 'vacant' }).expect(201);
    const ambiguous = (await intake({}).expect(201)).body.request;
    expect(ambiguous.unit_id).toBeNull();
    expect(ambiguous.template_intake.unit_resolution).toBe('ambiguous');
  });

  test('15 G6-R27: emergency-urgency intake auto-routes; routine intake does not', async () => {
    const before = sent('property_emergency').length;
    const em = (await request(app).post(`/api/maintenance-requests/public/${bizA}`).set(as(tenant)).send({
      title: 'Burst pipe flooding', description: 'Water is pouring through the ceiling right now.', issue_category: 'Plumbing', urgency: 'emergency', property_id: pid, unit_label: '2A',
    }).expect(201)).body.request;
    expect(await waitFor(() => sent('property_emergency').length > before)).toBe(true);
    expect(sent('property_emergency', staff).length).toBeGreaterThan(0);
    const { rows } = await pool.query("SELECT event_type FROM property_maintenance_request_events WHERE request_id=$1 AND event_type='emergency_routed'", [em.id]);
    expect(rows.length).toBe(1);
    const stamped = sent('property_emergency').length;
    await request(app).post(`/api/maintenance-requests/public/${bizA}`).set(as(tenant)).send({
      title: 'Routine tap drip here', description: 'The bathroom tap drips once a minute or so.', issue_category: 'Plumbing', urgency: 'normal', property_id: pid, unit_label: '2A',
    }).expect(201);
    await new Promise(r => setTimeout(r, 500));
    expect(sent('property_emergency').length).toBe(stamped);
  });

  test('16a G6-R25: occupied flip refused while a turnover is open', async () => {
    const tv = (await request(app).post(`${B()}/p/${pid}/turnovers`).set(as(manager)).send({ unit_id: unitA, move_out_on: '2026-12-10', move_in_on: '2026-12-20' }).expect(201)).body.id;
    const refused = await request(app).put(`/api/property-operations/business/${bizA}/units/${unitA}`).set(as(manager)).send({ occupancy_status: 'occupied' }).expect(409);
    expect(refused.body.code).toBe('turnover_open');
    await request(app).put(`/api/property-operations/business/${bizA}/units/${unitA}`).set(as(manager)).send({ occupancy_status: 'vacant' }).expect(200);
    await request(app).post(`${B()}/turnovers/${tv}/close`).set(as(manager)).send({ status: 'cancelled' }).expect(200);
  });

  test('16b G6-R22: revoke ends an invited assignment too', async () => {
    const invited = (await request(app).post(`${B()}/p/${pid}/assignments`).set(as(manager)).send({ role: 'building_staff', invite_email: `g56c-${invitee}@example.invalid` }).expect(201)).body;
    expect(invited.status).toBe('invited');
    expect(invited.user_id).toBe(invitee);
    const rv = (await request(app).post(`${B()}/p/${pid}/revoke`).set(as(owner)).send({ user_id: invitee }).expect(200)).body;
    expect(rv.ended).toBe(1);
    const { rows: [{ status }] } = await pool.query('SELECT status FROM property_staff_assignments WHERE id=$1', [invited.id]);
    expect(status).toBe('ended');
  });

  test('16c/d G6-R45/G6-R21: consent never auto-grants; the boolean follows the visit', async () => {
    const reqE = await mkReq({ title: 'Entry test', unitLabel: '2A', unitId: unitA });
    const window = { start: '2099-02-01T10:00:00.000Z', end: '2099-02-01T12:00:00.000Z' };
    // Offer windows with no consent: the stored boolean stays false.
    await request(app).put(`${B()}/requests/${reqE}/entry`).set(as(manager)).send({ offered_windows: [window] }).expect(200);
    expect((await pool.query('SELECT permission_to_enter FROM property_maintenance_requests WHERE id=$1', [reqE])).rows[0].permission_to_enter).toBe(false);
    // Exact offered end is required independently of consent. A stale
    // reviewed end cannot authorize a changed visit.
    const staleEnd = await request(app).post(`/api/me/property/entry/${reqE}/window`).set(as(tenant)).send({ start: window.start, end: '2099-02-01T13:00:00.000Z', consent: 'granted' }).expect(409);
    expect(staleEnd.body.code).toBe('window_not_offered');
    // Picking the exact offered window without a grant is refused.
    const noConsent = await request(app).post(`/api/me/property/entry/${reqE}/window`).set(as(tenant)).send({ start: window.start, end: window.end }).expect(409);
    expect(noConsent.body.code).toBe('entry_consent_required');
    // An explicit grant selects the window and authorizes the visit.
    const picked = (await request(app).post(`/api/me/property/entry/${reqE}/window`).set(as(tenant)).send({ start: window.start,end:window.end, consent: 'granted' }).expect(200)).body;
    expect(picked).toMatchObject({ permission_to_enter: true });
    expect((await pool.query('SELECT permission_to_enter FROM property_maintenance_requests WHERE id=$1', [reqE])).rows[0].permission_to_enter).toBe(true);
    const entry = (await request(app).get(`${B()}/requests/${reqE}/entry`).set(as(manager)).expect(200)).body;
    expect(entry.entry_authorized).toBe(true);
    // Granting consent with no window selected authorizes nothing.
    const window2 = { start: '2099-03-01T10:00:00.000Z', end: '2099-03-01T12:00:00.000Z' };
    await request(app).put(`${B()}/requests/${reqE}/entry`).set(as(manager)).send({ consent: 'granted', consent_method: 'phone', offered_windows: [window2] }).expect(200);
    expect((await pool.query('SELECT permission_to_enter FROM property_maintenance_requests WHERE id=$1', [reqE])).rows[0].permission_to_enter).toBe(false);
    // A denial clears the boolean even with a window on file.
    await request(app).put(`${B()}/requests/${reqE}/entry`).set(as(manager)).send({ consent: 'denied', consent_method: 'phone' }).expect(200);
    expect((await pool.query('SELECT permission_to_enter FROM property_maintenance_requests WHERE id=$1', [reqE])).rows[0].permission_to_enter).toBe(false);
    // The lapse sweep clears a stale TRUE whose window has ended.
    await pool.query("INSERT INTO property_entry_records(business_id, request_id, consent, selected_start, selected_end) VALUES($1,$2,'granted','2020-01-01T10:00:00Z','2020-01-01T12:00:00Z') ON CONFLICT (request_id) DO UPDATE SET consent='granted', selected_start='2020-01-01T10:00:00Z', selected_end='2020-01-01T12:00:00Z'", [bizA, reqE]);
    await pool.query('UPDATE property_maintenance_requests SET permission_to_enter=TRUE WHERE id=$1', [reqE]);
    const cleared = await clearLapsedEntryPermissions();
    expect(cleared.cleared).toBeGreaterThanOrEqual(1);
    expect((await pool.query('SELECT permission_to_enter FROM property_maintenance_requests WHERE id=$1', [reqE])).rows[0].permission_to_enter).toBe(false);
  });

  test('20a G6-R24: transfer re-points converted jobs with confirmation and note', async () => {
    const pidT = (await request(app).post(B()).set(as(manager)).send({ label: 'Transfer House', property_type: 'single_family' }).expect(201)).body.id;
    const { rows: [{ id: jobId }] } = await pool.query("INSERT INTO jobs(client_id,title,description,property_id) VALUES($1,'Fix tap','d',$2) RETURNING id", [owner, pidT]);
    const reqT = await pool.query(`INSERT INTO property_maintenance_requests(business_id,owner_id,requester_id,status,urgency,issue_category,title,description,property_label,unit_label,property_id,job_id) VALUES($1,$2,$3,'reported','normal','plumbing','Tap','d','Transfer House',NULL,$4,$5) RETURNING id`, [bizA, owner, tenant, pidT, jobId]).then(r => r.rows[0].id);
    const noConfirm = await request(app).post(`${B()}/p/${pidT}/transfer`).set(as(owner)).send({ to_business_id: bizB }).expect(409);
    expect(noConfirm.body.code).toBe('transfer_needs_confirmation');
    await request(app).post(`${B()}/p/${pidT}/transfer`).set(as(owner)).send({ to_business_id: bizB, confirm_converted: true }).expect(409);
    const before = sent('property_transferred').length;
    const out = (await request(app).post(`${B()}/p/${pidT}/transfer`).set(as(owner)).send({ to_business_id: bizB, confirm_converted: true, handover_note: 'Carrying the tap job to the new business.' }).expect(200)).body;
    expect(out.moved.jobs).toBe(1);
    expect(out.jobs_carried.map(j => j.id)).toContain(jobId);
    expect(out.handover_note).toBe('Carrying the tap job to the new business.');
    expect((await pool.query('SELECT business_id FROM property_maintenance_requests WHERE id=$1', [reqT])).rows[0].business_id).toBe(bizB);
    expect((await pool.query('SELECT client_id FROM jobs WHERE id=$1', [jobId])).rows[0].client_id).toBe(owner);
    expect(sent('property_transferred').length).toBe(before + 2);
  });

  test('20b G6-R29: reserve ledger derives the balance; the free edit is gone', async () => {
    const pidR = (await request(app).post(B()).set(as(manager)).send({ label: 'Reserve House', property_type: 'single_family', reserve_target_cents: 200000, reserve_balance_cents: 50000 }).expect(201)).body.id;
    const read = (await request(app).get(`${B()}/p/${pidR}/reserve`).set(as(manager)).expect(200)).body;
    expect(read).toMatchObject({ balance_cents: 50000, target_cents: 200000 });
    expect(read.movements).toHaveLength(1);
    expect(read.movements[0]).toMatchObject({ direction: 'contribution', amount_cents: 50000, reason: 'opening_balance' });
    const added = (await request(app).post(`${B()}/p/${pidR}/reserve`).set(as(manager)).send({ direction: 'contribution', amount_cents: 10000, reason: 'monthly funding' }).expect(201)).body;
    expect(added.balance_cents).toBe(60000);
    await request(app).post(`${B()}/p/${pidR}/reserve`).set(as(manager)).send({ direction: 'withdrawal', amount_cents: 70000, reason: 'too much' }).expect(409);
    const drew = (await request(app).post(`${B()}/p/${pidR}/reserve`).set(as(manager)).send({ direction: 'withdrawal', amount_cents: 20000, reason: 'pump repair' }).expect(201)).body;
    expect(drew.balance_cents).toBe(40000);
    await request(app).post(`${B()}/p/${pidR}/reserve`).set(as(manager)).send({ direction: 'contribution', amount_cents: 5000 }).expect(400);
    await request(app).get(`${B()}/p/${pidR}/reserve`).set(as(staff)).expect(403);
    // PATCHing the balance directly no longer moves it: it is ignored
    // while the rest of the update applies (a PATCH carrying only the
    // ignored field still 400s on the pre-existing empty-update rule).
    const patched = (await request(app).patch(`${B()}/p/${pidR}`).set(as(manager)).send({ reserve_target_cents: 250000, reserve_balance_cents: 999999 }).expect(200)).body;
    expect(patched.reserve_target_cents).toBe(250000);
    const after = (await request(app).get(`${B()}/p/${pidR}/reserve`).set(as(manager)).expect(200)).body;
    expect(after.balance_cents).toBe(40000);
    expect(after.target_cents).toBe(250000);
    expect(after.movements).toHaveLength(3);
  });

  test('20c G6-R30: vendor sweeper books due occurrences and advances the schedule', async () => {
    const vendor = (await request(app).post(`${B()}/vendors`).set(as(manager)).send({ name: 'Sweep Co 2', trade: 'pest', insurance_expires_on: '2099-01-01' }).expect(201)).body.id;
    await request(app).patch(`${B()}/vendors/${vendor}`).set(as(manager)).send({ status: 'approved' }).expect(200);
    const past = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    const sched = (await request(app).post(`${B()}/p/${pid}/schedules`).set(as(manager)).send({ kind: 'vendor', title: 'Pest round', vendor_id: vendor, interval_days: 30, next_due_on: past }).expect(201)).body.id;
    const inactive = (await request(app).post(`${B()}/p/${pid}/schedules`).set(as(manager)).send({ kind: 'vendor', title: 'Paused round', vendor_id: vendor, interval_days: 30, next_due_on: past }).expect(201)).body.id;
    await pool.query('UPDATE property_maintenance_schedules SET active=FALSE WHERE id=$1', [inactive]);
    const insp = (await request(app).post(`${B()}/p/${pid}/schedules`).set(as(manager)).send({ kind: 'inspection', title: 'Boiler check', interval_days: 30, next_due_on: past }).expect(201)).body.id;
    const out = await sweepDueVendorSchedules();
    expect(out.booked).toBe(1);
    const { rows: booked } = await pool.query("SELECT id, template_intake FROM property_maintenance_requests WHERE template_intake->>'schedule_id'=$1", [sched]);
    expect(booked).toHaveLength(1);
    expect(booked[0].template_intake.due_on).toBe(past);
    const { rows: [{ next_due_on }] } = await pool.query('SELECT next_due_on FROM property_maintenance_schedules WHERE id=$1', [sched]);
    const expected = new Date(new Date(`${past}T00:00:00Z`).getTime() + 30 * 864e5).toISOString().slice(0, 10);
    expect(new Date(next_due_on).toISOString().slice(0, 10)).toBe(expected);
    expect((await pool.query("SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE template_intake->>'schedule_id'=$1", [inactive])).rows[0].n).toBe(0);
    expect((await pool.query("SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE template_intake->>'schedule_id'=$1", [insp])).rows[0].n).toBe(0);
    const again = await sweepDueVendorSchedules();
    expect(again.booked).toBe(0);
    expect((await pool.query("SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE template_intake->>'schedule_id'=$1", [sched])).rows[0].n).toBe(1);
  });

  test('20d G6-R31: account-less occupants hear status changes on their stored contact', async () => {
    const emailReq = await mkReq({ title: 'Email occupant tap', requester: null, contactEmail: 'occupant@example.invalid', templateIntake: { best_update_channel: 'email' } });
    await request(app).patch(`/api/maintenance-requests/${emailReq}`).set(as(manager)).send({ status: 'accepted' }).expect(200);
    await flush();
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'occupant@example.invalid' }));
    const smsReq = await mkReq({ title: 'SMS occupant tap', requester: null, contactPhone: '+15550142', templateIntake: { best_update_channel: 'sms' } });
    await request(app).patch(`/api/maintenance-requests/${smsReq}`).set(as(manager)).send({ status: 'accepted' }).expect(200);
    await flush();
    expect(sendTransactionalSMS).toHaveBeenCalledWith('+15550142', expect.stringContaining('SMS occupant tap'));
    // The manual entry notice no longer 409s without an account.
    const reqN = await mkReq({ title: 'Notify occupant tap', requester: null, contactEmail: 'occupant2@example.invalid', templateIntake: { best_update_channel: 'email' } });
    await request(app).put(`${B()}/requests/${reqN}/entry`).set(as(manager)).send({ offered_windows: [{ start: '2099-04-01T10:00:00.000Z', end: '2099-04-01T12:00:00.000Z' }] }).expect(200);
    const notified = (await request(app).post(`${B()}/requests/${reqN}/entry/notify`).set(as(manager)).send({}).expect(200)).body;
    expect(notified).toMatchObject({ notified: true, channel: 'email' });
    // An account holder still gets the in-app notice, not an email.
    const before = sendEmail.mock.calls.length;
    await request(app).patch(`/api/maintenance-requests/${reqA}`).set(as(manager)).send({ status: 'accepted' }).expect(200);
    await flush();
    expect(sent('property_request_status', tenant).length).toBeGreaterThan(0);
    expect(sendEmail.mock.calls.length).toBe(before);
  });
});
