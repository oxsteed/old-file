'use strict';
// Batch G (311-320 + G6-17 + convertToJob archived exclusion): spending
// approval default $0 fail-closed with owner self-approval, finance-read
// cost gate, triage ordering, manager-only property creation with a
// duplicate-label guard, and no conversion off an archived property.
const raw = process.env.ACCESS_TEST_DATABASE_URL || process.env.STATEMENT_TEST_DATABASE_URL;
if (raw) {
  const parsed = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || !/^\/(credit_statement_test|pa_g\d+|g56)$/.test(parsed.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => { const id = req.get('x-user'); if (!id) return res.sendStatus(401); req.user = { id, email_verified: true }; next(); };
  return { authenticate, requireAuth: authenticate };
});
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
jest.unmock('pg'); jest.unmock('../db'); jest.unmock('../utils/transaction');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const pool = require('../db');
const maintenanceRequestController = require('../controllers/maintenanceRequestController');
const describeDb = raw ? describe : describe.skip;
const owner = crypto.randomUUID(), manager = crypto.randomUUID(), staff = crypto.randomUUID(), landlord = crypto.randomUUID(), tenant = crypto.randomUUID();
let app, bizId;
const as = (u) => ({ 'x-user': u });

describeDb('Batch G: approvals, triage, property creation, archived conversion', () => {
  beforeAll(async () => {
    for (const id of [owner, manager, staff, landlord, tenant]) await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,phone) VALUES($1,$2,'x','Batch','G','customer',TRUE,TRUE,'555-0100')", [id, `g6g-${id}@example.invalid`]);
    ({ rows: [{ id: bizId }] } = await pool.query("INSERT INTO businesses(user_id,business_name,business_kind,is_active,timezone) VALUES($1,'Batch G Co','service',TRUE,'UTC') RETURNING id", [owner]));
    for (const [id, role] of [[manager, 'manager'], [staff, 'employee']]) await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,$5,'active',NOW())", [bizId, owner, id, `g6g-${id}@x.invalid`, role]);
    const { router, meRouter } = require('../routes/propertyManager');
    app = express(); app.use(express.json());
    app.use('/api/businesses', router); app.use('/api/me/property', meRouter);
    app.use('/api/maintenance-requests', require('../routes/maintenanceRequests'));
    app.use((err, req, res, next) => res.status(err.statusCode || err.status || 500).json({ code: err.code, message: err.message })); // eslint-disable-line no-unused-vars
  });
  afterAll(async () => { await pool.query('DELETE FROM businesses WHERE id=$1', [bizId]); await pool.end(); });
  const B = () => `/api/businesses/${bizId}/properties`;
  const M = () => `/api/maintenance-requests/business/${bizId}`;
  const mkReq = async (pid, title, urgency = 'normal', description = 'd') => (await pool.query(
    `INSERT INTO property_maintenance_requests(business_id,owner_id,requester_id,status,urgency,issue_category,title,description,property_id)
     VALUES($1,$2,$3,'reported',$4,'plumbing',$5,$6,$7) RETURNING id`,
    [bizId, owner, tenant, urgency, title, description, pid])).rows[0].id;
  // G6-R5 (slice E): new vendors default to pending and usableVendor
  // 409s vendor_not_approved, so a fixture vendor is approved right
  // after creation before any quote/invoice uses it.
  const mkVendor = async (name) => {
    const id = (await request(app).post(`${B()}/vendors`).set(as(manager)).send({ name, trade: 'plumbing', insurance_expires_on: '2099-01-01' }).expect(201)).body.id;
    await request(app).patch(`${B()}/vendors/${id}`).set(as(manager)).send({ status: 'approved' }).expect(200);
    return id;
  };

  test('316: threshold defaults to $0 (fail closed); owner self-approves, manager pends', async () => {
    // No owner_user_id on this property, so the business owner is the
    // approver; a distinct property owner would be the approver instead.
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Zero Court' }).expect(201)).body.id;
    const prop = (await request(app).get(`${B()}/p/${pid}`).set(as(manager)).expect(200)).body.property;
    expect(prop.approval_threshold_cents).toBe(0);
    const reqId = await mkReq(pid, 'Zero threshold leak');
    // A manager asking for $10 above the $0 default pends.
    expect((await request(app).post(`${B()}/requests/${reqId}/approval`).set(as(manager)).send({ amount_cents: 1000 }).expect(200)).body.approval_status).toBe('pending');
    const { rows: [ev] } = await pool.query("SELECT event_type FROM property_maintenance_request_events WHERE request_id=$1 AND event_type='approval_requested'", [reqId]);
    expect(ev).toBeDefined();
    // The business owner asking for the same spend self-approves instead:
    // a fresh request so no approval is already pending.
    const reqId2 = await mkReq(pid, 'Zero threshold leak 2');
    const out = (await request(app).post(`${B()}/requests/${reqId2}/approval`).set(as(owner)).send({ amount_cents: 1000 }).expect(200)).body;
    expect(out.approval_status).toBe('approved');
    const { rows: [r2] } = await pool.query('SELECT approval_decided_by FROM property_maintenance_requests WHERE id=$1', [reqId2]);
    expect(String(r2.approval_decided_by)).toBe(owner);
    const { rows: [ev2] } = await pool.query("SELECT event_type FROM property_maintenance_request_events WHERE request_id=$1 AND event_type='approval_self_approved'", [reqId2]);
    expect(ev2).toBeDefined();
    // The owner's pending queue holds the manager's request but not the
    // self-approved one.
    const inbox = (await request(app).get('/api/me/property/approvals').set(as(owner)).expect(200)).body;
    expect(inbox.approvals.map(a => a.id)).toContain(reqId);
    expect(inbox.approvals.map(a => a.id)).not.toContain(reqId2);
  });

  test('316/320: work order above the $0 default 409s for a manager, self-approves for the owner', async () => {
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'WO Court' }).expect(201)).body.id;
    const reqId = await mkReq(pid, 'WO leak', 'urgent');
    const vendorId = await mkVendor('G Pipe');
    const q = (await request(app).post(`${B()}/requests/${reqId}/quotes`).set(as(manager)).send({ vendor_id: vendorId, amount_cents: 5000 }).expect(201)).body.id;
    // G7R-A7 (D-2192): a work order issues only against the selected quote.
    await request(app).post(`${B()}/quotes/${q}/select`).set(as(manager)).expect(200);
    const wo = (await request(app).post(`${B()}/requests/${reqId}/work-orders`).set(as(owner)).send({ quote_id: q }).expect(201)).body;
    expect(wo).toMatchObject({ not_to_exceed_cents: 5000, vendor: 'G Pipe' });
    const { rows: [r] } = await pool.query('SELECT approval_status, approval_decided_by FROM property_maintenance_requests WHERE id=$1', [reqId]);
    expect(r.approval_status).toBe('approved');
    expect(String(r.approval_decided_by)).toBe(owner);
  });

  test('G6-1: cost writes need finance read; non-cost updates stay open', async () => {
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Cost Court' }).expect(201)).body.id;
    const reqId = await mkReq(pid, 'Cost write check');
    // F-A2: unassigned staff have no legacy access to the request at all.
    await request(app).patch(`/api/maintenance-requests/${reqId}`).set(as(staff)).send({ actual_cost: 99 }).expect(404);
    await request(app).patch(`/api/maintenance-requests/${reqId}`).set(as(staff)).send({ estimated_cost: 50 }).expect(404);
    await request(app).patch(`/api/maintenance-requests/${reqId}`).set(as(staff)).send({ status: 'accepted' }).expect(404);
    const ok = (await request(app).patch(`/api/maintenance-requests/${reqId}`).set(as(manager)).send({ status: 'accepted' }).expect(200)).body;
    expect(ok.request.status).toBe('accepted');
    const owned = (await request(app).patch(`/api/maintenance-requests/${reqId}`).set(as(owner)).send({ actual_cost: 42.5 }).expect(200)).body;
    expect(Number(owned.request.actual_cost)).toBe(42.5);
  });

  test('315: list orders open work by urgency then SLA deadline, closed rows last', async () => {
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Triage Court' }).expect(201)).body.id;
    const normal = await mkReq(pid, 'Triage normal', 'normal');
    const urgent = await mkReq(pid, 'Triage urgent', 'urgent');
    const emergency = await mkReq(pid, 'Triage emergency', 'emergency');
    const closed = await mkReq(pid, 'Triage closed emergency', 'emergency');
    await pool.query("UPDATE property_maintenance_requests SET status='completed' WHERE id=$1", [closed]);
    await pool.query("UPDATE property_maintenance_requests SET sla_target_at=NOW() + INTERVAL '2 hours' WHERE id=$1", [urgent]);
    await pool.query("UPDATE property_maintenance_requests SET sla_target_at=NOW() + INTERVAL '9 hours' WHERE id=$1", [emergency]);
    const rows = (await request(app).get(M()).set(as(manager)).expect(200)).body.requests;
    const idx = (id) => rows.findIndex(r => String(r.id) === String(id));
    expect(idx(emergency)).toBeGreaterThan(-1);
    expect(idx(emergency)).toBeLessThan(idx(urgent));
    expect(idx(urgent)).toBeLessThan(idx(normal));
    expect(idx(closed)).toBeGreaterThan(idx(normal));
  });

  test('G6-17: property creation is manager-only with a duplicate-label guard', async () => {
    await request(app).post(M() + '/properties').set(as(staff)).send({ label: 'Staff Court' }).expect(403);
    const created = (await request(app).post(M() + '/properties').set(as(manager)).send({ label: 'Dup Court' }).expect(201)).body.property;
    expect(created.label).toBe('Dup Court');
    await request(app).post(M() + '/properties').set(as(manager)).send({ label: 'Dup Court' }).expect(409);
    await request(app).post(M() + '/properties').set(as(manager)).send({ label: 'dup court' }).expect(409);
    await request(app).post(B()).set(as(manager)).send({ label: 'Dup Court' }).expect(409);
    // Archived labels are exempt: archive, then the label is free again.
    await request(app).post(`${B()}/p/${created.id}/archive`).set(as(manager)).send({ reason: 'sold', force: true }).expect(200);
    await request(app).post(M() + '/properties').set(as(manager)).send({ label: 'Dup Court' }).expect(201);
  });

  test('convertToJob refuses an archived property', async () => {
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Archive Court', address: '1 Old Rd', address_city: 'Columbus', address_country: 'US' }).expect(201)).body.id;
    const reqId = await mkReq(pid, 'Archived convert');
    await request(app).post(`${B()}/p/${pid}/archive`).set(as(manager)).send({ reason: 'sold', force: true }).expect(200);
    const res = { statusCode: 200 };
    res.status = jest.fn((code) => { res.statusCode = code; return res; });
    res.json = jest.fn((payload) => { res.payload = payload; return res; });
    const next = jest.fn();
    await maintenanceRequestController.convertToJob({ user: { id: owner }, params: { id: reqId }, body: {} }, res, next);
    expect(next).toHaveBeenCalled();
    const err = next.mock.calls[0][0];
    expect(err.statusCode).toBe(409);
    expect(err.code).toBe('property_archived');
  });

  // G6-R1 (slice A): convertToJob ran the whole approval system past —
  // any team member could publish an open-budget public job. The direct
  // controller calls below are the archived-test pattern: they prove the
  // threshold/approval logic without the route's email/terms guards.
  async function convertDirect(userId, reqId) {
    const res = { statusCode: 200 };
    res.status = jest.fn((code) => { res.statusCode = code; return res; });
    res.json = jest.fn((payload) => { res.payload = payload; return res; });
    const next = jest.fn();
    await maintenanceRequestController.convertToJob({ user: { id: userId }, params: { id: reqId }, body: {} }, res, next);
    return { res, err: next.mock.calls[0] ? next.mock.calls[0][0] : null };
  }
  const longDesc = 'A persistent leak under the kitchen sink needs a licensed plumber to repair it properly.';
  async function mkConvertProperty(label, threshold) {
    return (await request(app).post(B()).set(as(owner)).send({ label, address: '1 Main St', address_city: 'Springfield', address_country: 'US', approval_threshold_cents: threshold }).expect(201)).body.id;
  }
  async function cleanupJob(jobId) {
    if (jobId) await pool.query('DELETE FROM jobs WHERE id=$1', [jobId]);
  }

  test('G6-R1: manager convert above the threshold 409s; owner self-approves and converts', async () => {
    const pid = await mkConvertProperty('Convert Court', 50000);
    const reqId = await mkReq(pid, 'Convert leak above threshold', 'normal', longDesc);
    // Estimate above the $500 threshold blocks a non-owner converter.
    // (F-A3: with no estimate at all, convert refuses estimate_required
    // for owner and manager alike; pinned in g7Slice1Property.)
    await pool.query('UPDATE property_maintenance_requests SET estimated_cost=600 WHERE id=$1', [reqId]);
    const denied = await convertDirect(manager, reqId);
    expect(denied.err).toMatchObject({ statusCode: 409, code: 'owner_approval_required' });
    const { rows: [still] } = await pool.query('SELECT job_id FROM property_maintenance_requests WHERE id=$1', [reqId]);
    expect(still.job_id).toBeNull();
    // The owner converts the same request: D-498 self-approval, recorded.
    const ok = await convertDirect(owner, reqId);
    expect(ok.err).toBeNull();
    expect(ok.res.statusCode).toBe(201);
    expect(ok.res.payload.job).toMatchObject({ budget_type: 'open', status: 'published' });
    const { rows: [r] } = await pool.query('SELECT job_id, approval_status, approval_decided_by FROM property_maintenance_requests WHERE id=$1', [reqId]);
    expect(r.approval_status).toBe('approved');
    expect(String(r.approval_decided_by)).toBe(owner);
    const { rows: [ev] } = await pool.query("SELECT event_type FROM property_maintenance_request_events WHERE request_id=$1 AND event_type='approval_self_approved'", [reqId]);
    expect(ev).toBeDefined();
    await cleanupJob(ok.res.payload.job.id);
  });

  test('G6-R1: pending approval refuses convert for manager and owner; declined refuses too', async () => {
    const pid = await mkConvertProperty('Pending Court', 50000);
    const pendingId = await mkReq(pid, 'Convert pending', 'normal', longDesc);
    await request(app).post(`${B()}/requests/${pendingId}/approval`).set(as(manager)).send({ amount_cents: 60000 }).expect(200);
    expect((await convertDirect(manager, pendingId)).err).toMatchObject({ statusCode: 409, code: 'owner_approval_pending' });
    expect((await convertDirect(owner, pendingId)).err).toMatchObject({ statusCode: 409, code: 'owner_approval_pending' });
    const declinedId = await mkReq(pid, 'Convert declined', 'normal', longDesc);
    await request(app).post(`${B()}/requests/${declinedId}/approval`).set(as(manager)).send({ amount_cents: 60000 }).expect(200);
    await request(app).post(`/api/me/property/approvals/${declinedId}`).set(as(owner)).send({ decision: 'declined' }).expect(200);
    expect((await convertDirect(manager, declinedId)).err).toMatchObject({ statusCode: 409, code: 'owner_approval_declined' });
    expect((await convertDirect(owner, declinedId)).err).toMatchObject({ statusCode: 409, code: 'owner_approval_declined' });
  });

  test('G6-R1: approved approval covering the estimate converts; insufficient approval 409s for manager, self-approves for owner', async () => {
    const pid = await mkConvertProperty('Covered Court', 50000);
    const coveredId = await mkReq(pid, 'Convert covered', 'normal', longDesc);
    await pool.query('UPDATE property_maintenance_requests SET estimated_cost=$2 WHERE id=$1', [coveredId, 550.00]);
    await request(app).post(`${B()}/requests/${coveredId}/approval`).set(as(manager)).send({ amount_cents: 60000 }).expect(200);
    await request(app).post(`/api/me/property/approvals/${coveredId}`).set(as(owner)).send({ decision: 'approved' }).expect(200);
    const covered = await convertDirect(manager, coveredId);
    expect(covered.err).toBeNull();
    expect(covered.res.statusCode).toBe(201);
    await cleanupJob(covered.res.payload.job.id);

    const shortId = await mkReq(pid, 'Convert short approval', 'normal', longDesc);
    await pool.query('UPDATE property_maintenance_requests SET estimated_cost=$2 WHERE id=$1', [shortId, 700.00]);
    await request(app).post(`${B()}/requests/${shortId}/approval`).set(as(manager)).send({ amount_cents: 60000 }).expect(200);
    await request(app).post(`/api/me/property/approvals/${shortId}`).set(as(owner)).send({ decision: 'approved' }).expect(200);
    expect((await convertDirect(manager, shortId)).err).toMatchObject({ statusCode: 409, code: 'owner_approval_required' });
    const ownerOk = await convertDirect(owner, shortId);
    expect(ownerOk.err).toBeNull();
    expect(ownerOk.res.statusCode).toBe(201);
    const { rows: [r] } = await pool.query('SELECT approval_amount_cents FROM property_maintenance_requests WHERE id=$1', [shortId]);
    expect(r.approval_amount_cents).toBe(70000);
    await cleanupJob(ownerOk.res.payload.job.id);

    // Under the threshold with no approval at all: converts freely.
    const underId = await mkReq(pid, 'Convert under threshold', 'normal', longDesc);
    await pool.query('UPDATE property_maintenance_requests SET estimated_cost=$2 WHERE id=$1', [underId, 100.00]);
    const under = await convertDirect(manager, underId);
    expect(under.err).toBeNull();
    expect(under.res.statusCode).toBe(201);
    await cleanupJob(under.res.payload.job.id);
  });

  test('G6-R1: the list carries convert_blocked_reason for the viewer', async () => {
    const pid = await mkConvertProperty('Reason Court', 50000);
    const blockedId = await mkReq(pid, 'Convert reason blocked', 'normal', longDesc);
    await pool.query('UPDATE property_maintenance_requests SET estimated_cost=600 WHERE id=$1', [blockedId]);
    const pendingId = await mkReq(pid, 'Convert reason pending', 'normal', longDesc);
    await request(app).post(`${B()}/requests/${pendingId}/approval`).set(as(manager)).send({ amount_cents: 60000 }).expect(200);
    const asManager = (await request(app).get(M()).set(as(manager)).expect(200)).body.requests;
    const row = (id) => asManager.find(x => String(x.id) === String(id));
    expect(row(blockedId).convert_blocked_reason).toBe('owner_approval_required');
    expect(row(pendingId).convert_blocked_reason).toBe('owner_approval_pending');
    const asOwner = (await request(app).get(M()).set(as(owner)).expect(200)).body.requests;
    const ownerRow = (id) => asOwner.find(x => String(x.id) === String(id));
    // The owner self-approves, so the threshold never blocks them; a
    // pending approval still blocks (the decision itself is outstanding).
    expect(ownerRow(blockedId).convert_blocked_reason).toBeNull();
    expect(ownerRow(pendingId).convert_blocked_reason).toBe('owner_approval_pending');
  });

  test('G6-R1: impersonated convert is rejected at the route', async () => {
    const jwt = require('jsonwebtoken');
    const pid = await mkConvertProperty('Impersonation Court', 50000);
    const reqId = await mkReq(pid, 'Convert impersonated', 'normal', longDesc);
    const token = jwt.sign({ id: manager, impersonated_by: owner }, 'slice-a-test');
    const res = await request(app).post(`/api/maintenance-requests/${reqId}/convert-to-job`).set(as(manager)).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
  });

  test('G6-R1: convert succeeds through the route for the owner', async () => {
    // Full chain: authenticate, rejectImpersonated, email, terms, convert.
    await pool.query(
      `INSERT INTO user_consents (user_id, consent_type, version, ip_hash, user_agent, accepted_at)
       VALUES ($1, 'terms_of_service', '2026-10-13', 'x', 'test', NOW()),
              ($1, 'privacy_policy', '2026-10-13', 'x', 'test', NOW())
       ON CONFLICT DO NOTHING`,
      [owner],
    );
    const pid = await mkConvertProperty('Route Court', 50000);
    const reqId = await mkReq(pid, 'Convert via route', 'normal', longDesc);
    await pool.query('UPDATE property_maintenance_requests SET estimated_cost=$2 WHERE id=$1', [reqId, 100.00]);
    const res = await request(app).post(`/api/maintenance-requests/${reqId}/convert-to-job`).set(as(owner)).expect(201);
    expect(res.body.job).toMatchObject({ budget_type: 'open', status: 'published' });
    await cleanupJob(res.body.job.id);
  });

  // G6-R42 (slice A): profile() history leaked actual_cost to any assigned
  // staff, and the costs / unit-spend endpoints served spend figures to
  // anyone with business.view.
  test('G6-R42: profile history hides actual_cost without finance read; costs and unit-spend need finance read', async () => {
    const denied = crypto.randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,phone) VALUES($1,$2,'x','Finance','Denied','customer',TRUE,TRUE,'555-0100')", [denied, `g6g-${denied}@example.invalid`]);
    const { rows: [{ id: deniedMembership }] } = await pool.query(
      "INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,'manager','active',NOW()) RETURNING id",
      [bizId, owner, denied, `g6g-${denied}@x.invalid`]);
    // All three finance read codes denied, before the first request as
    // this user (the effective-permissions cache is 30s).
    for (const code of ['invoices.view', 'payments.view', 'payouts.view']) {
      await pool.query(`INSERT INTO membership_permission_overrides(membership_id, permission_id, effect) VALUES($1, (SELECT id FROM team_permissions WHERE code=$2), 'deny')`, [deniedMembership, code]);
    }
    // The G6-1 test above already owns the 'Cost Court' label in this
    // business, so this property takes its own label.
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Cost History Court', address: '1 Main St', address_city: 'Springfield', address_country: 'US' }).expect(201)).body.id;
    const reqId = await mkReq(pid, 'Cost history leak', 'normal', longDesc);
    await pool.query('UPDATE property_maintenance_requests SET actual_cost=$2, status=$3 WHERE id=$1', [reqId, 123.45, 'completed']);
    // Assigned staff can read the profile but must not see the cost.
    await pool.query(`INSERT INTO property_staff_assignments(business_id, property_id, user_id, role, status, starts_at) VALUES($1,$2,$3,'building_staff','active',NOW())`, [bizId, pid, staff]);

    const asStaff = (await request(app).get(`${B()}/p/${pid}`).set(as(staff)).expect(200)).body;
    const staffRow = asStaff.history.find(r => String(r.id) === String(reqId));
    expect(staffRow).toBeDefined();
    expect(staffRow.actual_cost).toBeNull();
    const asDenied = (await request(app).get(`${B()}/p/${pid}`).set(as(denied)).expect(200)).body;
    const deniedRow = asDenied.history.find(r => String(r.id) === String(reqId));
    expect(deniedRow.actual_cost).toBeNull();
    const asManager = (await request(app).get(`${B()}/p/${pid}`).set(as(manager)).expect(200)).body;
    const managerRow = asManager.history.find(r => String(r.id) === String(reqId));
    expect(Number(managerRow.actual_cost)).toBe(123.45);

    const costsDenied = await request(app).get(`${B()}/costs`).set(as(denied));
    expect(costsDenied.status).toBe(403);
    expect(costsDenied.body.code).toBe('business_finance_read_required');
    await request(app).get(`${B()}/costs`).set(as(manager)).expect(200);
    const spendDenied = await request(app).get(`${B()}/p/${pid}/unit-spend`).set(as(denied));
    expect(spendDenied.status).toBe(403);
    expect(spendDenied.body.code).toBe('business_finance_read_required');
    await request(app).get(`${B()}/p/${pid}/unit-spend`).set(as(manager)).expect(200);
  });

  // G6-R2 (slice A): selectQuote and issueWorkOrder committed spend with
  // no finance check, and issueWorkOrder would issue against a quote the
  // team had already rejected.
  async function mkFinanceDeniedManager() {
    const denied = crypto.randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,phone) VALUES($1,$2,'x','Finance','Denied','customer',TRUE,TRUE,'555-0100')", [denied, `g6g-${denied}@example.invalid`]);
    const { rows: [{ id: membership }] } = await pool.query(
      "INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,'manager','active',NOW()) RETURNING id",
      [bizId, owner, denied, `g6g-${denied}@x.invalid`]);
    for (const code of ['invoices.view', 'payments.view', 'payouts.view']) {
      await pool.query(`INSERT INTO membership_permission_overrides(membership_id, permission_id, effect) VALUES($1, (SELECT id FROM team_permissions WHERE code=$2), 'deny')`, [membership, code]);
    }
    return denied;
  }

  test('G6-R2: selectQuote needs finance read and surfaces needs_approval', async () => {
    const denied = await mkFinanceDeniedManager();
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Quote Court' }).expect(201)).body.id;
    const reqId = await mkReq(pid, 'Quote finance check', 'normal', longDesc);
    const vendorId = await mkVendor('G Pipe Q');
    const q = (await request(app).post(`${B()}/requests/${reqId}/quotes`).set(as(manager)).send({ vendor_id: vendorId, amount_cents: 5000 }).expect(201)).body.id;
    // The property carries the $0 fail-closed default threshold, so a
    // $50 quote is over it.
    const deniedRes = await request(app).post(`${B()}/quotes/${q}/select`).set(as(denied));
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.body.code).toBe('business_finance_read_required');
    const ok = (await request(app).post(`${B()}/quotes/${q}/select`).set(as(manager)).expect(200)).body;
    expect(ok.status).toBe('selected');
    expect(ok.needs_approval).toBe(true);
    expect(ok.threshold_cents).toBe(0);
  });

  test('G6-R2: issueWorkOrder needs finance read and refuses a rejected quote', async () => {
    const denied = await mkFinanceDeniedManager();
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'WO Quote Court' }).expect(201)).body.id;
    const reqId = await mkReq(pid, 'WO rejected quote', 'normal', longDesc);
    const vendorId = await mkVendor('G Pipe W');
    const qa = (await request(app).post(`${B()}/requests/${reqId}/quotes`).set(as(manager)).send({ vendor_id: vendorId, amount_cents: 5000 }).expect(201)).body.id;
    const qb = (await request(app).post(`${B()}/requests/${reqId}/quotes`).set(as(manager)).send({ vendor_id: vendorId, amount_cents: 6000 }).expect(201)).body.id;
    await request(app).post(`${B()}/quotes/${qa}/select`).set(as(manager)).expect(200);
    // Selecting A rejected B.
    const { rows: [b] } = await pool.query('SELECT status FROM property_work_quotes WHERE id=$1', [qb]);
    expect(b.status).toBe('rejected');
    // The denied manager is stopped by the finance gate, before the
    // quote is even looked at.
    const deniedRes = await request(app).post(`${B()}/requests/${reqId}/work-orders`).set(as(denied)).send({ quote_id: qa });
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.body.code).toBe('business_finance_read_required');
    // A manager issuing against the rejected quote is refused outright.
    const rejectedRes = await request(app).post(`${B()}/requests/${reqId}/work-orders`).set(as(manager)).send({ quote_id: qb });
    expect(rejectedRes.status).toBe(409);
    expect(rejectedRes.body.code).toBe('quote_rejected');
  });

  // G6-R44 (slice A): deciding an over-limit invoice was a one-person
  // act — the manager who filed the overrun could approve it themselves.
  test('G6-R44: creator cannot decide an over-limit invoice; a different manager can, and the owner is notified', async () => {
    const { sendNotification } = require('../services/notificationService');
    const manager2 = crypto.randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,phone) VALUES($1,$2,'x','Second','Manager','customer',TRUE,TRUE,'555-0100')", [manager2, `g6g-${manager2}@example.invalid`]);
    await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,'manager','active',NOW())", [bizId, owner, manager2, `g6g-${manager2}@x.invalid`]);
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Invoice Court' }).expect(201)).body.id;
    const reqId = await mkReq(pid, 'Invoice overrun', 'normal', longDesc);
    const vendorId = await mkVendor('G Pipe I');
    const q = (await request(app).post(`${B()}/requests/${reqId}/quotes`).set(as(manager)).send({ vendor_id: vendorId, amount_cents: 5000 }).expect(201)).body.id;
    await request(app).post(`${B()}/quotes/${q}/select`).set(as(manager)).expect(200);
    const wo = (await request(app).post(`${B()}/requests/${reqId}/work-orders`).set(as(owner)).send({ quote_id: q }).expect(201)).body;
    expect(wo.not_to_exceed_cents).toBe(5000);
    const inv = (await request(app).post(`${B()}/invoices`).set(as(manager)).send({ vendor_id: vendorId, work_order_id: wo.id, invoice_number: 'INV-OVER-1', amount_cents: 90000 }).expect(201)).body;
    expect(inv.match_status).toBe('over');
    // The creator is refused, and the list says so per row.
    const selfRes = await request(app).post(`${B()}/invoices/${inv.id}/decision`).set(as(manager)).send({ decision: 'approved' });
    expect(selfRes.status).toBe(403);
    expect(selfRes.body.code).toBe('invoice_over_self_approval');
    const listAsManager = (await request(app).get(`${B()}/invoices`).set(as(manager)).expect(200)).body.invoices;
    const rowAsManager = listAsManager.find(r => String(r.id) === String(inv.id));
    expect(rowAsManager.can_decide).toBe(false);
    expect(rowAsManager.decide_blocked_reason).toBe('invoice_over_self_approval');
    const listAsOwner = (await request(app).get(`${B()}/invoices`).set(as(owner)).expect(200)).body.invoices;
    expect(listAsOwner.find(r => String(r.id) === String(inv.id)).can_decide).toBe(true);
    // A different manager decides; the business owner (no property owner
    // linked) is notified once.
    const before = sendNotification.mock.calls.filter(c => c[0].type === 'property_invoice_decided').length;
    await request(app).post(`${B()}/invoices/${inv.id}/decision`).set(as(manager2)).send({ decision: 'approved' }).expect(200);
    const calls = sendNotification.mock.calls.filter(c => c[0].type === 'property_invoice_decided');
    expect(calls.length).toBe(before + 1);
    expect(calls[calls.length - 1][0].userId).toBe(owner);
    // The owner deciding their own over invoice sends no notification.
    const inv2 = (await request(app).post(`${B()}/invoices`).set(as(manager)).send({ vendor_id: vendorId, work_order_id: wo.id, invoice_number: 'INV-OVER-2', amount_cents: 60000 }).expect(201)).body;
    expect(inv2.match_status).toBe('over');
    await request(app).post(`${B()}/invoices/${inv2.id}/decision`).set(as(owner)).send({ decision: 'approved' }).expect(200);
    expect(sendNotification.mock.calls.filter(c => c[0].type === 'property_invoice_decided').length).toBe(before + 1);
  });

  test('G6-R44: unmatched invoices keep the existing rule', async () => {
    const pid = (await request(app).post(B()).set(as(manager)).send({ label: 'Invoice Direct Court' }).expect(201)).body.id;
    const vendorId = await mkVendor('G Pipe D');
    const inv = (await request(app).post(`${B()}/invoices`).set(as(manager)).send({ vendor_id: vendorId, property_id: pid, invoice_number: 'INV-DIRECT-1', amount_cents: 1000 }).expect(201)).body;
    expect(inv.match_status).toBe('unmatched');
    await request(app).post(`${B()}/invoices/${inv.id}/decision`).set(as(manager)).send({ decision: 'approved' }).expect(200);
  });

  // G6-R46 (slice A): converting a request is a job mutation, so it needs
  // jobs.change_status. An employee who holds the code converts; one with
  // the code denied stops at 403 before any approval logic runs.
  test('G6-R46: convert needs jobs.change_status', async () => {
    const deniedEmp = crypto.randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,phone) VALUES($1,$2,'x','Jobs','Denied','customer',TRUE,TRUE,'555-0100')", [deniedEmp, `g6g-${deniedEmp}@example.invalid`]);
    const { rows: [{ id: deniedMembership }] } = await pool.query(
      "INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,'employee','active',NOW()) RETURNING id",
      [bizId, owner, deniedEmp, `g6g-${deniedEmp}@x.invalid`]);
    await pool.query(`INSERT INTO membership_permission_overrides(membership_id, permission_id, effect) VALUES($1, (SELECT id FROM team_permissions WHERE code='jobs.change_status'), 'deny')`, [deniedMembership]);
    const pid = await mkConvertProperty('Convert Permission Court', 50000);
    const reqId = await mkReq(pid, 'Convert permission check', 'normal', longDesc);
    await pool.query('UPDATE property_maintenance_requests SET estimated_cost=$2 WHERE id=$1', [reqId, 100.00]);
    // F-A2: staff convert only through a live assignment to the property.
    await request(app).post(`${B()}/p/${pid}/assignments`).set(as(manager)).send({ role: 'building_staff', user_id: staff }).expect(201);
    // Under the threshold, so the only gate in the way is the permission.
    const denied = await convertDirect(deniedEmp, reqId);
    expect(denied.err).toMatchObject({ statusCode: 403, code: 'permission_denied' });
    const ok = await convertDirect(staff, reqId);
    expect(ok.err).toBeNull();
    expect(ok.res.statusCode).toBe(201);
    await cleanupJob(ok.res.payload.job.id);
  });
});
