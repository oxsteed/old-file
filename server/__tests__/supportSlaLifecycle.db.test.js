'use strict';

const crypto = require('crypto');
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1','localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('SLA lifecycle fixtures require an isolated statement test database');
  }
  process.env.DATABASE_URL = url;
}
jest.unmock('pg');
jest.unmock('../db');
const db = require('../db');
const { SUPPORT_AREAS } = require('../validation/supportAreas');
const { createSupportCase } = require('../services/supportCaseService');

const describeDb = url ? describe : describe.skip;
describeDb('authoritative SLA policy on migrated cases', () => {
  let client;
  let userId;
  beforeEach(async () => {
    client = await db.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const { rows } = await client.query(
      "INSERT INTO users(email,password_hash,first_name,last_name) VALUES($1,'x','Synthetic','SLA') RETURNING id",
      [`sla-policy-${crypto.randomUUID()}@example.test`],
    );
    userId = rows[0].id;
  });
  afterEach(async () => {
    if (client) { await client.query('ROLLBACK'); client.release(); client = null; }
  });
  afterAll(async () => { await db.end(); });

  test('all 36 existing area/priority promises resolve consistently and keep claim/resolve ordered', async () => {
    for (const area of SUPPORT_AREAS) {
      for (const priority of ['urgent','high','normal','low']) {
        const { rows: [policy] } = await client.query(
          'SELECT * FROM support_sla_policy(NULL,$1,$2,$3)', [area.id,area.categories[0],priority],
        );
        expect(policy.first_response_minutes).toBe(area.slaHours[priority] * 60);
        expect(policy.claim_minutes).toBeLessThanOrEqual(policy.first_response_minutes);
        expect(policy.resolution_hours * 60).toBeGreaterThanOrEqual(policy.first_response_minutes);
      }
    }
    const { rows: [policy] } = await client.query("SELECT * FROM support_sla_policy(NULL,'safety',NULL,'normal')");
    expect(policy.claim_minutes).toBe(120);
  });

  test('rolling old writer cannot widen case promises; stricter explicit deadlines remain', async () => {
    const result = await client.query(
      `INSERT INTO support_conversations(subject,area,category,priority,status,created_at,
          sla_due_at,sla_first_response_target,sla_resolution_target)
       VALUES ('Legacy wider','safety','safety','high','open',NOW(),
         NOW()+INTERVAL '4 hours',NOW()+INTERVAL '8 hours',NOW()+INTERVAL '48 hours'),
       ('Legacy stricter','safety','safety','high','open',NOW(),
         NOW()+INTERVAL '30 minutes',NOW()+INTERVAL '1 hour',NOW()+INTERVAL '3 hours')
       RETURNING subject,
         EXTRACT(epoch FROM (sla_due_at-(created_at AT TIME ZONE 'UTC')))/60 AS claim,
         EXTRACT(epoch FROM (sla_first_response_target-created_at))/60 AS reply,
         EXTRACT(epoch FROM (sla_resolution_target-created_at))/3600 AS resolution`);
    const actual = Object.fromEntries(result.rows.map(row =>
      [row.subject, [Number(row.claim),Number(row.reply),Number(row.resolution)]]));
    expect(actual).toEqual({ 'Legacy wider':[120,120,24], 'Legacy stricter':[30,60,3] });
  });

  test('override reset preview ignores only platform override and returns exact fallback', async () => {
    await client.query(`INSERT INTO support_platform_sla_overrides(area,priority,claim_minutes,first_response_minutes,resolution_hours)
      VALUES ('business','normal',120,240,24)`);
    const { rows: [effective] } = await client.query("SELECT * FROM support_sla_policy(NULL,'business',NULL,'normal')");
    const { rows: [baseline] } = await client.query("SELECT * FROM support_sla_policy(NULL,'business',NULL,'normal',TRUE)");
    expect(effective).toEqual({claim_minutes:120,first_response_minutes:240,resolution_hours:24});
    expect(baseline).toEqual({claim_minutes:1440,first_response_minutes:2880,resolution_hours:48});
  });

  test('real case service snapshots all targets; public staff replies satisfy response, not private notes/failed delivery', async () => {
    const created = await createSupportCase(client, { userId, message: 'Synthetic SLA case', area: 'safety', priority: 'high' });
    const { rows: [initial] } = await client.query(
      `SELECT first_response_at, EXTRACT(epoch FROM (sla_first_response_target-created_at))/60 AS reply_minutes,
        EXTRACT(epoch FROM (sla_due_at-(created_at AT TIME ZONE 'UTC')))/60 AS claim_minutes,
        sla_resolution_target FROM support_conversations WHERE id=$1`, [created.id]);
    expect(Number(initial.reply_minutes)).toBe(120);
    expect(Number(initial.claim_minutes)).toBe(120);
    expect(initial.sla_resolution_target).toBeTruthy();
    expect(initial.first_response_at).toBeNull();

    const add = async (type,status) => (await client.query(
      `INSERT INTO support_conversation_messages(conversation_id,sender_id,content,is_agent,message_type,status)
       VALUES($1,$2,'Synthetic reply',TRUE,$3,$4) RETURNING id`,[created.id,userId,type,status])).rows[0].id;
    const state = async () => (await client.query('SELECT * FROM support_conversations WHERE id=$1',[created.id])).rows[0];
    await add('internal_note','sent');
    // Simulate an old HTTP worker that still falsely stamps the internal note.
    await client.query("UPDATE support_conversations SET first_response_at=NOW() WHERE id=$1",[created.id]);
    expect((await state()).first_response_at).toBeNull();
    await add('system','sent');
    const attempted = await add('outbound_channel','sending');
    await client.query("UPDATE support_conversation_messages SET created_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[attempted]);
    expect((await state()).first_response_at).toBeNull();
    await client.query("UPDATE support_conversations SET first_response_at=NOW() WHERE id=$1",[created.id]);
    expect((await state()).first_response_at).toBeNull();
    await client.query("UPDATE support_conversation_messages SET status='failed' WHERE id=$1",[attempted]);
    expect((await state()).first_response_at).toBeNull();
    await client.query("UPDATE support_conversation_messages SET status='sent' WHERE id=$1",[attempted]);
    expect((await state()).first_response_at).toBeTruthy();
    const { rows: [receipt] } = await client.query(
      "SELECT sc.first_response_at > scm.created_at AS actual_ack FROM support_conversations sc JOIN support_conversation_messages scm ON scm.conversation_id=sc.id WHERE scm.id=$1",[attempted]);
    expect(receipt.actual_ack).toBe(true);

    // A queued message from the previous cycle cannot satisfy a reopen.
    await client.query(
      "INSERT INTO support_queue(business_id,conversation_id,priority,status,created_at) VALUES(NULL,$1,'high','removed',NOW()-INTERVAL '1 minute'),(NULL,$1,'high','removed',NOW())",[created.id]);
    const stale = await add('outbound_email','sending');
    await client.query("UPDATE support_conversation_messages SET created_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[stale]);
    await client.query(`UPDATE support_conversations SET status='resolved', resolved_at=NOW(),
      sla_first_response_breached=TRUE, metadata=jsonb_build_object('sla_first_notification_pending',TRUE)
      WHERE id=$1`,[created.id]);
    await client.query("UPDATE support_conversations SET status='open' WHERE id=$1",[created.id]);
    const reopened = await state();
    expect(reopened.reopened_at).toBeTruthy();
    expect(reopened.first_response_at).toBeNull();
    expect(reopened.resolved_at).toBeNull();
    expect(reopened.sla_first_response_breached).toBe(false);
    expect(reopened.metadata.sla_first_notification_pending).toBeUndefined();
    const { rows: [queue] } = await client.query(
      "SELECT COUNT(*) FILTER (WHERE status='waiting')::int AS waiting, COUNT(*) FILTER (WHERE status='removed')::int AS removed FROM support_queue WHERE conversation_id=$1",[created.id]);
    expect(queue).toEqual({ waiting:1, removed:1 });
    const { rows: [event] } = await client.query(
      "SELECT metadata FROM support_conversation_lifecycle_events WHERE conversation_id=$1 AND status_from='resolved' AND status_to='open'",
      [created.id]);
    expect(event.metadata.previous_sla_cycle.first_response_at).toBeTruthy();
    expect(event.metadata.previous_sla_cycle.resolved_at).toBeTruthy();
    expect(event.metadata.previous_sla_cycle.sla_first_response_breached).toBe(true);
    await client.query("UPDATE support_conversation_messages SET status='sent' WHERE id=$1",[stale]);
    expect((await state()).first_response_at).toBeNull();
    await client.query("UPDATE support_conversations SET first_response_at=NOW() WHERE id=$1",[created.id]);
    expect((await state()).first_response_at).toBeNull();
    await add('text','sent');
    expect((await state()).first_response_at).toBeTruthy();
  });

  test('internal Marketplace obligation has no generic SLA clock; ordinary reopen starts a new claim cycle', async () => {
    const link = crypto.randomUUID();
    const input = {systemInitiated:true, linkedType:'marketplace_sla_obligation', linkedId:link,
      clientRequestId:link, message:'Synthetic internal obligation', area:'business', category:'marketplace_sla'};
    const internal = await createSupportCase(client,input);
    const replay = await createSupportCase(client,input);
    expect(replay.id).toBe(internal.id);
    expect(replay.replayed).toBe(true);
    const { rows:[row] } = await client.query(
      `SELECT linked_type,linked_id,customer_id,business_id,customer_message_count,message_count,
       sla_due_at,sla_first_response_target,sla_resolution_target
       FROM support_conversations WHERE id=$1`,[internal.id]);
    expect(row).toEqual(expect.objectContaining({
      linked_type:'marketplace_sla_obligation',linked_id:link,customer_id:null,business_id:null,
      customer_message_count:0,message_count:1,sla_due_at:null,sla_first_response_target:null,sla_resolution_target:null,
    }));
    const { rows:messages } = await client.query(
      'SELECT sender_id,is_agent,message_type FROM support_conversation_messages WHERE conversation_id=$1',[internal.id]);
    expect(messages).toEqual([{sender_id:null,is_agent:false,message_type:'system'}]);
    // Internal Marketplace obligations retain their independent lifecycle on reopen.
    await client.query("UPDATE support_conversations SET status='resolved',resolved_at=NOW() WHERE id=$1",[internal.id]);
    await client.query("UPDATE support_conversations SET status='open' WHERE id=$1",[internal.id]);
    const {rows:[reopenedInternal]}=await client.query("SELECT sla_due_at,sla_first_response_target,sla_resolution_target,customer_message_count FROM support_conversations WHERE id=$1",[internal.id]);
    expect(reopenedInternal).toEqual({sla_due_at:null,sla_first_response_target:null,sla_resolution_target:null,customer_message_count:0});
    await expect(createSupportCase(client,{userId,message:'Synthetic attempt',linkedType:'marketplace_sla_obligation',linkedId:crypto.randomUUID()})).rejects.toThrow('Invalid internal SLA case');
    // Bypass createSupportCase entirely: the database trigger itself must
    // exclude the reserved internal obligation from the generic SLA clock.
    const {rows:[direct]}=await client.query(`INSERT INTO support_conversations(subject,area,category,priority,status,created_at,linked_type,linked_id)
      VALUES('Synthetic direct internal','business','marketplace_sla','normal','open',NOW(),'marketplace_sla_obligation',$1)
      RETURNING id,sla_due_at,sla_first_response_target,sla_resolution_target,first_response_at`,[crypto.randomUUID()]);
    const directClocks={sla_due_at:null,sla_first_response_target:null,sla_resolution_target:null,first_response_at:null};
    expect(direct).toEqual(expect.objectContaining(directClocks));
    const directState=async()=>(await client.query('SELECT sla_due_at,sla_first_response_target,sla_resolution_target,first_response_at FROM support_conversations WHERE id=$1',[direct.id])).rows[0];
    await client.query("UPDATE support_conversations SET status='resolved',resolved_at=NOW() WHERE id=$1",[direct.id]);
    await client.query("UPDATE support_conversations SET status='open' WHERE id=$1",[direct.id]);
    expect(await directState()).toEqual(directClocks);
    const {rows:[publicMessage]}=await client.query(`INSERT INTO support_conversation_messages(conversation_id,sender_id,content,is_agent,message_type,status)
      VALUES($1,$2,'Synthetic public acknowledgement',TRUE,'outbound_channel','sending') RETURNING id`,[direct.id,userId]);
    await client.query("UPDATE support_conversation_messages SET status='sent' WHERE id=$1",[publicMessage.id]);
    expect(await directState()).toEqual(directClocks);
    await client.query(`INSERT INTO support_conversation_messages(conversation_id,sender_id,content,is_agent,message_type,status)
      VALUES($1,$2,'Synthetic public message',TRUE,'text','sent')`,[direct.id,userId]);
    expect(await directState()).toEqual(directClocks);
    const ordinary = await createSupportCase(client,{userId,message:'Synthetic ordinary case',area:'safety',priority:'high'});
    await client.query(`UPDATE support_conversations SET status='resolved',resolved_at=NOW(),sla_escalated_at=NOW()-INTERVAL '1 hour',
        metadata=jsonb_build_object('sla_first_notification_pending',TRUE,'sla_escalation_count',2)
        WHERE id=$1`,[ordinary.id]);
    await client.query("UPDATE support_conversations SET status='open' WHERE id=$1",[ordinary.id]);
    const { rows:[fresh] } = await client.query(
      `SELECT reopened_at, resolved_at, sla_escalated_at, metadata, sla_due_at,
       EXTRACT(epoch FROM (sla_due_at-reopened_at))/60 AS claim_minutes
       FROM support_conversations WHERE id=$1`,[ordinary.id]);
    expect(Number(fresh.claim_minutes)).toBe(120);
    expect(fresh.resolved_at).toBeNull();
    expect(fresh.sla_escalated_at).toBeNull();
    expect(fresh.metadata.sla_first_notification_pending).toBeUndefined();
    expect(fresh.metadata.sla_escalation_count).toBeUndefined();
  });

  test('explicit historical/no-message fixture stamp is not globally rejected', async () => {
    const { rows: [legacy] } = await client.query(
      "INSERT INTO support_conversations(subject,status,created_at) VALUES('Legacy explicit fixture','open',NOW()-INTERVAL '2 days') RETURNING id");
    const { rows: [updated] } = await client.query(
      "UPDATE support_conversations SET first_response_at=NOW()-INTERVAL '1 day' WHERE id=$1 RETURNING first_response_at",[legacy.id]);
    expect(updated.first_response_at).toBeTruthy();
  });

  test('unverified guest does not receive a running clock; verification snapshots from the activation time', async () => {
    const { rows: [guest] } = await client.query(
      "INSERT INTO support_conversations(subject,category,status) VALUES('Synthetic guest','general','pending_verification') RETURNING *");
    expect(guest.sla_due_at).toBeNull();
    expect(guest.sla_first_response_target).toBeNull();
    const { rows: [verified] } = await client.query(
      "UPDATE support_conversations SET status='waiting_for_agent',guest_verified_at=NOW() WHERE id=$1 RETURNING *",[guest.id]);
    expect(verified.sla_due_at).toBeTruthy();
    expect(verified.sla_first_response_target).toBeTruthy();
    expect(verified.sla_resolution_target).toBeTruthy();
  });
});
