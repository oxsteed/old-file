'use strict';
const fs=require('node:fs'),path=require('node:path');
const outbox=require('../security/messageNotificationOutboxEncryption');
const digest=require('../security/emailDigestSnapshotEncryption');
const linked=require('../security/newMessageNotificationEncryption');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'27'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'jointfixture'}));
test('joint message delivery stages remain frozen off',()=>{
 expect(outbox.STAGE_MESSAGE_NOTIFICATION_OUTBOX).toBe(false);expect(outbox.READ_MESSAGE_NOTIFICATION_OUTBOX).toBe(false);
 expect(digest.STAGE_EMAIL_DIGEST_SNAPSHOTS).toBe(false);expect(digest.READ_EMAIL_DIGEST_SNAPSHOTS).toBe(false);
 expect(linked.STAGE_NEW_MESSAGE_NOTIFICATIONS).toBe(false);expect(linked.READ_NEW_MESSAGE_NOTIFICATIONS).toBe(false);
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('joint actual recipient and sender erasure on outbox, standalone digest and linked notification families is exact, preserves unrelated snapshots and metadata',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),A=uuid(1),B=uuid(2),C=uuid(3),conv=uuid(10);
 const migration=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
 try{
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,pseudonymized_at timestamptz);
    CREATE TABLE conversations(id uuid PRIMARY KEY);CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid);
    CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid,type text,title text,body text,data jsonb);
    CREATE TABLE support_email_outbox(id bigserial PRIMARY KEY,status text);`);
  for(const user of [A,B,C])await pg.query('INSERT INTO users VALUES($1,NULL,NULL)',[user]);
  await pg.query('INSERT INTO conversations VALUES($1)',[conv]);
  await pg.exec(migration('555_message_notification_outbox.sql'));await pg.exec(migration('592_outbox_lease_fencing.sql'));
  const original=migration('135_email_frequency_preferences.sql');await pg.exec(original.slice(original.indexOf('CREATE TABLE IF NOT EXISTS email_digest_queue')));
  await pg.exec(migration('899_email_digest_payloads.sql'));await pg.exec(migration('20261114100000_email_digest_queue_dead_letter.sql'));
  for(const _ of [1,2]){
   await pg.exec(migration('20261227041200_message_notification_outbox_envelopes.sql'));
   await pg.exec(migration('20261227041600_email_digest_snapshot_envelopes.sql'));
   await pg.exec(migration('20261227042600_new_message_notification_envelopes.sql'));
  }
  const pairs=[[A,B],[B,C],[C,A],[C,C]];
  const ids=[],linkedQueueIds=[];
  for(let i=0;i<pairs.length;i++){
    const msg=uuid(i+20),[sender,recipient]=pairs[i];
    await pg.query('INSERT INTO messages VALUES($1,$2,$3)',[msg,conv,sender]);
    const payload={body:'Synthetic outbox '+i,senderName:'Synthetic sender '+i,digestDelayed:true};
    const {rows:[row]}=await pg.query("INSERT INTO message_notification_outbox(message_id,conversation_id,recipient_id,payload,status,lease_token,locked_at,attempts) VALUES($1,$2,$3,$4,'sending','fixture-lease',NOW(),2) RETURNING *",[msg,conv,recipient,JSON.stringify(payload)]);
    ids.push(row.id);
    await pg.query('INSERT INTO message_notification_outbox_envelopes(outbox_id,payload_encrypted,encryption_version) VALUES($1,$2,2)',[row.id,JSON.stringify(outbox.seal(row,env))]);
    const {rows:[note]}=await pg.query("INSERT INTO notifications(user_id,type,title,body,data,delivery_key) VALUES($1,'new_message','Synthetic notification title',$2,$3,$4) RETURNING *",[recipient,'Synthetic notification '+i,JSON.stringify({messageId:msg,conversationId:conv}),'message:'+msg+':'+recipient]);
    const sealed=linked.seal(note,env);
    await pg.query('INSERT INTO new_message_notification_envelopes(notification_id,title_encrypted,body_encrypted,encryption_version) VALUES($1,$2,$3,2)',[note.id,sealed.title_encrypted,sealed.body_encrypted]);
    const {rows:[q]}=await pg.query("INSERT INTO email_digest_queue(user_id,notification_id,digest_type) VALUES($1,$2,'daily') RETURNING id",[recipient,note.id]);linkedQueueIds.push(q.id);
  }
  const dIds=[];
  for(const user of [A,B,C]){
    const {rows:[row]}=await pg.query("INSERT INTO email_digest_queue(user_id,digest_type,notification_type,title,body,delivery_key,attempt_count) VALUES($1,'daily','profile_update','Synthetic title','Synthetic body',$2,1) RETURNING *",[user,'fixture:'+user]);
    dIds.push(row.id);
    const sealed=digest.seal(row,env);
    await pg.query('INSERT INTO email_digest_snapshot_envelopes(queue_id,title_encrypted,body_encrypted,encryption_version) VALUES($1,$2,$3,2)',[row.id,sealed.title_encrypted,sealed.body_encrypted]);
  }
  const loadO=async id=>(await pg.query('SELECT o.*,e.payload_encrypted,e.encryption_version FROM message_notification_outbox o LEFT JOIN message_notification_outbox_envelopes e ON e.outbox_id=o.id WHERE o.id=$1',[id])).rows[0];
  const loadD=async id=>(await pg.query('SELECT q.*,e.title_encrypted,e.body_encrypted,e.encryption_version FROM email_digest_queue q LEFT JOIN email_digest_snapshot_envelopes e ON e.queue_id=q.id WHERE q.id=$1',[id])).rows[0];
  const loadLinked=async (i,user)=>{
    const {rows:[row]}=await pg.query(`SELECT edq.id,edq.notification_id,n.type,edq.user_id,edq.notification_type,edq.delivery_key,NULL::text AS title,NULL::text AS body,
      NULL::text AS _digest_title_encrypted,NULL::text AS _digest_body_encrypted,NULL::int AS _digest_version,${linked.metadataProjection('n')}
      FROM email_digest_queue edq JOIN notifications n ON n.id=edq.notification_id AND n.user_id=edq.user_id WHERE edq.id=$1`,[linkedQueueIds[i]]);
    const visible=digest.present(row,user,true,env);
    return linked.presentLinkedDigest(visible,row,user,true,env);
  };
  expect((await loadLinked(0,B)).body).toBe('Synthetic notification 0');
  await expect(loadLinked(0,C)).rejects.toThrow();
  const initial=await loadO(ids[0]);expect(outbox.decrypt(initial,env).body).toBe('Synthetic outbox 0');
  expect(digest.decrypt(await loadD(dIds[0]),env)).toEqual({title:'Synthetic title',body:'Synthetic body'});
  // Mere soft delete isn't approved erasure; neither family may scrub.
  await pg.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[A]);expect(await loadO(ids[0])).toEqual(initial);
  expect(digest.decrypt(await loadD(dIds[0]),env).body).toBe('Synthetic body');
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[A]);
  for(const i of [0,2]){
    const erased=await loadO(ids[i]);expect(erased).toMatchObject({status:'sent',lease_token:null,locked_at:null,attempts:2,payload:{digestDelayed:true},payload_encrypted:null});
    expect(erased.payload).not.toHaveProperty('body');expect(erased.payload).not.toHaveProperty('senderName');
    expect((await loadLinked(i,pairs[i][1])).body).toBe('[erased]');
  }
  for(const i of [1,3]){expect(outbox.decrypt(await loadO(ids[i]),env).body).toBe('Synthetic outbox '+i);expect((await loadLinked(i,pairs[i][1])).body).toBe('Synthetic notification '+i);}
  const d0=await loadD(dIds[0]);expect(d0).toMatchObject({title:'[erased]',body:null,attempt_count:1,sent_at:null,title_encrypted:null,body_encrypted:null});
  for(const i of [1,2])expect(digest.decrypt(await loadD(dIds[i]),env).body).toBe('Synthetic body');
  // Recipient/now sender B erasure affects B's separate standalone rows, not C's.
  await pg.query('UPDATE users SET deleted_at=NOW(),pseudonymized_at=NOW() WHERE id=$1',[B]);
  expect(await loadO(ids[1])).toMatchObject({status:'sent',lease_token:null,payload_encrypted:null});
  expect((await loadLinked(1,C)).body).toBe('[erased]');
  expect(await loadD(dIds[1])).toMatchObject({title:'[erased]',body:null,title_encrypted:null});
  expect(outbox.decrypt(await loadO(ids[3]),env).body).toBe('Synthetic outbox 3');
  expect((await loadLinked(3,C)).body).toBe('Synthetic notification 3');
  expect(digest.decrypt(await loadD(dIds[2]),env).body).toBe('Synthetic body');
 }finally{await pg.close();}
},30000);
