'use strict';

// Explicit synthetic-only owner algorithm fixture; real source remains OFF.
jest.mock('../security/messageOwnerMaintenanceGates',()=>Object.freeze({...jest.requireActual('../security/messageOwnerMaintenanceGates'),scheduledMessageOwnerMaintenanceEnabled:()=>true}));
jest.unmock('../utils/transaction');
const fs=require('fs'),path=require('path');
const encryption=require('../security/scheduledMessageContentEncryption');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='8'.repeat(64);
const old=generateExplicitKeyring({newKekHex:kek,version:'scheduledold'});
const fresh=generateExplicitKeyring({newKekHex:kek,version:'schedulednew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...fresh])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sender=uuid(1),other=uuid(2),erased=uuid(3),ambiguous=uuid(4),conv=uuid(5),otherConv=uuid(6),id=uuid(7);
const row={id,conversation_id:conv,sender_id:sender,client_message_id:uuid(8),content:'Synthetic scheduled body العربية &amp; test',status:'pending'};
function sealed(r=row,environment=env){return {...r,content_encrypted:encryption.seal(r,environment),encryption_version:2};}
test('source OFF, context binds immutable row/owner/conversation/client key, mutable status/time, full canonical tag, limits',async()=>{
 expect(encryption.STAGE_SCHEDULED_MESSAGES).toBe(false);
 expect(encryption.READ_SCHEDULED_MESSAGES).toBe(false);
 expect(encryption.SCHEDULED_MESSAGE_CUTOVER_APPROVED).toBe(false);
 await expect(encryption.ownerBatch({})).rejects.toMatchObject({code:'scheduled_message_encryption_stage_disabled'});
 const cipher=sealed();
 expect(cipher.content_encrypted).toMatch(/^v2\.messaging-scheduledold\./);
 expect(encryption.decrypt(cipher,env)).toBe(row.content);
 expect(encryption.decrypt({...cipher,status:'cancelled',scheduled_for:new Date()},env)).toBe(row.content);
 for(const changed of [{id:uuid(9)},{conversation_id:otherConv},{sender_id:other},{client_message_id:uuid(10)},{encryption_version:1}]){
  expect(()=>encryption.decrypt({...cipher,...changed},env)).toThrow();
 }
 const p=cipher.content_encrypted.split('.'),tag=Buffer.from(p[4],'base64url');tag[0]^=1;
 for(const parts of [[...p.slice(0,4),tag.toString('base64url')],[...p.slice(0,4),tag.subarray(0,4).toString('base64url')],[...p.slice(0,3),p[3]+'=',p[4]]]){
  expect(()=>encryption.decrypt({...cipher,content_encrypted:parts.join('.')},env)).toThrow();
 }
 expect(()=>encryption.decrypt(cipher,{...env,OXSTEED_KEK:'9'.repeat(64)})).toThrow();
 expect(encryption.decrypt(sealed({...row,content:''}),env)).toBe('');
 const max='x'.repeat(encryption.MAX_BODY_BYTES);
 expect(encryption.decrypt(sealed({...row,content:max}),env)).toBe(max);
 expect(()=>encryption.seal({...row,content:max+'x'},env)).toThrow();
 const projected={...row,_scheduled_body_encrypted:cipher.content_encrypted,_scheduled_body_version:2};
 expect(encryption.present(projected,conv,sender,true,env)).toEqual(row);
 expect(()=>encryption.present(projected,otherConv,sender,true,env)).toThrow();
 expect(()=>encryption.present(projected,conv,other,true,env)).toThrow();
 expect(encryption.fullProjection('sm',true)).not.toMatch(/\bsm\.content\b/);
 expect(encryption.fullProjection('sm',false)).toBe('sm.*');
});
test('owner proven erased/ambiguous never SELECT prior body; redaction only exact subject proof',async()=>{
 const sqls=[];
 const db={query:async()=>({rows:[{id}]})};
 for(const [mode,proof,result] of [
  ['verify',{pseudonymized_at:new Date(),account_deleted_at:new Date(),erased_marker:false,has_shadow:false,status:'pending'},'erasedBlocked'],
  ['verify',{pseudonymized_at:new Date(),account_deleted_at:new Date(),erased_marker:true,has_shadow:false,status:'cancelled'},'erasedRedacted'],
  ['redact-erased',{pseudonymized_at:new Date(),account_deleted_at:null,erased_marker:false,has_shadow:false,status:'pending'},'ambiguousErasure'],
  ['redact-erased',{pseudonymized_at:new Date(),account_deleted_at:new Date(),erased_marker:false,has_shadow:true,status:'pending'},'redacted'],
 ]){
  const transaction=async(_db,fn)=>fn({query:async(sql)=>{
   sqls.push(sql);
   if(sql.includes('FROM scheduled_messages sm JOIN users u'))return {rows:[{...row,...proof}]};
   if(sql.includes('UPDATE scheduled_messages sm'))return {rows:[{id}]};
   throw Error('erased body must not be read');
  }});
  expect((await encryption.ownerRun({db,transaction,env,mode}))[result]).toBe(1);
 }
 expect(sqls.some(s=>/^SELECT content FROM/.test(s))).toBe(false);
 expect(sqls.filter(s=>s.includes('UPDATE scheduled_messages sm'))).toHaveLength(1);
});

const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual PostgreSQL shadow transaction, edit invalidation, exact erasure trigger/owner redaction, verify/rotation/cascade',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz);CREATE TABLE jobs(id uuid PRIMARY KEY);');
  await pg.exec(file('024_create_messaging_tables.sql'));
  await pg.exec(file('20261207142001_msg_slice_c_scheduled_messages.sql'));
  for(const user of [sender,other,erased,ambiguous])await pg.query('INSERT INTO users(id) VALUES($1)',[user]);
  await pg.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3),($4,$5,$3)',[conv,sender,other,otherConv,erased]);
  const historical=uuid(20),partial=uuid(21);
  await pg.query("INSERT INTO scheduled_messages(id,conversation_id,sender_id,content,scheduled_for) VALUES($1,$2,$3,'historical erased original',NOW()),($4,$2,$5,'ambiguous original',NOW())",[historical,otherConv,erased,partial,ambiguous]);
  await pg.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[erased]);
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[ambiguous]);
  const migration=file('20261227040400_scheduled_message_content_envelopes.sql');
  await pg.exec(migration);await pg.exec(migration);
  const tx=fn=>pg.transaction(fn);
  const pool={connect:async()=>({query:(sql,p)=>pg.query(sql,p),release:()=>{}}),query:(sql,p)=>pg.query(sql,p)};
  const future=new Date(Date.now()+3600000).toISOString();
  const values=[conv,sender,'A &amp; B','[]','{}',future];
  const result=await encryption.insertSchedule(pool,values,{stage:true,env});const scheduled=result.rows[0];
  expect(scheduled.content).toBe(values[2]);
  expect(scheduled.content_encrypted).toBeUndefined();
  const strict=(await pg.query(`SELECT ${encryption.fullProjection('sm',true)} FROM scheduled_messages sm WHERE id=$1`,[scheduled.id])).rows[0];
  expect(encryption.present(strict,conv,sender,true,env).content).toBe(values[2]);
  await expect(encryption.insertSchedule(pool,[...values.slice(0,2),'rollback body',...values.slice(3)],{stage:true,env:{}})).rejects.toThrow();
  expect((await pg.query("SELECT 1 FROM scheduled_messages WHERE content='rollback body'")).rows).toHaveLength(0);
  const edit=[values[2],new Date(Date.now()+7200000).toISOString(),scheduled.id,conv,sender];
  await tx(client=>encryption.updateSchedule(client,edit,{stage:true,env}));
  await expect(tx(client=>encryption.updateSchedule(client,['bad edit',...edit.slice(1)],{stage:true,env:{}}))).rejects.toThrow();
  expect((await pg.query('SELECT content FROM scheduled_messages WHERE id=$1',[scheduled.id])).rows[0].content).toBe(values[2]);
  // Same-value old-binary body assignment invalidates; no stale shadow.
  await pg.query('UPDATE scheduled_messages SET content=content WHERE id=$1',[scheduled.id]);
  expect((await pg.query('SELECT 1 FROM scheduled_message_content_envelopes WHERE scheduled_message_id=$1',[scheduled.id])).rows).toHaveLength(0);
  const opts={db:pg,transaction:(database,fn)=>database.transaction(fn),env};
  expect(await encryption.ownerRun({...opts,mode:'verify'})).toMatchObject({missing:1,erasedBlocked:1,ambiguousErasure:1});
  expect(await encryption.ownerRun({...opts,mode:'backfill'})).toMatchObject({staged:1,erasedBlocked:1,ambiguousErasure:1});
  expect(await encryption.ownerRun({...opts,mode:'redact-erased'})).toMatchObject({redacted:1,ambiguousErasure:1});
  expect((await pg.query('SELECT content,status FROM scheduled_messages WHERE id=$1',[historical])).rows[0]).toEqual({content:'[erased]',status:'cancelled'});
  expect(await encryption.ownerRun({...opts,env:rotated,mode:'rotate'})).toMatchObject({rotated:1,erasedRedacted:1,ambiguousErasure:1});
  expect(await encryption.ownerRun({...opts,env:rotated,mode:'verify'})).toMatchObject({verified:1,erasedRedacted:1,ambiguousErasure:1});
  // An ordinary user's literal marker is a legitimate retained body,
  // not erasure proof. Terminal status remains on true subject erasure.
  const literal=(await encryption.insertSchedule(pool,[conv,sender,'[erased]','[]','{"kind":"location"}',future],{stage:true,env:rotated})).rows[0];
  const sent=(await encryption.insertSchedule(pool,[conv,sender,'sent original','[]','{}',future],{stage:true,env:rotated})).rows[0];
  await pg.query("UPDATE scheduled_messages SET status='sent' WHERE id=$1",[sent.id]);
  await pg.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[sender]);
  expect((await pg.query('SELECT content,status FROM scheduled_messages WHERE id=$1',[literal.id])).rows[0]).toEqual({content:'[erased]',status:'pending'});
  expect((await pg.query('SELECT 1 FROM scheduled_message_content_envelopes WHERE scheduled_message_id=$1',[literal.id])).rows).toHaveLength(1);
  // Actual approved pseudonymization sets both proof fields: rollback
  // trigger redacts every authored schedule and cancels only pending.
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[sender]);
  await tx(client=>encryption.eraseSchedulesForUser(client,sender));
  expect((await pg.query('SELECT content,status,metadata,scheduled_for FROM scheduled_messages WHERE id=$1',[literal.id])).rows[0])
    .toMatchObject({content:'[erased]',status:'cancelled',metadata:{kind:'location'},scheduled_for:literal.scheduled_for});
  expect((await pg.query('SELECT content,status FROM scheduled_messages WHERE id=$1',[sent.id])).rows[0]).toEqual({content:'[erased]',status:'sent'});
  expect((await pg.query('SELECT count(*)::int AS n FROM scheduled_message_content_envelopes')).rows[0].n).toBe(0);
  expect(await encryption.ownerRun({...opts,env:rotated,mode:'verify'})).toMatchObject({erasedRedacted:4,ambiguousErasure:1});
  // Hard delete cascade.
  const live=(await encryption.insertSchedule(pool,[conv,other,'live other','[]','{}',future],{stage:true,env:rotated})).rows[0];
  await pg.query('DELETE FROM scheduled_messages WHERE id=$1',[live.id]);
  expect((await pg.query('SELECT 1 FROM scheduled_message_content_envelopes WHERE scheduled_message_id=$1',[live.id])).rows).toHaveLength(0);
 }finally{await pg.close();}
},45000);
