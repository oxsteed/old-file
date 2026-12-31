'use strict';

jest.mock('../security/primaryMessageContentEncryption',()=>{
 const actual=jest.requireActual('../security/primaryMessageContentEncryption');
 return {...actual,STAGE_PRIMARY_MESSAGES:true,READ_PRIMARY_MESSAGES:true,
   present:(row,scope)=>actual.present(row,scope,true)};
});
jest.mock('../services/customer360Workspace',()=>{
 const actual=jest.requireActual('../services/customer360Workspace');
 return {...actual,target:jest.fn(),access:jest.fn()};
});
jest.mock('../services/auditService',()=>({...jest.requireActual('../services/auditService'),logAdminAction:jest.fn()}));
const express=require('express'),request=require('supertest'),fs=require('fs'),path=require('path');
const {mockQuery,resetMocks}=require('./setup');
const main=require('../controllers/mainAppController'),mobile=require('../controllers/mobileController');
const encryption=require('../security/primaryMessageContentEncryption');
const inbox=require('../services/customer360Inbox');
const customer360=require('../controllers/customer360UpgradesController');
const workspace=require('../services/customer360Workspace');
const {logAdminAction}=require('../services/auditService');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(1),owner=uuid(2),other=uuid(3),admin=uuid(4),target=uuid(5),conv=uuid(10),message=uuid(50);
const base={id:message,conversation_id:conv,sender_id:other,message_type:'text',client_message_id:null,content:'Authenticated fixture body'};
function projection(row,prefix=''){
 const sealed={...row,content_encrypted:encryption.seal(row),encryption_version:2};
 return Object.fromEntries(['id','conversation_id','sender_id','message_type','client_message_id','content_encrypted','encryption_version']
   .map(k=>['_body'+(prefix?'_'+prefix:'')+'_'+k,sealed[k]]));
}
function app(){
 const a=express();
 a.use((req,res,next)=>{req.user={id:req.headers['x-fixture-actor']||actor,role:'customer',first_name:'Fixture'};next();});
 a.get('/activity',main.getActivityFeed);a.get('/mobile',mobile.getFeed);a.get('/business/:businessId',mobile.getBusinessMobileSummary);
 a.get('/customer360/:id',customer360.inbox);
 a.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message,code:error.code}));return a;
}
function isHome(sql){return /FROM messages m[\s\S]*JOIN conversations c/.test(sql);}
function isMobile(sql){return /FROM conversations c[\s\S]*LEFT JOIN LATERAL[\s\S]*FROM messages/.test(sql)&&/unread_count/.test(sql);}
function isInbox(sql){return sql.includes("'message'::text AS channel")||sql.includes("'support'::text AS channel")||sql.includes('FROM customer_outbound_messages o LEFT JOIN');}
beforeEach(()=>{
 resetMocks();jest.clearAllMocks();
 process.env.OXSTEED_KEK='6'.repeat(64);
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'primaryread'}));
 workspace.target.mockResolvedValue({id:target});
 workspace.access.mockReturnValue(async()=>true);
 logAdminAction.mockResolvedValue(undefined);
});

test('strict home activity degrades only message source on corrupt body or unsupported content search, no plaintext fallback',async()=>{
 let selected={id:message,conversation_id:conv,sender_id:other,content:'PLAINTEXT MUST NOT LEAK',created_at:new Date().toISOString(),
   cursor_at:'2026-01-01 00:00:00+00',...projection(base)};
 mockQuery.mockImplementation(async(sql)=>{
   if(isHome(sql)){
     expect(sql).toContain('message_content_envelopes');
     expect(sql).not.toMatch(/\bm\.(content|content_tsv)\b/);
     return {rows:[selected]};
   }
   return {rows:[]};
 });
 const a=app(),r=await request(a).get('/activity?paged=1&filter=messages');
 expect(r.status).toBe(200);expect(r.body.events[0].detail).toBe(base.content);
 expect(JSON.stringify(r.body)).not.toContain('PLAINTEXT MUST NOT LEAK');
 expect(JSON.stringify(r.body)).not.toContain('_body_');
 selected={...selected,_body_content_encrypted:'tamper'};
 const corrupt=await request(a).get('/activity?paged=1&filter=messages');
 expect(corrupt.status).toBe(200);expect(corrupt.body.events).toEqual([]);
 expect(corrupt.body.contract.sources[0]).toMatchObject({key:'messages',status:'degraded',errorCode:'unavailable'});
 mockQuery.mockClear();
 const search=await request(a).get('/activity?paged=1&filter=messages&q=synthetic');
 expect(search.body.contract.sources[0]).toMatchObject({status:'degraded',errorCode:'primary_message_encrypted_search_not_available'});
 expect(mockQuery.mock.calls.some(([sql])=>isHome(sql))).toBe(false);
});

