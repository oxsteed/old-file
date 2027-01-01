'use strict';
// Small isolated PostgreSQL-engine test of the actual assignment scope query,
// encryption trigger and read/send boundary. No full migrated DB required.
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const url=process.env.DELIVERY_ASSIGNMENT_INBOX_TEST_DATABASE_URL;
if(url){
 const parsed=new URL(url);
 if(process.env.NODE_ENV!=='test'||!['127.0.0.1','localhost'].includes(parsed.hostname)||parsed.pathname!=='/delivery_assignment_inbox_test'||parsed.search||parsed.hash||!['postgres:','postgresql:'].includes(parsed.protocol))throw Error('Refusing non-disposable assignment inbox database');
}
test('native exact live assignment metadata, encrypted history, revocation and terminal fail-closed',{skip:!url},async()=>{
 const {Client}=require('pg'),chat=require('../services/deliveryAssignmentChatService'),ring=require('../utils/encryptionKeyring');
 const db=new Client({connectionString:url});await db.connect();
 const schema='assignment_inbox_'+crypto.randomBytes(8).toString('hex');
 const customer=crypto.randomUUID(),driver=crypto.randomUUID(),replacement=crypto.randomUUID(),stranger=crypto.randomUUID();
 const kek=crypto.randomBytes(32).toString('hex'),env={...process.env,DELIVERY_ASSIGNMENT_CHAT_ENABLED:'true',DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED:'true',
   OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'inboxnative'}))};
 try{
  await db.query('CREATE SCHEMA '+schema);await db.query('SET search_path TO '+schema);
  await db.query(`CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz);
    CREATE TABLE delivery_jobs(id bigint PRIMARY KEY,reference varchar(40) NOT NULL,customer_user_id uuid REFERENCES users,helper_user_id uuid REFERENCES users,internal_driver_user_id uuid REFERENCES users,status text NOT NULL);
    CREATE TABLE delivery_assignment_reservations(id bigint PRIMARY KEY,delivery_job_id bigint REFERENCES delivery_jobs,driver_user_id uuid REFERENCES users,status text NOT NULL);
    CREATE UNIQUE INDEX one_active ON delivery_assignment_reservations(delivery_job_id) WHERE status='active';
    CREATE TABLE user_blocks(blocker_id uuid REFERENCES users,blocked_id uuid REFERENCES users,PRIMARY KEY(blocker_id,blocked_id));`);
  await db.query(fs.readFileSync(path.join(__dirname,'../migrations/20270101113059_delivery_assignment_messages.sql'),'utf8'));
  await db.query('INSERT INTO users(id) SELECT unnest($1::uuid[])',[[customer,driver,replacement,stranger]]);
  await db.query("INSERT INTO delivery_jobs VALUES(1,'DLV-FIXTURE',$1,$2,NULL,'assigned'),(2,'DLV-OTHER',$3,NULL,$4,'assigned')",[customer,driver,stranger,replacement]);
  await db.query("INSERT INTO delivery_assignment_reservations VALUES(11,1,$1,'active'),(12,2,$2,'active')",[driver,replacement]);
  const list=(actorId,side='all',settings=env)=>chat.listInbox(db,{actorId,side,env:settings});
  const read=(actorId,expectedReservationId)=>chat.read(db,{jobId:'1',actorId,expectedReservationId,env});
  const own={jobId:'1',reservationId:'11',reference:'DLV-FIXTURE',status:'assigned'};
  assert.deepEqual((await list(customer)).assignments,[{...own,role:'customer'}]);
  assert.deepEqual((await list(driver,'driver')).assignments,[{...own,role:'driver'}]);
  assert.deepEqual((await list(customer,'driver')).assignments,[]);
  assert.deepEqual((await list(stranger)).assignments.map(r=>r.jobId),['2']);
  const sent=await chat.send(db,{jobId:'1',actorId:customer,expectedReservationId:'11',clientMessageId:crypto.randomUUID(),content:'Synthetic private body',env});
  assert.equal(sent.message.content,'Synthetic private body');
  assert.equal((await read(driver,'11')).messages[0].content,'Synthetic private body');
  assert.deepEqual((await list(customer)).assignments,[{...own,role:'customer'}]);
  await db.query('INSERT INTO user_blocks VALUES($1,$2)',[driver,customer]);
  assert.deepEqual((await list(customer)).assignments,[]);assert.deepEqual((await list(driver)).assignments,[]);
  await db.query('DELETE FROM user_blocks');
  await db.query("UPDATE delivery_assignment_reservations SET status='released' WHERE id=11");
  await db.query('UPDATE delivery_jobs SET helper_user_id=$1 WHERE id=1',[replacement]);
  await db.query("INSERT INTO delivery_assignment_reservations VALUES(13,1,$1,'active')",[replacement]);
  assert.deepEqual((await list(driver)).assignments,[]);
  assert.deepEqual((await list(customer)).assignments,[{...own,reservationId:'13',role:'customer'}]);
  assert.equal((await list(replacement)).assignments.find(r=>r.jobId==='1').reservationId,'13');
  await assert.rejects(()=>read(customer,'11'),{code:'delivery_chat_assignment_changed'});
  assert.deepEqual((await read(replacement,'13')).messages,[]);
  await db.query("UPDATE delivery_jobs SET status='delivered' WHERE id=1");
  assert.deepEqual((await list(customer)).assignments,[]);
  assert.deepEqual((await list(replacement)).assignments.map(r=>r.jobId),['2']);
  await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[stranger]);
  assert.deepEqual((await list(replacement)).assignments,[]);
  assert.deepEqual(await list(replacement,'all',{...env,DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED:'false'}),{enabled:false,assignments:[],hasMore:false});
 }finally{
  await db.query('SET search_path TO public');
  await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
  await db.end();ring.resetKeyringCacheForTests();
 }
});
