'use strict';
const express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const main=require('../controllers/mainAppController'),mobile=require('../controllers/mobileController');
const personal=require('../security/personalDirectStrictCohort'),primary=require('../security/primaryMessageContentEncryption');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(1),owner=uuid(2),other=uuid(3),allMember=uuid(4),customer=uuid(5);
function app(){
 const a=express();
 a.use((req,res,next)=>{req.user={id:req.headers['x-fixture-actor']||actor,role:'customer',first_name:'Fixture'};req.isImpersonated=req.headers['x-fixture-impersonated']==='1';next();});
 a.get('/activity',main.getActivityFeed);a.get('/mobile',mobile.getFeed);a.get('/business/:businessId',mobile.getBusinessMobileSummary);
 a.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message,code:error.code}));
 return a;
}
function isPreviewQuery(sql){return /\bFROM messages m\b/.test(sql)&&/\bJOIN conversations c\b/.test(sql)
 || /FROM conversations c[\s\S]*LEFT JOIN LATERAL[\s\S]*\bFROM messages\b[\s\S]*last_message/.test(sql);}
function isMobilePreview(sql){return /FROM conversations c[\s\S]*LEFT JOIN LATERAL[\s\S]*FROM messages/.test(sql)&&/unread_count/.test(sql);}
beforeEach(()=>resetMocks());