test('strict mobile errors are explicit rather than false empty lists or copied plaintext; actual missing latest is null',async()=>{
 const a=app();
 let latest=projection(base,'latest'),failQuery=false;
 mockQuery.mockImplementation(async(sql)=>{
   if(isMobile(sql)){
     expect(sql).toContain('message_content_envelopes');
     expect(sql).not.toContain('lm.content');
     if(failQuery)throw new Error('synthetic missing shadow schema');
     return {rows:[{id:conv,last_message:'PLAINTEXT MUST NOT LEAK',_body_latest_row:latest,unread_count:'1'}]};
   }
   return {rows:[]};
 });
 const r=await request(a).get('/mobile');
 expect(r.status).toBe(200);expect(r.body.data.conversations[0].last_message).toBe(base.content);
 expect(JSON.stringify(r.body)).not.toContain('_body_');expect(JSON.stringify(r.body)).not.toContain('PLAINTEXT MUST NOT LEAK');
 latest=null;
 expect((await request(a).get('/mobile')).body.data.conversations[0].last_message).toBeNull();
 latest=projection({...base,conversation_id:uuid(99)},'latest');
 expect((await request(a).get('/mobile')).status).toBe(503);
 latest=projection(base,'latest');latest._body_latest_content_encrypted=null;
 expect((await request(a).get('/mobile')).status).toBe(503);
 failQuery=true;
 expect((await request(a).get('/mobile')).status).toBe(500);
});

