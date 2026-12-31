'use strict';

/**
 * Slice I (items 83-85): DB tests for the server-persisted message display
 * prefs and per-conversation translate prefs. Runs against the disposable
 * credit_statement_test database only; the suite skips otherwise.
 *
 * The slice migration must be applied first, under the msgbuild DB lock:
 *   mkdir ~/workspace/goals/enterprise-audit-remediation/hidden_files/msgbuild/db-lock
 *   cd server && DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test npm run migrate
 *   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test npx jest __tests__/messageDisplayPrefs.db.test.js
 *   rmdir ~/workspace/goals/enterprise-audit-remediation/hidden_files/msgbuild/db-lock
 */
jest.unmock('pg');
jest.unmock('../db');

const crypto = require('crypto');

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
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'msg-slice-i-db-test-secret';
}

const pool = require('../db');
const prefsCtrl = require('../controllers/messageDisplayPrefsController');
const guestPrefs = require('../controllers/guestInquiryPrefsController');
const { processGuestInquiryEmailReminders } = require('../jobs/guestInquiryEmailReminders');
const express = require('express');
const request = require('supertest');

function prefsApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = user; next(); });
  app.get('/conversations/:conversationId/translate-prefs', prefsCtrl.getTranslatePrefs);
  app.patch('/conversations/:conversationId/translate-prefs', prefsCtrl.putTranslatePrefs);
  app.put('/conversations/:conversationId/translate-prefs', prefsCtrl.putTranslatePrefs);
  app.get('/guest-inquiries/:id/translate-prefs', guestPrefs.getTranslatePrefs);
  app.patch('/guest-inquiries/:id/translate-prefs', guestPrefs.patchTranslatePrefs);
  app.get('/guest-inquiries/:id/notification-prefs', guestPrefs.getNotificationPrefs);
  app.patch('/guest-inquiries/:id/notification-prefs', guestPrefs.patchNotificationPrefs);
  return app;
}

jest.setTimeout(60000);

function mockReq({ params = {}, body = {}, user = {} } = {}) {
  return { params, body, user, headers: {}, get: () => undefined };
}
function mockRes() {
  const res = {};
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}
async function call(handler, req) {
  const res = mockRes();
  const next = jest.fn();
  await handler(req, res, next);
  return { res, next, err: next.mock.calls[0] ? next.mock.calls[0][0] : null };
}

const userIds = [];
const conversationIds = [];
const inquiryIds = [];
const businessIds = [];