test('actual body-query entrypoints use canonical permission predicate; no unrelated summary changes',async()=>{
 const queries=[];
 mockQuery.mockImplementation(async(sql,p)=>{
  if(sql.includes('SELECT b.id, b.business_name, b.business_type, b.active_template, b.user_id'))return {rows:[{id:1,business_name:'Synthetic',business_type:'services',user_id:owner}]};
  if(isPreviewQuery(sql)||isMobilePreview(sql))queries.push({sql,p});
  return {rows:[]};
 });
 const a=app();
 for(const url of ['/activity','/activity?paged=1&filter=messages','/mobile','/business/1'])
  expect((await request(a).get(url)).status).toBe(200);
 expect(queries).toHaveLength(4);
 for(const {sql} of queries){
  expect(sql).toContain("messages.view_all");
  expect(sql).toContain("messages.view_assigned");
  expect(sql).toContain("business.view");
  expect(sql).toContain("bm.access_valid_until");
  expect(sql).toContain("bm.expires_at");
  expect(sql).toContain("mpo.effect = 'deny'");
  expect(sql).toMatch(/(?:m\.)?deleted_at IS NULL/);
 }
 expect(queries[3].p).toEqual(['1',actor]);
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PostgreSQL controller SQL respects direct/owner/assigned/all/denied/expired scopes and deleted body visibility',async()=>{
 const {PGlite}=require(modulePath),db=new PGlite();
 try{
  await db.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,is_active bool DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz);
   CREATE TABLE personal_direct_strict_cohorts(conversation_id uuid PRIMARY KEY,customer_id uuid NOT NULL,helper_id uuid NOT NULL);
   CREATE TABLE msg_conversation_leaves(conversation_id uuid NOT NULL);
   CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,is_active bool,business_name text,business_type text,active_template text);
   CREATE TABLE jobs(id uuid PRIMARY KEY,title text);
   CREATE TABLE conversations(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,business_id bigint,job_id uuid,status text,archived_at timestamptz,last_message_at timestamptz,created_at timestamptz);
   CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,content text,is_read bool,created_at timestamptz,deleted_at timestamptz);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
   INSERT INTO team_roles VALUES(1,'assigned'),(2,'all');
   INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.view_all');
   INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(2,1,true),(2,3,true);
  `);
  for(const id of [actor,owner,other,allMember,customer])await db.query("INSERT INTO users VALUES($1,'Fixture','Person')",[id]);
  for(const id of [1,2,3,4])await db.query("INSERT INTO businesses VALUES($1,$2,true,'Fixture business','services','template')",[id,owner]);
  await db.query(`INSERT INTO business_members VALUES
    (1,1,$1,'assigned','active',null,null),(2,1,$2,'all','active',null,null),
    (3,2,$1,'assigned','active',NOW()-INTERVAL '1 day',null),
    (4,3,$1,'assigned','active',null,NOW()-INTERVAL '1 day'),
    (5,4,$1,'assigned','active',null,null)`,[actor,allMember]);
  await db.exec("INSERT INTO membership_permission_overrides VALUES (5,2,'deny',null)");
  const cases=[
    [10,customer,actor,null,'direct live'],[11,customer,actor,1,'assigned live'],
    [12,customer,other,1,'unassigned hidden'],[13,customer,actor,2,'expired access hidden'],
    [14,customer,actor,3,'expired membership hidden'],[15,customer,actor,4,'denied hidden'],
    [16,actor,other,1,'direct customer live'],
  ];
  let i=0;
  for(const [n,c,h,b,body] of cases){
    const id=uuid(n),time=new Date(Date.UTC(2026,0,1,12,i++)).toISOString();
    await db.query("INSERT INTO conversations VALUES($1,$2,$3,$4,null,'active',null,$5,$5)",[id,c,h,b,time]);
    await db.query("INSERT INTO messages VALUES($1,$2,$3,$4,false,$5,null)",[uuid(n+50),id,c,body,time]);
  }
  await db.query("INSERT INTO messages VALUES($1,$2,$3,'deleted hidden',false,NOW(),NOW())",[uuid(90),uuid(11),customer]);
  mockQuery.mockImplementation(async(sql,p)=>{
   if(sql.includes('SELECT b.id, b.business_name, b.business_type, b.active_template, b.user_id'))return {rows:[{id:Number(p[0]),business_name:'Fixture',business_type:'services',user_id:owner}]};
   if(isPreviewQuery(sql)||isMobilePreview(sql)||/^(BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY|COMMIT|ROLLBACK)$/.test(sql))return db.query(sql,p);
   return {rows:[]};
  });
  const a=app(),get=(url,who=actor)=>request(a).get(url).set('x-fixture-actor',who);
  const direct=await get('/activity'),paged=await get('/activity?paged=1&filter=messages');
  for(const r of [direct,paged]){
   expect(r.status).toBe(200);
   expect(r.body.events.map(e=>e.detail).sort()).toEqual(['assigned live','direct customer live','direct live'].sort());
  }
  expect((await get('/activity?paged=1&filter=messages&q=deleted')).body.events).toEqual([]);
  expect((await get('/activity?paged=1&filter=messages&q=assigned')).body.events.map(e=>e.detail)).toEqual(['assigned live']);
  const feed=await get('/mobile');expect(feed.status).toBe(200);
  expect(feed.body.data.conversations.map(r=>r.last_message).sort()).toEqual(['assigned live','direct customer live','direct live'].sort());
  const assigned=await get('/business/1');expect(assigned.status).toBe(200);
  expect(assigned.body.data.messages.map(r=>r.last_message).sort()).toEqual(['assigned live','direct customer live'].sort());
  for(const who of [owner,allMember]){
   const full=await get('/business/1',who);expect(full.status).toBe(200);
   expect(full.body.data.messages.map(r=>r.last_message).sort()).toEqual(['assigned live','direct customer live','unassigned hidden'].sort());
  }
  for(const n of [2,3,4])expect((await get('/business/'+n)).body.data.messages).toEqual([]);
  // A separate canonical business thread for an actor with no enrolled
  // personal messages; activity admission is party-bound, not all-business.
  await db.query("INSERT INTO conversations VALUES($1,$2,$3,1,null,'active',null,NOW(),NOW())",[uuid(95),other,owner]);
  await db.query("INSERT INTO messages VALUES($1,$2,$3,'unrelated % literal',false,NOW(),null)",[uuid(96),uuid(95),other]);
  // Test injection only: checked source literal remains false.
  expect(personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT).toBe(false);
  await db.query('INSERT INTO personal_direct_strict_cohorts VALUES($1,$2,$3)',[uuid(10),customer,actor]);
  // While OFF the original route remains exact, even with the synthetic marker.
  expect((await get('/mobile')).body.data.conversations.find(r=>r.id===uuid(10)).last_message).toBe('direct live');
  expect((await get('/activity?paged=1&filter=messages&q=direct')).body.events.map(e=>e.detail)).toContain('direct live');
  personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT=true;
  try{
   const marked=await get('/mobile');
   expect(marked.status).toBe(200);
   const row=marked.body.data.conversations.find(r=>r.id===uuid(10));expect(row.last_message).toBeNull();
   expect(marked.body.data.conversations.filter(r=>r.id!==uuid(10)).map(r=>r.last_message).sort()).toEqual(['assigned live','direct customer live'].sort());
   expect(JSON.stringify(marked.body)).not.toContain('direct live');
   expect((await get('/mobile',customer)).body.data.conversations.find(r=>r.id===uuid(10)).last_message).toBeNull();
   expect((await get('/mobile',other)).body.data.conversations.some(r=>r.id===uuid(10))).toBe(false);
   expect((await get('/mobile').set('x-fixture-impersonated','1')).body.data.conversations.some(r=>r.id===uuid(10))).toBe(false);
   // Activity cards are discovery metadata for the marked personal scope.
   // The original body must not be returned, even while unmarked results
   // continue to use legacy search and the existing exact pagination contract.
   const activity='/activity?paged=1&filter=messages';
   const source=r=>r.body.contract.sources.find(s=>s.key==='messages');
   const event=r=>r.body.events.find(e=>e.sourceId===uuid(60));
   for(const url of ['/activity',activity]){
    const card=await get(url);expect(card.status).toBe(200);expect(source(card).status).toBe('ok');
    expect(event(card).detail).toBeNull();expect(JSON.stringify(card.body)).not.toContain('direct live');
    expect(card.body.events.filter(e=>e.sourceId!==uuid(60)).map(e=>e.detail).sort()).toEqual(['assigned live','direct customer live'].sort());
    expect(event(await get(url,customer)).detail).toBeNull();
    expect(event(await get(url,other))).toBeUndefined();
    expect(event(await get(url).set('x-fixture-impersonated','1'))).toBeUndefined();
   }
   // An authorized marked row could match even a query with no known
   // plaintext hit: explicitly degrade the whole message keyword source.
   for(const q of ['direct','assigned','nonmatching']){
    const before=mockQuery.mock.calls.length;
    const denied=await get(activity+'&q='+q);expect(denied.status).toBe(200);
    expect(source(denied)).toMatchObject({status:'degraded',errorCode:'primary_message_encrypted_search_not_available',count:0});
    expect(denied.body.events).toEqual([]);
    const trace=mockQuery.mock.calls.slice(before).map(([sql])=>sql);
    expect(trace).toContain('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    expect(trace).toContain('ROLLBACK');
    expect(trace.some(sql=>isPreviewQuery(sql)&&/ILIKE/.test(sql))).toBe(false);
   }
   // Unrelated authorized business-only searches and escaped wildcard
   // semantics remain unchanged. No marked body was used in either query.
   const beforeAllowed=mockQuery.mock.calls.length;
   const allowed=await get(activity+'&q=unrelated',owner);expect(source(allowed).status).toBe('ok');
   expect(allowed.body.events.map(e=>e.detail)).toEqual(['unrelated % literal']);
   const allowedTrace=mockQuery.mock.calls.slice(beforeAllowed).map(([sql])=>sql);
   expect(allowedTrace).toContain('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   expect(allowedTrace).toContain('COMMIT');
   const maskedQuery=allowedTrace.find(sql=>isPreviewQuery(sql)&&/ILIKE/.test(sql));
   expect(maskedQuery).toContain('THEN NULL::text ELSE m.content END ILIKE');
   const wildcard=await get(activity+'&q=%25',owner);expect(source(wildcard).status).toBe('ok');expect(wildcard.body.events.map(e=>e.detail)).toEqual(['unrelated % literal']);
   const underscore=await get(activity+'&q=_',owner);expect(source(underscore).status).toBe('ok');expect(underscore.body.events).toEqual([]);
   const impersonated=await get(activity+'&q=assigned').set('x-fixture-impersonated','1');
   expect(source(impersonated).status).toBe('ok');expect(impersonated.body.events.map(e=>e.detail)).toEqual(['assigned live']);
   // Broad legacy scope is not admission for a marked nonretained pair.
   await db.query('UPDATE users SET deletion_finalized_at=NOW() WHERE id=$1',[customer]);
   expect((await get('/mobile')).body.data.conversations.some(r=>r.id===uuid(10))).toBe(false);
   expect(event(await get(activity))).toBeUndefined();
   await db.query('UPDATE users SET deletion_finalized_at=NULL WHERE id=$1',[customer]);
   await db.query('INSERT INTO msg_conversation_leaves VALUES($1)',[uuid(10)]);
   expect((await get('/mobile')).body.data.conversations.some(r=>r.id===uuid(10))).toBe(false);
   expect(event(await get(activity))).toBeUndefined();
   await db.exec('DELETE FROM msg_conversation_leaves');
   await db.query('UPDATE personal_direct_strict_cohorts SET helper_id=$1 WHERE conversation_id=$2',[other,uuid(10)]);
   expect((await get('/mobile')).body.data.conversations.some(r=>r.id===uuid(10))).toBe(false);
   expect(event(await get(activity))).toBeUndefined();
   // The whole-primary and scoped stages must not share a partial projection.
   expect(primary.READ_PRIMARY_MESSAGES).toBe(false);
   primary.READ_PRIMARY_MESSAGES=true;
   try{expect((await get('/mobile')).status).toBe(503);expect(source(await get(activity)).status).toBe('degraded');}
   finally{primary.READ_PRIMARY_MESSAGES=false;}
   // Missing protected schema cannot masquerade as an empty successful feed.
   await db.exec('DROP TABLE personal_direct_strict_cohorts');
   const unavailable=await get('/mobile');expect(unavailable.status).toBe(503);
   expect(JSON.stringify(unavailable.body)).not.toContain('personal_direct_strict_cohorts');
   const degraded=await get(activity);expect(source(degraded).status).toBe('degraded');expect(JSON.stringify(degraded.body)).not.toContain('personal_direct_strict_cohorts');
  }finally{personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;}

 }finally{await db.close();}
},30000);
