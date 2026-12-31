'use strict';
// Explicit isolated legacy owner algorithm fixture; no production override.
jest.mock('../security/messageOwnerMaintenanceGates',()=>Object.freeze({primaryOwnerMaintenanceEnabled:()=>true,editHistoryOwnerMaintenanceEnabled:()=>true}));
const fs=require('fs'),path=require('path'),crypto=require('node:crypto');
const history=require('../security/messageEditHistoryEncryption');
const primary=require('../security/primaryMessageContentEncryption');
const ring=require('../utils/encryptionKeyring');
const kek='7'.repeat(64);
const oldKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'historyold'});
const newKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'historynew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(oldKeys)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...oldKeys.map(k=>({...k,status:'retired'})),...newKeys])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sender=uuid(1),other=uuid(2),erasedUser=uuid(3),conv=uuid(4),otherConv=uuid(5),messageId=uuid(6);
const row={id:uuid(7),message_id:messageId,conversation_id:conv,sender_id:sender,user_id:sender,previous_content:'synthetic prior text العربية'};
const sealed=(r=row,keyEnv=env)=>({...r,previous_content_encrypted:history.seal(r,keyEnv),encryption_version:2});
test('source OFF gates, row/message/thread/editor AAD, canonical complete tag and exact binary limits',async()=>{
 expect(history.STAGE_MESSAGE_EDIT_HISTORY).toBe(false);
 expect(history.READ_MESSAGE_EDIT_HISTORY).toBe(false);
 expect(history.EDIT_HISTORY_CUTOVER_APPROVED).toBe(false);
 await expect(history.ownerBatch({})).rejects.toMatchObject({code:'message_edit_history_encryption_stage_disabled'});
 const ciphertext=sealed();
 expect(ciphertext.previous_content_encrypted).toMatch(/^v2\.messaging-historyold\./);
 expect(history.decrypt(ciphertext,env)).toBe(row.previous_content);
 for(const ch of [{id:uuid(8)},{message_id:uuid(8)},{conversation_id:otherConv},{sender_id:other,user_id:other},{user_id:other},{encryption_version:1}]){
  expect(()=>history.decrypt({...ciphertext,...ch},env)).toThrow();
 }
 const p=ciphertext.previous_content_encrypted.split('.'),tag=Buffer.from(p[4],'base64url');tag[0]^=1;
 for(const parts of [[...p.slice(0,4),tag.toString('base64url')],[...p.slice(0,4),tag.subarray(0,4).toString('base64url')],
  [...p.slice(0,3),p[3]+'=',p[4]]])expect(()=>history.decrypt({...ciphertext,previous_content_encrypted:parts.join('.')},env)).toThrow();
 expect(()=>history.decrypt(ciphertext,{...env,OXSTEED_KEK:'8'.repeat(64)})).toThrow();
 expect(history.decrypt(sealed({...row,previous_content:''}),env)).toBe('');
 const max='x'.repeat(history.MAX_BODY_BYTES);
 expect(history.decrypt(sealed({...row,previous_content:max}),env)).toBe(max);
 expect(()=>history.seal({...row,previous_content:max+'x'},env)).toThrow();
 const client={query:jest.fn(async()=>({rows:[]}))};
 await history.insertHistory(client,{messageId,conversationId:conv,userId:sender,previousContent:row.previous_content});
 expect(client.query).toHaveBeenCalledTimes(1);
 expect(client.query.mock.calls[0][1]).toEqual([messageId,sender,row.previous_content]);
});

test('strict history does not SELECT previous plaintext, exact scope and cap failure never partial',async()=>{
 const parent={id:messageId,conversation_id:conv,sender_id:sender,deleted_at:null,pseudonymized_at:null};
 const record={...sealed(),edited_at:new Date()};
 const client={query:jest.fn(async(sql,p)=>{
  expect(sql).not.toMatch(/\bh\.previous_content\b/);
  expect(p).toEqual([messageId,conv,sender,history.MAX_HISTORY_ROWS+1]);
  return {rows:[record]};
 })};
 expect(await history.readHistoryStrict(client,parent,conv,env)).toEqual([{previous_content:row.previous_content,edited_at:record.edited_at}]);
 client.query.mockResolvedValueOnce({rows:[{...record,user_id:other}]});
 await expect(history.readHistoryStrict(client,parent,conv,env)).rejects.toThrow();
 client.query.mockResolvedValueOnce({rows:Array(history.MAX_HISTORY_ROWS+1).fill(record)});
 await expect(history.readHistoryStrict(client,parent,conv,env)).rejects.toMatchObject({code:'message_edit_history_limit_unavailable'});
});

