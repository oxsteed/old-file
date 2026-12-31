'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');
jest.unmock('../utils/transaction');

// Real route, authentication and participant/business scope against a
// disposable migrated database; no provider calls or private user data.
const raw = process.env.ACCESS_TEST_DATABASE_URL || process.env.STATEMENT_TEST_DATABASE_URL;
if (raw) {
  const u = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(u.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) ||
      !/^\/(credit_statement_test|pa_g\d+|pa_t\d+)$/.test(u.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.unmock('pg'); jest.unmock('../db');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
jest.setTimeout(60000);

(raw ? describe : describe.skip)('guest conversation report — participant ACL and moderation queue', () => {
  let pool, app, owner, assigned, removed, stranger, superAdmin, operationsAdmin, guest, personal, business, foreignBusiness, inquiry, anotherInquiry;
  const reports = [];
  const sessions = [];
  const businesses = [];
  const token = user => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${token(user)}`);
  async function mkUser(label, role = 'helper') {
    const id = crypto.randomUUID();
    const email = `guest-report-${label}-${id}@example.invalid`;
    await pool.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,totp_enabled,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
      VALUES($1,$2,'x',$3,'Fixture',$4,TRUE,TRUE,TRUE,$5,$6,$7,$8)`,[id,email,label,role,...fixtureContactParams(id,email)]);
    return { id,email,role };
  }
  async function mkBusiness(user) {
    const { rows:[b] } = await pool.query("INSERT INTO businesses(user_id,business_name,is_active) VALUES($1,'Report Fixture',TRUE) RETURNING id",[user.id]);
    businesses.push(b.id);
    return b.id;
  }
  async function mkInquiry(helper, biz) {
    const { rows:[g] } = await pool.query(`INSERT INTO guest_profile_chat_inbound
      (helper_id,business_id,guest_name,guest_email,helper_response_deadline)
      VALUES($1,$2,'Synthetic guest','guest-report@example.invalid',NOW()+interval '1 day') RETURNING id`,[helper.id,biz]);
    sessions.push(g.id);
    return g.id;
  }
  const post = (user, id, body) => auth(request(app).post(`/api/messages/guest-inquiries/${id}/report`), user).send(body);
  const payload = (overrides = {}) => ({ reason:'harassment',description:'Synthetic report details',clientRequestId:crypto.randomUUID(),...overrides });

  beforeAll(async () => {
    pool = require('../db');
    app = express(); app.use(express.json());
    app.use('/api/messages', require('../routes/messages'));
    app.use('/api/admin', require('../routes/admin'));
    app.use(require('../middleware/errorHandler').errorHandler);
    owner = await mkUser('Owner'); assigned = await mkUser('Assigned'); removed = await mkUser('Removed');
    stranger = await mkUser('Stranger'); superAdmin = await mkUser('Admin','super_admin'); operationsAdmin=await mkUser('Operations','admin'); guest = await mkUser('Guest','customer'); personal = await mkUser('Personal');
    await pool.query(`INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at)
      VALUES($1,$2,'["manage_operations"]'::jsonb,NOW()+interval '1 day')`,[superAdmin.id,operationsAdmin.id]);
    business = await mkBusiness(owner); foreignBusiness = await mkBusiness(stranger);
    for (const [member,status] of [[assigned,'active'],[removed,'revoked']]) {
      await pool.query(`INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status,accepted_at)
        VALUES($1,$2,$3,'representative',$4,$5,NOW())`,[business,owner.id,member.id,member.email,status]);
    }
    inquiry = await mkInquiry(assigned,business);
    anotherInquiry = await mkInquiry(stranger,foreignBusiness);
  });
  afterAll(async () => {
    if (!pool) return;
    // Do not delete user fixture rows (legacy immutable user rules); remove
    // only this test's newly created reports, sessions and businesses.
    if (operationsAdmin) await pool.query('DELETE FROM admin_permission_grants WHERE grantee_id=$1',[operationsAdmin.id]);
    if (sessions.length) await pool.query("DELETE FROM content_reports WHERE target_type='guest_inquiry' AND target_id=ANY($1::uuid[])",[sessions]);
    if (sessions.length) await pool.query('DELETE FROM guest_profile_chat_inbound WHERE id=ANY($1::uuid[])',[sessions]);
    if (businesses.length) await pool.query('DELETE FROM businesses WHERE id=ANY($1::bigint[])',[businesses]);
    await pool.end();
  });

  test('foreign company, expired/revoked participant, guest account and unknown IDs cannot submit', async () => {
    expect((await post(stranger,inquiry,payload())).status).toBe(404);
    expect((await post(owner,anotherInquiry,payload())).status).toBe(404);
    expect((await post(removed,inquiry,payload())).status).toBe(404);
    expect((await post(guest,inquiry,payload())).status).toBe(404);
    expect((await post(owner,crypto.randomUUID(),payload())).status).toBe(404);
    const {rows:[count]}=await pool.query("SELECT COUNT(*)::int n FROM content_reports WHERE target_type='guest_inquiry' AND target_id=$1",[inquiry]);
    expect(count.n).toBe(0);
  });

  test('owner explicitly files a guest report and concurrent/repeated submissions return the same queue record', async () => {
    const body = payload({reason:'scam'});
    const calls = await Promise.all([post(owner,inquiry,body),post(owner,inquiry,body)]);
    expect(calls.map(res=>res.status).sort()).toEqual([200,201]);
    expect(calls[0].body.reportId).toBe(calls[1].body.reportId);
    const id = calls[0].body.reportId; reports.push(id);
    expect(calls[0].body).not.toHaveProperty('guest_email');
    expect(calls[0].body).not.toHaveProperty('guest_name');
    expect(calls[0].body).not.toHaveProperty('reportedUserId');
    const pending = await post(owner,inquiry,payload());
    expect(pending.status).toBe(200);
    expect(pending.body.reportId).toBe(id);
    expect(pending.body.alreadyPending).toBe(true);
    expect((await post(owner,inquiry,{...body,description:'changed'})).status).toBe(409);
    const {rows} = await pool.query("SELECT * FROM content_reports WHERE reporter_id=$1 AND target_id=$2 AND target_type='guest_inquiry'",[owner.id,inquiry]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({id,reporter_id:owner.id,reported_user_id:null,content_type:'guest_inquiry',
      content_id:inquiry,target_type:'guest_inquiry',target_id:inquiry,reason:'fraud',description:body.description,status:'pending',client_request_id:body.clientRequestId});
    expect((await post(owner,inquiry,payload({reason:'not-valid'}))).status).toBe(400);
    expect((await post(owner,inquiry,payload({description:'x'.repeat(2001)}))).status).toBe(400);
  });

  test('assigned provider may report; removed membership loses even replay access; personal helper remains scoped', async () => {
    const body=payload();
    const res=await post(assigned,inquiry,body);
    expect(res.status).toBe(201);
    await pool.query("UPDATE business_members SET status='revoked' WHERE business_id=$1 AND member_id=$2",[business,assigned.id]);
    expect((await post(assigned,inquiry,body)).status).toBe(404);
    const individual=await mkInquiry(personal,null);
    const valid=await post(personal,individual,payload());
    expect(valid.status).toBe(201);
    expect((await post(owner,individual,payload())).status).toBe(404);
  });

  test('moderation can access queued reference, not guest transcript, and cannot warn/remove a guest account', async () => {
    const reportId=reports[0];
    expect((await auth(request(app).get(`/api/admin/reports/${reportId}`),owner)).status).toBe(403);
    const detail=await auth(request(app).get(`/api/admin/reports/${reportId}`),superAdmin);
    expect(detail.status).toBe(200);
    expect(detail.body.report).toMatchObject({target_type:'guest_inquiry',target_id:inquiry});
    expect(detail.body.report).not.toHaveProperty('guest_email');
    expect(detail.body.report).not.toHaveProperty('messages');
    const queueOps=await auth(request(app).get(`/api/admin/reports/${reportId}`),operationsAdmin);
    expect(queueOps.status).toBe(200);
    expect(queueOps.body.report).not.toHaveProperty('messages');
    for(const action of ['warn_user','remove_content']) {
      const bad=await auth(request(app).put(`/api/admin/reports/${reportId}`),superAdmin).send({action});
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('unsupported_guest_report_action');
    }
    const review=await auth(request(app).put(`/api/admin/reports/${reportId}`),operationsAdmin).send({action:'escalate'});
    expect(review.status).toBe(200);
    const { rows:[stored] }=await pool.query('SELECT status FROM content_reports WHERE id=$1',[reportId]);
    expect(stored.status).toBe('escalated');
    const close=(reason)=>auth(request(app).put(`/api/admin/reports/${reportId}`),superAdmin).send({action:'dismiss',action_taken:reason});
    expect((await auth(request(app).get(`/api/admin/super/guest-inquiries/${inquiry}`),operationsAdmin)
      .set('x-break-glass-reason','Investigating synthetic guest report')).status).toBe(403);
    expect((await auth(request(app).put(`/api/admin/reports/${reportId}`),operationsAdmin)
      .send({action:'dismiss',action_taken:'Reviewed synthetic guest report'})).status).toBe(403);
    expect((await close('short')).status).toBe(400);
    expect((await close('Reviewed evidence and resolved safety concerns')).status).toBe(409);
    const unaudited=await auth(request(app).get(`/api/admin/super/guest-inquiries/${inquiry}`),superAdmin);
    expect(unaudited.status).toBe(400);
    const access=await auth(request(app).get(`/api/admin/super/guest-inquiries/${inquiry}`),superAdmin)
      .set('x-break-glass-reason','Investigate this escalated synthetic guest report');
    expect(access.status).toBe(200);
    expect((await close('Reviewed evidence and resolved safety concerns')).status).toBe(200);
    const {rows:[closed]}=await pool.query('SELECT status,reviewed_by,action_taken FROM content_reports WHERE id=$1',[reportId]);
    expect(closed).toMatchObject({status:'dismissed',reviewed_by:superAdmin.id,action_taken:'Reviewed evidence and resolved safety concerns'});
    const {rows:[audit]}=await pool.query('SELECT COUNT(*)::int n FROM admin_conversation_access_log WHERE admin_id=$1 AND guest_session_id=$2',[superAdmin.id,inquiry]);
    expect(audit.n).toBeGreaterThanOrEqual(1);
    const another=await post(owner,inquiry,payload({reason:'spam',description:'Subsequent synthetic incident'}));
    expect(another.status).toBe(201);
    expect(another.body.reportId).not.toBe(reportId);
  });
});
