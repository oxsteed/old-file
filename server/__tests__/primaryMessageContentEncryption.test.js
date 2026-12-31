'use strict';
// Explicit isolated legacy owner algorithm fixture; no production override.
jest.mock('../security/messageOwnerMaintenanceGates',()=>Object.freeze({primaryOwnerMaintenanceEnabled:()=>true,editHistoryOwnerMaintenanceEnabled:()=>true}));
const fs=require('fs'),path=require('path'),crypto=require('node:crypto');
const encryption=require('../security/primaryMessageContentEncryption');
const ring=require('../utils/encryptionKeyring');
const kek='4'.repeat(64);
const oldKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'primaryold'});
const newKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'primarynew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(oldKeys)};
const rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...oldKeys.map(k=>({...k,status:'retired'})),...newKeys])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sender=uuid(1),recipient=uuid(2),conversation=uuid(3),otherConversation=uuid(4),clientKey=uuid(5);
const row={id:uuid(6),conversation_id:conversation,sender_id:sender,message_type:'text',client_message_id:clientKey,content:'Synthetic private body العربية français'};
function sealed(value=row,environment=env){return {...value,content_encrypted:encryption.seal(value,environment),encryption_version:2};}
function projected(value,prefix=''){
  const out={};
  for(const key of ['id','conversation_id','sender_id','message_type','client_message_id','content_encrypted','encryption_version'])
    out['_body'+(prefix?'_'+prefix:'')+'_'+key]=value[key];
  return out;
}