test('Customer360 strict controller retains exact target/grant and mandatory audit before plaintext response; no other channel ciphertext',async()=>{
 const row={channel:'message',id:message,thread_id:conv,body:null,_body_primary:projection(base),at:new Date().toISOString()};
 let current=row;
 mockQuery.mockImplementation(async(sql,p)=>{
  if(isInbox(sql)){
   expect(p).toEqual([target,null,true,null,null]);
   expect(sql).toContain('c.business_id IS NULL');
   expect(sql).toContain('NULL::text AS body');
   expect(sql).toContain('message_content_envelopes');
   return {rows:[current,{channel:'support',body:'support separate',_body_primary:null,at:row.at}]};
  }
  return {rows:[]};
 });
 const a=app(),url='/customer360/'+target;
 const r=await request(a).get(url).set('x-fixture-actor',admin);
 expect(r.status).toBe(200);expect(r.headers['cache-control']).toBe('private, no-store');
 expect(r.body.items.map(x=>x.body)).toEqual([base.content,'support separate']);
 expect(JSON.stringify(r.body)).not.toContain('_body_');
 expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({adminId:admin,action:'customer360_inbox_read',throwOnError:true}));
 logAdminAction.mockRejectedValueOnce(new Error('audit unavailable'));
 const denied=await request(a).get(url).set('x-fixture-actor',admin);
 expect(denied.status).toBe(500);expect(JSON.stringify(denied.body)).not.toContain(base.content);
 current={...row,thread_id:uuid(99)};
 expect((await request(a).get(url).set('x-fixture-actor',admin)).status).toBe(503);
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PostgreSQL strict home/mobile latest grouping and Customer360 mixed UNION, exact scopes/no plaintext',async()=>{
 const {PGlite}=require(modulePath),db=new PGlite();
 try{
  await db.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,role text,first_name text,last_name text);
   CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,is_active bool,business_name text,business_type text,active_template text);
   CREATE TABLE jobs(id uuid PRIMARY KEY,title text);
   CREATE TABLE conversations(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,business_id bigint,job_id uuid,status text,archived_at timestamptz,last_message_at timestamptz,created_at timestamptz);
   CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,content text,message_type text,client_message_id uuid,is_read bool,created_at timestamptz,deleted_at timestamptz);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
   INSERT INTO team_roles VALUES(1,'assigned');
   INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.view_all');
   INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true);
   CREATE TABLE support_conversations(id uuid PRIMARY KEY,customer_id uuid,guest_name text,case_number bigint,status text);
   CREATE TABLE support_conversation_messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,content text,created_at timestamptz,is_agent bool,message_type text);
   CREATE TABLE customer_outbound_messages(id uuid PRIMARY KEY,customer_id uuid,admin_id uuid,channel text,subject text,body text,body_preview text,recipient_masked text,status text,created_at timestamptz,outbox_id uuid,erased_at timestamptz);
   CREATE TABLE support_email_outbox(id uuid PRIMARY KEY,idempotency_key text,status text);
  `);
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227034000_primary_message_content_envelopes.sql'),'utf8'));
  for(const [id,role] of [[actor,'customer'],[owner,'customer'],[other,'customer'],[admin,'admin'],[target,'customer']])
   await db.query("INSERT INTO users VALUES($1,$2,'Fixture','Person')",[id,role]);
  await db.query("INSERT INTO businesses VALUES(1,$1,true,'Fixture','services','template'),(2,$1,true,'Other','services','template')",[owner]);
  await db.query("INSERT INTO business_members VALUES(1,1,$1,'assigned','active',null,null),(2,2,$1,'assigned','active',null,NOW()-INTERVAL '1 day')",[actor]);
  const cases=[
   [10,other,actor,null,'direct authenticated'],
   [11,other,actor,1,'assigned authenticated'],
   [12,other,owner,1,'unassigned corrupt'],
   [13,other,actor,2,'expired corrupt'],
   [14,actor,other,null,null], // real empty conversation
   [20,admin,target,null,'admin direct authenticated'],
   [21,admin,target,1,'admin linked corrupt'],
   [22,admin,other,null,'other admin target corrupt']
  ];
  let n=0;
  for(const [i,c,h,b,body] of cases){
   const thread=uuid(i),time=new Date(Date.UTC(2026,0,1,12,n++)).toISOString();
   await db.query("INSERT INTO conversations VALUES($1,$2,$3,$4,null,'active',null,$5,$5)",[thread,c,h,b,time]);
   if(body===null)continue;
   const mid=uuid(i+40);
   await db.query("INSERT INTO messages VALUES($1,$2,$3,'legacy plaintext sentinel','text',null,false,$4,null)",[mid,thread,c,time]);
   const row={id:mid,conversation_id:thread,sender_id:c,message_type:'text',client_message_id:null,content:body};
   const cipher=body.endsWith('corrupt')?'tamper':encryption.seal(row);
   await db.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[mid,cipher]);
  }
  await db.query("INSERT INTO support_conversations VALUES($1,$2,'Fixture',1,'open')",[uuid(30),target]);
  await db.query("INSERT INTO support_conversation_messages VALUES($1,$2,$3,'support separate',NOW(),true,'text')",[uuid(31),uuid(30),admin]);
  await db.query("INSERT INTO customer_outbound_messages VALUES($1,$2,$3,'email','Fixture','email separate','preview','masked','sent',NOW())",[uuid(32),target,admin]);
  mockQuery.mockImplementation(async(sql,p)=>{
   if(sql.includes('SELECT b.id, b.business_name, b.business_type, b.active_template, b.user_id'))return {rows:[{id:1,business_name:'Fixture',business_type:'services',user_id:owner}]};
   if(isHome(sql)||isMobile(sql)||isInbox(sql))return db.query(sql,p);
   return {rows:[]};
  });
  const a=app(),get=url=>request(a).get(url);
  const activity=await get('/activity?paged=1&filter=messages');expect(activity.status).toBe(200);
  expect(activity.body.events.map(e=>e.detail).sort()).toEqual(['direct authenticated','assigned authenticated'].sort());
  const mobileFeed=await get('/mobile');expect(mobileFeed.status).toBe(200);
  expect(mobileFeed.body.data.conversations.map(x=>x.last_message)).toEqual(expect.arrayContaining(['direct authenticated','assigned authenticated',null]));
  expect(mobileFeed.body.data.conversations).toHaveLength(3);
  const business=await get('/business/1');expect(business.status).toBe(200);
  expect(business.body.data.messages.map(x=>x.last_message)).toEqual(['assigned authenticated']);
  const combined=await inbox.list(target,{support:true,internal:true,messages:true});
  expect(combined.items.map(x=>x.body).sort()).toEqual(['admin direct authenticated','support separate','email separate'].sort());
  const supportOnly=await inbox.list(target,{support:true,internal:false,messages:false});
  expect(supportOnly.items.map(x=>x.body)).toEqual(['support separate']);
  const messagesOnly=await inbox.list(target,{support:false,internal:false,messages:true});
  expect(messagesOnly.items.map(x=>x.body).sort()).toEqual(['admin direct authenticated','email separate'].sort());
  expect(await inbox.list(target,{support:false,internal:false,messages:false})).toEqual({items:[],nextBefore:null});
  for(const value of [activity.body,mobileFeed.body,business.body,combined]){
   expect(JSON.stringify(value)).not.toContain('legacy plaintext sentinel');
   expect(JSON.stringify(value)).not.toContain('_body_');
  }
  // Missing authorized latest body must fail, not fall back to plaintext or silently erase the list.
  await db.query('DELETE FROM message_content_envelopes WHERE message_id=$1',[uuid(51)]);
  expect((await get('/mobile')).status).toBe(503);
  const degraded=await get('/activity?paged=1&filter=messages');
  expect(degraded.body.contract.sources[0].status).toBe('degraded');
  expect(degraded.body.events).toEqual([]);
  await db.query('DELETE FROM message_content_envelopes WHERE message_id=$1',[uuid(60)]);
  await expect(inbox.list(target,{support:true,internal:true,messages:true})).rejects.toThrow('Message content is unavailable');
 }finally{await db.close();}
},40000);
