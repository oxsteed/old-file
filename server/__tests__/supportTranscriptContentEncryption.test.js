'use strict';
let mockStage=false,mockStrict=false,mockTransaction;
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../security/supportTranscriptContentEncryption',()=>{
 const actual=jest.requireActual('../security/supportTranscriptContentEncryption');
 return {...actual,insertTranscript:(db,values)=>actual.insertTranscript(db,values,{stage:mockStage,transaction:mockTransaction,env:mockEnv}),
  readTranscript:(db,verified)=>actual.readTranscript(db,verified,{strict:mockStrict,env:mockEnv})};
});
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const db=require('../db'),ctrl=require('../controllers/msgTrustController'),enc=jest.requireActual('../security/supportTranscriptContentEncryption');
const ring=require('../utils/encryptionKeyring');
const kek='8'.repeat(64);
const old=ring.generateExplicitKeyring({newKekHex:kek,version:'transcriptold'});
const current=ring.generateExplicitKeyring({newKekHex:kek,version:'transcriptnew'});
const mockEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={...mockEnv,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...current])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const customer=uuid(1),helper=uuid(2),foreign=uuid(3),erased=uuid(4),conv=uuid(10),empty=uuid(11),otherConv=uuid(12);
const row={id:uuid(20),conversation_id:conv,created_by:customer,message_count:1,expiry_epoch:'1780000000.123456',redacted_text:'Already redacted العربية'};
test('literal OFF; exact authenticated row, creator, conversation, count, expiry; empty and size bounds',async()=>{
 expect(enc.STAGE_SUPPORT_TRANSCRIPTS).toBe(false);
 expect(enc.READ_SUPPORT_TRANSCRIPTS).toBe(false);
 expect(enc.SUPPORT_TRANSCRIPT_CUTOVER_APPROVED).toBe(false);
 await expect(enc.ownerBatch({})).rejects.toMatchObject({code:'support_transcript_encryption_stage_disabled'});
 const cipher={...row,redacted_text_encrypted:enc.seal(row,mockEnv),encryption_version:2};
 expect(enc.decrypt(cipher,mockEnv)).toBe(row.redacted_text);
 for(const changed of [{id:uuid(21)},{created_by:helper},{conversation_id:empty},{message_count:2},{expiry_epoch:'1780000000.123457'},{encryption_version:1},{redacted_text_encrypted:null}]){
  expect(()=>enc.decrypt({...cipher,...changed},mockEnv)).toThrow();
 }
 const zero={...row,redacted_text:'',message_count:0};expect(enc.decrypt({...zero,redacted_text_encrypted:enc.seal(zero,mockEnv),encryption_version:2},mockEnv)).toBe('');
 const max={...row,redacted_text:'x'.repeat(enc.MAX_BODY_BYTES)};
 expect(enc.decrypt({...max,redacted_text_encrypted:enc.seal(max,mockEnv),encryption_version:2},mockEnv)).toBe(max.redacted_text);
 expect(()=>enc.seal({...max,redacted_text:max.redacted_text+'x'},mockEnv)).toThrow();
 expect(()=>enc.decrypt(cipher,{...mockEnv,OXSTEED_KEK:'9'.repeat(64)})).toThrow();
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual PostgreSQL snapshot, participant creation, public bearer expiry/tamper, rollback, strict corrupt fail closed, rotation and cascades',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 const previous=process.env.SIGNED_URL_SECRET;process.env.SIGNED_URL_SECRET='synthetic-transcript-test-secret';
 try{
  await pg.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,pseudonymized_at timestamptz);
   CREATE TABLE jobs(id uuid PRIMARY KEY);
   CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,business_name text,is_active bool DEFAULT true,is_primary bool DEFAULT false);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
   CREATE TABLE booking_requests(conversation_id uuid,site_contact_user_id uuid);
  `);
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  for(const n of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql','20261207141000_msg_slice_b_thread_reading.sql','20261207142002_msg_slice_c_messages_metadata.sql'])await pg.exec(file(n));
  await pg.exec('ALTER TABLE conversations ADD COLUMN business_id bigint;');
  const base=file('20261207145000_msg_trust_safety.sql');await pg.exec(base.slice(base.indexOf('CREATE TABLE IF NOT EXISTS msg_support_transcripts')));
  const migration=file('20261227044200_support_transcript_content_envelopes.sql');await pg.exec(migration);await pg.exec(migration);
  for(const u of [customer,helper,foreign,erased])await pg.query("INSERT INTO users(id,first_name,last_name) VALUES($1,'Fixture','User')",[u]);
  for(const [id,c,h] of [[conv,customer,helper],[empty,customer,helper],[otherConv,erased,foreign]])await pg.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3)',[id,c,h]);
  await pg.query('INSERT INTO booking_requests VALUES($1,$2)',[conv,foreign]);
  await pg.query("INSERT INTO messages(conversation_id,sender_id,content,created_at) VALUES($1,$2,'Reach fixture@example.invalid','2026-01-01'),($1,$3,'keep Arabic العربية','2026-01-02')",[conv,customer,helper]);
  await pg.query("INSERT INTO messages(conversation_id,sender_id,content,deleted_at) VALUES($1,$2,'deleted fixture',NOW())",[conv,helper]);
  let queries=[];db.query.mockImplementation((sql,p)=>{queries.push(sql);return pg.query(sql,p);});
  mockTransaction=(_,fn)=>pg.transaction(fn);
  const app=express();app.post('/create/:conversationId',(req,res,next)=>{req.user={id:req.headers['x-user']};next();},ctrl.createSupportTranscript);
  app.get('/resolve/:token',ctrl.resolveSupportTranscript);
  const create=(id,user=customer)=>request(app).post('/create/'+id).set('x-user',user);
  const resolve=token=>request(app).get('/resolve/'+token);
  mockStage=true;mockStrict=true;
  expect((await create(conv,foreign)).status).toBe(403);
  const made=await create(conv);expect(made.status).toBe(201);expect(made.body.messageCount).toBe(2);
  const token=made.body.url.split('/').pop(),id=token.split('.')[0];
  const response=await resolve(token);expect(response.status).toBe(200);
  expect(response.body.redactedText).toContain('[email removed]');
  expect(response.body.redactedText).toContain('العربية');
  expect(response.body.redactedText).not.toContain('deleted fixture');
  expect(response.body).not.toHaveProperty('redacted_text_encrypted');
  expect((await pg.query('SELECT redacted_text FROM msg_support_transcripts WHERE id=$1',[id])).rows[0].redacted_text).toBe(response.body.redactedText);
  expect(queries.filter(s=>s.includes('FROM msg_support_transcripts WHERE id=$1')).every(s=>!s.includes('redacted_text,')&&!s.includes('redacted_text FROM'))).toBe(true);
  const before=queries.length;expect((await resolve(token.slice(0,-1)+(token.endsWith('0')?'1':'0'))).status).toBe(401);
  expect((await resolve(ctrl.signTranscriptToken(id,Math.floor(Date.now()/1000)-1))).status).toBe(401);expect(queries).toHaveLength(before);
  const zero=await create(empty);expect(zero.status).toBe(201);expect((await resolve(zero.body.url.split('/').pop())).body.redactedText).toBe('');
  const legacy=await create(otherConv,erased);expect(legacy.status).toBe(201);
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[erased]);
  const owner={db:pg,transaction:(database,fn)=>database.transaction(fn),env:mockEnv};
  expect(await enc.ownerRun({...owner,mode:'verify'})).toMatchObject({verified:2,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({activeKeyMismatch:2,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'rotate',env:rotated})).toMatchObject({rotated:2,erasedBlocked:1});
  // The owner tool has no erasure/delete mode; historical mixed subjects stay unresolved.
  await expect(enc.ownerRun({...owner,mode:'erase'})).rejects.toThrow();
  await pg.exec("CREATE FUNCTION reject_transcript_shadow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic'; END $$; CREATE TRIGGER reject_transcript_shadow BEFORE INSERT ON support_transcript_content_envelopes FOR EACH ROW EXECUTE FUNCTION reject_transcript_shadow();");
  expect((await create(conv)).status).toBe(500);
  expect((await pg.query('SELECT COUNT(*)::int AS n FROM msg_support_transcripts')).rows[0].n).toBe(3);
  await pg.exec('DROP TRIGGER reject_transcript_shadow ON support_transcript_content_envelopes;');
  // Expiry invalidates shadow; even corrupted/absent row never decrypts after DB deadline.
  await pg.query("UPDATE msg_support_transcripts SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[id]);
  expect((await resolve(token)).status).toBe(401);
  expect((await pg.query('SELECT 1 FROM msg_support_transcripts WHERE id=$1',[id])).rows).toHaveLength(1);
  const fresh=await create(conv),freshToken=fresh.body.url.split('/').pop(),freshId=freshToken.split('.')[0];
  await pg.query("UPDATE support_transcript_content_envelopes SET redacted_text_encrypted='malformed' WHERE transcript_id=$1",[freshId]);
  expect((await resolve(freshToken)).status).toBe(500);
  mockStrict=false;expect((await resolve(freshToken)).status).toBe(200);
  mockStrict=true;
  await pg.query('UPDATE msg_support_transcripts SET redacted_text=redacted_text WHERE id=$1',[freshId]);
  const backfill=await enc.ownerRun({...owner,mode:'backfill'});expect(backfill.staged).toBe(2);
  expect((await resolve(freshToken)).status).toBe(200);
  await pg.query('DELETE FROM conversations WHERE id=$1',[conv]);
  expect((await resolve(freshToken)).status).toBe(401);
  expect((await pg.query('SELECT 1 FROM support_transcript_content_envelopes WHERE transcript_id=$1',[freshId])).rows).toHaveLength(0);
  await pg.query('DELETE FROM users WHERE id=$1',[erased]);
  expect((await pg.query('SELECT 1 FROM support_transcript_content_envelopes')).rows).toHaveLength(1);
  // Existing oversized historical rows block owner proof, never truncate.
  const {rows:[oversized]}=await pg.query("INSERT INTO msg_support_transcripts(conversation_id,created_by,redacted_text,message_count,expires_at) VALUES($1,$2,repeat('x',$3),1,NOW()+INTERVAL '1 day') RETURNING id",[empty,customer,enc.MAX_BODY_BYTES+1]);
  expect(await enc.ownerRun({...owner,mode:'backfill'})).toMatchObject({oversizeBlocked:1,staged:0});
  expect((await pg.query('SELECT octet_length(redacted_text) AS bytes FROM msg_support_transcripts WHERE id=$1',[oversized.id])).rows[0].bytes).toBe(enc.MAX_BODY_BYTES+1);
  expect((await pg.query('SELECT 1 FROM support_transcript_content_envelopes WHERE transcript_id=$1',[oversized.id])).rows).toHaveLength(0);
  // Real oldest-200 behavior, without changing the original query.
  await pg.query("INSERT INTO messages(conversation_id,sender_id,content,created_at) SELECT $1,$2,'line '||n, TIMESTAMPTZ '2026-01-01'+n*INTERVAL '1 second' FROM generate_series(1,201) n",[empty,customer]);
  const capped=await create(empty);expect(capped.status).toBe(201);expect(capped.body.messageCount).toBe(200);
  const cappedBody=await resolve(capped.body.url.split('/').pop());
  expect(cappedBody.body.redactedText.split('\n')).toHaveLength(200);
  expect(cappedBody.body.redactedText).not.toContain('line 201');

 }finally{
  mockStage=false;mockStrict=false;if(previous===undefined)delete process.env.SIGNED_URL_SECRET;else process.env.SIGNED_URL_SECRET=previous;
  await pg.close();
 }
},90000);
