'use strict';
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
const { disposableDatabaseOptIn }=require('./helpers/statementTestDatabase');
const url=disposableDatabaseOptIn('CUSTOMER360_TEST_DATABASE_URL');
if(url) process.env.DATABASE_URL=url;
const crypto=require('crypto');
jest.mock('../services/socketService',()=>({broadcastToConversation:jest.fn(),broadcastToUser:jest.fn()}));
jest.mock('../services/websocketService',()=>({broadcastToTicket:jest.fn(),notifyAgent:jest.fn(),broadcastToAdmins:jest.fn()}));
jest.mock('../utils/storage',()=>({...jest.requireActual('../utils/storage'),
  uploadFile:jest.fn(),getSignedDownloadUrl:jest.fn(async key=>'/api/storage/files/'+key+'?exp='+(Math.floor(Date.now()/1000)+900)+'&sig='+'a'.repeat(64)),deleteFile:jest.fn(async()=>{})
}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn(async()=>({success:true}))}));
jest.mock('../services/supportNotificationService',()=>({notifySupportStaff:jest.fn(async()=>({success:true}))}));
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn(async()=>{})}));
jest.mock('../services/supportRoutingService',()=>({getLiveAvailability:jest.fn()}));
const db=require('../db'), msg=require('../controllers/conversationMessageController');
const cases=require('../controllers/supportCasesController'), routing=require('../controllers/supportRoutingController');
const teams=require('../controllers/supportTeamsController'), qa=require('../controllers/supportQualityController');
const callbacks=require('../controllers/supportCallbackController'), prefs=require('../controllers/emailPreferencesController');
const storage=require('../utils/storage'), sock=require('../services/socketService');
const employer=require('../services/supportEmployerService'), routeService=require('../services/supportRoutingService');
const notice=require('../services/supportNotificationService');
const sql=async(q,p=[])=> (await db.query(q,p)).rows;
async function response(handler,req){
 const res={code:200,data:null,status(n){this.code=n;return this;},json(data){this.data=data;return this;}};
 await handler(req,res,e=>{throw e;});return res;
}
(url?describe:describe.skip)('independent support workflow regression (real migrated PostgreSQL)',()=>{
 let admin,customer,staff,biz,agent,agent2,caseId;
 const mkUser=async()=> (await sql("INSERT INTO users(email,password_hash,first_name,last_name) VALUES($1,'x','Synthetic','Audit') RETURNING id",[`${crypto.randomUUID()}@example.invalid`]))[0].id;
 const mkCase=async()=> (await sql("INSERT INTO support_conversations(business_id,customer_id,subject,status,priority) VALUES($1,$2,'synthetic','open','normal') RETURNING id",[biz,customer]))[0].id;
 async function run(fn,body={},params={},query={},user=admin){
  return response(fn,{user:{id:user,role:user===admin?'super_admin':'customer'},params:{businessId:String(biz),conversationId:caseId,...params},body,query,get:()=>null});
 }
 beforeAll(async()=>{
   admin=await mkUser();customer=await mkUser();staff=await mkUser();
   biz=(await sql("INSERT INTO businesses(user_id,business_name,timezone) VALUES($1,'Synthetic independent','UTC') RETURNING id",[admin]))[0].id;
   const emp=await employer.ensureBusinessEmployer(biz);
   agent=(await sql("INSERT INTO support_agents(business_id,user_id,employer_id,status,is_available,max_concurrent_chats) VALUES($1,$2,$3,'active',true,1) RETURNING id",[biz,staff,emp]))[0].id;
   agent2=(await sql("INSERT INTO support_agents(business_id,user_id,employer_id,status,is_available,max_concurrent_chats) VALUES($1,$2,$3,'active',true,1) RETURNING id",[biz,admin,emp]))[0].id;
   caseId=await mkCase();
 });
 afterAll(async()=>{if(biz) await db.query('DELETE FROM businesses WHERE id=$1',[biz]).catch(()=>{});for(const id of [admin,customer,staff]) if(id) await db.query('DELETE FROM users WHERE id=$1',[id]).catch(()=>{});await db.end();});
 test('SUP001/002/034: staff read marks customer/guest but not outbound; original redaction content is excluded',async()=>{
   const [out]=(await sql("INSERT INTO support_conversation_messages(conversation_id,sender_id,message_type,content,is_agent,read_by_recipient) VALUES($1,$2,'text','staff',true,false) RETURNING id",[caseId,staff]));
   const [guest]=(await sql("INSERT INTO support_conversation_messages(conversation_id,sender_id,message_type,content,is_agent,read_by_recipient) VALUES($1,NULL,'text','guest',false,false) RETURNING id",[caseId]));
   const [redacted]=(await sql("INSERT INTO support_conversation_messages(conversation_id,sender_id,message_type,content,is_agent,original_content,redacted_at,read_by_recipient) VALUES($1,$2,'text','[redacted]',false,'private original',NOW(),true) RETURNING id",[caseId,customer]));
   expect((await run(msg.markAsRead,{}, {messageId:out.id})).code).toBe(403);
   expect((await run(msg.getUnreadCount)).data.data.unreadCount).toBe(1);
   expect((await run(msg.markAllAsRead)).code).toBe(200);
   expect((await sql('SELECT read_by_recipient FROM support_conversation_messages WHERE id=$1',[guest.id]))[0].read_by_recipient).toBe(true);
   expect((await sql('SELECT read_by_recipient FROM support_conversation_messages WHERE id=$1',[out.id]))[0].read_by_recipient).toBe(false);
   const hist=await run(msg.getMessages);
   expect(hist.data.data.find(r=>r.id===redacted.id)).not.toHaveProperty('original_content');
   expect((await run(cases.getMyCase,{},{caseId},{},customer)).code).toBe(200);
   expect((await sql('SELECT read_by_recipient FROM support_conversation_messages WHERE id=$1',[out.id]))[0].read_by_recipient).toBe(true);
 });
 test('SUP003–007: state race and committed upload with broadcast fault, customer sees exact existing unexpired bearer, never reminted',async()=>{
   const file={buffer:Buffer.from('synthetic'),mimetype:'text/plain',originalname:'sample.txt'};
   const upload=()=>response(msg.addAttachment,{params:{businessId:String(biz),conversationId:caseId},user:{id:admin,role:'super_admin'},body:{attachmentName:'sample.txt'},file});
   storage.uploadFile.mockImplementationOnce(async()=>{await sql("UPDATE support_conversations SET status='resolved',resolved_at=NOW() WHERE id=$1",[caseId]);return 'support-conversations/race.txt';});
   expect((await upload()).code).toBe(409);
   expect(storage.deleteFile).toHaveBeenCalledWith('support-conversations/race.txt');
   await sql("UPDATE support_conversations SET status='open',resolved_at=NULL WHERE id=$1",[caseId]);
   storage.uploadFile.mockResolvedValueOnce('support-conversations/valid.txt');
   sock.broadcastToConversation.mockImplementationOnce(()=>{throw Error('synthetic broadcast outage');});
   const added=await upload();expect(added.code).toBe(200);expect(added.data.data.is_agent).toBe(true);
   expect(storage.deleteFile).not.toHaveBeenCalledWith('support-conversations/valid.txt');
   const stored=(await sql('SELECT attachment_url FROM support_conversation_messages WHERE id=$1',[added.data.data.id]))[0].attachment_url;
   expect(stored).toBe(added.data.data.attachment_url);
   const signingCalls=storage.getSignedDownloadUrl.mock.calls.length;
   const customerView=await run(cases.getMyCase,{},{caseId},{},customer);
   expect(customerView.data.messages.find(r=>r.id===added.data.data.id)).toMatchObject({is_from_admin:true,attachment_url:stored});
   const staffView=await run(msg.getMessages);expect(staffView.data.data.find(r=>r.id===added.data.data.id)).toMatchObject({attachment_url:stored});
   const token=crypto.randomUUID()+crypto.randomUUID();
   await sql("UPDATE support_conversations SET access_token_hash=$2 WHERE id=$1",[caseId,require('../services/supportCaseService').hashCaseAccessToken(token)]);
   const guestView=await response(cases.getGuestCase,{params:{caseId},get:()=>token,query:{}});
   expect(guestView.data.messages.find(r=>r.id===added.data.data.id)).toMatchObject({attachment_url:stored});
   expect(storage.getSignedDownloadUrl).toHaveBeenCalledTimes(signingCalls);
   await sql("UPDATE support_conversation_messages SET expires_at=NOW()-interval '1 second' WHERE id=$1",[added.data.data.id]);
   const expired=await run(cases.getMyCase,{},{caseId},{},customer);
   expect(expired.data.messages.find(r=>r.id===added.data.data.id)).toMatchObject({attachment_url:null,attachment_name:null});
   expect(storage.getSignedDownloadUrl).toHaveBeenCalledTimes(signingCalls);
 });
 test('SUP008/009: external payload immutable, deleted message counters recounted',async()=>{
   const [external]=await sql("INSERT INTO support_conversation_messages(conversation_id,sender_id,message_type,content,is_agent) VALUES($1,$2,'outbound_channel','immutable',true) RETURNING id",[caseId,admin]);
   expect((await run(msg.editMessage,{content:'changed'},{messageId:external.id})).code).toBe(409);
   const [later]=await sql("INSERT INTO support_conversation_messages(conversation_id,sender_id,message_type,content,is_agent,created_at) VALUES($1,$2,'text','latest',false,NOW()+interval '1 hour') RETURNING id",[caseId,admin]);
   expect((await run(msg.deleteMessage,{},{messageId:later.id})).code).toBe(200);
   const [counts]=await sql("SELECT message_count,customer_message_count,agent_message_count,last_message_at=(SELECT MAX(created_at) FROM support_conversation_messages WHERE conversation_id=$1) AS latest_ok FROM support_conversations WHERE id=$1",[caseId]);
   const [actual]=await sql("SELECT count(*)::int AS message_count,count(*) FILTER(WHERE is_agent IS TRUE)::int AS agent_message_count,count(*) FILTER(WHERE is_agent IS NOT TRUE)::int AS customer_message_count FROM support_conversation_messages WHERE conversation_id=$1",[caseId]);
   expect(counts).toEqual({...actual,latest_ok:true});
 });
 test('SUP010–012: manual dispatch races for final slot; reassignment and terminal transition keep ledger/queue coherent',async()=>{
   const one=await mkCase(),two=await mkCase();
   for(const id of [one,two]) await sql("INSERT INTO support_queue(business_id,conversation_id,status,priority) VALUES($1,$2,'waiting','normal')",[biz,id]);
   routeService.getLiveAvailability.mockResolvedValue({liveAgents:[{id:agent},{id:agent2}]});
   const result=await Promise.all([run(routing.assignToAgent,{agentId:agent},{ticketId:one}),run(routing.assignToAgent,{agentId:agent},{ticketId:two})]);
   expect(result.map(x=>x.code).sort()).toEqual([200,409]);
   const won=result[0].code===200?one:two;
   expect((await run(routing.assignToAgent,{agentId:agent2},{ticketId:won})).code).toBe(200);
   expect(await sql("SELECT agent_id FROM conversation_assignments WHERE conversation_id=$1 AND status='active'",[won])).toEqual([{agent_id:agent2}]);
   expect((await sql("SELECT routed_to_agent_id FROM support_queue WHERE conversation_id=$1",[won]))[0].routed_to_agent_id).toBe(agent2);
   expect((await run(routing.updateStatus,{status:'resolved'},{ticketId:won})).code).toBe(200);
   expect(await sql("SELECT id FROM conversation_assignments WHERE conversation_id=$1 AND status='active'",[won])).toHaveLength(0);
   expect((await sql("SELECT status FROM support_queue WHERE conversation_id=$1",[won]))[0].status).toBe('removed');
 });
 test('SUP013–016: callback replay, phone minimization, paging and owner retained',async()=>{
   const body={clientRequestId:crypto.randomUUID(), timezone:'UTC',requested_window:'Tomorrow',channel:'in_app'};
   const first=await run(callbacks.requestCallback,body,{},{},customer);
   const replay=await run(callbacks.requestCallback,body,{},{},customer);
   expect([first.code,replay.code]).toEqual([201,200]);expect(first.data.callback.phone).toBeNull();
   expect(notice.notifySupportStaff).toHaveBeenCalledTimes(1);
   expect((await run(callbacks.requestCallback,{...body,requested_window:'Different'},{},{},customer)).code).toBe(409);
   await sql("INSERT INTO support_callback_requests(user_id,timezone,requested_window,channel) SELECT $1,'UTC','Tomorrow','in_app' FROM generate_series(1,51)",[customer]);
   const page1=await run(callbacks.listMyCallbacks,{},{},{},customer);
   const page2=await run(callbacks.listMyCallbacks,{},{},{before:page1.data.nextBefore},customer);
   expect(new Set([...page1.data.callbacks,...page2.data.callbacks].map(r=>r.id)).size).toBe(52);
   expect((await run(callbacks.updateCallback,{status:'contacted',agentId:agent},{id:body.clientRequestId})).code).toBe(200);
   expect((await run(callbacks.updateCallback,{status:'completed',agentId:agent2},{id:body.clientRequestId})).data.callback.agent_id).toBe(agent);
 });
 test('SUP017/018: team membership and skills reactivate/upsert',async()=>{
   const [team]=await sql("INSERT INTO support_teams(business_id,team_name) VALUES($1,'Independent') RETURNING id",[biz]);
   const first=await run(teams.addMember,{agentId:agent},{teamId:team.id});expect(first.code).toBe(200);
   expect((await run(teams.removeMember,{},{memberId:first.data.data.id})).code).toBe(200);
   expect((await run(teams.addMember,{agentId:agent},{teamId:team.id})).data.data).toMatchObject({id:first.data.data.id,is_active:true,left_at:null});
   expect((await run(teams.addSkill,{skillName:'billing',minProficiencyLevel:'beginner'},{teamId:team.id})).code).toBe(200);
   expect((await run(teams.addSkill,{skillName:'billing',minProficiencyLevel:'expert'},{teamId:team.id})).data.data.min_proficiency_level).toBe('expert');
 });
 test('SUP030/031: missing preference row and concurrent token consume are durable',async()=>{
   await sql('DELETE FROM notification_preferences WHERE user_id=$1',[customer]);
   expect((await run(prefs.unsubscribeFromAll,{},{},{},customer)).code).toBe(200);
   expect((await sql('SELECT unsubscribe_all FROM notification_preferences WHERE user_id=$1',[customer]))[0].unsubscribe_all).toBe(true);
   await run(prefs.resubscribeAll,{},{},{},customer);
   const token=await prefs.generateUnsubscribeToken(customer);
   const consumes=await Promise.all([run(prefs.confirmUnsubscribe,{},{token}),run(prefs.confirmUnsubscribe,{},{token})]);
   expect(consumes.map(r=>r.code).sort()).toEqual([200,404]);
   await run(prefs.resubscribeAll,{},{},{},customer);
   expect((await run(prefs.confirmUnsubscribe,{},{token})).code).toBe(404);
   expect((await sql('SELECT unsubscribe_all FROM notification_preferences WHERE user_id=$1',[customer]))[0].unsubscribe_all).toBe(false);
 });
 test('SUP032/033: historical agent cannot grade own completed transcript; active case rejected',async()=>{
   const id=await mkCase();
   await sql("INSERT INTO support_conversation_messages(conversation_id,sender_id,message_type,content,is_agent) VALUES($1,$2,'text','prior staff',true)",[id,admin]);
   expect((await run(qa.saveReview,{score:90},{conversationId:id})).code).toBe(409);
   await sql("UPDATE support_conversations SET status='resolved',resolved_at=NOW(),agent_id=$2 WHERE id=$1",[id,agent]);
   expect((await run(qa.saveReview,{score:90},{conversationId:id})).code).toBe(409);
   const reopened=await mkCase();
   await sql("UPDATE support_conversations SET status='resolved',resolved_at=NOW() WHERE id=$1",[reopened]);
   const lock=await db.connect();
   try {
     await lock.query('BEGIN');
     await lock.query("UPDATE support_conversations SET status='open',resolved_at=NULL WHERE id=$1",[reopened]);
     const review=run(qa.saveReview,{score:90},{conversationId:reopened});
     await new Promise(resolve=>setTimeout(resolve,30));
     await lock.query('COMMIT');
     expect((await review).code).toBe(409);
     expect(await sql('SELECT id FROM support_conversation_qa_reviews WHERE conversation_id=$1',[reopened])).toHaveLength(0);
   } finally {await lock.query('ROLLBACK').catch(()=>{});lock.release();}
 });
});
