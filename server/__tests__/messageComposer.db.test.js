'use strict';

/**
 * Slice C (msg 25/26/27/28): message templates, scheduled messages and
 * their delivery, @mention members, and live-location updates, against a
 * disposable schema in the statement test database. Follows the
 * chatPaymentRequestExpiry.db.test.js pattern: stub the tables the slice
 * migrations reference, apply only the slice migrations, and drop the
 * schema afterwards.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const schema = `msgc_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('Slice C fixtures require the disposable statement test database');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.STATEMENT_TEST_DATABASE_URL = target.toString();
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');
// The global unit-test transaction mock forwards to pool.query without
// BEGIN/COMMIT or a pinned connection. This native fixture must exercise real
// outer row locks and per-message SAVEPOINT rollback on the same client.
jest.unmock('../utils/transaction');
const db = require('../db');
const controller = require('../controllers/messageComposerController');
const { deliverDueScheduledMessages } = require('../services/scheduledMessageDelivery');

test('composer DB fixture uses the real pinned-client transaction implementation', () => {
  expect(require('../utils/transaction').withTransaction)
    .toBe(jest.requireActual('../utils/transaction').withTransaction);
});

const describeDb = url ? describe : describe.skip;

function applyMigration(filename) {
  return db.query(fs.readFileSync(path.join(__dirname, '../migrations', filename), 'utf8'));
}

function mockRes() {
  const res = {
    statusCode: 200,
    body: undefined,
    json(value) { this.body = value; return this; },
    status(code) { this.statusCode = code; return this; },
  };
  return res;
}

function nextError() {
  let captured = null;
  const next = (err) => { captured = err; };
  next.captured = () => captured;
  return next;
}

async function call(fn, req) {
  const res = mockRes();
  const next = nextError();
  await fn(req, res, next);
  return { res, err: next.captured() };
}

const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const HELPER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const REP = '44444444-4444-4444-8444-444444444444';
const BUSINESS = '55555555-5555-4555-8555-555555555555';
const CONV = '66666666-6666-4666-8666-666666666666';
const ARCHIVED_CONV = '77777777-7777-4777-8777-777777777777';
const WORKSPACE_CONV = '88888888-8888-4888-8888-888888888888';

describeDb('message composer (slice C)', () => {
  beforeAll(async () => {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE users (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT, email TEXT, role TEXT, is_active BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ, pseudonymized_at TIMESTAMPTZ)`);
    await db.query(`CREATE TABLE businesses (id UUID PRIMARY KEY, user_id UUID, business_name TEXT, is_active BOOLEAN DEFAULT TRUE)`);
    // D-2486: composer access goes through the canonical conversation
    // fragment (businessMemberScope), so the stub mirrors the migrated
    // membership/permission schema (062, 245, 296, 20261121004800):
    // membership expiry columns plus role defaults and overrides.
    await db.query(`CREATE TABLE business_members (
      id BIGSERIAL PRIMARY KEY, business_id UUID, member_id UUID,
      role TEXT NOT NULL DEFAULT 'representative', status TEXT,
      access_valid_until TIMESTAMPTZ, expires_at TIMESTAMPTZ
    )`);
    await db.query(`CREATE TABLE team_roles (id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE)`);
    await db.query(`CREATE TABLE team_permissions (id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE)`);
    await db.query(`CREATE TABLE team_role_permissions (
      role_id INTEGER NOT NULL, permission_id INTEGER NOT NULL,
      allow BOOLEAN NOT NULL DEFAULT TRUE, PRIMARY KEY (role_id, permission_id)
    )`);
    await db.query(`CREATE TABLE membership_permission_overrides (
      id BIGSERIAL PRIMARY KEY, membership_id BIGINT NOT NULL,
      permission_id INTEGER NOT NULL, effect TEXT NOT NULL, expires_at TIMESTAMPTZ
    )`);
    // Representative defaults from migration 245 that the canonical
    // message scope reads: assigned threads only, with reply.
    await db.query(`INSERT INTO team_roles (code) VALUES ('representative')`);
    await db.query(`INSERT INTO team_permissions (code) VALUES
      ('business.view'), ('messages.view_all'), ('messages.view_assigned'), ('messages.reply')`);
    await db.query(`INSERT INTO team_role_permissions (role_id, permission_id, allow)
      SELECT r.id, p.id, TRUE FROM team_roles r CROSS JOIN team_permissions p
       WHERE r.code = 'representative'
         AND p.code IN ('business.view', 'messages.view_assigned', 'messages.reply')`);
    await db.query(`CREATE TABLE jobs (id UUID PRIMARY KEY, status TEXT, assigned_helper_id UUID, client_id UUID)`);
    await db.query(`CREATE TABLE conversations (
      id UUID PRIMARY KEY, customer_id UUID, helper_id UUID, business_id UUID, job_id UUID,
      status TEXT DEFAULT 'active', archived_at TIMESTAMPTZ,
      last_message_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
    )`);
    // Workspace alias columns used by exact composer scope (219 + 233).
    // This slice's existing business fixture uses UUID identifiers, unlike
    // production; retain that fixture contract rather than apply full DDL.
    await db.query(`CREATE TABLE business_conversations (
      id UUID PRIMARY KEY, business_id UUID, customer_id UUID,
      assigned_to_user_id UUID, legacy_conversation_id UUID,
      conversation_type TEXT NOT NULL, status TEXT NOT NULL,last_message_at timestamptz,updated_at timestamptz
    )`);
    await db.query(`CREATE TABLE business_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id UUID,sender_id UUID,sender_name TEXT,sender_email TEXT,
      sender_type TEXT,content TEXT,message_type TEXT,legacy_message_id UUID,client_message_id UUID,deleted_at timestamptz,created_at timestamptz DEFAULT now()
    )`);
    await db.query('CREATE UNIQUE INDEX business_message_request ON business_messages(conversation_id,client_message_id) WHERE client_message_id IS NOT NULL');
    await db.query('CREATE TABLE msg_conversation_pauses(id UUID DEFAULT gen_random_uuid(),conversation_id UUID,paused_by UUID,paused_at timestamptz DEFAULT NOW(),expires_at timestamptz,resumed_at timestamptz,resumed_by UUID)');
    await db.query('CREATE TABLE msg_conversation_leaves(conversation_id UUID,user_id UUID)');
    await db.query('CREATE TABLE user_blocks(id UUID DEFAULT gen_random_uuid(),blocker_id UUID,blocked_id UUID,created_at timestamptz DEFAULT NOW())');
    await db.query('CREATE TABLE msg_conversation_blocks(id UUID DEFAULT gen_random_uuid(),conversation_id UUID,blocker_id UUID,blocked_id UUID,reason TEXT,duration TEXT,expires_at timestamptz,created_at timestamptz DEFAULT NOW(),ended_at timestamptz)');
    await db.query(`CREATE TABLE messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id UUID, sender_id UUID,
      content TEXT, message_type TEXT, attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
      client_message_id UUID, created_at TIMESTAMPTZ DEFAULT NOW(), deleted_at TIMESTAMPTZ
    )`);
    // Migration 540's partial unique index, which the delivery insert's
    // ON CONFLICT clause requires.
    await db.query(`CREATE UNIQUE INDEX uq_messages_conversation_client_id
      ON messages (conversation_id, client_message_id) WHERE client_message_id IS NOT NULL`);
    await db.query(`CREATE TABLE booking_requests (conversation_id UUID, site_contact_user_id UUID)`);
    await db.query(`CREATE TABLE conversation_mutes (user_id UUID, conversation_key TEXT)`);
    await db.query(`CREATE TABLE notifications (id UUID PRIMARY KEY DEFAULT gen_random_uuid())`);
    await applyMigration('555_message_notification_outbox.sql');
    await applyMigration('20261207142000_msg_slice_c_message_templates.sql');
    await applyMigration('20261207142001_msg_slice_c_scheduled_messages.sql');
    await applyMigration('20261207142002_msg_slice_c_messages_metadata.sql');
    await applyMigration('20261231171040_independent_msg_schedule_retry.sql');

    await db.query(`INSERT INTO users (id, first_name, last_name) VALUES
      ($1, 'Cathy', 'Customer'), ($2, 'Henry', 'Helper'), ($3, 'Sam', 'Stranger'), ($4, 'Rita', 'Rep')`,
    [CUSTOMER, HELPER, STRANGER, REP]);
    await db.query(`INSERT INTO businesses (id, user_id, business_name, is_active) VALUES ($1, $2, 'Helper Co', TRUE)`,
      [BUSINESS, HELPER]);
    await db.query(`INSERT INTO business_members (business_id, member_id, status) VALUES ($1, $2, 'active')`,
      [BUSINESS, REP]);
    await db.query(`INSERT INTO conversations (id, customer_id, helper_id, business_id, status) VALUES
      ($1, $2, $3, $4, 'active'), ($5, $2, $3, NULL, 'archived')`,
    [CONV, CUSTOMER, HELPER, BUSINESS, ARCHIVED_CONV]);
    await db.query(`INSERT INTO business_conversations
      (id,business_id,customer_id,assigned_to_user_id,legacy_conversation_id,conversation_type,status)
      VALUES ($1,$2,$3,$4,$5,'customer','active')`,
      [WORKSPACE_CONV,BUSINESS,CUSTOMER,HELPER,CONV]);
    await db.query(`UPDATE conversations SET archived_at = NOW() WHERE id = $1`, [ARCHIVED_CONV]);
  });

  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
  });

  // ── Templates (msg 28) ────────────────────────────────────────────

  test('templates are per-user: create, list, update, use, delete', async () => {
    const created = await call(controller.createTemplate, {
      user: { id: HELPER },
      body: { name: 'Running late', body: 'Running 10 minutes late, sorry!', category: 'general' },
    });
    expect(created.err).toBeNull();
    expect(created.res.statusCode).toBe(201);
    const templateId = created.res.body.id;
    expect(created.res.body.use_count).toBe(0);

    const listed = await call(controller.listTemplates, { user: { id: HELPER } });
    expect(listed.res.body).toHaveLength(1);

    const otherList = await call(controller.listTemplates, { user: { id: CUSTOMER } });
    expect(otherList.res.body).toHaveLength(0);

    const used = await call(controller.incrementTemplateUse, {
      user: { id: HELPER }, params: { templateId },
    });
    expect(used.err).toBeNull();
    const afterUse = await db.query('SELECT use_count FROM message_templates WHERE id = $1', [templateId]);
    expect(afterUse.rows[0].use_count).toBe(1);

    const updated = await call(controller.updateTemplate, {
      user: { id: HELPER },
      params: { templateId },
      body: { name: 'Running late', body: 'Running 15 minutes late.', category: 'general' },
    });
    expect(updated.err).toBeNull();
    expect(updated.res.body.body).toBe('Running 15 minutes late.');

    const foreignUpdate = await call(controller.updateTemplate, {
      user: { id: CUSTOMER },
      params: { templateId },
      body: { name: 'Hijack', body: 'Hijacked.', category: 'general' },
    });
    expect(foreignUpdate.res.statusCode).toBe(404);

    const deleted = await call(controller.deleteTemplate, {
      user: { id: HELPER }, params: { templateId },
    });
    expect(deleted.err).toBeNull();
    expect(deleted.res.body).toEqual({ success: true });
    const deletedAgain = await call(controller.deleteTemplate, {
      user: { id: HELPER }, params: { templateId },
    });
    expect(deletedAgain.res.statusCode).toBe(404);
  });

  test('template validation rejects empty name and body', async () => {
    const { err } = await call(controller.createTemplate, {
      user: { id: HELPER }, body: { name: '', body: '' },
    });
    expect(err).not.toBeNull();
    expect(err.status).toBe(400);
  });

  // ── Scheduled messages (msg 26) ───────────────────────────────────

  test('scheduled create/list/update/cancel round trip', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const created = await call(controller.createScheduled, {
      user: { id: HELPER },
      params: { conversationId: CONV },
      body: { content: 'Reminder for tomorrow', scheduled_for: future },
    });
    expect(created.err).toBeNull();
    expect(created.res.statusCode).toBe(201);
    expect(created.res.body.status).toBe('pending');
    const scheduledId = created.res.body.id;

    const listed = await call(controller.listScheduled, {
      user: { id: HELPER }, params: { conversationId: CONV },
    });
    expect(listed.res.body).toHaveLength(1);

    const later = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const updated = await call(controller.updateScheduled, {
      user: { id: HELPER },
      params: { conversationId: CONV, scheduledId },
      body: { content: 'Updated reminder', scheduled_for: later },
    });
    expect(updated.err).toBeNull();
    expect(updated.res.body.content).toBe('Updated reminder');

    const cancelled = await call(controller.cancelScheduled, {
      user: { id: HELPER }, params: { conversationId: CONV, scheduledId },
    });
    expect(cancelled.err).toBeNull();
    expect(cancelled.res.body.status).toBe('cancelled');
    const listedAfter = await call(controller.listScheduled, {
      user: { id: HELPER }, params: { conversationId: CONV },
    });
    expect(listedAfter.res.body).toHaveLength(0);
  });

  test('exact workspace alias binds a schedule to the authorized canonical thread', async () => {
    const req = { user: { id: HELPER }, params: { conversationId: WORKSPACE_CONV } };
    const created = await call(controller.createScheduled, {
      ...req, body: { content: 'Synthetic alias reminder', scheduled_for: new Date(Date.now() + 3600000).toISOString() },
    });
    expect(created.err).toBeNull();
    expect(created.res.statusCode).toBe(201);
    const scheduledId = created.res.body.id;
    const { rows } = await db.query('SELECT conversation_id FROM scheduled_messages WHERE id=$1', [scheduledId]);
    expect(rows[0].conversation_id).toBe(CONV);
    const denied = await call(controller.listScheduled, {
      ...req, user: { id: STRANGER },
    });
    expect(denied.err.status).toBe(403);
    const members = await call(controller.listMembers, req);
    expect(members.err).toBeNull();
    expect(members.res.body.map(m => m.id)).toEqual(expect.arrayContaining([CUSTOMER, HELPER]));
    await db.query('UPDATE business_conversations SET customer_id=$2 WHERE id=$1',[WORKSPACE_CONV, STRANGER]);
    try {
      const mismatched = await call(controller.cancelScheduled, {
        ...req, params: { ...req.params, scheduledId },
      });
      expect(mismatched.err.status).toBe(403);
      const stillPending = await db.query('SELECT status FROM scheduled_messages WHERE id=$1',[scheduledId]);
      expect(stillPending.rows[0].status).toBe('pending');
    } finally {
      await db.query('UPDATE business_conversations SET customer_id=$2 WHERE id=$1',[WORKSPACE_CONV, CUSTOMER]);
    }
    const cancelled = await call(controller.cancelScheduled, {
      ...req, params: { ...req.params, scheduledId },
    });
    expect(cancelled.err).toBeNull();
    expect(cancelled.res.body.status).toBe('cancelled');
  });

  test('scheduled create rejects past times and non-participants', async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    const pastCall = await call(controller.createScheduled, {
      user: { id: HELPER },
      params: { conversationId: CONV },
      body: { content: 'Too late', scheduled_for: past },
    });
    expect(pastCall.err).not.toBeNull();
    expect(pastCall.err.status).toBe(400);

    const strangerCall = await call(controller.createScheduled, {
      user: { id: STRANGER },
      params: { conversationId: CONV },
      body: { content: 'Hello', scheduled_for: new Date(Date.now() + 60000).toISOString() },
    });
    expect(strangerCall.err).not.toBeNull();
    expect(strangerCall.err.status).toBe(403);
  });

  // ── Delivery (msg 26) ─────────────────────────────────────────────

  test('due scheduled messages deliver once, with metadata, and never duplicate', async () => {
    const clientMessageId = crypto.randomUUID();
    const { rows: [row] } = await db.query(
      `INSERT INTO scheduled_messages
         (conversation_id, sender_id, content, attachments, metadata, scheduled_for, client_message_id)
       VALUES ($1, $2, 'On my way', '[]'::jsonb,
         '{"kind":"voice","durationSeconds":7}'::jsonb,
         NOW() - INTERVAL '1 minute', $3) RETURNING *`,
      [CONV, HELPER, clientMessageId],
    );
    const first = await deliverDueScheduledMessages(db, {});
    expect(first).toEqual({ delivered: 1, failed: 0 });

    const messages = await db.query(
      'SELECT * FROM messages WHERE conversation_id = $1 AND client_message_id = $2',
      [CONV, clientMessageId],
    );
    expect(messages.rows).toHaveLength(1);
    expect(messages.rows[0].content).toBe('On my way');
    expect(messages.rows[0].metadata).toEqual({ kind: 'voice', durationSeconds: 7 });

    const scheduled = await db.query('SELECT * FROM scheduled_messages WHERE id = $1', [row.id]);
    expect(scheduled.rows[0].status).toBe('sent');
    expect(scheduled.rows[0].sent_message_id).toBe(messages.rows[0].id);
    expect((await db.query('SELECT content,created_at FROM business_messages WHERE legacy_message_id=$1',[messages.rows[0].id])).rows).toEqual([{content:'On my way',created_at:messages.rows[0].created_at}]);

    const second = await deliverDueScheduledMessages(db, {});
    expect(second.delivered).toBe(0);
    const stillOne = await db.query(
      'SELECT COUNT(*)::int AS n FROM messages WHERE client_message_id = $1', [clientMessageId],
    );
    expect(stillOne.rows[0].n).toBe(1);
  });

  test('worker refuses active block and pause; failed entries can be dismissed',async()=>{
    const make=async()=> (await db.query("INSERT INTO scheduled_messages(conversation_id,sender_id,content,scheduled_for) VALUES($1,$2,'blocked text',NOW()-INTERVAL '1 minute') RETURNING id",[CONV,CUSTOMER])).rows[0].id;
    const blocked=await make();
    await db.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)',[HELPER,CUSTOMER]);
    try{
      expect((await deliverDueScheduledMessages(db,{conversationId:CONV})).failed).toBe(1);
      expect((await db.query('SELECT status,failure_reason FROM scheduled_messages WHERE id=$1',[blocked])).rows[0]).toEqual({status:'failed',failure_reason:'blocked_by_user'});
    }finally{await db.query('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2',[HELPER,CUSTOMER]);}
    const paused=await make();
    await db.query("INSERT INTO msg_conversation_pauses(conversation_id,paused_by,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[CONV,HELPER]);
    try{
      expect((await deliverDueScheduledMessages(db,{conversationId:CONV})).failed).toBe(1);
      expect((await db.query('SELECT status,failure_reason FROM scheduled_messages WHERE id=$1',[paused])).rows[0]).toEqual({status:'failed',failure_reason:'conversation_paused'});
      const cancelled=await call(controller.cancelScheduled,{user:{id:CUSTOMER},params:{conversationId:CONV,scheduledId:paused}});
      expect(cancelled.err).toBeNull(); expect(cancelled.res.body.status).toBe('cancelled');
    }finally{await db.query('DELETE FROM msg_conversation_pauses WHERE conversation_id=$1',[CONV]);}
  });

  test('two simultaneous safety pause requests create one durable active pause',async()=>{
    const trust=require('../controllers/msgTrustController');
    const results=await Promise.all([CUSTOMER,HELPER].map(id=>call(trust.pauseConversation,{user:{id},params:{conversationId:CONV},body:{}})));
    expect(results.map(x=>x.res.statusCode).sort()).toEqual([201,409]);
    const {rows:[row]}=await db.query('SELECT COUNT(*)::int AS n FROM msg_conversation_pauses WHERE conversation_id=$1 AND resumed_at IS NULL',[CONV]);
    expect(row.n).toBe(1);
    await db.query('DELETE FROM msg_conversation_pauses WHERE conversation_id=$1',[CONV]);
  });

  test('permanent key conflict is terminal and next due message progresses',async()=>{
    const key=crypto.randomUUID();
    await db.query("INSERT INTO messages(conversation_id,sender_id,content,message_type,client_message_id) VALUES($1,$2,'original','text',$3)",[CONV,CUSTOMER,key]);
    const {rows:[bad]}=await db.query("INSERT INTO scheduled_messages(conversation_id,sender_id,content,scheduled_for,client_message_id) VALUES($1,$2,'different',NOW()-INTERVAL '2 minutes',$3) RETURNING id",[CONV,CUSTOMER,key]);
    const {rows:[good]}=await db.query("INSERT INTO scheduled_messages(conversation_id,sender_id,content,scheduled_for) VALUES($1,$2,'later',NOW()-INTERVAL '1 minute') RETURNING id",[CONV,CUSTOMER]);
    expect((await deliverDueScheduledMessages(db,{conversationId:CONV,limit:1})).failed).toBe(1);
    expect((await db.query('SELECT status,failure_reason FROM scheduled_messages WHERE id=$1',[bad.id])).rows[0]).toEqual({status:'failed',failure_reason:'scheduled_message_replay_conflict'});
    expect((await deliverDueScheduledMessages(db,{conversationId:CONV,limit:1})).delivered).toBe(1);
    expect((await db.query('SELECT status FROM scheduled_messages WHERE id=$1',[good.id])).rows[0].status).toBe('sent');
  });

  test('scheduled contact masking is tied to current job even with prior hire',async()=>{
    const hired=crypto.randomUUID(),negotiating=crypto.randomUUID(),prior=process.env.FEATURE_CONTACT_MASKING;
    await db.query("INSERT INTO jobs(id,status,assigned_helper_id,client_id) VALUES($1,'accepted',$3,$4),($2,'negotiating',$3,$4)",[hired,negotiating,HELPER,CUSTOMER]);
    await db.query('UPDATE conversations SET job_id=$2 WHERE id=$1',[CONV,negotiating]);
    process.env.FEATURE_CONTACT_MASKING='true';
    try{
      const {rows:[row]}=await db.query("INSERT INTO scheduled_messages(conversation_id,sender_id,content,scheduled_for) VALUES($1,$2,'Email fixture@example.test',NOW()-INTERVAL '1 minute') RETURNING id",[CONV,CUSTOMER]);
      expect((await deliverDueScheduledMessages(db,{conversationId:CONV})).delivered).toBe(1);
      const {rows:[message]}=await db.query('SELECT m.content FROM scheduled_messages s JOIN messages m ON m.id=s.sent_message_id WHERE s.id=$1',[row.id]);
      expect(message.content).not.toContain('fixture@example.test');
    }finally{
      if(prior==null)delete process.env.FEATURE_CONTACT_MASKING;else process.env.FEATURE_CONTACT_MASKING=prior;
      await db.query('UPDATE conversations SET job_id=NULL WHERE id=$1',[CONV]);
      await db.query('DELETE FROM jobs WHERE id=ANY($1::uuid[])',[[hired,negotiating]]);
    }
  });

  test('delivery fails closed on an archived conversation', async () => {
    await db.query(
      `INSERT INTO scheduled_messages
         (conversation_id, sender_id, content, scheduled_for)
       VALUES ($1, $2, 'Should not send', NOW() - INTERVAL '1 minute')`,
      [ARCHIVED_CONV, HELPER],
    );
    const result = await deliverDueScheduledMessages(db, {});
    expect(result.failed).toBe(1);
    const failed = await db.query(
      `SELECT status, failure_reason FROM scheduled_messages
        WHERE conversation_id = $1 AND status = 'failed'`, [ARCHIVED_CONV],
    );
    expect(failed.rows).toHaveLength(1);
    expect(failed.rows[0].failure_reason).toBe('conversation_archived');
    const messages = await db.query(
      'SELECT COUNT(*)::int AS n FROM messages WHERE conversation_id = $1', [ARCHIVED_CONV],
    );
    expect(messages.rows[0].n).toBe(0);
  });

  test('deliverDue endpoint delivers only the opened conversation', async () => {
    await db.query(
      `INSERT INTO scheduled_messages (conversation_id, sender_id, content, scheduled_for)
       VALUES ($1, $2, 'Due now', NOW() - INTERVAL '1 minute')`,
      [CONV, CUSTOMER],
    );
    const { res, err } = await call(controller.deliverDue, {
      user: { id: CUSTOMER }, params: { conversationId: CONV },
    });
    expect(err).toBeNull();
    expect(res.body.delivered).toBe(1);
  });

  // ── Members (msg 27) ──────────────────────────────────────────────

  test('members list returns customer, helper, and business reps', async () => {
    const { res, err } = await call(controller.listMembers, {
      user: { id: HELPER }, params: { conversationId: CONV },
    });
    expect(err).toBeNull();
    const byId = new Map(res.body.map((member) => [member.id, member]));
    expect(byId.get(CUSTOMER).role).toBe('customer');
    expect(byId.get(HELPER).role).toBe('helper');
    expect(byId.get(REP).role).toBe('business');
  });

  test('members list refuses strangers', async () => {
    const { err } = await call(controller.listMembers, {
      user: { id: STRANGER }, params: { conversationId: CONV },
    });
    expect(err).not.toBeNull();
    expect(err.status).toBe(403);
  });

  test('canonical access: unassigned rep is refused and expired rep leaves the members list (D-2486)', async () => {
    // REP holds representative defaults (messages.view_assigned) but the
    // thread is assigned to HELPER, so membership alone opens nothing.
    const repCall = await call(controller.createScheduled, {
      user: { id: REP },
      params: { conversationId: CONV },
      body: { content: 'Rep reminder', scheduled_for: new Date(Date.now() + 60000).toISOString() },
    });
    expect(repCall.err).not.toBeNull();
    expect(repCall.err.status).toBe(403);

    await db.query(
      `UPDATE business_members SET access_valid_until = NOW() - INTERVAL '1 hour' WHERE member_id = $1`,
      [REP],
    );
    try {
      const { res, err } = await call(controller.listMembers, {
        user: { id: HELPER }, params: { conversationId: CONV },
      });
      expect(err).toBeNull();
      expect(res.body.map((member) => member.id)).not.toContain(REP);
    } finally {
      await db.query(
        `UPDATE business_members SET access_valid_until = NULL WHERE member_id = $1`,
        [REP],
      );
    }
  });

  // ── Live location (msg 25) ────────────────────────────────────────

  async function insertLocationMessage({ liveUntil, senderId = HELPER }) {
    const { rows: [row] } = await db.query(
      `INSERT INTO messages (conversation_id, sender_id, content, message_type, metadata)
       VALUES ($1, $2, 'Shared a live location', 'text',
         $3::jsonb) RETURNING *`,
      [CONV, senderId, JSON.stringify({
        kind: 'location',
        location: { latitude: 40.7128, longitude: -74.006, label: 'Front gate', live: true, liveUntil },
      })],
    );
    return row;
  }

  test('concurrent coordinate update and stop never revive live metadata',async()=>{
    const liveUntil=new Date(Date.now()+30*60*1000).toISOString();
    const message=await insertLocationMessage({liveUntil});
    const req={user:{id:HELPER},params:{conversationId:CONV,messageId:message.id}};
    await Promise.all([call(controller.updateLocation,{...req,body:{latitude:1,longitude:2}}),call(controller.updateLocation,{...req,body:{stop:true}})]);
    const {rows:[current]}=await db.query('SELECT metadata FROM messages WHERE id=$1',[message.id]);
    expect(current.metadata.location.live).toBe(false);
    const late=await call(controller.updateLocation,{...req,body:{latitude:3,longitude:4}});
    expect(late.res.statusCode).toBe(409);
  });

  test('live location updates coordinates and stops on request', async () => {
    const liveUntil = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const message = await insertLocationMessage({ liveUntil });
    const moved = await call(controller.updateLocation, {
      user: { id: HELPER },
      params: { conversationId: CONV, messageId: message.id },
      body: { latitude: 40.713, longitude: -74.007 },
    });
    expect(moved.err).toBeNull();
    expect(moved.res.body.metadata.location.latitude).toBe(40.713);

    const stopped = await call(controller.updateLocation, {
      user: { id: HELPER },
      params: { conversationId: CONV, messageId: message.id },
      body: { stop: true },
    });
    expect(stopped.err).toBeNull();
    expect(stopped.res.body.metadata.location.live).toBe(false);
  });

  test('live location refuses non-senders and expired shares', async () => {
    const liveUntil = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const message = await insertLocationMessage({ liveUntil });
    const foreign = await call(controller.updateLocation, {
      user: { id: CUSTOMER },
      params: { conversationId: CONV, messageId: message.id },
      body: { latitude: 1, longitude: 2 },
    });
    expect(foreign.err).not.toBeNull();
    expect(foreign.err.status).toBe(403);

    const expiredUntil = new Date(Date.now() - 1000).toISOString();
    const expired = await insertLocationMessage({ liveUntil: expiredUntil });
    const stale = await call(controller.updateLocation, {
      user: { id: HELPER },
      params: { conversationId: CONV, messageId: expired.id },
      body: { latitude: 1, longitude: 2 },
    });
    expect(stale.res.statusCode).toBe(409);
  });
});
