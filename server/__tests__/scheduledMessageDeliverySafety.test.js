'use strict';

jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.unmock('../utils/transaction');
jest.mock('../services/contactMaskingService',()=>({evaluate:jest.fn(async()=>({mask:false})),hasContactDetails:jest.fn(()=>false),maskContactDetails:jest.fn(x=>x)}));
jest.mock('../services/socketService',()=>({broadcastToConversation:jest.fn(),broadcastToUser:jest.fn()}));
jest.mock('../services/messageNotificationService',()=>({enqueueMessageNotifications:jest.fn(async()=>[])}));
const fs=require('fs'),path=require('path');
// Resolve actual HTTP fixture dependencies with Node's package-local
// resolution (superagent has its own MIME version); no HTTP mocks.
const nativeRequire=process.getBuiltinModule('module').createRequire;
const express=nativeRequire(require.resolve('express/package.json'))('express');
const request=nativeRequire(require.resolve('supertest/package.json'))('supertest');
const db=require('../db'),sockets=require('../services/socketService'),{enqueueMessageNotifications}=require('../services/messageNotificationService');
const composer=require('../controllers/messageComposerController'),{deliverDueScheduledMessages}=require('../services/scheduledMessageDelivery');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const customer=uuid(1),helper=uuid(2),viewOnly=uuid(3),rep=uuid(4),inactive=uuid(5),conv=uuid(10),viewConv=uuid(11),repConv=uuid(12),inactiveConv=uuid(13);
const future=()=>new Date(Date.now()+60*60*1000).toISOString();
function app(){
 const a=express();a.use(express.json());a.use((req,res,next)=>{req.user={id:req.headers['x-fixture-user']||helper};next();});
 a.post('/threads/:conversationId/scheduled',composer.createScheduled);
 a.get('/threads/:conversationId/scheduled',composer.listScheduled);
 a.put('/threads/:conversationId/scheduled/:scheduledId',composer.updateScheduled);
 a.delete('/threads/:conversationId/scheduled/:scheduledId',composer.cancelScheduled);
 a.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message,code:error.code}));return a;
}
beforeEach(()=>{jest.clearAllMocks();});
test('source compatibility: canonical view vs reply query, locked scoped pending update and time-only exact body',async()=>{
 let stored='already &amp; escaped';
 db.query.mockImplementation(async(sql,p)=>{
  if(sql.includes('SELECT c.customer_id'))return {rows:[{status:'active'}]};
  if(sql.includes('SELECT * FROM scheduled_messages'))return {rows:[{id:uuid(20),conversation_id:conv,sender_id:helper,
    content:stored,attachments:[],metadata:{},scheduled_for:future(),status:'pending'}]};
  if(sql.includes('UPDATE scheduled_messages')){
   expect(sql).toContain("conversation_id = $4 AND sender_id = $5 AND status = 'pending'");
   expect(p[0]).toBe(stored);return {rows:[{id:uuid(20),content:p[0],status:'pending'}]};
  }
  return {rows:[]};
 });
 db.connect.mockResolvedValue({query:(...a)=>db.query(...a),release:()=>{}});
 const res=await request(app()).put('/threads/'+conv+'/scheduled/'+uuid(20)).send({scheduled_for:future()});
 expect(res.status).toBe(200);expect(res.body.content).toBe(stored);
 const queries=db.query.mock.calls.map(([sql])=>sql);
 expect(queries.find(sql=>sql.includes('SELECT c.customer_id'))).toContain("messages.reply");
 expect(queries.find(sql=>sql.includes('SELECT * FROM scheduled_messages'))).toContain('FOR UPDATE');
 expect(queries).toContain('COMMIT');
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PostgreSQL savepoint isolates failed row; no phantom fanout, same-intent replay, scope/revocation, pending edit fence',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 try{
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  await pg.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,is_active bool DEFAULT true,deleted_at timestamptz);
   CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,business_name text,is_active bool DEFAULT true);
   CREATE TABLE jobs(id uuid PRIMARY KEY);
   CREATE TABLE conversations(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,business_id bigint,job_id uuid,status text,archived_at timestamptz,last_message_at timestamptz,updated_at timestamptz,created_at timestamptz);
   CREATE TABLE messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id uuid,sender_id uuid,content text CHECK(content<>'synthetic SQL failure'),message_type text,attachments jsonb NOT NULL DEFAULT '[]',metadata jsonb NOT NULL DEFAULT '{}',client_message_id uuid,created_at timestamptz DEFAULT NOW(),deleted_at timestamptz);
   CREATE UNIQUE INDEX uq_messages_conversation_client_id ON messages(conversation_id,client_message_id) WHERE client_message_id IS NOT NULL;
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
   INSERT INTO team_roles VALUES(1,'view'),(2,'reply');
   INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.view_all'),(4,'messages.reply');
   INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(2,1,true),(2,2,true),(2,4,true);
  `);
  await pg.exec(file('20261207142001_msg_slice_c_scheduled_messages.sql'));
  await pg.exec(file('20261231171040_independent_msg_schedule_retry.sql'));
  await pg.exec(file('285_user_blocks_and_reports.sql'));
  await pg.exec(file('20261207145000_msg_trust_safety.sql'));
  await pg.exec(file('219_business_messaging.sql'));await pg.exec(file('233_business_conversation_legacy_link.sql'));
  for(const id of [customer,helper,viewOnly,rep,inactive])await pg.query("INSERT INTO users(id,first_name,last_name) VALUES($1,'Fixture','User')",[id]);
  await pg.query('UPDATE users SET is_active=false WHERE id=$1',[inactive]);
  await pg.query("INSERT INTO businesses VALUES(1,$1,'Fixture business',true)",[helper]);
  await pg.query("INSERT INTO business_members VALUES(1,1,$1,'view','active',null,null),(2,1,$2,'reply','active',null,null)",[viewOnly,rep]);
  for(const [id,sender,b] of [[conv,helper,null],[viewConv,viewOnly,1],[repConv,rep,1],[inactiveConv,inactive,null]])
   await pg.query("INSERT INTO conversations VALUES($1,$2,$3,$4,null,'active',null,null,NOW(),NOW())",[id,customer,sender,b]);
  // Actual PG commands BEGIN/SAVEPOINT/ROLLBACK/COMMIT, synthetic DB adapter.
  let committed=false,injectCancellation=null;
  db.query.mockImplementation(async(sql,p)=>{
   if(sql==='BEGIN')committed=false;
   if(injectCancellation&&sql.includes('UPDATE scheduled_messages')&&sql.includes('SET content')){
    const id=injectCancellation;injectCancellation=null;
    await pg.query("UPDATE scheduled_messages SET status='cancelled' WHERE id=$1",[id]);
   }
   const result=await pg.query(sql,p);
   if(sql==='COMMIT')committed=true;
   return result;
  });
  db.connect.mockResolvedValue({query:(...a)=>db.query(...a),release:()=>{}});
  sockets.broadcastToConversation.mockImplementation(()=>expect(committed).toBe(true));
  enqueueMessageNotifications.mockImplementation(async({messageId})=>{
   expect(committed).toBe(true);
   expect((await pg.query('SELECT id FROM messages WHERE id=$1',[messageId])).rows).toHaveLength(1);
   return [];
  });
  const a=app(),post=(id,user,body)=>request(a).post('/threads/'+id+'/scheduled').set('x-fixture-user',user).send(body);
  expect((await post(viewConv,viewOnly,{content:'not reply authorized',scheduled_for:future()})).status).toBe(403);
  const normal=await post(conv,helper,{content:'A & B',scheduled_for:future()});expect(normal.status).toBe(201);
  expect(normal.body.content).toBe('A &amp; B');
  const updateUrl='/threads/'+conv+'/scheduled/'+normal.body.id;
  expect((await request(a).put(updateUrl).send({scheduled_for:future()})).body.content).toBe('A &amp; B');
  const location=await post(conv,helper,{content:'',metadata:{kind:'location',location:{latitude:1,longitude:2}},scheduled_for:future()});
  expect(location.status).toBe(201);
  expect((await request(a).put('/threads/'+conv+'/scheduled/'+location.body.id).send({scheduled_for:future()})).status).toBe(200);
  injectCancellation=normal.body.id;
  expect((await request(a).put(updateUrl).send({content:'must not overwrite terminal',scheduled_for:future()})).status).toBe(404);
  expect((await pg.query('SELECT status,content FROM scheduled_messages WHERE id=$1',[normal.body.id])).rows[0]).toEqual({status:'cancelled',content:'A &amp; B'});
  // Canonical view-only holder retains list/cancel for their previously
  // stored pending schedule; reply authority is required only to create/edit/send.
  const {rows:[oldView]}=await pg.query("INSERT INTO scheduled_messages(conversation_id,sender_id,content,scheduled_for) VALUES($1,$2,'old pending',NOW()+INTERVAL '1 hour') RETURNING id",[viewConv,viewOnly]);
  expect((await request(a).get('/threads/'+viewConv+'/scheduled').set('x-fixture-user',viewOnly)).body).toHaveLength(1);
  expect((await request(a).put('/threads/'+viewConv+'/scheduled/'+oldView.id).set('x-fixture-user',viewOnly).send({content:'new'})).status).toBe(403);
  expect((await request(a).delete('/threads/'+viewConv+'/scheduled/'+oldView.id).set('x-fixture-user',viewOnly)).status).toBe(200);

  // Workspace UUID is an alias only when the exact business/customer link
  // and BOTH current assignment/canonical scopes authorize the actor.
  await pg.query("INSERT INTO businesses VALUES(2,$1,'Other fixture business',true)",[rep]);
  for(const [aliasId,business,aliasCustomer,assigned,type] of [
   [uuid(201),1,customer,rep,'customer'],
   [uuid(202),2,customer,rep,'customer'],
   [uuid(203),1,helper,rep,'customer'],
   [uuid(204),1,customer,helper,'customer'],
   [uuid(205),1,null,rep,'team'],
  ])await pg.query("INSERT INTO business_conversations(id,business_id,conversation_type,customer_id,customer_email,created_by_id,assigned_to_user_id,legacy_conversation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
   [aliasId,business,type,aliasCustomer,aliasCustomer?'fixture@example.invalid':null,helper,assigned,repConv]);
  for(const aliasId of [uuid(202),uuid(203),uuid(204),uuid(205)]){
   expect((await post(aliasId,rep,{content:'wrong alias',scheduled_for:future()})).status).toBe(403);
   expect((await request(a).get('/threads/'+aliasId+'/scheduled').set('x-fixture-user',rep)).status).toBe(403);
  }
  const aliasSchedule=await post(uuid(201),rep,{content:'alias & body',scheduled_for:future()});
  expect(aliasSchedule.status).toBe(201);expect(aliasSchedule.body.conversation_id).toBe(repConv);
  expect(aliasSchedule.body.content).toBe('alias &amp; body');
  const aliasUrl='/threads/'+uuid(201)+'/scheduled/'+aliasSchedule.body.id;
  expect((await request(a).put(aliasUrl).set('x-fixture-user',rep).send({scheduled_for:future()})).body.content).toBe('alias &amp; body');
  await pg.query("UPDATE business_members SET role='view' WHERE member_id=$1",[rep]);
  expect((await request(a).put(aliasUrl).set('x-fixture-user',rep).send({content:'no reply'})).status).toBe(403);
  expect((await request(a).delete(aliasUrl).set('x-fixture-user',rep)).status).toBe(200);
  await pg.query("UPDATE business_members SET role='reply' WHERE member_id=$1",[rep]);

  // First valid write followed by actual PG CHECK failure. Prior success
  // must survive the per-row rollback, and only committed row fans out.
  async function due(thread,user,text,at,key=uuid(Math.floor(Math.random()*100000)+1000)){
   return (await pg.query('INSERT INTO scheduled_messages(conversation_id,sender_id,content,scheduled_for,client_message_id) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [thread,user,text,at,key])).rows[0];
  }
  const at=new Date(Date.now()-120000).toISOString(),later=new Date(Date.now()-60000).toISOString();
  const good=await due(conv,helper,'first valid',at,uuid(60));
  const bad=await due(conv,helper,'synthetic SQL failure',later,uuid(61));
  const first=await deliverDueScheduledMessages(db,{conversationId:conv});
  expect(first).toEqual({delivered:1,failed:1});
  expect((await pg.query('SELECT id,status FROM scheduled_messages WHERE id IN($1,$2) ORDER BY id',[good.id,bad.id])).rows
    .reduce((map,r)=>({...map,[r.id]:r.status}),{})).toEqual({[good.id]:'sent',[bad.id]:'pending'});
  expect((await pg.query('SELECT content FROM messages')).rows.map(r=>r.content)).toEqual(['first valid']);
  expect(sockets.broadcastToConversation).toHaveBeenCalledTimes(1);
  expect(enqueueMessageNotifications).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls.some(([sql])=>sql==='ROLLBACK TO SAVEPOINT scheduled_delivery_row')).toBe(true);
  await pg.exec('ALTER TABLE messages DROP CONSTRAINT messages_content_check');
  expect((await pg.query('SELECT status,attempt_count,next_attempt_at>NOW() AS delayed FROM scheduled_messages WHERE id=$1',[bad.id])).rows[0]).toEqual({status:'pending',attempt_count:1,delayed:true});
  expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:0,failed:0});
  expect((await pg.query("UPDATE scheduled_messages SET next_attempt_at=NOW()-interval '1 second' WHERE id=$1 AND attempt_count=1 AND next_attempt_at>NOW() RETURNING id",[bad.id])).rows).toEqual([{id:bad.id}]);
  expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:1,failed:0});
  expect((await pg.query('SELECT count(*)::int AS n FROM messages')).rows[0].n).toBe(2);

  // Existing same-key exact authorized message may be adopted, but not
  // different actor/body. No new message, no conflict fanout.
  const same=await due(conv,helper,'same replay',at,uuid(62));
  await pg.query("INSERT INTO messages(conversation_id,sender_id,content,message_type,client_message_id) VALUES($1,$2,'same replay','text',$3)",[conv,helper,same.client_message_id]);
  const mismatch=await due(conv,helper,'other body',later,uuid(63));
  await pg.query("INSERT INTO messages(conversation_id,sender_id,content,message_type,client_message_id) VALUES($1,$2,'other body','text',$3)",[conv,customer,mismatch.client_message_id]);
  expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:1,failed:1});
  expect((await pg.query('SELECT status FROM scheduled_messages WHERE id=$1',[same.id])).rows[0].status).toBe('sent');
  expect((await pg.query('SELECT status,failure_reason FROM scheduled_messages WHERE id=$1',[mismatch.id])).rows[0]).toEqual({status:'failed',failure_reason:'scheduled_message_replay_conflict'});
  expect(enqueueMessageNotifications).toHaveBeenCalledTimes(3);
  expect((await pg.query('SELECT count(*)::int AS n FROM messages')).rows[0].n).toBe(4);

  // Membership expired after previously authorized scheduling, view-only
  // and inactive sender must fail before actual message insertion.
  const expiry=await due(repConv,rep,'expired member body',at,uuid(64));
  await pg.query("UPDATE business_members SET expires_at=NOW()-INTERVAL '1 day' WHERE member_id=$1",[rep]);
  const view=await due(viewConv,viewOnly,'no reply body',at,uuid(65));
  const deactivated=await due(inactiveConv,inactive,'inactive sender body',at,uuid(66));
  for(const [thread,row] of [[repConv,expiry],[viewConv,view],[inactiveConv,deactivated]]){
    expect(await deliverDueScheduledMessages(db,{conversationId:thread})).toEqual({delivered:0,failed:1});
    expect((await pg.query('SELECT status,failure_reason FROM scheduled_messages WHERE id=$1',[row.id])).rows[0])
      .toEqual({status:'failed',failure_reason:'sender_no_longer_participant'});
  }
  expect((await pg.query('SELECT count(*)::int AS n FROM messages')).rows[0].n).toBe(4);
  expect(enqueueMessageNotifications).toHaveBeenCalledTimes(3);
 }finally{await pg.close();}
},40000);
