'use strict';
const crypto = require('crypto');
const { decrypt } = require('../utils/encryption');
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['localhost','127.0.0.1'].includes(target.hostname) || target.pathname !== '/credit_statement_test') throw Error('Disposable DB required');
  process.env.DATABASE_URL = url;
}
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
const db = require('../db');
const employerService = require('../services/supportEmployerService');
const queue = require('../controllers/queueController');
const skill = require('../controllers/skillBasedRoutingController');
const shifts = require('../controllers/agentShiftsController');
const settings = require('../controllers/businessSupportSettingsController');
const agents = require('../controllers/supportAgentsController');
const perf = require('../controllers/performanceAnalyticsController');
const survey = require('../controllers/satisfactionSurveyController');
const messages = require('../controllers/conversationMessageController');
const reminders = require('../controllers/supportFollowUpReminderController');
const { enqueueSupportEmail, processSupportEmailOutbox } = require('../services/supportEmailOutbox');
const email = require('../utils/email');
const channels = require('../controllers/supportConversationsController');
const channelDelivery = require('../services/supportChannelDeliveryService');
jest.mock('../services/websocketService',()=>({broadcastToAdmins:jest.fn(),broadcastToTicket:jest.fn()}));
const describeDb = url ? describe : describe.skip;
describeDb('support pass 6 native PostgreSQL entrypoints', () => {
  let user, biz, agent, first, second;
  const mark = crypto.randomUUID();
  const run = async (handler, body={}, params={}, query={}) => {
    const req={ params:{businessId: String(biz), agentId:agent, ...params}, user:{id:user,role:'super_admin'},body,query,get:()=>null };
    const res={ code:200, status(n){this.code=n;return this;},json(data){this.data=data;return this;} };
    await handler(req,res); return res;
  };
  const sql = async (q,v=[]) => (await db.query(q,v)).rows;
  const makeCase = async (mins) => {
    const id=(await sql("INSERT INTO support_conversations(business_id,customer_id,subject,status,priority) VALUES($1,$2,'Synthetic','open','normal') RETURNING id",[biz,user]))[0].id;
    await sql("INSERT INTO support_queue(business_id,conversation_id,status,priority,queued_at) VALUES($1,$2,'waiting','normal',NOW()-($3::integer * interval '1 minute'))",[biz,id,mins]);
    return id;
  };
  beforeAll(async()=>{
    user=(await sql("INSERT INTO users(email,password_hash,first_name,last_name) VALUES($1,'x','Synthetic','Support') RETURNING id",[`${mark}@example.invalid`]))[0].id;
    biz=(await sql("INSERT INTO businesses(user_id,business_name,timezone) VALUES($1,'Synthetic support','UTC') RETURNING id",[user]))[0].id;
    const emp=await employerService.ensureBusinessEmployer(biz);
    agent=(await sql("INSERT INTO support_agents(business_id,user_id,employer_id,status,is_available,max_concurrent_chats) VALUES($1,$2,$3,'active',true,1) RETURNING id",[biz,user,emp]))[0].id;
    await sql("INSERT INTO agent_skills(agent_id,skill_name,proficiency_level) VALUES($1,'billing','expert'),($1,'technical','intermediate')",[agent]);
    first=await makeCase(30);second=await makeCase(2);
  });
  afterAll(async()=>{
    if(biz) await db.query('DELETE FROM businesses WHERE id=$1',[biz]).catch(()=>{});
    if(user) await db.query('DELETE FROM users WHERE id=$1',[user]).catch(()=>{});
    await db.end();
  });
  test('SQ41/42 clean-schema projections and longest wait use actual stored records',async()=>{
    const status=await run(queue.getQueueStatus);
    expect(status.code).toBe(200);
    expect(Number(status.data.data.queueStats.longest_wait_minutes)).toBeGreaterThanOrEqual(30);
    for(const fn of [queue.getNextAvailableAgent, skill.getAgentSkillMatrix, perf.getAgentLeaderboard, perf.getAgentUtilization, survey.getSurveys, survey.getAgentRatings, survey.getNegativeFeedback]) {
      const r=await run(fn, {requiredSkills:['billing']}); expect([fn.name,r.code]).toEqual([fn.name,200]);
    }
    const r=await run(messages.getMessages,{}, {conversationId:first});expect(r.code).toBe(200);
    const match=await run(skill.findAgentBySkills,{requiredSkills:['billing']});expect(match.code).toBe(200);
    expect(Number(match.data.data.matching_skills)).toBe(1);
  });
  test('SQ43–48 one capacity slot, history unmodified, no waiting assigned case',async()=>{
    await sql("INSERT INTO support_queue(business_id,conversation_id,status,removed_at) VALUES($1,$2,'removed',NOW())",[biz,first]);
    const [a,b]=await Promise.all([run(queue.routeNextConversation),run(skill.routeBySkills,{requiredSkills:['billing']},{conversationId:second})]);
    const active=await sql("SELECT conversation_id FROM conversation_assignments WHERE agent_id=$1 AND status='active'",[agent]);
    expect(active).toHaveLength(1);
    expect((await sql("SELECT status FROM support_queue WHERE conversation_id=$1 AND status='removed'",[first]))).toHaveLength(1);
    const claimed=active[0].conversation_id;
    expect((await sql("SELECT status FROM support_queue WHERE conversation_id=$1 AND status='assigned'",[claimed]))).toHaveLength(1);
    const status=await run(queue.getQueueStatus);
    expect(Number(status.data.data.queueStats.total_waiting)).toBe(1);
    expect([a.code,b.code].some(code=>code===200)).toBe(true);
    await sql("UPDATE support_agents SET max_concurrent_chats=3 WHERE id=$1",[agent]);
    const match=await run(skill.findAgentBySkills,{requiredSkills:['billing']});
    expect(Number(match.data.data.matching_skills)).toBe(1);
    expect(Number(match.data.data.active_chats)).toBe(1);
    await run(agents.setAgentAvailability,{isAvailable:false});
    const candidate=await run(skill.routeBySkills,{requiredSkills:['billing']},{conversationId:claimed===first?second:first});
    expect(candidate.data.data).toBeNull();
  });
  test('SQ43 removal wins against a concurrent route; SQ47 break lock prevents stale skill claim',async()=>{
    // Existing fixture has one waiting case from the previous capacity race.
    await run(agents.setAgentAvailability,{isAvailable:true});
    const pending=(await sql("SELECT conversation_id FROM support_queue WHERE business_id=$1 AND status='waiting'",[biz]))[0].conversation_id;
    const blocker=await db.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query("UPDATE support_queue SET status='removed',removed_at=NOW() WHERE conversation_id=$1 AND status='waiting'",[pending]);
      const res=await run(queue.routeNextConversation);
      expect(res.data.data).toBeNull();
      await blocker.query('COMMIT');
      expect((await sql("SELECT agent_id FROM support_conversations WHERE id=$1",[pending]))[0].agent_id).toBeNull();
      expect((await sql("SELECT status FROM support_queue WHERE conversation_id=$1 AND status='removed'",[pending])).length).toBeGreaterThan(0);
      const newCase=await makeCase(5);
      await blocker.query('BEGIN');
      await blocker.query("UPDATE support_agents SET is_available=false WHERE id=$1",[agent]);
      const routing=run(skill.routeBySkills,{requiredSkills:['billing']},{conversationId:newCase});
      await new Promise(resolve=>setTimeout(resolve,30));
      await blocker.query('COMMIT');
      expect((await routing).data.data).toBeNull();
      expect((await sql("SELECT agent_id FROM support_conversations WHERE id=$1",[newCase]))[0].agent_id).toBeNull();
    } finally { await blocker.query('ROLLBACK').catch(()=>{}); blocker.release(); }
  });
  test('SH41–44 template upsert and explicit shift and break identities',async()=>{
    const t={businessId:biz,dayOfWeek:2,startTime:'09:00',endTime:'11:00'};
    expect((await run(shifts.setShiftTemplate,t)).code).toBe(200);
    expect((await run(shifts.setShiftTemplate,{...t,endTime:'12:00'})).code).toBe(200);
    expect(await sql("SELECT id FROM shift_templates WHERE business_id=$1 AND agent_id=$2",[biz,agent])).toHaveLength(1);
    const [morning,afternoon]=await sql("INSERT INTO agent_shifts(agent_id,business_id,shift_date,status,scheduled_start) VALUES($1,$2,CURRENT_DATE,'scheduled','09:00'),($1,$2,CURRENT_DATE,'scheduled','15:00') RETURNING id",[agent,biz]);
    expect((await run(shifts.clockIn,{shiftId:afternoon.id})).data.data.id).toBe(afternoon.id);
    const one=(await run(shifts.startBreak)).data.data;
    expect((await run(shifts.endBreak,{shiftId:one.id,breakId:one.break_id})).code).toBe(200);
    const snapshot=(await sql('SELECT result_ciphertext FROM support_shift_break_completions WHERE break_id=$1',[one.break_id]))[0].result_ciphertext;
    expect(snapshot).toMatch(/^v2\./);
    expect(snapshot).not.toContain('clocked_in');
    expect(JSON.parse(decrypt(snapshot,{purpose:'jsonb',table:'support_shift_break_completions',column:'result_ciphertext',rowId:one.break_id})).id).toBe(one.id);
    expect(()=>decrypt(snapshot,{purpose:'jsonb',table:'support_shift_break_completions',column:'result_ciphertext',rowId:crypto.randomUUID()})).toThrow();
    const two=(await run(shifts.startBreak)).data.data;
    expect(two.break_id).not.toBe(one.break_id);
    expect((await run(shifts.endBreak,{shiftId:one.id,breakId:one.break_id})).code).toBe(200);
    expect((await sql("SELECT is_available FROM support_agents WHERE id=$1",[agent]))[0].is_available).toBe(false);
    const closed=(await run(shifts.clockOut,{shiftId:afternoon.id})).data.data;
    expect(closed.actual_clock_out).toBeTruthy();
    expect((await run(shifts.clockIn,{shiftId:morning.id})).data.data.id).toBe(morning.id);
    expect((await run(shifts.clockOut,{shiftId:afternoon.id})).data.data.id).toBe(afternoon.id);
    expect((await sql("SELECT actual_clock_out FROM agent_shifts WHERE id=$1",[morning.id]))[0].actual_clock_out).toBeNull();
  });
  test('SP61 acceptance once with one interrupted finalization', async()=>{
    const customer=(await sql("INSERT INTO users(email,password_hash,first_name,last_name) VALUES($1,'x','Synthetic','Customer') RETURNING id",[`${mark}-customer@example.invalid`]))[0].id;
    const caseId=(await sql("INSERT INTO support_conversations(business_id,customer_id,subject,status,priority,channel) VALUES($1,$2,'Synthetic','open','normal','email') RETURNING id",[biz,customer]))[0].id;
    const requestId=crypto.randomUUID();
    const sender=jest.spyOn(channelDelivery,'deliverSupportChannel').mockResolvedValue({status:'sent',provider:'resend',providerMessageId:'synthetic'});
    // Trigger a real PostgreSQL rollback once; sequence increments survive
    // rollback, so the exact same finalization can succeed on retry.
    await sql("CREATE SEQUENCE pass6_support_ack_once");
    await sql(`CREATE FUNCTION pass6_support_ack_fail_once() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.idempotency_key='${requestId}'::uuid AND NEW.status='sent' THEN IF nextval('pass6_support_ack_once')=1 THEN RAISE EXCEPTION 'synthetic acknowledgement interruption'; END IF; END IF; RETURN NEW; END $$`);
    await sql("CREATE TRIGGER pass6_support_ack_fail_once BEFORE UPDATE ON support_channel_deliveries FOR EACH ROW EXECUTE FUNCTION pass6_support_ack_fail_once()");
    try {
      const body={channel:'email',content:'Synthetic reply',subject:'Original synthetic subject',requestId};
      const r=await run(channels.sendConversationChannelMessage,body,{conversationId:caseId});
      expect(r.code).toBe(201);
      expect((await run(channels.sendConversationChannelMessage,body,{conversationId:caseId})).code).toBe(200);
      expect(sender).toHaveBeenCalledTimes(1);
      const stored=(await sql("SELECT d.id,d.status, m.status AS message_status, d.outbound_subject_ciphertext FROM support_channel_deliveries d JOIN support_conversation_messages m ON m.id=d.message_id WHERE d.idempotency_key=$1",[requestId]))[0];
      expect(stored).toMatchObject({status:'sent',message_status:'sent'});
      expect(stored.outbound_subject_ciphertext).toMatch(/^v2\./);
      expect(stored.outbound_subject_ciphertext).not.toContain('Original synthetic subject');
      const context={purpose:'messaging',table:'support_channel_deliveries',column:'outbound_subject_ciphertext',rowId:stored.id};
      expect(decrypt(stored.outbound_subject_ciphertext,context)).toBe('Original synthetic subject');
      expect(()=>decrypt(stored.outbound_subject_ciphertext,{...context,rowId:crypto.randomUUID()})).toThrow();
      // Normal failed attempt must retry the exact original encrypted
      // subject, not a later edit to the conversation subject.
      const retryKey=crypto.randomUUID();
      sender.mockResolvedValueOnce({status:'failed',provider:'resend',error:'synthetic failure'});
      const failed=await run(channels.sendConversationChannelMessage,{...body,requestId:retryKey,subject:'Retry original subject'},{conversationId:caseId});
      expect(failed.code).toBe(502);
      const retryDelivery=(await sql('SELECT id FROM support_channel_deliveries WHERE idempotency_key=$1',[retryKey]))[0].id;
      await sql("UPDATE support_conversations SET subject='Changed synthetic case subject' WHERE id=$1",[caseId]);
      const retried=await run(channels.retryConversationChannelDelivery,{}, {conversationId:caseId,deliveryId:retryDelivery});
      expect(retried.code).toBe(200);
      expect(sender.mock.calls.at(-1)[0]).toMatchObject({subject:'Retry original subject',idempotencyKey:retryKey});
      const duplicate=await run(channels.retryConversationChannelDelivery,{}, {conversationId:caseId,deliveryId:retryDelivery});
      expect(duplicate.data.data).not.toHaveProperty('outbound_subject_ciphertext');
    } finally {
      sender.mockRestore();
      await sql("DROP TRIGGER pass6_support_ack_fail_once ON support_channel_deliveries");
      await sql("DROP FUNCTION pass6_support_ack_fail_once()");
      await sql("DROP SEQUENCE pass6_support_ack_once");
      await sql("DELETE FROM support_conversation_messages WHERE conversation_id=$1",[caseId]).catch(()=>{});
      await sql("DELETE FROM support_conversations WHERE id=$1",[caseId]).catch(()=>{});
      await sql("DELETE FROM users WHERE id=$1",[customer]).catch(()=>{});
    }
  });
  test('SS51, SA51, SP62 and EM51 persist actual typed writes',async()=>{
    expect((await run(settings.createBreakType,{breakName:'Synthetic break',durationMinutes:10})).code).toBe(200);
    const cfg=await run(settings.getSupportSettings);
    expect(cfg.code).toBe(200);expect(cfg.data.data.breakTypes).toHaveLength(1);
    expect(cfg.data.data.breakTypes[0]).toMatchObject({break_name:'Synthetic break'});
    expect(cfg.data.data.breakTypes[0]).not.toHaveProperty('break_name_ciphertext');
    const storedBreak=(await sql('SELECT id,break_name_ciphertext FROM break_types WHERE business_id=$1',[biz]))[0];
    expect(storedBreak.break_name_ciphertext).toMatch(/^v2\./);
    const context={purpose:'identity',table:'break_types',column:'break_name_ciphertext',rowId:storedBreak.id};
    expect(decrypt(storedBreak.break_name_ciphertext,context)).toBe('Synthetic break');
    expect(()=>decrypt(storedBreak.break_name_ciphertext,{...context,rowId:crypto.randomUUID()})).toThrow();
    expect((await run(settings.createBreakType,{breakName:'Synthetic break',durationMinutes:10})).code).toBe(409);
    expect((await run(agents.updateAgentStatus,{status:'paused'})).code).toBe(200);
    expect((await run(agents.setAgentAvailability,{isAvailable:false},{businessId:undefined})).code).toBe(200);
    expect((await run(agents.setAgentAvailability,{isAvailable:true},{businessId:'-1'})).code).toBe(404);
    expect((await sql('SELECT is_available FROM support_agents WHERE id=$1',[agent]))[0].is_available).toBe(false);
    const r=await run(reminders.createReminder,{note:'Synthetic',dueAt:new Date(Date.now()+60000).toISOString()},{conversationId:first});
    expect(r.code).toBe(201);
    const id=r.data.data.id;
    expect((await run(reminders.updateReminder,{status:'completed'},{reminderId:id})).code).toBe(200);
    expect((await sql('SELECT completed_by FROM support_follow_up_reminders WHERE id=$1',[id]))[0].completed_by).toBe(user);
    const secondReminder=await run(reminders.createReminder,{dueAt:new Date(Date.now()+60000).toISOString()},{conversationId:first});
    const cancelId=secondReminder.data.data.id;
    expect((await run(reminders.updateReminder,{status:'cancelled'},{reminderId:cancelId})).code).toBe(200);
    expect((await sql('SELECT status,completed_by,completed_at FROM support_follow_up_reminders WHERE id=$1',[cancelId]))[0]).toEqual({status:'cancelled',completed_by:null,completed_at:null});
    const key=mark+'-email';
    await enqueueSupportEmail({conversationId:first,kind:'test',to:'fake@example.invalid',subject:'Synthetic',text:'test',idempotencyKey:key});
    email.sendEmail.mockResolvedValue({success:true,id:'fake-id'});
    await sql("CREATE SEQUENCE pass6_outbox_ack_once");
    await sql(`CREATE FUNCTION pass6_outbox_ack_fail_once() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.idempotency_key='${key}' AND NEW.status='sent' THEN IF nextval('pass6_outbox_ack_once')=1 THEN RAISE EXCEPTION 'synthetic outbox finalization failure'; END IF; END IF; RETURN NEW; END $$`);
    await sql("CREATE TRIGGER pass6_outbox_ack_fail_once BEFORE UPDATE ON support_email_outbox FOR EACH ROW EXECUTE FUNCTION pass6_outbox_ack_fail_once()");
    try {
      email.sendEmail.mockClear();
      await processSupportEmailOutbox();
      expect(email.sendEmail).toHaveBeenCalledTimes(1);
    } finally {
      await sql("DROP TRIGGER pass6_outbox_ack_fail_once ON support_email_outbox");
      await sql("DROP FUNCTION pass6_outbox_ack_fail_once()");
      await sql("DROP SEQUENCE pass6_outbox_ack_once");
    }
    expect((await sql("SELECT status FROM support_email_outbox WHERE idempotency_key=$1",[key]))[0].status).toBe('sent');
  });
  test('business SLA policy saves are versioned, audited, and apply only to future case cycles', async()=>{
    const oldCase=(await sql("INSERT INTO support_conversations(business_id,customer_id,subject,status,priority,area) VALUES($1,$2,'Synthetic policy case','open','low','business') RETURNING id,sla_due_at,sla_first_response_target,sla_resolution_target",[biz,user]))[0];
    const created=await run(settings.setSLATarget,{priority:'low',firstResponseTargetMinutes:125,resolutionTargetHours:3,expectedTarget:null});
    expect(created.code).toBe(200);
    expect(created.data.data).toMatchObject({priority:'low',first_response_target_minutes:125,resolution_target_hours:3,active:true});
    const original=created.data.data;
    expect(original.version_token).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/);
    const listed=await run(settings.getSLATargets);
    expect(listed.data.data.find(row=>row.priority==='low')).toEqual(original);
    expect((await run(settings.setSLATarget,{priority:'low',firstResponseTargetMinutes:140,resolutionTargetHours:4,expectedTarget:null})).code).toBe(409);
    const updated=await run(settings.setSLATarget,{priority:'low',firstResponseTargetMinutes:95,resolutionTargetHours:2,
      expectedTarget:{id:original.id,versionToken:original.version_token}});
    expect(updated.code).toBe(200);
    expect(updated.data.data.version_token).not.toBe(original.version_token);
    expect((await run(settings.setSLATarget,{priority:'low',firstResponseTargetMinutes:30,resolutionTargetHours:1,
      expectedTarget:{id:original.id,versionToken:original.version_token}})).code).toBe(409);
    const current=(await sql("SELECT id,sla_due_at,sla_first_response_target,sla_resolution_target FROM support_conversations WHERE id=$1",[oldCase.id]))[0];
    expect(current).toEqual(oldCase);
    const fresh=(await sql(`INSERT INTO support_conversations(business_id,customer_id,subject,status,priority,area)
      VALUES($1,$2,'Synthetic future case','open','low','business')
      RETURNING (EXTRACT(epoch FROM (sla_first_response_target-created_at))/60)::int AS reply_minutes,
        (EXTRACT(epoch FROM (sla_resolution_target-created_at))/3600)::int AS resolution_hours,
        (EXTRACT(epoch FROM (sla_due_at-(created_at AT TIME ZONE 'UTC')))/60)::int AS claim_minutes`,[biz,user]))[0];
    expect(fresh).toMatchObject({reply_minutes:95,resolution_hours:2});
    expect(fresh.claim_minutes).toBeLessThanOrEqual(95);
    const audit=await sql(`SELECT before_state,after_state FROM business_audit_log
      WHERE business_id=$1 AND action='business.support.sla_target.updated' AND target_id=$2 ORDER BY created_at,id`,[biz,original.id]);
    expect(audit).toHaveLength(2);
    expect(audit[0].before_state).toBeNull();
    expect(audit[0].after_state.first_response_target_minutes).toBe(125);
    expect(audit[1].before_state.first_response_target_minutes).toBe(125);
    expect(audit[1].after_state.first_response_target_minutes).toBe(95);
  });

});
