'use strict';

jest.unmock('../utils/transaction');
const fs=require('node:fs'),path=require('node:path');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const m=require('../security/guestProfileMessageEncryption');
const session='00000000-0000-4000-8000-000000000111';
const other='00000000-0000-4000-8000-000000000222';
const token=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const kek='1'.repeat(64);
const entries=generateExplicitKeyring({newKekHex:kek,version:'guestfixture'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(entries)};
const row={id:'5',session_id:session,sender_type:'guest',sender_name:'Fixture',client_message_id:token(3),message:'Fixture عربية 🧪'};

test('hard-OFF gates, explicit keyring, binary Unicode, exact row/session/role/client AAD and canonical full tag',async()=>{
  expect(m.STAGE_GUEST_PROFILE_MESSAGES).toBe(false);
  expect(m.READ_GUEST_PROFILE_MESSAGES).toBe(false);
  await expect(m.ownerBatch({})).rejects.toMatchObject({code:'guest_message_encryption_stage_disabled'});
  const encrypted={...row,message_encrypted:m.seal(row,env),message_encryption_version:2};
  expect(encrypted.message_encrypted).toMatch(/^v2\.messaging-/);
  expect(m.decrypt(encrypted,env)).toBe(row.message);
  for(const changed of [{id:'6'},{session_id:other},{sender_type:'helper'},{client_message_id:null},{message_encryption_version:null}])
    expect(()=>m.decrypt({...encrypted,...changed},env)).toThrow();
  // Display-name policy and mutable metadata are not re-created or bound.
  expect(m.decrypt({...encrypted,sender_name:'Updated display'},env)).toBe(row.message);
  expect(()=>m.decrypt(encrypted,{OXSTEED_KEK:kek})).toThrow();
  expect(()=>m.seal(row,{...env,ENCRYPTION_KEY:kek})).toThrow();
  const wrong={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'guestfixture'}))};
  expect(()=>m.decrypt(encrypted,wrong)).toThrow();
  const parts=encrypted.message_encrypted.split('.');
  const tag=Buffer.from(parts[4],'base64url');
  tag[0]^=1;
  for(const bad of [tag.toString('base64url'), tag.subarray(0,4).toString('base64url')])
    expect(()=>m.decrypt({...encrypted,message_encrypted:[...parts.slice(0,4),bad].join('.')},env)).toThrow();
  expect(()=>m.decrypt({...encrypted,message_encrypted:[...parts.slice(0,3),parts[3]+'=',parts[4]].join('.')},env)).toThrow();
  const empty={...row,message:''};expect(m.decrypt({...empty,message_encrypted:m.seal(empty,env),message_encryption_version:2},env)).toBe('');
  expect(()=>m.seal({...row,message:'x'.repeat(m.MAX_BODY_BYTES+1)},env)).toThrow();
  expect(m.present(encrypted,['id','sender_type','message AS content'],session,true,env)).toEqual({id:'5',sender_type:'guest',content:row.message});
  expect(()=>m.present(encrypted,['message'],other,true,env)).toThrow();
  expect(m.projection(['id','message','created_at'],true).split(', ')).not.toContain('message');
});

