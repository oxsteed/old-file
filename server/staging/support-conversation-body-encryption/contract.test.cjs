'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const enc=require('../../security/supportConversationBodyEncryption');
const ring=require('../../utils/encryptionKeyring');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const kek='7'.repeat(64); // completely synthetic, never sourced from an environment
const old=ring.generateExplicitKeyring({newKekHex:kek,version:'supportbodyold'});
const fresh=ring.generateExplicitKeyring({newKekHex:kek,version:'supportbodynew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...fresh])};
const original={id:uuid(1),conversation_id:uuid(2),sender_id:null,message_type:'text',channel:'web_chat',is_agent:false,is_ai:false,
 edit_count:1,created_epoch:'1780000000.123456',edited_epoch:'1780000001.123456',expiry_epoch:'1880000000.000000',
 retained:true,redacted_at:null,content:'synthetic current العربية',original_content:'synthetic original'};
const permitted={env,originalRetentionApproved:true};
test('source OFF: stage/read reject before touching DB; explicit keyring and unreviewed originals fail closed',async()=>{
  for(const flag of ['STAGE_SUPPORT_CONVERSATION_BODIES','READ_SUPPORT_CONVERSATION_BODIES','RETAIN_SUPPORT_CONVERSATION_ORIGINALS','SUPPORT_CONVERSATION_BODY_CUTOVER_APPROVED'])assert.equal(enc[flag],false);
  let queries=0;const db={query:async()=>{queries++;throw Error('unexpected DB')}};
  await assert.rejects(enc.stageMessage(db,{messageId:uuid(1),conversationId:uuid(2)}),{code:'support_conversation_body_stage_disabled'});
  await assert.rejects(enc.readBodyAfterAuthorization(db,{messageId:uuid(1),conversationId:uuid(2)}),{code:'support_conversation_body_read_disabled'});
  assert.equal(queries,0);
  assert.throws(()=>enc.sealRow(original,{env}),{code:'support_conversation_original_retention_unverified'});
  assert.throws(()=>enc.sealRow(original,{...permitted,env:{ENCRYPTION_KEY:kek}}));
  assert.throws(()=>enc.sealRow({...original,redacted_at:'erased'},permitted));
  assert.throws(()=>enc.sealRow({...original,retained:false},permitted));
  assert.throws(()=>enc.sealRow({...original,edit_count:0,edited_epoch:null},permitted));
  assert.throws(()=>enc.sealRow({...original,content:'x'.repeat(65537)},permitted));
});
test('row/revision/audience/presence and column-bound AEAD, retired-key read only; no plaintext fallback',()=>{
  const sealed=enc.sealRow(original,permitted),pair={...original,...sealed};
  assert.notEqual(sealed.content_encrypted,enc.sealRow(original,permitted).content_encrypted);
  assert.deepEqual(enc.decryptPair(pair,permitted),{content:original.content,original_content:original.original_content});
  assert.deepEqual(enc.decryptPair(pair,{...permitted,env:rotated}),{content:original.content,original_content:original.original_content});
  assert.throws(()=>enc.decryptPair(pair,{env}));
  const changes=[
    {id:uuid(9)}, {conversation_id:uuid(10)}, {sender_id:uuid(11)}, {message_type:'internal_note'},
    {channel:'email'}, {is_agent:true}, {is_ai:true}, {edit_count:2}, {edited_epoch:'1780000001.123457'},
    {created_epoch:'1780000000.123457'}, {expiry_epoch:'1880000001.000000'}, {retained:false}, {redacted_at:'removed'},
    {encryption_version:1}, {original_present:false,original_content_encrypted:null},
    {content_encrypted:sealed.original_content_encrypted}, {original_content_encrypted:sealed.content_encrypted},
    {content_encrypted:'plaintext'}, {content_encrypted:sealed.content_encrypted+'='}, {content_encrypted:null},
  ];
  for(const change of changes)assert.throws(()=>enc.decryptPair({...pair,...change},permitted));
  const blank={...original,edit_count:0,edited_epoch:null,content:'',original_content:null};
  assert.deepEqual(enc.decryptPair({...blank,...enc.sealRow(blank,{env})},{env}),{content:'',original_content:null});
});
test('actual staged SQL: exact scope, active-only body, no audit-original projection, invalidation and cascade',async()=>{
  assert.ok(process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE,'explicit local synthetic PGlite dependency required');
  assert.ok(!process.env.DATABASE_URL,'external DB URL forbidden');
  const {PGlite}=require(process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE),pg=new PGlite();
  const db={query:(s,args)=>pg.query(s,args)};
  const transaction=async(_db,fn)=>{await pg.exec('BEGIN');try{const r=await fn(db);await pg.exec('COMMIT');return r;}catch(e){await pg.exec('ROLLBACK');throw e;}};
  const scope=(n,c=2)=>({messageId:uuid(n),conversationId:uuid(c)});
  const stage=(n,options={})=>enc.stageMessage(db,scope(n),{stage:true,transaction,env,...options});
  const read=(n,c=2,options={})=>enc.readBodyAfterAuthorization(db,scope(n,c),{strict:true,env,...options});
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE businesses(id integer PRIMARY KEY); CREATE TABLE support_agents(id uuid PRIMARY KEY);');
    for(const name of ['139_support_conversations.sql','378_public_support_guest_chat.sql','391_support_conversation_reviews_edits.sql','397_support_message_redaction.sql','403_support_conversation_channels.sql','408_support_conversation_message_retention.sql']){
      await pg.exec(fs.readFileSync(path.join(__dirname,'../../migrations',name),'utf8'));
    }
    await pg.exec(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'));
    await pg.query('INSERT INTO businesses VALUES(1)');
    await pg.query('INSERT INTO users VALUES($1)',[uuid(20)]);
    await pg.query("INSERT INTO support_conversations(id,business_id,customer_id,subject) VALUES($1,1,$3,'fixture'),($2,1,$3,'fixture')",[uuid(2),uuid(3),uuid(20)]);
    for(const n of [1,4,5,6,7,8,9])await pg.query(
      "INSERT INTO support_conversation_messages(id,conversation_id,sender_id,content) VALUES($1,$2,NULL,$3)",[uuid(n),uuid(2),'fixture '+n]);
    await pg.query("UPDATE support_conversation_messages SET original_content='retained original',edit_count=1,edited_at=NOW() WHERE id=$1",[uuid(4)]);
    await pg.query("UPDATE support_conversation_messages SET redacted_at=NOW(),original_content=content,content='redacted' WHERE id=$1",[uuid(5)]);
    await pg.query("UPDATE support_conversation_messages SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[uuid(6)]);
    assert.deepEqual(await stage(1),{staged:true,verified:true});
    assert.deepEqual(await stage(1),{staged:false,verified:true});
    await assert.rejects(stage(1,{env:rotated})); // retired-key shadow is readable, but not active-key staging proof
    assert.deepEqual(await read(1,2,{env:rotated}),{content:'fixture 1'});
    assert.deepEqual(await read(1),{content:'fixture 1'});
    assert.equal((await pg.query('SELECT content FROM support_conversation_messages WHERE id=$1',[uuid(1)])).rows[0].content,'fixture 1');
    await assert.rejects(read(1,3));
    await assert.rejects(stage(4),{code:'support_conversation_original_retention_unverified'});
    await assert.rejects(pg.query("INSERT INTO support_conversation_body_envelopes VALUES($1,'v2.synthetic',NULL,false,2)",[uuid(4)]));
    assert.deepEqual(await stage(4,{originalRetentionApproved:true}),{staged:true,verified:true});
    assert.deepEqual(await read(4,2,{originalRetentionApproved:true}),{content:'fixture 4'});
    await assert.rejects(read(4));await assert.rejects(stage(5));await assert.rejects(stage(6));
    // Even a direct synthetic owner insert can't create a redacted/expired shadow.
    for(const n of [5,6])await assert.rejects(pg.query(
      "INSERT INTO support_conversation_body_envelopes VALUES($1,'v2.synthetic',NULL,false,2)",[uuid(n)]));
    // Status/read changes are not body authority mutations.
    await pg.query("UPDATE support_conversation_messages SET status='read',read_by_recipient=true,read_at=NOW() WHERE id=$1",[uuid(1)]);
    assert.deepEqual(await read(1),{content:'fixture 1'});
    // A real edit invalidates the prior shadow; no old body fallback.
    await pg.query("UPDATE support_conversation_messages SET content='revised',original_content=content,edit_count=edit_count+1,edited_at=NOW() WHERE id=$1",[uuid(1)]);
    await assert.rejects(read(1));
    assert.deepEqual(await stage(1,{originalRetentionApproved:true}),{staged:true,verified:true});
    // Redaction may retain old original in plaintext under legacy rules,
    // but the staged shadow is destroyed and can never be revived.
    await pg.query("UPDATE support_conversation_messages SET content='redacted',redacted_at=NOW() WHERE id=$1",[uuid(1)]);
    await assert.rejects(read(1,2,{originalRetentionApproved:true}));await assert.rejects(stage(1,{originalRetentionApproved:true}));
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM support_conversation_body_envelopes WHERE message_id=$1',[uuid(1)])).rows[0].n,0);
    // Expiry change and parent cascade invalidate exact stored copies.
    await stage(7);await pg.query("UPDATE support_conversation_messages SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[uuid(7)]);
    await assert.rejects(read(7));await stage(8);
    await pg.query('DELETE FROM support_conversation_messages WHERE id=$1',[uuid(8)]);
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM support_conversation_body_envelopes WHERE message_id=$1',[uuid(8)])).rows[0].n,0);
    await stage(9);
    await pg.query('UPDATE support_conversation_messages SET conversation_id=$2 WHERE id=$1',[uuid(9),uuid(3)]);
    // Existing merge route can change conversation ownership; old cipher
    // must not transit to a new conversation or return under old scope.
    await assert.rejects(read(9,2)); await assert.rejects(read(9,3));
    assert.deepEqual(await enc.stageMessage(db,scope(9,3),{stage:true,transaction,env}),{staged:true,verified:true});
    assert.deepEqual(await read(9,3),{content:'fixture 9'});
    await pg.query('DELETE FROM support_conversations WHERE id=$1',[uuid(3)]);
    await pg.query('DELETE FROM support_conversations WHERE id=$1',[uuid(2)]);
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM support_conversation_body_envelopes')).rows[0].n,0);
  }finally{await pg.close();}
});
