'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
process.env.NODE_ENV='test';
const stage=require('../security/businessMessageBodyEncryption'),keyring=require('../utils/encryptionKeyring');
const key='d1'.repeat(32),env={OXSTEED_KEK:key,ENCRYPTION_KEY:'d2'.repeat(32),OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:key,oldEncryptionKeyHex:'d2'.repeat(32)}))};
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),u=id(1),v=id(2),thread=id(11),team=id(12),legacy=id(21),m1=id(31),m2=id(32),p1=id(51),p2=id(52);
const load=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const req=(actor,all=false,businessId=1)=>({business:{id:businessId},user:{id:actor},messageAccess:{all,userId:actor,canReply:true}});
test('production strict methods refuse while literal OFF, controller retains old path',async()=>{
 assert.equal(stage.READ_BUSINESS_MESSAGE_THREAD,false);assert.equal(stage.READ_BUSINESS_MESSAGE_REPLAY,false);
 const poison={query(){throw Error('unexpected DB access')}};
 await assert.rejects(stage.readThreadStrict(poison,{}),{code:'business_message_body_unavailable'});
 await assert.rejects(stage.readReplayStrict(poison,{}),{code:'business_message_body_unavailable'});
 assert.throws(()=>stage.authenticateReplay({},{}),{code:'business_message_body_unavailable'});
 const controller=load('controllers/businessMessagingController.js');
 assert.match(controller,/READ_BUSINESS_MESSAGE_THREAD\s*\? await withTransaction/);
 assert.match(controller,/if \(businessBody.READ_BUSINESS_MESSAGE_REPLAY\)/);
 assert.match(controller,/!businessBody.READ_BUSINESS_MESSAGE_THREAD && convCheck/);
});
test('actual scoped page/receipt and replay, exact no-plaintext SQL, failure rollback and monotonic time',async()=>{
 const modulePath=process.env.BUSINESS_MESSAGE_BODY_PGLITE_MODULE;assert.ok(modulePath&&path.isAbsolute(modulePath));
 const {PGlite}=require(modulePath),pg=new PGlite();
 const tx=async fn=>{await pg.exec('BEGIN');try{const r=await fn();await pg.exec('COMMIT');return r;}catch(e){await pg.exec('ROLLBACK');throw e;}};
 const seen=[];
 const client={query:async(sql,params)=>{seen.push(sql);return pg.query(sql,params);}};
 const get=(extra={})=>tx(()=>stage.testOnly.readThreadStrict(client,{req:req(u),businessId:1,conversationId:thread,userId:u,limit:100,offset:0,markRead:true,...extra},env));
 const receipt=async()=> (await pg.query('SELECT last_read_message_id,last_read_at::text AS at FROM business_conversation_participants WHERE conversation_id=$1 AND user_id=$2',[thread,u])).rows[0];
 const capture=msg=>tx(()=>stage.testOnly.capture(pg,{id:msg,conversationId:thread,businessId:1},env));
 const validateSql=()=>{
   assert.ok(seen.every(s=>!/(?:\bbm\.content\b|\bbm\.\*)/.test(s)),'strict SQL must not project original body');
   seen.length=0;
 };
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text);CREATE TABLE businesses(id integer PRIMARY KEY);CREATE TABLE conversations(id uuid PRIMARY KEY);CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,deleted_at timestamptz)');
  for(const f of ['219_business_messaging.sql','233_business_conversation_legacy_link.sql','541_business_message_idempotency.sql'])await pg.exec(load('migrations/'+f));
  await pg.exec(load('staging/business-message-body-encryption/schema.sql'));
  await pg.query("INSERT INTO users VALUES($1,'Synthetic','Reader'),($2,'Synthetic','Other')",[u,v]);await pg.exec('INSERT INTO businesses VALUES(1),(2)');
  await pg.query('INSERT INTO conversations VALUES($1)',[legacy]);
  await pg.query('INSERT INTO messages(id,conversation_id,sender_id) VALUES($1,$2,$3),($4,$2,$3)',[p1,legacy,u,p2]);
  await pg.query("INSERT INTO business_conversations(id,business_id,conversation_type,created_by_id,customer_id,customer_email,assigned_to_user_id,legacy_conversation_id) VALUES($1,1,'customer',$2,$3,'fixture@example.invalid',$2,$4),($5,1,'team',$2,NULL,NULL,NULL,NULL)",[thread,u,v,legacy,team]);
  await pg.query("INSERT INTO business_messages(id,conversation_id,sender_id,sender_type,content,legacy_message_id,client_message_id,created_at) VALUES($1,$2,$3,'team_member','old body',$4,$5,'2026-01-01T00:00:00.123455Z'),($6,$2,$3,'team_member','latest body',$7,$8,'2026-01-01T00:00:00.123456Z')",[m1,thread,u,p1,id(41),m2,p2,id(42)]);
  await pg.query("INSERT INTO business_message_attachments(message_id,file_name,file_url,file_size_bytes,file_type) VALUES($1,'fixture.txt','private://synthetic',5,'text/plain')",[m2]);
  await capture(m1);
  // Page is valid but the separate latest row lacks a shadow; nothing marks
  // read, even for an empty/older page. No plaintext fallback.
  await assert.rejects(get({limit:1,offset:1}),{code:'business_message_body_unavailable'});
  assert.equal(await receipt(),undefined);validateSql();
  const old=await get({limit:1,offset:1,markRead:false});assert.equal(old.rows[0].content,'old body');assert.equal(await receipt(),undefined);
  assert.equal(old.rows[0]._body_cipher,undefined);assert.equal(old.rows[0].conversation_id,undefined);validateSql();
  await assert.rejects(get({offset:100}),{code:'business_message_body_unavailable'});assert.equal(await receipt(),undefined);validateSql();
  await capture(m2);
  const result=await get({limit:1,offset:1});assert.equal(result.rows[0].content,'old body');
  assert.deepEqual(await receipt(),{last_read_message_id:m2,at:'2026-01-01 00:00:00.123456+00'});validateSql();
  const detail=await get({markRead:false});assert.equal(detail.rows[0].content,'latest body');assert.equal(detail.rows[0].attachments[0].file_name,'fixture.txt');validateSql();
  // Corrupt a selected row even when latest valid: prior receipt unchanged.
  const prior=await receipt();
  const original=(await pg.query('SELECT content_encrypted FROM business_message_body_private WHERE message_id=$1',[m1])).rows[0].content_encrypted;
  await pg.query("UPDATE business_message_body_private SET content_encrypted='v2.corrupt' WHERE message_id=$1",[m1]);
  await assert.rejects(get(),{code:'business_message_body_unavailable'});assert.deepEqual(await receipt(),prior);validateSql();
  await pg.query('UPDATE business_message_body_private SET content_encrypted=$2 WHERE message_id=$1',[m1,original]);
  await assert.rejects(get({req:req(v),userId:v}),{code:'not_found'});
  await assert.rejects(get({req:req(u,false,2),businessId:2}),{code:'not_found'});
  await assert.rejects(get({req:{business:{id:1},user:{id:u}}}),{code:'business_permission_required'});validateSql();
  await pg.query('UPDATE business_conversations SET assigned_to_user_id=$1 WHERE id=$2',[v,thread]);
  await assert.rejects(get(),{code:'not_found'});assert.deepEqual(await receipt(),prior);validateSql();
  await pg.query('UPDATE business_conversations SET assigned_to_user_id=$1 WHERE id=$2',[u,thread]);
  // Replays use actual exact native source identity and existing attachments
  // comparators before opening encrypted original. No raw source projection.
  const replayArgs={req:req(u),idempotencyId:id(42),businessId:1,conversationId:thread,userId:u,linkedId:legacy};
  const row=await tx(()=>stage.testOnly.readReplayStrict(client,replayArgs));
  await assert.rejects(tx(()=>stage.testOnly.readReplayStrict(client,{...replayArgs,req:{...req(u),messageAccess:{all:true,userId:u,canReply:false}}})),{code:'business_permission_required'});
  const auth={...replayArgs,content:'latest body',messageType:'text',filesMatch:files=>files.length===1&&files[0][1]==='fixture.txt'};
  const replay=stage.testOnly.authenticateReplay(row,auth,env);
  assert.equal(replay.content,'latest body');assert.equal(replay._body_cipher,undefined);assert.equal(replay.saved_files,undefined);assert.equal(replay.legacy_message_id,p2);validateSql();
  assert.throws(()=>stage.testOnly.authenticateReplay(row,{...auth,content:'different'},env),{code:'message_retry_mismatch'});
  assert.throws(()=>stage.testOnly.authenticateReplay(row,{...auth,filesMatch:()=>false},env),{code:'message_retry_mismatch'});
  assert.throws(()=>stage.testOnly.authenticateReplay({...row,_body_cipher:'v2.bad'},{...auth,userId:v},env),{code:'message_retry_mismatch'});
  assert.throws(()=>stage.testOnly.authenticateReplay({...row,_body_cipher:original},auth,env),{code:'business_message_body_unavailable'});
  const wrongLink=await tx(()=>stage.testOnly.readReplayStrict(client,{...replayArgs,linkedId:id(99)}));
  assert.throws(()=>stage.testOnly.authenticateReplay(wrongLink,auth,env),{code:'message_retry_mismatch'});validateSql();
  await pg.query('UPDATE messages SET deleted_at=NOW() WHERE id=$1',[p2]);
  const deletedLink=await tx(()=>stage.testOnly.readReplayStrict(client,replayArgs));
  assert.throws(()=>stage.testOnly.authenticateReplay(deletedLink,auth,env),{code:'message_retry_mismatch'});validateSql();
  // Existing later receipt cannot regress even when latest source deleted.
  await pg.query('UPDATE business_messages SET deleted_at=NOW() WHERE id=$1',[m2]);
  await get();assert.deepEqual(await receipt(),prior);validateSql();
 }finally{await pg.close();}
});
