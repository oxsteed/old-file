'use strict';
// Groups 5-6 items 226-228: approval thresholds, work authorization, cancellation settings.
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
jest.unmock('pg'); jest.unmock('../db'); jest.unmock('../utils/transaction');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const pool = require('../db');
const describeDb = raw ? describe : describe.skip;
const owner = crypto.randomUUID(), manager = crypto.randomUUID(), employee = crypto.randomUUID();
let app, bizId, serviceId;
const as = (u) => ({ 'x-user': u });

describeDb('Groups 5-6: business policies', () => {
  beforeAll(async () => {
    for (const id of [owner, manager, employee]) await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,$2,'x','Pol','User','customer',TRUE,TRUE)", [id, `g56p-${id}@example.invalid`]);
    ({ rows: [{ id: bizId }] } = await pool.query("INSERT INTO businesses(user_id,business_name,business_kind,is_active,currency_code) VALUES($1,'Policy Co','service',TRUE,'USD') RETURNING id", [owner]));
    for (const [id, role] of [[manager, 'manager'], [employee, 'employee']]) await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status) VALUES($1,$2,$3,$4,$5,'active')", [bizId, owner, id, `g56p-${id}@x.invalid`, role]);
    ({ rows: [{ id: serviceId }] } = await pool.query("INSERT INTO business_services(business_id,name,base_price_cents,duration_minutes,is_active) VALUES($1,'Install',20000,60,TRUE) RETURNING id", [bizId]));
    const { router } = require('../routes/businessOwnerConsole');
    app = express(); app.use(express.json());
    app.use('/api/businesses', router);
    app.use('/api/businesses', require('../routes/businessFinance'));
    app.use((err, req, res, next) => res.status(err.statusCode || err.status || 500).json({ code: err.code })); // eslint-disable-line no-unused-vars
  });
  afterAll(async () => {
    // business_audit_log is append-only (BOR-B2 decisions land there), so
    // tombstone instead of deleting, like group56Continuity.
    await pool.query('UPDATE businesses SET deleted_at=NOW(), is_active=FALSE WHERE id=$1', [bizId]);
    await pool.end();
  });

  async function token(kind,id){
    const r=await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(owner)).expect(200);
    return r.body.pending.find(x=>x.kind===kind&&String(x.id)===String(id)).reviewToken;
  }

  test('owner-only, versioned policy edits with history; managers can read', async () => {
    const base = { quote_approval_cents: 50000, expense_approval_cents: 10000, refund_approval_cents: 5000, work_start_requires: 'confirmed_booking', work_start_min_role: 'employee', default_cancellation_fee_percent: 25, no_show_fee_percent: 50, cancellation_notice_hours: 48, allow_customer_reschedule: true };
    expect((await request(app).put(`/api/businesses/${bizId}/owner/policies`).set(as(manager)).send({ ...base, expectedVersion: 0 })).status).toBe(403);
    expect((await request(app).put(`/api/businesses/${bizId}/owner/policies`).set(as(owner)).send({ ...base, default_cancellation_fee_percent: 150, expectedVersion: 0 })).status).toBe(400);
    const saved = await request(app).put(`/api/businesses/${bizId}/owner/policies`).set(as(owner)).send({ ...base, expectedVersion: 0 });
    expect(saved.body.version).toBe(1);
    expect((await request(app).put(`/api/businesses/${bizId}/owner/policies`).set(as(owner)).send({ ...base, expectedVersion: 0 })).status).toBe(409);
    const read = await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(manager));
    expect(read.body.cancellation).toMatchObject({ notice_hours: 48, fee_percent: 25, no_show_fee_percent: 50 });
    expect(read.body.history[0].version).toBe(1);
    expect((await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(employee))).status).toBe(403);
  });

  test('226: quote above threshold needs approval of the exact total; expenses above threshold wait for an approver who is not the requester', async () => {
    const { rows: [q] } = await pool.query("INSERT INTO business_quotes(business_id,client_name,title,line_items,subtotal_cents,total_cents,status,created_by,currency_code) VALUES($1,'Client','Big job','[]',60000,60000,'draft',$2,public.business_quote_currency_snapshot($1::integer,NULL)) RETURNING id", [bizId, manager]);
    const policy = require('../services/businessOwner/policyService');
    await expect(policy.assertQuoteSendAllowed(pool, bizId, q.id, 'representative', new Set(['quotes.create']))).rejects.toMatchObject({ code: 'quote_approval_required' });
    await expect(policy.assertQuoteSendAllowed(pool, bizId, q.id, 'owner', new Set())).resolves.toBeUndefined();
    expect((await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(owner))).body.pending.map(p => p.kind)).toEqual(['quote']);
    const stale=await token('quote',q.id);
    await pool.query("UPDATE business_quotes SET title='Changed same amount' WHERE id=$1",[q.id]);
    await request(app).post(`/api/businesses/${bizId}/owner/quotes/${q.id}/approve`).set(as(owner)).send({reviewToken:stale}).expect(409);
    await request(app).post(`/api/businesses/${bizId}/owner/quotes/${q.id}/approve`).set(as(owner)).send({reviewToken:await token('quote',q.id)}).expect(200);
    await expect(policy.assertQuoteSendAllowed(pool, bizId, q.id, 'representative', new Set())).resolves.toBeUndefined();
    await pool.query('UPDATE business_quotes SET total_cents=70000 WHERE id=$1', [q.id]);
    await expect(policy.assertQuoteSendAllowed(pool, bizId, q.id, 'representative', new Set())).rejects.toMatchObject({ code: 'quote_approval_required' });
    expect(await policy.expenseStatusFor(bizId, 'manager', new Set(['invoices.create']), 20000)).toBe('pending');
    expect(await policy.expenseStatusFor(bizId, 'manager', new Set(['invoices.create']), 9000)).toBe('approved');
    expect(await policy.expenseStatusFor(bizId, 'owner', new Set(), 20000)).toBe('approved');
    const { rows: [e] } = await pool.query("INSERT INTO business_expenses(business_id,category,description,amount_cents,expense_date,created_by,approval_status) VALUES($1,'materials','Tile',20000,CURRENT_DATE,$2,'pending') RETURNING id", [bizId, owner]);
    expect((await request(app).post(`/api/businesses/${bizId}/owner/expenses/${e.id}/decision`).set(as(owner)).send({ decision: 'approved' })).status).toBe(409);
    await pool.query('UPDATE business_expenses SET created_by=$2 WHERE id=$1', [e.id, manager]);
    expect((await request(app).post(`/api/businesses/${bizId}/owner/expenses/${e.id}/decision`).set(as(manager)).send({ decision: 'approved' })).status).toBe(403);
    expect((await request(app).post(`/api/businesses/${bizId}/owner/expenses/${e.id}/decision`).set(as(owner)).send({ decision: 'approved',reviewToken:await token('expense',e.id) })).body.approval_status).toBe('approved');
    await expect(policy.assertRefundRequestAllowed(bizId, 'manager', 6000, false)).rejects.toMatchObject({ code: 'refund_owner_approval_required' });
    await expect(policy.assertRefundRequestAllowed(bizId, 'manager', 4000, false)).resolves.toBeUndefined();
    await expect(policy.assertRefundRequestAllowed(bizId, 'manager', null, true)).rejects.toMatchObject({ code: 'refund_owner_approval_required' });
  });

  // BOR-B2 (D-2033): the approval inbox can decline a quote with a reason,
  // compare line items before deciding, cannot self-approve, and every
  // decision is audit-logged and readable back.
  test('BOR-B2: decline with reason, no self-approval, decision history read-back', async () => {
    const items = JSON.stringify([{ description: 'Tile work', quantity: 2, unit_price_cents: 30000 }]);
    const mkQuote = async (creator, title) => (await pool.query(
      "INSERT INTO business_quotes(business_id,client_name,title,line_items,subtotal_cents,tax_rate,total_cents,status,created_by,currency_code) VALUES($1,'Client Co',$2,$3,60000,0,60000,'draft',$4,public.business_quote_currency_snapshot($1::integer,NULL)) RETURNING id",
      [bizId, title, items, creator])).rows[0].id;
    const ownQuote = await mkQuote(owner, 'Owner quote');
    const selfApprove = await request(app).post(`/api/businesses/${bizId}/owner/quotes/${ownQuote}/approve`).set(as(owner)).send({});
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.code).toBe('self_approval_forbidden');
    const mgrQuote = await mkQuote(manager, 'Manager quote');
    const read = await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(owner));
    const pending = read.body.pending.find((x) => x.kind === 'quote' && String(x.id) === String(mgrQuote));
    expect(pending.detail.client_name).toBe('Client Co');
    expect(pending.detail.line_items[0].description).toBe('Tile work');
    expect(Number(pending.detail.subtotal_cents)).toBe(60000);
    // Decline requires a reason, then records it and leaves the inbox.
    expect((await request(app).post(`/api/businesses/${bizId}/owner/quotes/${mgrQuote}/decline`).set(as(owner)).send({})).status).toBe(400);
    const declined = await request(app).post(`/api/businesses/${bizId}/owner/quotes/${mgrQuote}/decline`).set(as(owner)).send({ reason: 'Margin too thin',reviewToken:pending.reviewToken });
    expect(declined.status).toBe(200);
    expect(declined.body.status).toBe('declined');
    expect(declined.body.decline_reason).toBe('Margin too thin');
    // Approving another quote with a note, and an expense with a note.
    const mgrQuote2 = await mkQuote(manager, 'Manager quote two');
    expect((await request(app).post(`/api/businesses/${bizId}/owner/quotes/${mgrQuote2}/approve`).set(as(owner)).send({ note: 'Checked against rate card',reviewToken:await token('quote',mgrQuote2) })).status).toBe(200);
    const { rows: [e] } = await pool.query("INSERT INTO business_expenses(business_id,category,description,amount_cents,expense_date,created_by,approval_status) VALUES($1,'materials','Grout',20000,CURRENT_DATE,$2,'pending') RETURNING id", [bizId, manager]);
    expect((await request(app).post(`/api/businesses/${bizId}/owner/expenses/${e.id}/decision`).set(as(owner)).send({ decision: 'rejected', note: 'Use stock on hand',reviewToken:await token('expense',e.id) })).body.approval_note).toBe('Use stock on hand');
    // History read-back: dedicated endpoint and the policies payload agree.
    const hist = await request(app).get(`/api/businesses/${bizId}/owner/approval-decisions`).set(as(owner));
    expect(hist.status).toBe(200);
    const byTarget = Object.fromEntries(hist.body.decisions.map((d) => [`${d.kind}:${d.target_id}`, d]));
    expect(byTarget[`quote:${mgrQuote}`]).toMatchObject({ decision: 'declined', reason: 'Margin too thin' });
    expect(byTarget[`quote:${mgrQuote2}`]).toMatchObject({ decision: 'approved', reason: 'Checked against rate card' });
    expect(byTarget[`expense:${e.id}`]).toMatchObject({ decision: 'rejected', reason: 'Use stock on hand' });
    expect(byTarget[`quote:${mgrQuote}`].actor_name).toContain('Pol');
    const read2 = await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(owner));
    expect(read2.body.decisions.length).toBeGreaterThanOrEqual(3);
    expect(read2.body.pending.some((x) => String(x.id) === String(mgrQuote))).toBe(false);
    const { rows: auditRows } = await pool.query(
      "SELECT action FROM business_audit_log WHERE business_id=$1 AND action LIKE 'business.approval.%' ORDER BY id", [bizId]);
    expect(auditRows.map((r) => r.action)).toEqual(expect.arrayContaining([
      'business.approval.quote_declined', 'business.approval.quote_approved', 'business.approval.expense_rejected']));
  });

  test('227 + 228: work start needs a confirmed booking; business default fees apply', async () => {
    const policy = require('../services/businessOwner/policyService');
    await expect(policy.assertWorkStart(pool, bizId, { id: crypto.randomUUID(), status: 'pending' }, 'employee')).rejects.toMatchObject({ code: 'work_authorization_required' });
    await expect(policy.assertWorkStart(pool, bizId, { id: crypto.randomUUID(), status: 'confirmed' }, 'employee')).resolves.toBeUndefined();
    const cur = (await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(owner))).body.policy;
    await request(app).put(`/api/businesses/${bizId}/owner/policies`).set(as(owner)).send({ ...cur, work_start_requires: 'accepted_quote', work_start_min_role: 'manager', cancellation_notice_hours: 48, expectedVersion: cur.version }).expect(200);
    await expect(policy.assertWorkStart(pool, bizId, { id: crypto.randomUUID(), status: 'confirmed' }, 'employee')).rejects.toMatchObject({ code: 'work_start_role_required' });
    await expect(policy.assertWorkStart(pool, bizId, { id: crypto.randomUUID(), status: 'confirmed' }, 'manager')).rejects.toMatchObject({ code: 'work_authorization_required' });
    const { rows: [fee] } = await pool.query(`SELECT COALESCE(NULLIF(s.cancellation_fee_percent,0), p.default_cancellation_fee_percent, 0) AS f FROM business_services s
      LEFT JOIN business_operating_policies p ON p.business_id=s.business_id WHERE s.id=$1`, [serviceId]);
    expect(Number(fee.f)).toBe(25);
    expect(await policy.defaultFees(pool, bizId)).toEqual({ fee: 25, noShow: 50 });
  });
  test('business chat policy: pending quick share and revision cannot publish; actual independent approval and current publication proof work',async()=>{
    const ctl=require('../controllers/chatQuotesController');
    const {rows:[thread]}=await pool.query(`INSERT INTO conversations(customer_id,helper_id,business_id)
      VALUES($1,$2,$3) RETURNING id`,[employee,manager,bizId]);
    const invoke=async(fn,user,body,params={})=>{
      const res={statusCode:200,body:null,status(c){this.statusCode=c;return this},json(b){this.body=b;return this}};
      let failure;await fn({user:{id:user},body,params,query:{},headers:{},ip:'127.0.0.1',get:()=>null},res,e=>{failure=e});
      if(failure)throw failure;return res;
    };
    const payload={kind:'business',businessId:bizId,conversationId:thread.id,
      line_items:[{description:'Policy fixture',quantity:1,unit_price_cents:1000}],title:'Policy quick fixture'};
    const unavailable=await invoke(ctl.shareQuote,manager,{...payload,clientRequestId:crypto.randomUUID()});
    expect(unavailable.statusCode).toBe(409);expect(unavailable.body.code).toBe('quote_approval_required');
    expect((await pool.query('SELECT COUNT(*)::int n FROM messages WHERE conversation_id=$1',[thread.id])).rows[0].n).toBe(0);
    const draft=await request(app).post(`/api/businesses/${bizId}/quotes`).set(as(manager)).send({
      client_name:'Synthetic client',title:payload.title,line_items:payload.line_items});
    expect(draft.status).toBe(201);const quoteId=draft.body.id;
    const pending=(await request(app).get(`/api/businesses/${bizId}/owner/policies`).set(as(owner))).body.pending;
    expect(pending.some(q=>String(q.id)===String(quoteId))).toBe(true);
    const pick={kind:'business',businessId:bizId,conversationId:thread.id,quoteId:String(quoteId)};
    expect((await invoke(ctl.shareQuote,manager,{...pick,clientRequestId:crypto.randomUUID()})).statusCode).toBe(409);
    await request(app).post(`/api/businesses/${bizId}/owner/quotes/${quoteId}/approve`).set(as(owner)).send({reviewToken:await token('quote',quoteId)}).expect(200);
    const shared=await invoke(ctl.shareQuote,manager,{...pick,clientRequestId:crypto.randomUUID()});
    expect(shared.statusCode).toBe(201);
    const revision=await invoke(ctl.reviseQuote,manager,{line_items:[{description:'New terms',quantity:1,unit_price_cents:2000}]},{kind:'business',id:quoteId});
    expect(revision.statusCode).toBe(409);
    expect((await pool.query('SELECT superseded_at,status FROM business_quotes WHERE id=$1',[quoteId])).rows[0]).toMatchObject({superseded_at:null,status:'sent'});
    // Policy change cannot reuse old publication proof. Actual owner
    // re-publication creates a new audit event without changing history.
    await pool.query('UPDATE business_operating_policies SET version=version+1 WHERE business_id=$1',[bizId]);
    const denied=await invoke(ctl.respondQuote,employee,{action:'accept',clientRequestId:crypto.randomUUID()},{kind:'business',id:quoteId});
    expect(denied.statusCode).toBe(409);
    const republished=await invoke(ctl.shareQuote,owner,{...pick,clientRequestId:crypto.randomUUID()});
    expect(republished.statusCode).toBe(201);
    const accepted=await invoke(ctl.respondQuote,employee,{action:'accept',clientRequestId:crypto.randomUUID()},{kind:'business',id:quoteId});
    expect(accepted.statusCode).toBe(200);
    const {rows}=await pool.query("SELECT actor_user_id,after_state FROM business_audit_log WHERE business_id=$1 AND action='business.quote.published' AND target_id=$2 ORDER BY id",[bizId,String(quoteId)]);
    expect(rows.map(r=>[r.actor_user_id,r.after_state.authorization])).toEqual([[manager,'independent_approval'],[owner,'owner']]);
  });

});