test('owner erased/ambiguous classification does not even SELECT old body; exact proven purge no ambiguous delete',async()=>{
 const queries=[];
 const db={query:jest.fn(async()=>({rows:[{id:row.id,message_id:messageId}]}))};
 for(const [classification,subject] of [['erased',{pseudonymized_at:new Date(),account_deleted_at:new Date()}],['ambiguous',{pseudonymized_at:null,account_deleted_at:null}]]){
  const transaction=async(_db,fn)=>fn({query:async(sql,p)=>{
   queries.push(sql);
   if(sql.includes('FROM messages m JOIN users u'))return {rows:[{id:messageId,conversation_id:conv,sender_id:sender,deleted_at:new Date(),erased_marker:true,...subject}]};
   if(sql.includes('DELETE FROM message_edit_history'))return {rows:[{id:row.id}]};
   throw new Error('must not query previous body');
  }});
  const verify=await history.ownerRun({db,transaction,env,mode:'verify'});
  expect(verify[classification==='erased'?'erasedBlocked':'ambiguousErasure']).toBe(1);
  const purge=await history.ownerRun({db,transaction,env,mode:'purge-erased'});
  expect(purge.purged).toBe(classification==='erased'?1:0);
 }
 expect(queries.filter(sql=>sql.includes('previous_content'))).toHaveLength(0);
 expect(queries.filter(sql=>sql.includes('DELETE FROM message_edit_history'))).toHaveLength(1);
});

