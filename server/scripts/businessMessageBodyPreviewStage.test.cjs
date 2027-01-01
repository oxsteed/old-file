'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
process.env.NODE_ENV='test';
const stage=require('../security/businessMessageBodyEncryption');
const keyring=require('../utils/encryptionKeyring');
const kek='c1'.repeat(32),env={OXSTEED_KEK:kek,ENCRYPTION_KEY:'c2'.repeat(32),
 OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:'c2'.repeat(32)}))};
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),u=id(1),v=id(2),thread=id(11),foreign=id(12),empty=id(13),legacy=id(21),original=id(31),original2=id(32);
const load=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('hard-off stage and actual new writer/preview boundaries',async()=>{
 assert.equal(stage.STAGE_BUSINESS_MESSAGE_BODY,false);assert.equal(stage.READ_BUSINESS_MESSAGE_PREVIEW,false);
 const db={query(){throw Error('unexpected DB')}};
 await stage.captureIfStaged(db,{});await stage.lockParentIfStaged(db,thread);
 assert.match(stage.previewProjection(),/bm_last\.content/);
 const legacyRow={id:thread,last_message:'old'};assert.equal(stage.hydratePreview(legacyRow,1),legacyRow);
 const c=load('controllers/businessMessagingController.js'),s=load('services/businessConversationSync.js');
 assert.match(c,/\$\{businessBody\.previewProjection\(\)\}/);
 assert.match(c,/conversations: result\.rows\.map\(row => businessBody\.hydratePreview\(row, businessId\)\)/);
 assert.match(c,/UPDATE business_messages SET legacy_message_id[\s\S]*?captureIfStaged\(client, \{ id: saved\.id, conversationId, businessId \}\)/);
 assert.match(s,/legacyMessageId \|\| businessBody\.STAGE_BUSINESS_MESSAGE_BODY\s*\? await withTransaction/);
 assert.match(s,/messageId && !replayed && businessBody\.STAGE_BUSINESS_MESSAGE_BODY/);
});
test('exact canonical writer SQL, authenticated preview, tenant/row/mirror binding and stale/erasure rollback',async()=>{
 const p=process.env.BUSINESS_MESSAGE_BODY_PGLITE_MODULE;assert.ok(p&&path.isAbsolute(p));
 const {PGlite}=require(p),pg=new PGlite();
 const ctrl=load('controllers/businessMessagingController.js').match(/`(INSERT INTO business_messages[\s\S]*?RETURNING \*)`/)[1].replace("\${senderNameSql('u')}","NULLIF(TRIM(BOTH FROM CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '')");
 const mirror=load('services/businessConversationSync.js').match(/`(INSERT INTO business_messages[\s\S]*?RETURNING id)`/)[1];
 const tx=async fn=>{await pg.exec('BEGIN');try{const v=await fn();await pg.exec('COMMIT');return v;}catch(e){await pg.exec('ROLLBACK');throw e;}};
 const capture=(msg,c,b)=>stage.testOnly.capture(pg,{id:msg,conversationId:c,businessId:b},env);
 const preview=async(c,b,strict=true)=>(await pg.query(`SELECT bc.id,bc.business_id,${stage.previewProjection(strict)} FROM business_conversations bc WHERE bc.id=$1 AND bc.business_id=$2`,[c,b])).rows[0];
 const hydrate=(r,b)=>stage.hydratePreview(r,b,{strict:true,env});
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text); CREATE TABLE businesses(id integer PRIMARY KEY); CREATE TABLE conversations(id uuid PRIMARY KEY); CREATE TABLE messages(id uuid PRIMARY KEY)');
  await pg.exec(load('migrations/219_business_messaging.sql'));await pg.exec(load('migrations/233_business_conversation_legacy_link.sql'));await pg.exec(load('migrations/541_business_message_idempotency.sql'));
  await pg.exec(load('staging/business-message-body-encryption/schema.sql'));
  await pg.query("INSERT INTO users VALUES($1,'Synthetic','Staff'),($2,'Synthetic','Customer')",[u,v]);
  await pg.exec('INSERT INTO businesses VALUES(1),(2)');
  await pg.query('INSERT INTO conversations VALUES($1)',[legacy]);await pg.query('INSERT INTO messages VALUES($1),($2)',[original,original2]);
  await pg.query("INSERT INTO business_conversations(id,business_id,conversation_type,created_by_id,customer_id,customer_email,legacy_conversation_id) VALUES($1,1,'customer',$2,$3,'test@example.invalid',$4),($5,2,'team',$2,NULL,NULL,NULL),($6,1,'team',$2,NULL,NULL,NULL)",[thread,u,v,legacy,foreign,empty]);
  const first=await tx(async()=>{await pg.query('SELECT id FROM business_conversations WHERE id=$1 FOR UPDATE',[thread]);
   const {rows:[m]}=await pg.query(ctrl,[thread,u,'exact synthetic message','text',id(41)]);
   await pg.query('UPDATE business_messages SET legacy_message_id=$1 WHERE id=$2',[original,m.id]);
   await capture(m.id,thread,1);return m.id;});
  const strictRow=await preview(thread,1);
  assert.equal(strictRow.last_message,undefined);assert.equal(hydrate(strictRow,1).last_message,'exact synthetic message');
  assert.equal(hydrate(strictRow,1)._body_latest,undefined);
  assert.equal((await preview(thread,1,false)).last_message,'exact synthetic message');
  assert.equal(hydrate(await preview(empty,1),1).last_message,null);
  assert.equal(await preview(thread,2),undefined);
  // Exact middleware-generated assignment scope: a customer thread is
  // absent before assignment and immediately absent on reassignment.
  const {messageScopeClause}=require('../middleware/requireBusinessMessageAccess');
  const scoped=async actor=>{
   const params=[thread,1],scope=messageScopeClause({messageAccess:{all:false,userId:actor}},params,'bc');
   return (await pg.query(`SELECT bc.id,bc.business_id,${stage.previewProjection(true)} FROM business_conversations bc WHERE bc.id=$1 AND bc.business_id=$2${scope}`,params)).rows[0];
  };
  assert.equal(await scoped(u),undefined);
  await pg.query('UPDATE business_conversations SET assigned_to_user_id=$1 WHERE id=$2',[u,thread]);
  assert.equal(hydrate(await scoped(u),1).last_message,'exact synthetic message');
  assert.equal(await scoped(v),undefined);
  await pg.query('UPDATE business_conversations SET assigned_to_user_id=$1 WHERE id=$2',[v,thread]);
  assert.equal(await scoped(u),undefined);
  assert.equal(hydrate(await scoped(v),1).last_message,'exact synthetic message');

  assert.throws(()=>hydrate(strictRow,2));assert.throws(()=>hydrate({...strictRow,id:foreign},1));
  assert.throws(()=>hydrate({...strictRow,_body_latest:{...strictRow._body_latest,legacy_message_id:null}},1));
  assert.throws(()=>stage.testOnly.open(strictRow._body_latest,{}));
  // Actual customer mirror insert with a distinct identity, scope and original timestamp.
  const {rows:[{source_at:sourceAt}]}=await pg.query("SELECT created_at + interval '1 second' AS source_at FROM business_messages WHERE id=$1",[first]);
  const second=await tx(async()=>{await pg.query('SELECT id FROM business_conversations WHERE id=$1 FOR SHARE',[thread]);
   const {rows:[m]}=await pg.query(mirror,[thread,v,'Synthetic Customer',null,'customer','second exact body','text',original2,id(42),legacy,sourceAt]);
   // Distinct source identity; real service preserves its earlier advisory replay lookup.
   await capture(m.id,thread,1);return m.id;});
  const {rows:[mirrored]}=await pg.query('SELECT created_at FROM business_messages WHERE id=$1',[second]);
  assert.equal(mirrored.created_at.toISOString(),sourceAt.toISOString());
  const newRow=await preview(thread,1);assert.equal(hydrate(newRow,1).last_message,'second exact body');
  assert.throws(()=>hydrate({...newRow,_body_latest:{...newRow._body_latest,content_encrypted:strictRow._body_latest.content_encrypted}},1));
  await assert.rejects(tx(()=>capture(second,thread,2)));
  // Source old-writer update invalidates exact body; no older/latest fallback.
  await pg.query("UPDATE business_messages SET content='changed' WHERE id=$1",[second]);
  const stale=await preview(thread,1);assert.equal(stale._body_latest.content_encrypted,null);assert.throws(()=>hydrate(stale,1));
  await tx(()=>capture(second,thread,1));assert.equal(hydrate(await preview(thread,1),1).last_message,'changed');
  // Failed duplicate shadow capture rolls canonical write back; original
  // captured bytes and stage state remain intact.
  const before=await preview(thread,1);
  await assert.rejects(tx(()=>capture(second,thread,1)));
  assert.deepEqual(await preview(thread,1),before);
  await pg.query('UPDATE business_messages SET deleted_at=NOW() WHERE id=$1',[second]);
  assert.equal(hydrate(await preview(thread,1),1).last_message,'exact synthetic message');
  await assert.rejects(tx(()=>capture(second,thread,1)));
  await pg.query('UPDATE business_conversations SET business_id=2 WHERE id=$1',[thread]);
  assert.throws(()=>hydrate({...strictRow,business_id:2},2));
  const moved=await preview(thread,2);assert.equal(moved._body_latest.content_encrypted,null);assert.throws(()=>hydrate(moved,2));
  await pg.query('DELETE FROM business_conversations WHERE id=$1',[thread]);
  assert.equal((await pg.query('SELECT count(*)::int n FROM business_message_body_private')).rows[0].n,0);
  assert.ok(first&&second);
 }finally{await pg.close();}
});