test('source inventory consolidates all sixteen direct writers into one module',()=>{
  const root=path.resolve(__dirname,'..');
  let calls=0;
  const writers=[];
  for(const dir of ['controllers','services','jobs','models','routes','security']){
    for(const name of fs.readdirSync(path.join(root,dir))){
      if(!name.endsWith('.js'))continue;
      const file=path.join(dir,name),source=fs.readFileSync(path.join(root,file),'utf8');
      calls+=(source.match(/guestMessageEncryption\.insertGuestMessage\(/g)||[]).length;
      if(/\bINSERT\s+INTO\s+guest_profile_chat_messages\b/i.test(source))writers.push(file);
    }
  }
  expect(calls).toBe(16);
  expect(writers).toEqual(['security/guestProfileMessageEncryption.js']);
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PostgreSQL nine writer contracts, conflict scope, exact staged bodies, owner backfill/verify/rotate and retention cascade',async()=>{
  const {PGlite}=require(modulePath);const db=new PGlite();
  const tx=(database,action)=>database.transaction(action);
  const run=fn=>db.transaction(fn);
  const options={stage:true,read:true,transactional:true,env};
  try{
    await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE guest_profile_chat_inbound(id uuid PRIMARY KEY);
      INSERT INTO guest_profile_chat_inbound VALUES ('${session}'),('${other}');`);
    await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/100_guest_chat_messages.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/544_profile_chat_idempotency.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261225000000_guest_profile_chat_attachments.sql'),'utf8'));
    const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261227030600_guest_profile_message_encryption.sql'),'utf8');
    await db.exec(migration);await db.exec(migration); // repeatable additive guard
    const cases=[
      ['artifact',[session,'helper','A','artifact',token(1)],['id','session_id','sender_type','sender_name','message','created_at']],
      ['guestKeyed',[session,'Guest','live guest',token(2)],['id']],
      ['initial',[session,'guest','Guest','initial',token(3)],['id']],
      ['keyed',[session,'helper','Helper','reply',token(4)],['id']],
      ['queue',[session,'guest','Guest','queued'],['id']],
      ['intakeHelper',[session,'Helper','intake'],['id','created_at']],
      ['intakeGuest',[session,'Guest','answer'],['id','created_at']],
      ['helperAttachments',[session,'Helper','',JSON.stringify([{type:'image',storageKey:'synthetic'}]),token(5)],['id','session_id','sender_type','sender_name','message','attachments','created_at']],
      ['systemFallback',[session,'system notice'],['id','created_at']],
    ];
    for(const [spec,values,fields] of cases){
      const result=await run(c=>m.insertGuestMessage(c,spec,values,options));
      expect(result.rows).toHaveLength(1);
      expect(Object.keys(result.rows[0])).toEqual(fields);
      const persisted=(await db.query('SELECT * FROM guest_profile_chat_messages WHERE id=$1',[result.rows[0].id])).rows[0];
      expect(m.decrypt(persisted,env)).toBe(persisted.message);
      expect(persisted.message_encrypted).toMatch(/^v2\.messaging-/);
      if(spec==='helperAttachments')expect(persisted.attachments).toEqual([{type:'image',storageKey:'synthetic'}]);
    }
    for(const [spec,values] of cases.filter(([s])=>['artifact','guestKeyed','keyed','helperAttachments'].includes(s))){
      expect((await run(c=>m.insertGuestMessage(c,spec,values,options))).rows).toHaveLength(0);
    }
    expect((await db.query('SELECT count(*)::int n FROM guest_profile_chat_messages')).rows[0].n).toBe(9);
    // Same key in a different session remains independent, not globally merged.
    await run(c=>m.insertGuestMessage(c,'guestKeyed',[other,'Other','other session',token(2)],options));
    const legacy=(await m.insertGuestMessage(db,'queue',[session,'guest','Guest','Legacy exact'],{stage:false,read:false})).rows[0];
    expect((await m.runBatch({db,transaction:tx,env})).staged).toBe(1);
    expect((await m.runBatch({db,transaction:tx,env,mode:'verify'})).verified).toBe(11);
    const projected=(await db.query(`SELECT ${m.projection(['id','message','created_at'],true)} FROM guest_profile_chat_messages WHERE id=$1`,[legacy.id])).rows[0];
    expect(projected.message).toBeUndefined();
    expect(m.present(projected,['id','message','created_at'],session,true,env).message).toBe('Legacy exact');
    const rotatedEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([
      ...entries.map(entry=>({...entry,status:'retired'})),...generateExplicitKeyring({newKekHex:kek,version:'guestfixture2'})
    ])};
    expect((await m.runBatch({db,transaction:tx,env:rotatedEnv,mode:'verify'})).activeKeyMismatch).toBe(11);
    expect((await m.runBatch({db,transaction:tx,env:rotatedEnv,mode:'rotate'})).rotated).toBe(11);
    expect((await m.runBatch({db,transaction:tx,env:rotatedEnv,mode:'verify'})).verified).toBe(11);
    await db.query("UPDATE guest_profile_chat_messages SET message_encrypted='corrupt' WHERE id=$1",[legacy.id]);
    const bad=(await db.query('SELECT * FROM guest_profile_chat_messages WHERE id=$1',[legacy.id])).rows[0];
    expect(()=>m.decrypt(bad,rotatedEnv)).toThrow();
    expect((await m.runBatch({db,transaction:tx,env:rotatedEnv,mode:'rotate'})).failed).toBe(1);
    // Standalone pool writer opens its own tx only for the staged message.
    const pool={query:(...args)=>db.query(...args),connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
    const before=(await db.query('SELECT count(*)::int n FROM guest_profile_chat_messages')).rows[0].n;
    await expect(m.insertGuestMessage(pool,'queue',[session,'guest','Guest','rejected'],{stage:true,read:false,env:{OXSTEED_KEK:kek}})).rejects.toThrow();
    expect((await db.query('SELECT count(*)::int n FROM guest_profile_chat_messages')).rows[0].n).toBe(before);
    const standalone=await m.insertGuestMessage(pool,'intakeGuest',[session,'Guest','standalone'],{stage:true,read:false,env:rotatedEnv});
    expect(standalone.rows).toHaveLength(1);
    // Existing parent retention deletes ciphertext and plaintext atomically
    // through the unchanged foreign-key cascade.
    await db.query('DELETE FROM guest_profile_chat_inbound WHERE id=$1',[other]);
    expect((await db.query('SELECT count(*)::int n FROM guest_profile_chat_messages WHERE session_id=$1',[other])).rows[0].n).toBe(0);
    await expect(db.query('UPDATE guest_profile_chat_messages SET message_encrypted=NULL WHERE id=$1',[standalone.rows[0].id])).rejects.toThrow();
  }finally{await db.close();}
},30000);