test('malformed editor identity is rejected before an owner batch reads retained prior body',async()=>{
 const sqls=[];
 const db={query:async()=>({rows:[{id:row.id,message_id:messageId}]})};
 const transaction=async(_db,fn)=>fn({query:async(sql)=>{
  sqls.push(sql);
  if(sql.includes('FROM messages m JOIN users u'))return {rows:[{id:messageId,conversation_id:conv,sender_id:sender,deleted_at:null,erased_marker:false,pseudonymized_at:null,account_deleted_at:null}]};
  if(sql.includes('SELECT id,message_id,user_id FROM message_edit_history'))return {rows:[{id:row.id,message_id:messageId,user_id:other}]};
  throw Error('prior body must not be queried for wrong editor');
 }});
 expect(await history.ownerRun({db,transaction,env})).toMatchObject({failed:1,staged:0});
 expect(sqls.some(sql=>sql.includes('previous_content'))).toBe(false);
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PostgreSQL history stage/edit rollback/live authorization, rotation, exact erasure trigger and owner purge',async()=>{
 const {PGlite}=require(modulePath),db=new PGlite();
 try{
  const file=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  await db.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz); CREATE TABLE jobs(id uuid PRIMARY KEY);');
  for(const name of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql',
    '20261207141000_msg_slice_b_thread_reading.sql','20261207142002_msg_slice_c_messages_metadata.sql'])await db.exec(file(name));
  await db.exec(file('352_main_app_long_term_contract_fields.sql').match(/ALTER TABLE messages[\s\S]*?;/)[0]);
  await db.exec(file('20261227034000_primary_message_content_envelopes.sql'));
  await db.query('INSERT INTO users(id) VALUES($1),($2),($3)',[sender,other,erasedUser]);
  await db.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3),($4,$5,$3)',[conv,sender,other,otherConv,erasedUser]);
  // Historical already-approved erased parent + older retained prior copy,
  // before additive migration exists. Do not read/stage its old body.
  const oldParent=uuid(20),oldHistory=uuid(21);
  await db.query("INSERT INTO messages(id,conversation_id,sender_id,content,message_type,deleted_at) VALUES($1,$2,$3,'[erased]','text',NOW())",[oldParent,otherConv,erasedUser]);
  await db.query("INSERT INTO message_edit_history(id,message_id,user_id,previous_content) VALUES($1,$2,$3,'historical erased original')",[oldHistory,oldParent,erasedUser]);
  await db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[erasedUser]);
  const migration=file('20261227040000_message_edit_history_envelopes.sql');
  await db.exec(migration);await db.exec(migration);
  await db.exec(file('20261207142001_msg_slice_c_scheduled_messages.sql'));
  await db.exec(file('20261227040400_scheduled_message_content_envelopes.sql'));
  await db.exec('CREATE TABLE notifications(id bigserial PRIMARY KEY); CREATE TABLE support_email_outbox(id bigserial PRIMARY KEY,status text);');
  await db.exec(file('555_message_notification_outbox.sql'));
  await db.exec(file('592_outbox_lease_fencing.sql'));
  await db.exec(file('20261227041200_message_notification_outbox_envelopes.sql'));
  const tx=fn=>db.transaction(fn);
  const create=(conversation,user,bodyText)=>tx(client=>primary.insertMessage(client,'claimedTextId',true,[conversation,user,bodyText],{stage:true,env})).then(r=>r.rows[0].id);
  const edit=(id,conversation,user,bodyText,options={})=>tx(client=>primary.editWithHistory(client,{
    messageId:id,conversationId:conversation,userId:user,content:bodyText,previousContent:'stale input',
  },{stage:true,read:true,historyStage:true,env,...options}));
  const id=await create(conv,sender,'original one');
  await edit(id,conv,sender,'edited one');await edit(id,conv,sender,'edited twice');
  const read=id=>tx(async client=>{
    const {rows:[parent]}=await client.query(
      `SELECT m.id,m.conversation_id,m.sender_id,m.deleted_at,u.pseudonymized_at FROM messages m JOIN users u ON u.id=m.sender_id
        WHERE m.id=$1 AND m.deleted_at IS NULL AND u.pseudonymized_at IS NULL FOR SHARE OF m`,[id]);
    return history.readHistoryStrict(client,parent,conv,env);
  });
  expect((await read(id)).map(r=>r.previous_content).sort()).toEqual(['edited one','original one'].sort());
  const hist=(await db.query('SELECT * FROM message_edit_history WHERE message_id=$1',[id])).rows;
  expect(hist).toHaveLength(2);expect(hist.every(r=>r.previous_content_encrypted===undefined)).toBe(true);
  expect((await db.query('SELECT count(*)::int AS n FROM message_edit_history_envelopes')).rows[0].n).toBe(2);
  await expect(edit(id,otherConv,sender,'wrong thread')).rejects.toThrow();
  await expect(edit(id,conv,other,'wrong author')).rejects.toThrow();
  await expect(tx(async client=>{await primary.editWithHistory(client,{messageId:id,conversationId:conv,userId:sender,content:'rolled back'},
    {stage:true,read:true,historyStage:true,env});throw Error('synthetic rollback');})).rejects.toThrow('synthetic rollback');
  expect((await read(id)).map(r=>r.previous_content).sort()).toEqual(['edited one','original one'].sort());
  expect((await db.query('SELECT content FROM messages WHERE id=$1',[id])).rows[0].content).toBe('edited twice');

  // Independent history stage while primary stage/read remain OFF.
  const independent=await create(conv,other,'separate original');
  await edit(independent,conv,other,'separate new',{stage:false,read:false});
  expect((await read(independent))[0].previous_content).toBe('separate original');
  await expect(edit(independent,conv,other,'bad history key',{stage:false,read:false,env:{}})).rejects.toThrow();
  expect((await db.query('SELECT content FROM messages WHERE id=$1',[independent])).rows[0].content).toBe('separate new');
  // An edit arriving before the window but acquiring the parent lock
  // after expiry must not archive a new prior version or modify content.
  await db.query("UPDATE messages SET created_at=NOW()-INTERVAL '16 minutes' WHERE id=$1",[independent]);
  await expect(edit(independent,conv,other,'too late',{stage:false,read:false})).rejects.toMatchObject({code:'edit_window_expired'});
  expect((await db.query('SELECT count(*)::int AS n FROM message_edit_history WHERE message_id=$1',[independent])).rows[0].n).toBe(1);
  expect((await db.query('SELECT content FROM messages WHERE id=$1',[independent])).rows[0].content).toBe('separate new');

  // Ordinary soft delete and literal erased text must never purge.
  const literal=await create(conv,other,'ordinary prior');
  await edit(literal,conv,other,'[erased]');
  await db.query('UPDATE messages SET deleted_at=NOW() WHERE id=$1',[literal]);
  await db.query('UPDATE messages SET content=content WHERE id=$1',[literal]); // old binary/manual same literal
  expect((await db.query('SELECT count(*)::int AS n FROM message_edit_history WHERE message_id=$1',[literal])).rows[0].n).toBe(1);

  const opts={db,transaction:(database,fn)=>database.transaction(fn),env};
  const verified=await history.ownerRun({...opts,mode:'verify'});
  expect(verified).toMatchObject({verified:3,erasedBlocked:1,ambiguousErasure:1});
  expect(await history.ownerRun({...opts,mode:'purge-erased'})).toMatchObject({purged:1,ambiguousErasure:1});
  expect((await db.query('SELECT 1 FROM message_edit_history WHERE id=$1',[oldHistory])).rows).toHaveLength(0);
  expect((await db.query('SELECT 1 FROM message_edit_history WHERE message_id=$1',[literal])).rows).toHaveLength(1);
  expect(await history.ownerRun({...opts,env:rotated,mode:'rotate'})).toMatchObject({rotated:3,ambiguousErasure:1});
  expect(await history.ownerRun({...opts,env:rotated,mode:'verify'})).toMatchObject({verified:3,ambiguousErasure:1});

  // Older invalidating history UPDATE never leaves stale ciphertext.
  await db.query("UPDATE message_edit_history SET previous_content='corrected retained prior' WHERE id=$1",[hist[0].id]);
  expect((await db.query('SELECT 1 FROM message_edit_history_envelopes WHERE history_id=$1',[hist[0].id])).rows).toHaveLength(0);
  expect(await history.ownerRun({...opts,env:rotated,mode:'backfill'})).toMatchObject({staged:1});

  // Actual approved subject proof + canonical erasure clears authors'
  // previous bodies and shadows; other author retained. Old-binary
  // body-only rollback is protected by the DB trigger as well.
  await db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
  await tx(client=>primary.eraseBodiesForUser(client,sender));
  expect((await db.query('SELECT 1 FROM message_edit_history WHERE message_id=$1',[id])).rows).toHaveLength(0);
  expect((await db.query('SELECT 1 FROM message_edit_history WHERE message_id=$1',[independent])).rows).toHaveLength(1);
  await db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[other]);
  await db.query("UPDATE messages SET content='[erased]',deleted_at=COALESCE(deleted_at,NOW()) WHERE id=$1",[literal]);
  expect((await db.query('SELECT 1 FROM message_edit_history WHERE message_id=$1',[literal])).rows).toHaveLength(0);
  expect((await db.query('SELECT count(*)::int AS n FROM message_edit_history_envelopes')).rows[0].n).toBe(1);
  await db.query('DELETE FROM messages WHERE id=$1',[independent]);
  expect((await db.query('SELECT count(*)::int AS n FROM message_edit_history_envelopes')).rows[0].n).toBe(0);

  // Merged contract: external workflow fixes retain the real locked prior
  // even on ordinary legacy edits; independent encryption lanes add the
  // current retained-sender NOWAIT pin only when a stage is enabled.
  const scopeSender=uuid(91),scopeRecipient=uuid(92),scopeConv=uuid(93);
  await db.query('INSERT INTO users(id) VALUES($1),($2)',[scopeSender,scopeRecipient]);
  await db.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3)',[scopeConv,scopeSender,scopeRecipient]);
  for(const [stage,historyStage] of [[false,false],[true,false],[false,true]]){
   const actualId=await create(scopeConv,scopeSender,'locked synthetic original');
   const sqls=[];
   await tx(client=>primary.editWithHistory({query:(sql,params)=>{sqls.push(sql);return client.query(sql,params);}},
    {messageId:actualId,conversationId:scopeConv,userId:scopeSender,content:'locked synthetic replacement',previousContent:'stale caller body'},
    {stage,read:false,historyStage,env}));
   const pin=sqls.findIndex(sql=>sql.includes('SELECT id FROM users')&&sql.includes('FOR SHARE NOWAIT'));
   const rowLock=sqls.findIndex(sql=>sql.includes('FOR UPDATE OF m'));
   const archive=sqls.findIndex(sql=>sql.includes('INSERT INTO message_edit_history'));
   expect(rowLock).toBeGreaterThanOrEqual(0);expect(archive).toBeGreaterThan(rowLock);
   if(stage||historyStage){expect(pin).toBeGreaterThanOrEqual(0);expect(pin).toBeLessThan(rowLock);}
   else expect(pin).toBe(-1);
   const {rows:[prior]}=await db.query('SELECT previous_content FROM message_edit_history WHERE message_id=$1',[actualId]);
   expect(prior.previous_content).toBe('locked synthetic original');
   expect((await db.query('SELECT content FROM messages WHERE id=$1',[actualId])).rows[0].content).toBe('locked synthetic replacement');
  }
 }finally{await db.close();}
},45000);