test('hard-OFF stage/read and independently blocked cutover, explicit messaging key, exact row/scope/visibility AAD', async()=>{
  expect(encryption.STAGE_PRIMARY_MESSAGES).toBe(false);
  expect(encryption.READ_PRIMARY_MESSAGES).toBe(false);
  expect(encryption.PRIMARY_MESSAGE_CUTOVER_APPROVED).toBe(false);
  await expect(encryption.ownerBatch({})).rejects.toMatchObject({code:'primary_message_encryption_stage_disabled'});
  const value=sealed();
  expect(value.content_encrypted).toMatch(/^v2\.messaging-primaryold\./);
  expect(encryption.decrypt(value,env)).toBe(row.content);
  expect(encryption.seal(row,env)).not.toBe(value.content_encrypted);
  for(const change of [{id:uuid(7)},{conversation_id:otherConversation},{sender_id:recipient},{message_type:'system'},
    {client_message_id:null},{encryption_version:1}]){
    expect(()=>encryption.decrypt({...value,...change},env)).toThrow();
  }
  const parts=value.content_encrypted.split('.'),tag=Buffer.from(parts[4],'base64url');tag[0]^=1;
  for(const p of [[...parts.slice(0,4),tag.toString('base64url')],[...parts.slice(0,4),tag.subarray(0,4).toString('base64url')],
    [...parts.slice(0,3),parts[3]+'=',parts[4]]]){
    expect(()=>encryption.decrypt({...value,content_encrypted:p.join('.')},env)).toThrow();
  }
  expect(()=>encryption.decrypt(value,{OXSTEED_KEK:kek})).toThrow();
  expect(()=>encryption.decrypt(value,{...env,OXSTEED_KEK:'5'.repeat(64)})).toThrow();
  const empty=sealed({...row,content:'',message_type:'attachment',client_message_id:null});
  expect(encryption.decrypt(empty,env)).toBe('');
  const max='z'.repeat(encryption.MAX_BODY_BYTES);
  expect(encryption.decrypt(sealed({...row,content:max}),env)).toBe(max);
  expect(()=>encryption.seal({...row,content:max+'z'},env)).toThrow();
  const shown=encryption.present({id:row.id,...projected(value),sender_name:'Fixture'},conversation,true,env);
  expect(shown).toEqual({id:row.id,content:row.content,sender_name:'Fixture'});
  expect(()=>encryption.present({id:row.id,...projected(value)},otherConversation,true,env)).toThrow();
  expect(()=>encryption.present({id:row.id,content:row.content},conversation,true,env)).toThrow();
  expect(encryption.fullProjection('m',true)).not.toMatch(/\bm\.(content|content_tsv)\b/);
  expect(encryption.fullProjection('m',false)).toBe('m.*');
});
test('all 19 original writer sites plus the stage-only cart transaction use the reviewed single SQL helper and no direct body mutation remains elsewhere',()=>{
  const root=path.join(__dirname,'..');
  let calls=0;
  const callSites={};
  for(const folder of ['controllers','services','models','jobs','routes']){
    for(const name of fs.readdirSync(path.join(root,folder))){
      const absolute=path.join(root,folder,name);if(!name.endsWith('.js')||!fs.statSync(absolute).isFile())continue;
      const source=fs.readFileSync(absolute,'utf8');
      expect(source).not.toMatch(/INSERT\s+INTO\s+messages\b/i);
      expect(source).not.toMatch(/UPDATE\s+messages\s+SET\s+content\s*=/i);
      const count=(source.match(/primaryMessageEncryption\.insertMessage\(/g)||[]).length;
      if(count)callSites[folder+'/'+name]=count;
      calls+=count;
    }
  }
  expect(calls).toBe(20);
  expect(callSites).toEqual({
    'controllers/adminMessageController.js':1,'controllers/chatAgreementsController.js':1,
    'controllers/chatBookingRequestsController.js':1,'controllers/chatController.js':2,
    'controllers/chatOxsteedCreditPaymentController.js':1,'controllers/chatProofOfPaymentController.js':1,
    'controllers/chatQuotesController.js':1,'controllers/foodController.js':1,
    'controllers/msgMoneyController.js':1,'controllers/msgTrustController.js':1,
    'controllers/sharedCartsController.js':2,'controllers/superAdminController.js':1,
    'controllers/supportChatController.js':2,'models/messageModel.js':1,
    'services/conversationSendPolicy.js':1,'services/msgNotifyService.js':1,
    'services/scheduledMessageDelivery.js':1
  });
});
test('source-off legacy query retains exact arity/return contract with no envelope query',async()=>{
  const db={query:jest.fn(async()=>({rows:[row]}))};
  const result=await encryption.insertMessage(db,'artifact',false,[conversation,sender,row.content,clientKey]);
  expect(result.rows).toEqual([row]);expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls[0][0]).toMatch(/ON CONFLICT \(conversation_id, client_message_id\)/);
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PostgreSQL schema, all 14 writer contracts, strict projection, rollback, edit/erasure/cascade and key rotation',async()=>{
 const {PGlite}=require(modulePath),db=new PGlite();
 try{
  await db.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz); CREATE TABLE jobs(id uuid PRIMARY KEY);');
  const file=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  for(const name of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql',
    '20261207141000_msg_slice_b_thread_reading.sql','20261207142002_msg_slice_c_messages_metadata.sql'])await db.exec(file(name));
  // Exact messages-only language fields from migration 352, whose other
  // business/job schema is outside this disposable fixture.
  await db.exec(file('352_main_app_long_term_contract_fields.sql').match(/ALTER TABLE messages[\s\S]*?;/)[0]);
  const fts=file('20261207150000_msg_search_tsvector_saved_searches.sql');
  await db.exec(fts.slice(fts.indexOf('ALTER TABLE messages'),fts.indexOf('-- ── Saved searches')));
  const migration=file('20261227034000_primary_message_content_envelopes.sql');
  await db.exec(migration);await db.exec(migration);
  await db.exec(file('20261227040000_message_edit_history_envelopes.sql'));
  await db.exec(file('20261207142001_msg_slice_c_scheduled_messages.sql'));
  await db.exec(file('20261227040400_scheduled_message_content_envelopes.sql'));
  await db.exec('CREATE TABLE notifications(id bigserial PRIMARY KEY); CREATE TABLE support_email_outbox(id bigserial PRIMARY KEY,status text);');
  await db.exec(file('555_message_notification_outbox.sql'));
  await db.exec(file('592_outbox_lease_fencing.sql'));
  await db.exec(file('20261227041200_message_notification_outbox_envelopes.sql'));
  await db.query('INSERT INTO users(id) VALUES($1),($2)',[sender,recipient]);
  await db.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3),($4,$2,$3)',[conversation,sender,recipient,otherConversation]);
  const claimedAttachments=[{name:'synthetic historical attachment',url:'/synthetic-opaque-reference'}];
  const claimedCreatedAt='2020-01-02T03:04:05.678Z';
  const input=(spec)=>({
    systemKeyedIdTime:[conversation,sender,'system fixture',crypto.randomUUID()],
    artifact:[conversation,sender,row.content,clientKey],
    guestKeyedFull:[conversation,sender,'guest marker',crypto.randomUUID()],
    claimedTextId:[conversation,sender,'claimed fixture'],
    claimedFullId:[conversation,sender,'claimed historical fixture',JSON.stringify(claimedAttachments),claimedCreatedAt],
    foodKeyed:[conversation,sender,'food marker',crypto.randomUUID()],
    messageFull:[conversation,sender,'','attachment','[]','{}',crypto.randomUUID(),null],
    systemNoReturn:[conversation,sender,'system no return'],
    cartKeyedId:[conversation,sender,'cart','[]',crypto.randomUUID()],
    supportKeyedId:[conversation,sender,'support id',crypto.randomUUID()],
    supportKeyedBody:[conversation,sender,'support body',crypto.randomUUID()],
    modelFull:[conversation,sender,'model','text'],
    awayFull:[conversation,sender,'away'],
    scheduledFull:[conversation,sender,'schedule','text','[]','{}',crypto.randomUUID()],
  }[spec]);
  const keys=['systemKeyedIdTime','artifact','guestKeyedFull','claimedTextId','claimedFullId','foodKeyed','messageFull','systemNoReturn','cartKeyedId',
    'supportKeyedId','supportKeyedBody','modelFull','awayFull','scheduledFull'];
  let artifactId;
  for(const spec of keys){
    const result=await db.transaction(client=>encryption.insertMessage(client,spec,true,input(spec),{stage:true,env}));
    if(spec==='systemNoReturn')expect(result.rows).toEqual([]);
    else expect(result.rows).toHaveLength(1);
    if(spec==='artifact')artifactId=result.rows[0].id;
    if(spec==='claimedFullId'){
      expect(Object.keys(result.rows[0])).toEqual(['id']);
      const claimed=(await db.query('SELECT attachments,created_at FROM messages WHERE id=$1',[result.rows[0].id])).rows[0];
      expect(claimed.attachments).toEqual(claimedAttachments);
      expect(new Date(claimed.created_at).toISOString()).toBe(claimedCreatedAt);
      const projectedClaim=(await db.query(`SELECT ${encryption.fullProjection('m',true)} FROM messages m WHERE m.id=$1`,[result.rows[0].id])).rows[0];
      expect(encryption.present(projectedClaim,conversation,true,env).content).toBe('claimed historical fixture');
    }
    expect(JSON.stringify(result.rows)).not.toContain('content_encrypted');
  }
  expect((await db.query('SELECT count(*)::int AS n FROM messages')).rows[0].n).toBe(14);
  expect((await db.query('SELECT count(*)::int AS n FROM message_content_envelopes')).rows[0].n).toBe(14);
  expect((await db.transaction(client=>encryption.insertMessage(client,'artifact',true,input('artifact'),{stage:true,env}))).rows).toEqual([]);
  const strict=await db.query(`SELECT ${encryption.fullProjection('m',true)} FROM messages m WHERE m.id=$1`,[artifactId]);
  expect(encryption.present(strict.rows[0],conversation,true,env).content).toBe(row.content);
  expect(JSON.stringify(encryption.present(strict.rows[0],conversation,true,env))).not.toContain('content_encrypted');
  const latest=(await db.query(`SELECT c.id,${encryption.outerBodyProjection('lm','latest')} FROM conversations c
    LEFT JOIN LATERAL (SELECT ${encryption.bodyProjection('','latest')} FROM messages WHERE id=$2 AND conversation_id=c.id) lm ON TRUE WHERE c.id=$1`,
    [conversation,artifactId])).rows[0];
  expect(encryption.readBody(latest,conversation,'latest',env)).toBe(row.content);
  const quoted=(await db.query(`SELECT m.id,rm.id AS reply_id,rm.sender_id AS reply_sender_id,${encryption.bodyProjection('rm','reply')}
    FROM messages m JOIN messages rm ON rm.id=m.id AND rm.conversation_id=m.conversation_id WHERE m.id=$1`,[artifactId])).rows[0];
  expect(encryption.readBody(quoted,conversation,'reply',env)).toBe(row.content);
  const wildcard=(await db.query('SELECT * FROM messages WHERE id=$1',[artifactId])).rows[0];
  expect(wildcard.content).toBe(row.content);expect(wildcard.content_tsv).toBeTruthy();expect(wildcard.content_encrypted).toBeUndefined();
  // Invalid keyring causes original INSERT and shadow to roll back.
  await expect(db.transaction(client=>encryption.insertMessage(client,'claimedTextId',true,[conversation,sender,'bad key'],{stage:true,env:{}}))).rejects.toThrow();
  expect((await db.query('SELECT count(*)::int AS n FROM messages')).rows[0].n).toBe(14);
  const edit=await db.transaction(client=>encryption.editWithHistory(client,{messageId:artifactId,conversationId:conversation,userId:sender,
    content:'new body',previousContent:'stale fixture'}, {stage:true,read:true,env}));
  expect(edit.content).toBe('new body');
  expect((await db.query('SELECT previous_content FROM message_edit_history WHERE message_id=$1',[artifactId])).rows[0].previous_content).toBe(row.content);
  const newStrict=(await db.query(`SELECT ${encryption.fullProjection('m',true)} FROM messages m WHERE m.id=$1`,[artifactId])).rows[0];
  expect(encryption.present(newStrict,conversation,true,env).content).toBe('new body');
  await expect(db.transaction(client=>encryption.editWithHistory(client,{messageId:artifactId,conversationId:otherConversation,userId:sender,content:'bad'}, {stage:true,read:true,env}))).rejects.toThrow();
  await expect(db.transaction(client=>encryption.editWithHistory(client,{messageId:artifactId,conversationId:conversation,userId:recipient,content:'bad'}, {stage:true,read:true,env}))).rejects.toThrow();
  // Rollback of edit restores both prior body/envelope and prior history.
  await expect(db.transaction(async client=>{await encryption.editWithHistory(client,{messageId:artifactId,conversationId:conversation,userId:sender,content:'rollback'}, {stage:true,read:true,env});throw new Error('fixture rollback');})).rejects.toThrow('fixture rollback');
  expect((await db.query('SELECT content FROM messages WHERE id=$1',[artifactId])).rows[0].content).toBe('new body');
  expect((await db.query('SELECT count(*)::int AS n FROM message_edit_history WHERE message_id=$1',[artifactId])).rows[0].n).toBe(1);
  // Older binary/legacy edits invalidate stale ciphertext even without source flags,
  // including a same-value assignment (e.g. repeat erasure).
  await db.query("UPDATE messages SET content=content WHERE id=$1",[artifactId]);
  expect((await db.query('SELECT * FROM message_content_envelopes WHERE message_id=$1',[artifactId])).rows).toEqual([]);
  await db.query("UPDATE messages SET content='legacy rollback' WHERE id=$1",[artifactId]);
  expect((await db.query('SELECT * FROM message_content_envelopes WHERE message_id=$1',[artifactId])).rows).toEqual([]);
  const run={db,transaction:(database,fn)=>database.transaction(fn),env};
  expect(await encryption.ownerRun({...run,mode:'verify'})).toMatchObject({verified:13,missing:1});
  expect(await encryption.ownerRun({...run,mode:'backfill'})).toMatchObject({staged:1});
  expect(await encryption.ownerRun({...run,env:rotated,mode:'verify'})).toMatchObject({activeKeyMismatch:14});
  expect(await encryption.ownerRun({...run,env:rotated,mode:'rotate'})).toMatchObject({rotated:14});
  expect(await encryption.ownerRun({...run,env:rotated,mode:'verify'})).toMatchObject({verified:14});
  // Same client key is allowed in another conversation (existing scope).
  const other=await db.transaction(client=>encryption.insertMessage(client,'artifact',true,[otherConversation,recipient,'other',clientKey],{stage:true,env:rotated}));
  expect(other.rows).toHaveLength(1);
  await db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
  await db.transaction(client=>encryption.eraseBodiesForUser(client,sender));
  expect((await db.query('SELECT count(*)::int AS n FROM message_content_envelopes')).rows[0].n).toBe(1);
  expect((await db.query('SELECT count(*)::int AS n FROM message_edit_history WHERE message_id=$1',[artifactId])).rows[0].n).toBe(0);
  expect((await db.query("SELECT count(*)::int AS n FROM messages WHERE sender_id=$1 AND content='[erased]' AND deleted_at IS NOT NULL",[sender])).rows[0].n).toBe(14);
  expect((await db.query('SELECT content FROM messages WHERE id=$1',[other.rows[0].id])).rows[0].content).toBe('other');
  await db.query('DELETE FROM messages WHERE id=$1',[other.rows[0].id]);
  expect((await db.query('SELECT count(*)::int AS n FROM message_content_envelopes')).rows[0].n).toBe(0);
 }finally{await db.close();}
},45000);
