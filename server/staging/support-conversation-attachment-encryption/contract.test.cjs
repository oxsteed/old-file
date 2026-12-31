'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Readable}=require('node:stream');
const enc=require('../../security/supportConversationAttachmentEncryption');
const ring=require('../../utils/encryptionKeyring');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const kek='6'.repeat(64); // intentionally synthetic
const keys=ring.generateExplicitKeyring({newKekHex:kek,version:'supattachold'});
const next=ring.generateExplicitKeyring({newKekHex:kek,version:'supattachnew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keys)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...keys.map(k=>({...k,status:'retired'})),...next])};
const source='support-conversations/'+'a'.repeat(32)+'.pdf';
const shadow=enc.PREFIX+'b'.repeat(64)+'.enc';
const fixtureUrl=key=>'https://fixture.invalid/api/storage/files/'+key+'?exp=1900000000&sig=synthetic';
const bytes=Buffer.from('synthetic attachment bytes');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const row={id:uuid(1),conversation_id:uuid(2),sender_id:null,message_type:'attachment',channel:'web_chat',is_agent:false,is_ai:false,
 attachment_url:fixtureUrl(source),attachment_name:'fixture.pdf',created_epoch:'1780000000.123456',expiry_epoch:'1880000000.000000',retained:true,redacted_at:null};
const meta={source_key:source,shadow_key:shadow,source_url_sha256:hash(row.attachment_url),source_sha256:hash(bytes),size_bytes:bytes.length,mime:'application/pdf',encryption_version:2,format:enc.FORMAT};
test('literal OFF and explicit wrapped uploads key; row/locator/bytes/retention-bound envelope',async()=>{
  for(const name of ['STAGE_SUPPORT_CONVERSATION_ATTACHMENTS','READ_SUPPORT_CONVERSATION_ATTACHMENTS','SUPPORT_CONVERSATION_ATTACHMENT_CUTOVER_APPROVED'])assert.equal(enc[name],false);
  let queries=0;const db={query:async()=>{queries++;throw Error('unexpected query')}};
  await assert.rejects(enc.stageFreshAttachment(db,{},{}),{code:'support_conversation_attachment_stage_disabled'});
  await assert.rejects(enc.readAfterAuthorization(db,{}),{code:'support_conversation_attachment_read_disabled'});
  assert.equal(queries,0);
  const cipher=enc.seal(bytes,row,meta,env);
  assert.ok(!cipher.includes(bytes));assert.ok(!cipher.equals(enc.seal(bytes,row,meta,env)));
  assert.ok(enc.open(cipher,row,meta,env).equals(bytes));
  assert.ok(enc.open(cipher,row,meta,rotated).equals(bytes));
  assert.throws(()=>enc.seal(bytes,row,meta,{ENCRYPTION_KEY:kek}));
  for(const changed of [{id:uuid(10)},{conversation_id:uuid(3)},{sender_id:uuid(4)},{channel:'email'},{message_type:'internal_note'},
    {is_agent:true},{is_ai:true},{attachment_name:'other.pdf'},{attachment_url:fixtureUrl(source)+'&extra=1'},
    {created_epoch:'1780000000.123457'},{expiry_epoch:'1880000001.000000'},{retained:false},{redacted_at:'redacted'}]){
    assert.throws(()=>enc.open(cipher,{...row,...changed},meta,env));
  }
  for(const changed of [{source_key:'support-conversations/'+'c'.repeat(32)+'.pdf'},{source_key:'avatars/example.png'},
    {source_key:'https://external.invalid/file.pdf'},{shadow_key:enc.PREFIX+'c'.repeat(64)+'.enc'},
    {source_sha256:'0'.repeat(64)},{source_url_sha256:'0'.repeat(64)},{size_bytes:bytes.length+1},
    {mime:'image/png'},{encryption_version:1},{format:'other'}]){
    assert.throws(()=>enc.open(cipher,row,{...meta,...changed},env));
  }
  assert.throws(()=>enc.open(Buffer.from('plaintext'),row,meta,env));
  assert.throws(()=>enc.open(Buffer.concat([cipher,Buffer.from('=')]),row,meta,env));
});
test('actual staged schema + synthetic fresh writer: no legacy URL fetch, exact readback, durable shadow cleanup and rollback',async()=>{
  assert.ok(process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE,'explicit local disposable PGlite dependency required');
  assert.ok(!process.env.DATABASE_URL,'external DB URL forbidden');
  const {PGlite}=require(process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE),pg=new PGlite();
  const db={query:(s,args)=>pg.query(s,args)};
  let loseCommit=false;
  const transaction=async(_db,fn)=>{await pg.exec('BEGIN');try{const r=await fn(db);await pg.exec('COMMIT');
    if(loseCommit){loseCommit=false;throw Error('synthetic commit acknowledgement lost');}return r;
  }catch(e){await pg.exec('ROLLBACK');throw e;}};
  const sourceKey=n=>'support-conversations/'+String(n).padStart(32,'0')+'.pdf';
  const scope=(n,c=2)=>({messageId:uuid(n),conversationId:uuid(c)});
  const objects=new Map(),reads=[],puts=[];
  const storage={
    getObjectStream:async(key)=>{reads.push(key);assert.ok(!key.includes('://'));assert.ok(objects.has(key));return Readable.from([objects.get(key)]);},
    uploadFile:async(key,value,mime)=>{
      assert.ok(key.startsWith(enc.PREFIX));assert.equal(mime,'application/octet-stream');
      const reserved=(await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[key])).rows[0];
      assert.equal(reserved.reason,enc.REASON);puts.push(key);objects.set(key,Buffer.from(value));return key;
    },
  };
  const binding=n=>({...scope(n),sourceKey:sourceKey(n),mintedUrl:fixtureUrl(sourceKey(n)),bytes,mime:'application/pdf'});
  // Synthetic test oracle ONLY: no actual mint/provenance authority exists
  // in current runtime, and this does not classify historical URLs.
  const verifyFreshMint=async x=>x.messageId===uuid(Number(x.key.match(/([0-9]+)\.pdf$/)[1]))&&x.conversationId===uuid(2)&&x.url===fixtureUrl(x.key);
  const stage=(n,override={})=>enc.stageFreshAttachment(db,scope(n),binding(n),{stage:true,storage,verifyFreshMint,transaction,env,...override});
  const read=(n,c=2,override={})=>enc.readAfterAuthorization(db,scope(n,c),{strict:true,storage,env,...override});
  const count=async()=> (await pg.query('SELECT count(*)::int AS n FROM support_conversation_attachment_envelopes')).rows[0].n;
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE businesses(id integer PRIMARY KEY); CREATE TABLE support_agents(id uuid PRIMARY KEY);');
    for(const name of ['139_support_conversations.sql','378_public_support_guest_chat.sql','391_support_conversation_reviews_edits.sql','397_support_message_redaction.sql','403_support_conversation_channels.sql','408_support_conversation_message_retention.sql','779_storage_deletion_queue.sql']){
      await pg.exec(fs.readFileSync(path.join(__dirname,'../../migrations',name),'utf8'));
    }
    await pg.exec(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'));
    await pg.query('INSERT INTO businesses VALUES(1)');
    await pg.query("INSERT INTO support_conversations(id,business_id,customer_id,subject) VALUES($1,1,NULL,'fixture'),($2,1,NULL,'fixture')",[uuid(2),uuid(3)]);
    for(const n of [10,11,12,13,14,15,16,17,18]){
      objects.set(sourceKey(n),Buffer.from(bytes));
      await pg.query("INSERT INTO support_conversation_messages(id,conversation_id,sender_id,message_type,content,attachment_url,attachment_name) VALUES($1,$2,NULL,'attachment','fixture',$3,'fixture.pdf')",[uuid(n),uuid(2),fixtureUrl(sourceKey(n))]);
    }
    // Existing generic suffix protection demonstrably misses a signed URL
    // with query parameters. Do not solve by guessing an arbitrary URL key.
    assert.equal((await pg.query("SELECT count(*)::int AS n FROM support_conversation_messages WHERE attachment_url LIKE '%' || $1",[sourceKey(10)])).rows[0].n,0);
    assert.equal((await pg.query("SELECT count(*)::int AS n FROM support_conversation_messages WHERE split_part(attachment_url,'?',1) LIKE '%' || $1",[sourceKey(10)])).rows[0].n,1);
    // Missing real authority, non-matching scope and public/legacy URI all
    // fail before any synthetic object read/write.
    await assert.rejects(stage(10,{verifyFreshMint:undefined}),{code:'support_conversation_attachment_authority_unavailable'});
    await assert.rejects(enc.stageFreshAttachment(db,scope(10),{...binding(10),sourceKey:'avatars/public.png'},{stage:true,storage,verifyFreshMint,transaction,env}));
    await assert.rejects(stage(11,{verifyFreshMint:async()=>false}));
    await assert.rejects(enc.stageFreshAttachment(db,scope(12),{...binding(12),mintedUrl:'https://external.invalid/file.pdf'},{stage:true,storage,verifyFreshMint,transaction,env}));
    assert.deepEqual(reads,[]);assert.deepEqual(puts,[]);
    assert.deepEqual(await stage(10),{staged:true,verified:true});
    assert.equal(puts.length,1);assert.equal(await count(),1);
    const stored=(await pg.query('SELECT * FROM support_conversation_attachment_envelopes WHERE message_id=$1',[uuid(10)])).rows[0];
    assert.equal(stored.source_url_sha256,hash(fixtureUrl(sourceKey(10))));
    assert.ok(!JSON.stringify(stored).includes('https://'));
    const result=await read(10);assert.deepEqual(result,{bytes,mime:'application/pdf',size:bytes.length});
    assert.deepEqual(await read(10,2,{env:rotated}),result);
    await assert.rejects(read(10,3));await assert.rejects(stage(10));assert.equal(puts.length,1);
    // Tamper exact shadow data; no fallback to source.
    const cipher=objects.get(stored.shadow_key);objects.set(stored.shadow_key,Buffer.from('tampered'));
    const before=reads.length;await assert.rejects(read(10));assert.deepEqual(reads.slice(before),[stored.shadow_key]);
    objects.set(stored.shadow_key,cipher);
    // Source mismatch fails without another put; no arbitrary URL read.
    objects.set(sourceKey(13),Buffer.from('different bytes'));await assert.rejects(stage(13));assert.equal(puts.length,1);
    // Benign text/status edit doesn't change attachment identity.
    await pg.query("UPDATE support_conversation_messages SET status='read',content='edited text' WHERE id=$1",[uuid(10)]);
    assert.deepEqual(await read(10),result);
    // Redaction atomically removes mapping, schedules only exact shadow.
    const prior=(await pg.query('SELECT not_before FROM storage_deletion_queue WHERE storage_key=$1',[stored.shadow_key])).rows[0].not_before;
    await pg.query("UPDATE support_conversation_messages SET attachment_url=NULL,attachment_name=NULL,redacted_at=NOW() WHERE id=$1",[uuid(10)]);
    assert.equal(await count(),0);await assert.rejects(read(10));await assert.rejects(stage(10));
    const queued=(await pg.query('SELECT reason,not_before FROM storage_deletion_queue WHERE storage_key=$1',[stored.shadow_key])).rows[0];
    assert.equal(queued.reason,'support-conversation-attachment-shadow-invalidated');
    assert.ok(new Date(queued.not_before)>=new Date(prior));
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM storage_deletion_queue WHERE storage_key=$1',[sourceKey(10)])).rows[0].n,0);
    // An unrelated hold reason cannot be overwritten by invalidation.
    await stage(14);const held=(await pg.query('SELECT shadow_key FROM support_conversation_attachment_envelopes WHERE message_id=$1',[uuid(14)])).rows[0].shadow_key;
    await pg.query("UPDATE storage_deletion_queue SET reason='synthetic_legal_hold' WHERE storage_key=$1",[held]);
    await assert.rejects(pg.query('UPDATE support_conversation_messages SET redacted_at=NOW() WHERE id=$1',[uuid(14)]));
    assert.equal((await pg.query('SELECT redacted_at FROM support_conversation_messages WHERE id=$1',[uuid(14)])).rows[0].redacted_at,null);
    assert.equal((await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[held])).rows[0].reason,'synthetic_legal_hold');
    // Restore synthetic expected reason (never do this to an actual hold).
    await pg.query('UPDATE storage_deletion_queue SET reason=$2 WHERE storage_key=$1',[held,enc.REASON]);
    await pg.query("UPDATE support_conversation_messages SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[uuid(15)]);
    await assert.rejects(stage(15));await assert.rejects(read(15));
    // Parent cascade must queue each exact shadow before losing references.
    await stage(16);await stage(17);
    // Lost COMMIT acknowledgement after real SQL commit: metadata and
    // durable reservation remain; never try a provider delete on catch.
    loseCommit=true;await assert.rejects(stage(18));
    const uncertain=(await pg.query('SELECT shadow_key FROM support_conversation_attachment_envelopes WHERE message_id=$1',[uuid(18)])).rows[0].shadow_key;
    assert.ok(objects.has(uncertain));
    assert.equal((await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[uncertain])).rows[0].reason,enc.REASON);
    assert.deepEqual(await read(18),result);
    assert.equal(await count(),4);
    await pg.query('DELETE FROM support_conversations WHERE id=$1',[uuid(2)]);
    assert.equal(await count(),0);
    assert.equal((await pg.query("SELECT count(*)::int AS n FROM storage_deletion_queue WHERE reason='support-conversation-attachment-shadow-invalidated'")).rows[0].n,5);
  }finally{await pg.close();}
});