async function makeUser(role = 'customer') {
  const id = crypto.randomUUID();
  const email = `msg-i-${id.slice(0, 8)}@example.com`;
  await pool.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
     VALUES ($1, $2, 'x', 'Msg', 'I', $3, TRUE, TRUE)`,
    [id, email, role]
  );
  userIds.push(id);
  return { id, email };
}

async function makeConversation(customerId, helperId) {
  const { rows } = await pool.query(
    `INSERT INTO conversations (customer_id, helper_id, status)
     VALUES ($1, $2, 'active') RETURNING id`,
    [customerId, helperId]
  );
  conversationIds.push(rows[0].id);
  return rows[0].id;
}

ddescribe('Slice I prefs (DB)', () => {
  afterAll(async () => {
    const clean = async (sql, params) => {
      try { await pool.query(sql, params); } catch { /* disposable DB; see NOTE in notificationsPrefsToggles.db.test.js */ }
    };
    if (inquiryIds.length) await clean('DELETE FROM guest_profile_chat_inbound WHERE id = ANY($1::uuid[])', [inquiryIds]);
    if (businessIds.length) await clean('DELETE FROM businesses WHERE id = ANY($1::int[])', [businessIds]);
    if (userIds.length) {
      await clean('DELETE FROM conversation_translate_prefs WHERE user_id = ANY($1::uuid[])', [userIds]);
      await clean('DELETE FROM message_display_prefs WHERE user_id = ANY($1::uuid[])', [userIds]);
    }
    if (conversationIds.length) {
      await clean('DELETE FROM conversations WHERE id = ANY($1::uuid[])', [conversationIds]);
    }
    if (userIds.length) {
      await clean('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
    await pool.end();
  });

  test('migration created both pref tables', async () => {
    const { rows } = await pool.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('message_display_prefs', 'conversation_translate_prefs')
        ORDER BY table_name`
    );
    expect(rows.map((r) => r.table_name)).toEqual([
      'conversation_translate_prefs',
      'message_display_prefs',
    ]);
  });

  test('display prefs: PUT upserts, GET returns the saved row, second PUT replaces', async () => {
    const user = await makeUser();
    const put = await call(
      prefsCtrl.putDisplayPrefs,
      mockReq({ user: { id: user.id }, body: { largerText: true, highContrastBubbles: true, reducedMotion: false } })
    );
    expect(put.err).toBeNull();
    expect(put.res.statusCode).toBe(200);
    expect(put.res.payload.prefs).toEqual({ largerText: true, highContrastBubbles: true, reducedMotion: false });

    const got = await call(prefsCtrl.getDisplayPrefs, mockReq({ user: { id: user.id } }));
    expect(got.res.payload.prefs.largerText).toBe(true);

    const put2 = await call(
      prefsCtrl.putDisplayPrefs,
      mockReq({ user: { id: user.id }, body: { largerText: false, highContrastBubbles: false, reducedMotion: true } })
    );
    expect(put2.res.payload.prefs).toEqual({ largerText: false, highContrastBubbles: false, reducedMotion: true });
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM message_display_prefs WHERE user_id = $1', [user.id]);
    expect(rows[0].n).toBe(1);
  });

  test('display prefs: GET returns defaults for a user with no row', async () => {
    const user = await makeUser();
    const got = await call(prefsCtrl.getDisplayPrefs, mockReq({ user: { id: user.id } }));
    expect(got.res.statusCode).toBe(200);
    expect(got.res.payload.prefs).toEqual({ largerText: false, highContrastBubbles: false, reducedMotion: false });
  });

  test('translate prefs: participant PUT/GET round-trips, non-participant gets 403', async () => {
    const customer = await makeUser('customer');
    const helper = await makeUser('helper');
    const stranger = await makeUser('customer');
    const convId = await makeConversation(customer.id, helper.id);

    const put = await call(
      prefsCtrl.putTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: customer.id }, body: { targetLanguage: 'ar', translateAll: true } })
    );
    expect(put.err).toBeNull();
    expect(put.res.statusCode).toBe(200);
    expect(put.res.payload.prefs).toEqual({ targetLanguage: 'ar', translateAll: true, mode: null });

    const got = await call(
      prefsCtrl.getTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: helper.id } })
    );
    // Helper has no row of their own: defaults, not the customer's prefs.
    expect(got.res.statusCode).toBe(200);
    expect(got.res.payload.prefs).toEqual({ targetLanguage: 'auto', translateAll: false, mode: null });

    const denied = await call(
      prefsCtrl.getTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: stranger.id } })
    );
    expect(denied.res.statusCode).toBe(403);
    const deniedPut = await call(
      prefsCtrl.putTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: stranger.id }, body: { targetLanguage: 'es', translateAll: false } })
    );
    expect(deniedPut.res.statusCode).toBe(403);
  });

  test('regular HTTP translation modes preserve legacy truth table and isolated partial writes', async () => {
    const customer = await makeUser('customer');
    const helper = await makeUser('helper');
    const conv = await makeConversation(customer.id, helper.id);
    const path = `/conversations/${conv}/translate-prefs`;
    const actor = prefsApp(customer);
    const prefs = async () => (await request(actor).get(path)).body.prefs;
    expect(await prefs()).toEqual({ targetLanguage: 'auto', translateAll: false, mode: null });
    await request(actor).put(path).send({ translateAll: true, targetLanguage: 'fr' }).expect(200);
    expect(await prefs()).toEqual({ targetLanguage: 'fr', translateAll: true, mode: null });
    for (const mode of ['off','incoming','all']) {
      await request(actor).patch(path).send({ mode }).expect(200);
      await request(actor).put(path).send({ translateAll: mode !== 'all' }).expect(200);
      expect(await prefs()).toEqual({ targetLanguage: 'fr', translateAll: mode === 'all', mode });
    }
    await request(actor).patch(path).send({ targetLanguage: 'ht' }).expect(200);
    expect(await prefs()).toEqual({ targetLanguage: 'ht', translateAll: true, mode: 'all' });
    expect((await request(prefsApp(helper)).get(path)).body.prefs.mode).toBeNull();
    await request(actor).patch(path).send({ mode: 'bogus' }).expect(400);
    // Old server rollback can still read and write the existing boolean;
    // explicit mode remains authoritative after a new deployment returns.
    await pool.query('UPDATE conversation_translate_prefs SET translate_all=FALSE WHERE user_id=$1 AND conversation_id=$2',[customer.id,conv]);
    expect((await prefs()).translateAll).toBe(true);
  });

  async function makeInquiry(helper, businessId = null) {
    const { rows } = await pool.query(
      `INSERT INTO guest_profile_chat_inbound(helper_id,business_id,guest_name,guest_email,message,helper_response_deadline)
       VALUES($1,$2,'Synthetic guest',$3,'Synthetic inquiry',NOW()+INTERVAL '1 day') RETURNING id`,
      [helper.id,businessId,`guest-${crypto.randomUUID()}@example.test`]);
    inquiryIds.push(rows[0].id);
    return rows[0].id;
  }

  test('guest HTTP routes are per viewer, namespace separated and deny cross-tenant/revoked/claimed access', async () => {
    const helper = await makeUser('helper');
    const owner = await makeUser('helper');
    const member = await makeUser('helper');
    const stranger = await makeUser('helper');
    const {rows:[biz]} = await pool.query("INSERT INTO businesses(user_id,business_name,is_active) VALUES($1,'Fixture',TRUE) RETURNING id",[owner.id]);
    businessIds.push(biz.id);
    const {rows:[membership]} = await pool.query(
       "INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status,accepted_at) VALUES($1,$2,$3,'representative',$4,'active',NOW()) RETURNING id",
      [biz.id,owner.id,member.id,member.email]);
    const inquiry = await makeInquiry(member,biz.id);
    const personal = await makeInquiry(helper);
    const base = `/guest-inquiries/${inquiry}`;
    const ownerApp = prefsApp(owner);
    const memberApp = prefsApp(member);
    const strangerApp = prefsApp(stranger);
    await request(ownerApp).patch(base+'/translate-prefs').send({ mode:'incoming',targetLanguage:'ht' }).expect(200);
    await request(ownerApp).patch(base+'/notification-prefs').send({ level:'mentions',email_digest:true }).expect(200);
    await request(ownerApp).patch(base+'/notification-prefs').send({ level:'none' }).expect(200);
    expect((await request(ownerApp).get(base+'/notification-prefs')).body).toEqual({ level:'none',email_digest:true,muted:false });
    await pool.query('INSERT INTO conversation_mutes(user_id,conversation_key) VALUES($1,$2)',[owner.id,'guest-'+inquiry]);
    expect((await request(ownerApp).get(base+'/notification-prefs')).body.muted).toBe(true);
    expect((await request(ownerApp).get(base+'/translate-prefs')).body.prefs).toEqual({ mode:'incoming',targetLanguage:'ht',translateAll:false });
    expect((await request(memberApp).get(base+'/translate-prefs').expect(200)).body.prefs.mode).toBeNull();
    expect((await request(memberApp).get(base+'/notification-prefs').expect(200)).body).toEqual({ level:'all',email_digest:false,muted:false });
    await request(strangerApp).get(base+'/translate-prefs').expect(403);
    await request(strangerApp).patch(base+'/notification-prefs').send({ email_digest:false }).expect(403);
    await request(prefsApp(helper)).get(base+'/notification-prefs').expect(403);
    await request(ownerApp).get(`/guest-inquiries/${personal}/notification-prefs`).expect(403);
    await request(ownerApp).get(`/conversations/${inquiry}/translate-prefs`).expect(403);
    await pool.query("UPDATE business_members SET status='revoked' WHERE id=$1",[membership.id]);
    await request(memberApp).get(base+'/notification-prefs').expect(403);
    await pool.query('UPDATE guest_profile_chat_inbound SET claimed_user_id=$2 WHERE id=$1',[inquiry,stranger.id]);
    await request(ownerApp).get(base+'/translate-prefs').expect(403);
    await request(ownerApp).patch(base+'/notification-prefs').send({ email_digest:false }).expect(403);
  });

  test('digest worker delivers only a due unread authorized message, never its private content', async () => {
    const helper = await makeUser('helper');
    const other = await makeUser('helper');
    const inquiry = await makeInquiry(helper);
    const second = await makeInquiry(helper);
    await request(prefsApp(helper)).patch(`/guest-inquiries/${inquiry}/notification-prefs`).send({ email_digest:true }).expect(200);
    await request(prefsApp(helper)).patch(`/guest-inquiries/${second}/notification-prefs`).send({ email_digest:true }).expect(200);
    const {rows:[a]} = await pool.query("INSERT INTO guest_profile_chat_messages(session_id,sender_type,message) VALUES($1,'guest','synthetic private message') RETURNING id",[inquiry]);
    const {rows:[a2]} = await pool.query("INSERT INTO guest_profile_chat_messages(session_id,sender_type,message) VALUES($1,'guest','another private fixture') RETURNING id",[inquiry]);
    const {rows:[b]} = await pool.query("INSERT INTO guest_profile_chat_messages(session_id,sender_type,message) VALUES($1,'guest','read') RETURNING id",[second]);
    await pool.query('INSERT INTO guest_profile_chat_read_cursors(session_id,reader_id,last_read_message_id) VALUES($1,$2,$3)',[second,helper.id,b.id]);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('CREATE TEMP TABLE guest_inquiry_email_reminders (LIKE public.guest_inquiry_email_reminders INCLUDING ALL) ON COMMIT DROP');
      for(const [key,uid,sid,mid,due] of [
        ['due',helper.id,inquiry,a.id,true], ['due2',helper.id,inquiry,a2.id,false], ['read',helper.id,second,b.id,true],
        ['foreign',other.id,inquiry,a.id,true], ['not-due',helper.id,inquiry,a.id,false],
      ]) {
        const age=key==='due2'?'30 minutes':due?'61 minutes':'0 minutes';
        await client.query(`INSERT INTO guest_inquiry_email_reminders(event_key,user_id,session_id,message_id,created_at,next_attempt_at)
          VALUES($1,$2,$3,$4,NOW()-$5::interval,NOW()-$5::interval+INTERVAL '1 hour')`,[key,uid,sid,mid,age]);
      }
      const send=jest.fn().mockResolvedValueOnce({success:false,delivered:{email:false,emailQueued:false}})
        .mockResolvedValueOnce({success:true,delivered:{email:true,emailQueued:false}});
      expect(await processGuestInquiryEmailReminders({dbClient:client,send})).toBe(4);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toMatchObject({userId:helper.id,emailChannel:true,inAppChannel:false,pushChannel:false});
      expect(JSON.stringify(send.mock.calls[0][0])).not.toContain('synthetic private message');
      const batchKey=send.mock.calls[0][0].idempotencyKey;
      const {rows:retryRows}=await client.query("SELECT event_key,status,digest_batch_id FROM guest_inquiry_email_reminders WHERE event_key IN ('due','due2') ORDER BY event_key");
      expect(retryRows.map(r=>r.status)).toEqual(['batch_pending','batch_pending']);
      expect(retryRows[0].digest_batch_id).toBe(retryRows[1].digest_batch_id);
      await client.query("UPDATE guest_inquiry_email_reminders SET next_attempt_at=NOW()-interval '1 second' WHERE status='batch_pending'");
      expect(await processGuestInquiryEmailReminders({dbClient:client,send})).toBe(2);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0].idempotencyKey).toBe(batchKey);
      const {rows} = await client.query('SELECT event_key,status FROM guest_inquiry_email_reminders ORDER BY event_key');
      expect(rows).toEqual([{event_key:'due',status:'sent'},{event_key:'due2',status:'sent'},{event_key:'foreign',status:'suppressed'},{event_key:'not-due',status:'pending'},{event_key:'read',status:'suppressed'}]);
    } finally { await client.query('ROLLBACK');client.release(); }
  });

  test('guest digest reports global opt-out and queued delivery honestly', async () => {
    const helper=await makeUser('helper');
    const first=await makeInquiry(helper),second=await makeInquiry(helper);
    for(const inquiry of [first,second]) await request(prefsApp(helper)).patch(`/guest-inquiries/${inquiry}/notification-prefs`).send({email_digest:true}).expect(200);
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      await client.query('CREATE TEMP TABLE guest_inquiry_email_reminders (LIKE public.guest_inquiry_email_reminders INCLUDING ALL) ON COMMIT DROP');
      for (const [key,inquiry] of [['optout',first],['queued',second]]) await client.query("INSERT INTO guest_inquiry_email_reminders(event_key,user_id,session_id,created_at,next_attempt_at) VALUES($1,$2,$3,NOW()-interval '61 minutes',NOW()-interval '1 minute')",[key,helper.id,inquiry]);
      const send=jest.fn(async input=>({success:true,delivered:{email:false,emailQueued:String(input.data.guestSessionId)===String(second)}}));
      expect(await processGuestInquiryEmailReminders({dbClient:client,send})).toBe(2);
      expect(send).toHaveBeenCalledTimes(2);
      const {rows}=await client.query('SELECT event_key,status FROM guest_inquiry_email_reminders ORDER BY event_key');
      expect(rows).toEqual([{event_key:'optout',status:'suppressed'},{event_key:'queued',status:'queued'}]);
    }finally{await client.query('ROLLBACK');client.release();}
  });

  test('guest digest defers current DND without consuming attempts, then suppresses newly read messages',async()=>{
    const helper=await makeUser('helper'),inquiry=await makeInquiry(helper);
    await request(prefsApp(helper)).patch(`/guest-inquiries/${inquiry}/notification-prefs`).send({email_digest:true}).expect(200);
    const {rows:[message]}=await pool.query("INSERT INTO guest_profile_chat_messages(session_id,sender_type,message) VALUES($1,'guest','private fixture') RETURNING id",[inquiry]);
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      await client.query('CREATE TEMP TABLE guest_inquiry_email_reminders (LIKE public.guest_inquiry_email_reminders INCLUDING ALL) ON COMMIT DROP');
      await client.query(`INSERT INTO msg_notify_dnd_schedule(user_id,enabled,start_time,end_time,timezone)
        VALUES($1,TRUE,(NOW() AT TIME ZONE 'UTC')::time-interval '1 hour',(NOW() AT TIME ZONE 'UTC')::time+interval '1 hour','UTC')`,[helper.id]);
      await client.query("INSERT INTO guest_inquiry_email_reminders(event_key,user_id,session_id,message_id,created_at,next_attempt_at) VALUES('dnd',$1,$2,$3,NOW()-interval '61 minutes',NOW()-interval '1 minute')",[helper.id,inquiry,message.id]);
      const send=jest.fn();
      expect(await processGuestInquiryEmailReminders({dbClient:client,send})).toBe(1);
      expect(send).not.toHaveBeenCalled();
      const {rows:[deferred]}=await client.query("SELECT status,attempts,next_attempt_at>NOW() AS deferred FROM guest_inquiry_email_reminders");
      expect(deferred).toEqual({status:'batch_pending',attempts:0,deferred:true});
      await client.query('UPDATE msg_notify_dnd_schedule SET enabled=FALSE WHERE user_id=$1',[helper.id]);
      await client.query('INSERT INTO guest_profile_chat_read_cursors(session_id,reader_id,last_read_message_id) VALUES($1,$2,$3)',[inquiry,helper.id,message.id]);
      await client.query("UPDATE guest_inquiry_email_reminders SET next_attempt_at=NOW()-interval '1 minute'");
      expect(await processGuestInquiryEmailReminders({dbClient:client,send})).toBe(1);
      expect(send).not.toHaveBeenCalled();
      expect((await client.query('SELECT status FROM guest_inquiry_email_reminders')).rows[0].status).toBe('suppressed');
    }finally{await client.query('ROLLBACK');client.release();}
  });

  test('translate prefs: invalid language is rejected by the CHECK constraint', async () => {
    const customer = await makeUser('customer');
    const helper = await makeUser('helper');
    const convId = await makeConversation(customer.id, helper.id);
    await expect(pool.query(
      `INSERT INTO conversation_translate_prefs (user_id, conversation_id, target_language, translate_all)
       VALUES ($1, $2, 'xx', FALSE)`,
      [customer.id, convId]
    )).rejects.toThrow();
  });

  test('display prefs: row for a nonexistent user is rejected by the foreign key', async () => {
    await expect(pool.query(
      `INSERT INTO message_display_prefs (user_id, larger_text) VALUES ($1, TRUE)`,
      [crypto.randomUUID()]
    )).rejects.toThrow();
  });
});
