'use strict';
// Actual restricted native readPage/lockScope and crypto, mounted in a small
// fixture route. The full real controller mount is covered in the existing
// primaryMessageCallerTransaction.db.test.js mandatory protected suite.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto'),{Client}=require('pg');
const express=require('express'),request=require('supertest'),scope=require('../security/personalDirectStrictCohort'),primary=require('../security/primaryMessageContentEncryption'),ring=require('../utils/encryptionKeyring');
test('marked direct paired history: exact authorized current-key body before any receipts',async()=>{
 assert.equal(process.env.NODE_ENV,'test');assert.equal(scope.enabled(),false);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-paired-history-'))),data=path.join(root,'data'),bin=process.env.PG16_BIN_DIR;
 assert.ok(path.isAbsolute(bin));fs.chmodSync(root,0o700);
 const cli=(name,args)=>execFileSync(path.join(bin,name),args,{timeout:30000,stdio:['ignore','pipe','pipe'],env:{HOME:root,PATH:'/usr/bin:/bin',LC_ALL:'C'}});
 const clients=[];let started=false;
 const before=Object.fromEntries(['OXSTEED_KEK','OXSTEED_DEK_KEYRING'].map(k=>[k,process.env[k]]));
 const open=async(user='fixture')=>{const c=new Client({host:root,port:55443,user,database:'postgres',ssl:false,connectionTimeoutMillis:3000});await c.connect();clients.push(c);return c;};
 try{
  cli('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','--encoding=UTF8']);cli('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55443 -c shared_buffers=16MB -c jit=off`,'-w','start']);started=true;
  const owner=await open();const {rows:[identity]}=await owner.query("SELECT current_setting('server_version_num')::int v,current_setting('data_directory') d,inet_server_addr() a");
  assert.ok(identity.v>=160000&&identity.v<170000&&fs.realpathSync(identity.d)===fs.realpathSync(data)&&identity.a===null);
  await owner.query(`CREATE ROLE history_reader LOGIN NOINHERIT;
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,is_active bool DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz);
   CREATE TABLE conversations(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,business_id int,job_id uuid,status text,archived_at timestamptz);
   CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,message_type text DEFAULT 'text',is_read bool DEFAULT false,read_at timestamptz,created_at timestamptz DEFAULT now(),edited_at timestamptz,deleted_at timestamptz,attachments jsonb DEFAULT '[]',source_language text,detected_language text,translation_cache_key text,client_message_id uuid,reply_to_message_id uuid,delivered_at timestamptz,metadata jsonb DEFAULT '{}',content text);
   CREATE TABLE message_content_envelopes(message_id uuid PRIMARY KEY,content_encrypted text,encryption_version int);
   CREATE TABLE personal_direct_strict_cohorts(conversation_id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,generation uuid,messaging_key_id text);
   CREATE TABLE message_notification_outbox(id uuid); CREATE TABLE scheduled_messages(id uuid); CREATE TABLE business_conversations(id uuid);
   CREATE TABLE msg_conversation_leaves(conversation_id uuid); CREATE TABLE message_stars(message_id uuid,user_id uuid);
   CREATE TABLE message_reactions(message_id uuid,user_id uuid,reaction text);
   GRANT SELECT ON ALL TABLES IN SCHEMA public TO history_reader;
   GRANT UPDATE ON conversations,users,messages TO history_reader;`);
  const kek='c3'.repeat(32);process.env.OXSTEED_KEK=kek;process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'pairedfixture'}));
  const keyId=ring.keyringStatus(process.env).activeKeyIds.messaging;
  const [actor,peer,foreign,conv,other]=Array.from({length:5},randomUUID);
  await owner.query("INSERT INTO users(id,first_name,last_name) SELECT x,'Fixture','Actor' FROM unnest($1::uuid[]) x",[[actor,peer,foreign]]);
  await owner.query("INSERT INTO conversations VALUES($1,$2,$3,NULL,NULL,'active',NULL),($4,$2,$3,NULL,NULL,'active',NULL)",[conv,actor,peer,other]);
  await owner.query("INSERT INTO personal_direct_strict_cohorts VALUES($1,$2,$3,$4,$5),($6,$2,$3,$7,$5)",[conv,actor,peer,randomUUID(),keyId,other,randomUUID()]);
  async function add(cid,original,encrypted=original,{cipher,omit=false}={}){
   const r={id:randomUUID(),conversation_id:cid,sender_id:peer,message_type:'text',client_message_id:randomUUID(),content:encrypted};
   await owner.query("INSERT INTO messages(id,conversation_id,sender_id,client_message_id,content) VALUES($1,$2,$3,$4,$5)",[r.id,cid,peer,r.client_message_id,original]);
   if(!omit)await owner.query('INSERT INTO message_content_envelopes VALUES($1,$2,2)',[r.id,cipher||primary.seal(r)]);
   return r;
  }
  const reader=await open('history_reader');
  const app=express(),observations=[];
  app.get('/history/:id',async(req,res)=>{
   req.user={id:req.get('x-actor')};req.isImpersonated=req.get('x-impersonated')==='yes';
   await reader.query('BEGIN');
   try{
    const admitted=await scope.lockScope(reader,req.params.id,req);
    if(!admitted){await reader.query('ROLLBACK');return res.status(404).json({error:'not marked'});}
    const client={query:(sql,params)=>{observations.push({sql,params});return reader.query(sql,params);}};
    const result=await scope.readPage(client,{scope:admitted,req,limit:100,offset:0,before:req.query.before||null,orderDesc:true,shouldMarkRead:true});
    await reader.query('COMMIT');res.json(result);
   }catch(err){await reader.query('ROLLBACK');res.status(err.status||500).json({code:err.code||'unavailable'});}
  });
  async function get(cid=conv,who=actor,beforeId){return request(app).get('/history/'+cid+(beforeId?'?before='+beforeId:'')).set('x-actor',who);}
  assert.equal((await get()).status,404);scope.STAGE_PERSONAL_DIRECT_STRICT_COHORT=true;
  const good=await add(conv,'Synthetic Unicode héllo 🦋');
  let reply=await get();assert.equal(reply.status,200);assert.equal(reply.body[0].content,good.content);assert.equal(reply.body[0].is_read,true);assert.ok(reply.body[0].delivered_at);assert.ok(!JSON.stringify(reply.body).includes('_body_'));
  assert.equal((await get(conv,actor,good.id)).status,200);
  const calls=observations.filter(x=>x.sql.includes('_body_pre_retirement_digest'));assert.equal(calls.length,2);
  assert.ok(calls.every(x=>Buffer.isBuffer(x.params.at(-1))&&x.params.at(-1).length===32));
  assert.notDeepEqual(calls[0].params.at(-1),calls[1].params.at(-1));assert.ok(!JSON.stringify(calls).includes(good.content));
  assert.equal((await get(conv,foreign)).status,403);
  const sibling=await add(other,'Synthetic valid sibling');
  const mismatch=await add(other,'Synthetic retained original','Synthetic wrong yet authenticated');
  reply=await get(other);assert.equal(reply.status,503);assert.ok(!JSON.stringify(reply.body).includes('Synthetic'));assert.ok(!JSON.stringify(reply.body).includes('_body_'));
  const untouched=async ids=>(await owner.query('SELECT is_read,delivered_at FROM messages WHERE id=ANY($1::uuid[])',[ids])).rows;
  assert.deepEqual(await untouched([sibling.id,mismatch.id]),[{is_read:false,delivered_at:null},{is_read:false,delivered_at:null}]);
  // Correctly authenticated other-AAD, missing and retired-key all deny.
  const bad=await add(conv,'Synthetic exact old body','Synthetic exact old body',{cipher:primary.seal(good)});
  assert.equal((await get()).status,503);assert.deepEqual(await untouched([bad.id]),[{is_read:false,delivered_at:null}]);
  await owner.query('DELETE FROM message_content_envelopes WHERE message_id=$1',[bad.id]);assert.equal((await get()).status,503);
  await owner.query('UPDATE personal_direct_strict_cohorts SET messaging_key_id=$2 WHERE conversation_id=$1',[conv,'not-current']);
  assert.equal((await get()).status,503);
 }finally{
  scope.STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;
  for(const [k,v] of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  for(const c of clients.reverse())await c.end().catch(()=>{});
  if(started)cli('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
});
