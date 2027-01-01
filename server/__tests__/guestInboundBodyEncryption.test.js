'use strict';
let mockStage=false,mockRead=false,mockChildRead=false,mockTransaction,mockEnv,mockChildEnv;
jest.mock('../security/guestInboundBodyEncryption',()=>{
 const actual=jest.requireActual('../security/guestInboundBodyEncryption');
 return {...actual,get STAGE_GUEST_INBOUND_BODY(){return mockStage;},get READ_GUEST_INBOUND_BODY(){return mockRead;},
  insertInbound:(db,n,v,o={})=>actual.insertInbound(db,n,v,{...o,stage:mockStage,transaction:mockTransaction,env:mockEnv}),
  seedFirstBody:(db,id,text)=>actual.seedFirstBody(db,id,text,{stage:mockStage,transaction:mockTransaction,env:mockEnv}),
  projection:(alias='',strict=mockRead)=>actual.projection(alias,strict),present:(row,id,strict=mockRead)=>actual.present(row,id,strict,mockEnv)};
});
jest.mock('../security/guestProfileMessageEncryption',()=>{
 const actual=jest.requireActual('../security/guestProfileMessageEncryption');
 return {...actual,get READ_GUEST_PROFILE_MESSAGES(){return mockChildRead;},
  present:(row,fields,id,strict=mockChildRead)=>actual.present(row,fields,id,strict,mockChildEnv),
  presentRows:(rows,fields,id,strict=mockChildRead)=>actual.presentRows(rows,fields,id,strict,mockChildEnv)};
});
jest.mock('../services/guestProfileChatVerification',()=>{
 const actual=jest.requireActual('../services/guestProfileChatVerification');return {...actual,sendVerificationCode:jest.fn().mockResolvedValue({})};
});
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const db=require('../db'),enc=jest.requireActual('../security/guestInboundBodyEncryption'),ring=require('../utils/encryptionKeyring');
const guest=require('../controllers/guestChatController'),inbox=require('../controllers/messageController'),
 admin=require('../controllers/conversationsAdminController'),profile=require('../controllers/chatController');
const kek='8'.repeat(64),keys=ring.generateExplicitKeyring({newKekHex:kek,version:'inboundold'}),newKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'inboundnew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keys)},rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...keys.map(k=>({...k,status:'retired'})),...newKeys])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const helper=uuid(1),outsider=uuid(2),customer=uuid(3),erased=uuid(4),adminId=uuid(5),member=uuid(6);
const row={id:uuid(22),client_request_id:uuid(23),message:'Initial fixture العربية'};
test('literal source gates OFF, exact typed null vs empty, immutable context and authenticated nonnull bit',async()=>{
 expect(enc.STAGE_GUEST_INBOUND_BODY).toBe(false);expect(enc.READ_GUEST_INBOUND_BODY).toBe(false);expect(enc.GUEST_INBOUND_CUTOVER_APPROVED).toBe(false);
 await expect(enc.ownerBatch({})).rejects.toMatchObject({code:'guest_inbound_encryption_stage_disabled'});
 for(const value of [null,'','n','s',row.message]){
  const input={...row,message:value},sealed={...input,message_present:value!==null,message_encrypted:enc.seal(input,env),encryption_version:2};
  expect(enc.decrypt(sealed,env)).toBe(value);
  for(const changed of [{id:uuid(24)},{client_request_id:null},{message_present:value===null},{encryption_version:1},{message_encrypted:null}]){
   expect(()=>enc.decrypt({...sealed,...changed},env)).toThrow();
  }
 }
 expect(()=>enc.seal({...row,message:'x'.repeat(enc.MAX_BODY_BYTES+1)},env)).toThrow();
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual PG three writers, COALESCE parity and rollback, exact scoped list unread/detail/history/guest/admin/claim, authenticated presence, owner rotation and retention cascade',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  resetMocks();jest.clearAllMocks();
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,first_name text,last_name text,email text,email_verified bool,is_active bool,pseudonymized_at timestamptz);
    CREATE TABLE admin_audit_log(admin_id uuid,action text,target_type text,target_id text,target_key text,description text,
      ip_address inet,user_agent text,before_state jsonb,after_state jsonb,impersonated_by uuid,target_bigint bigint);
    CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active bool,is_hidden_by_admin bool,business_name text,is_primary bool);
    CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,allow_guest_contact bool,is_hidden_by_admin bool);
    CREATE TABLE jobs(id uuid PRIMARY KEY);
    CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
    CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
    CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
    CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
    INSERT INTO team_roles VALUES(1,'assigned');INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned');
    INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true);`);
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  for(const n of ['024_create_messaging_tables.sql','085_allow_guest_contact_and_guest_chat.sql','098_guest_chat_enhanced.sql','099_guest_chat_constraints.sql',
    '298_message_attachments.sql','559_guest_profile_chat_schema_repair.sql','20261202122600_guest_chat_inbound_helper_nullable.sql',
    '560_guest_chat_read_cursor.sql','561_guest_chat_access_codes.sql','20261207140000_conversation_pins.sql','20261207140001_conversation_mutes.sql',
    '20261218160000_conversation_stars.sql','20261225000000_guest_profile_chat_attachments.sql','20261227030600_guest_profile_message_encryption.sql'])await pg.exec(file(n));
  const claimedMigration=file('360_user_visible_case_links.sql').match(/ALTER TABLE guest_profile_chat_inbound[\s\S]*?;/)[0];await pg.exec(claimedMigration);
  await pg.exec("ALTER TABLE conversations ADD COLUMN business_id int; ALTER TABLE guest_profile_chat_inbound ADD COLUMN verification_last_sent_at timestamptz,ADD COLUMN verification_send_count integer DEFAULT 0;");
  const log=file('534_chat_pop_agreements_admin.sql');await pg.exec(log.slice(log.indexOf('CREATE TABLE IF NOT EXISTS admin_conversation_access_log')));
  const migration=file('20261227051000_guest_inbound_body_envelopes.sql');
  await pg.exec(migration);await pg.exec(migration);
  for(const [id,email] of [[helper,'helper@example.invalid'],[outsider,'outsider@example.invalid'],[customer,'claim@example.invalid'],[erased,'erased@example.invalid'],[adminId,'admin@example.invalid'],[member,'member@example.invalid']]){
    await pg.query("INSERT INTO users VALUES($1,NULL,'Fixture','User',$2,true,true,NULL)",[id,email]);
    await pg.query('INSERT INTO helper_profiles VALUES($1,true,false)',[id]);
  }
  await pg.query("INSERT INTO businesses VALUES(7,$1,true,false,'Fixture business',false)",[helper]);
  await pg.query("INSERT INTO business_members VALUES(1,7,$1,'assigned','active',NULL,NULL)",[member]);
  const queries=[];mockQuery.mockImplementation(async(sql,params)=>{queries.push(sql);const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length};});
  mockStage=true;mockRead=true;mockEnv=env;mockChildEnv=env;mockTransaction=(_,fn)=>pg.transaction(fn);
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:req.headers['x-actor'],role:'helper'};next();});
  app.post('/legacy',guest.createGuestSession);app.get('/guest/:sessionId',guest.getSession);
  app.get('/list',inbox.getGuestInquiries);app.get('/detail/:id',inbox.getGuestInquiryById);app.get('/thread/:id',inbox.getGuestInquiryMessages);
  app.get('/admin/:id',admin.getGuestInquiry);app.post('/claim',profile.claimGuestProfileChatSessions);app.post('/leave',profile.guestProfileChatSession);
  app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code,error:err.message}));
  const get=(url,actor=helper)=>request(app).get(url).set('x-actor',actor);
  const staged=await request(app).post('/legacy').send({guestName:'Fixture',guestEmail:'synthetic@example.invalid',message:'Child message',helperId:helper,clientMessageId:uuid(11)});
  expect(staged.status).toBe(201);
  const legacyId=staged.body.sessionId;
  const guestView=await get('/guest/'+legacyId).set('Authorization','Guest '+staged.body.guestToken);
  expect(guestView.status).toBe(200);expect(guestView.body.session.message).toBeNull();expect(guestView.body.messages[0].message).toBe('Child message');
  expect((await get('/guest/'+legacyId)).status).toBe(401);
  // Both independent strict gates: authenticate actual existing child body
  // separately while leaving the nullable inbound original exactly intact.
  const childEnc=jest.requireActual('../security/guestProfileMessageEncryption');
  const {rows:[child]}=await pg.query('SELECT * FROM guest_profile_chat_messages WHERE session_id=$1',[legacyId]);
  await pg.query('UPDATE guest_profile_chat_messages SET message_encrypted=$1,message_encryption_version=2 WHERE id=$2',[childEnc.seal(child,env),child.id]);
  mockChildRead=true;
  const bothGuest=await get('/guest/'+legacyId).set('Authorization','Guest '+staged.body.guestToken);
  expect(bothGuest.status).toBe(200);expect(bothGuest.body.session.message).toBeNull();expect(bothGuest.body.messages[0].message).toBe('Child message');

  const opts={stage:true,transaction:(_,fn)=>pg.transaction(fn),env};
  const pending=async(target,business,email)=>(await enc.insertInbound(pg,'pending',[target,business,'Fixture',email,'5'],opts)).rows[0].id;
  const p=await pending(helper,null,'pending@example.invalid');
  await enc.seedFirstBody(pg,p,'First actual seed',opts);await enc.seedFirstBody(pg,p,'Second ignored seed',opts);
  expect((await pg.query('SELECT message,guest_messages_count FROM guest_profile_chat_inbound WHERE id=$1',[p])).rows[0]).toMatchObject({message:'First actual seed',guest_messages_count:2});
  // Exact leave-message legacy insert SQL remains unchanged; existing
  // canonical deadline issue is outside this stage, compatible schema only.
  await pg.exec('ALTER TABLE guest_profile_chat_inbound DROP CONSTRAINT check_deadline_during_waiting');
  const leave=async(target,business,email,text,key)=>(await enc.insertInbound(pg,'leave',[target,business,'Fixture',email,text,key],opts)).rows[0].id;
  const leaveBody={helperId:helper,guestName:'20%_off\\today',guestEmail:'claim@example.invalid',message:'Stored inquiry',clientRequestId:uuid(12)};
  const createdLeave=await request(app).post('/leave').send(leaveBody);expect(createdLeave.status).toBe(201);
  const original=createdLeave.body.id;
  const leaveRetry=await request(app).post('/leave').send(leaveBody);expect(leaveRetry.status).toBe(200);expect(leaveRetry.body.id).toBe(original);
  const badLeave=await request(app).post('/leave').send({...leaveBody,message:'Different fixture'});expect(badLeave.status).toBe(409);expect(badLeave.body).not.toHaveProperty('token');
  // The default intake atomicity fix adds a transaction-client lock path.
  // Strict inbound reads must still project no plaintext body even there.
  const rollbackStrictFixture=new Error('rollback strict token fixture');
  await expect(pg.transaction(async client=>{
    const access=require('../services/chatThreadAccess');
    const verify=require('../services/guestProfileChatVerification');
    const locked=await access.assertGuestInquiryAccess(helper,original,'reply',{client,lock:true});
    expect(locked).toMatchObject({id:original,helper_id:helper});
    expect(locked).not.toHaveProperty('message');
    expect(await access.assertGuestInquiryAccess(outsider,original,'reply',{client,lock:true})).toBeNull();
    // Legacy createGuestSession does not itself prove OTP verification.
    // Seed an explicitly verified synthetic token inside this transaction
    // only, then roll back so later legacy-history assertions are unchanged.
    const verifiedToken='strict-locked-fixture-token';
    await client.query(`UPDATE guest_profile_chat_inbound SET guest_access_token_hash=$1,guest_verified_at=NOW(),guest_token_expires_at=NOW()+INTERVAL '1 day' WHERE id=$2`,[verify.hash(verifiedToken),legacyId]);
    const guestLocked=await verify.loadVerifiedGuestSession(verifiedToken,legacyId,{client,lock:true});
    expect(guestLocked).toMatchObject({id:legacyId,helper_id:helper});
    expect(guestLocked).not.toHaveProperty('message');
    expect(await verify.loadVerifiedGuestSession('invalid-fixture-token',legacyId,{client,lock:true})).toBeNull();
    throw rollbackStrictFixture;
  })).rejects.toBe(rollbackStrictFixture);
  const empty=await leave(helper,null,'empty@example.invalid','',uuid(13));
  const other=await leave(outsider,null,'other@example.invalid','Not in scope',uuid(14));
  const business=await leave(member,7,'business@example.invalid','Assigned fixture',uuid(15));
  const nullId=await pending(helper,null,'null@example.invalid');
  const replay=await enc.insertInbound(pg,'leave',[helper,null,leaveBody.guestName,'claim@example.invalid','Stored inquiry',uuid(12)],opts);
  expect(replay.rows).toHaveLength(0);
  const history=await get('/list');
  expect(history.status).toBe(200);
  const byId=id=>history.body.find(x=>x.id==='guest-'+id);
  expect(byId(legacyId)).toMatchObject({last_message:'Child message',unread_count:1});
  expect(byId(original)).toMatchObject({last_message:'Stored inquiry',unread_count:1});
  expect(byId(empty)).toMatchObject({last_message:'',unread_count:1});
  expect(byId(nullId)).toMatchObject({last_message:'',unread_count:0});
  expect(byId(p)).toMatchObject({last_message:'First actual seed',unread_count:1});
  expect(byId(other)).toBeUndefined();
  for(const search of ['%', '_', '\\', leaveBody.guestName]){
    const matches=await get('/list').query({search});
    expect(matches.status).toBe(200);
    expect(matches.body.map(x=>x.id)).toEqual(['guest-'+original]);
  }
  expect((await get('/list',member)).body.map(x=>x.id)).toEqual(['guest-'+business]);
  await pg.query("UPDATE business_members SET access_valid_until=NOW()-INTERVAL '1 day' WHERE member_id=$1",[member]);
  expect((await get('/list',member)).body).toEqual([]);
  expect((await get('/detail/'+original,outsider)).status).toBe(403);
  expect((await get('/detail/'+original)).body.last_message).toBe('Stored inquiry');
  expect((await get('/thread/'+original)).body[0]).toMatchObject({id:'inbound-'+original,content:'Stored inquiry'});
  expect((await get('/thread/'+empty)).body).toEqual([]);
  const adminRead=await get('/admin/'+original,adminId).set('x-break-glass-reason','Synthetic authorized fixture');
  expect(adminRead.status).toBe(200);expect(adminRead.body.guest_inquiry.message).toBe('Stored inquiry');
  expect(JSON.stringify(adminRead.body)).not.toContain('_inbound_');
  expect((await pg.query('SELECT guest_session_id FROM admin_conversation_access_log')).rows[0].guest_session_id).toBe(original);
  expect((await pg.query("SELECT admin_id FROM admin_audit_log WHERE action='conversation_break_glass'")).rows).toEqual([{admin_id:adminId}]);
  const deniedAdmin=await get('/admin/'+original,adminId);expect(deniedAdmin.status).toBe(400);
  // Claim exact verified account match uses authenticated inbound fallback.
  const claimed=await request(app).post('/claim').set('x-actor',customer);
  expect(claimed.status).toBe(200);expect(claimed.body.count).toBe(1);
  const {rows:[copied]}=await pg.query('SELECT content FROM messages WHERE conversation_id=$1',[claimed.body.claimed[0].conversationId]);
  expect(copied.content).toContain('Stored inquiry');
  const readSql=queries.filter(sql=>sql.includes('FROM guest_profile_chat_inbound')&&sql.includes('_inbound_cipher'));
  expect(readSql.length).toBeGreaterThan(4);expect(readSql.every(sql=>!sql.includes('g.message IS NOT NULL')&&!sql.includes('g.message,')&&!sql.includes(', message,'))).toBe(true);
  // Tampered authenticated presence blocks only authorized list; out-of-scope
  // corrupt rows must not deny a different helper.
  await pg.query('UPDATE guest_inbound_body_envelopes SET message_present=FALSE WHERE session_id=$1',[other]);
  expect((await get('/list')).status).toBe(200);expect((await get('/list',outsider)).status).toBe(500);
  await pg.query('UPDATE guest_inbound_body_envelopes SET message_present=FALSE WHERE session_id=$1',[original]);
  // Claiming removes this row from the guest list. Its authenticated body
  // still fails closed on a direct read, as does the unclaimed row above.
  const afterClaim=await get('/list');
  expect(afterClaim.status).toBe(200);
  expect(afterClaim.body.map(x=>x.id)).not.toContain('guest-'+original);
  expect((await get('/detail/'+original)).status).toBe(500);
  const corruptRetry=await request(app).post('/leave').send(leaveBody);expect(corruptRetry.status).toBe(409);expect(corruptRetry.body).not.toHaveProperty('token');
  const corruptAdmin=await get('/admin/'+original,adminId).set('x-break-glass-reason','Synthetic failure check');
  expect(corruptAdmin.status).toBe(500);expect(corruptAdmin.body).not.toHaveProperty('guest_inquiry');
  // A known historical subject blocks owner body access; unrelated null
  // guest identity remains an exact nullable original, not a guessed owner.
  const blocked=await pending(helper,null,'blocked@example.invalid');
  await pg.query('UPDATE guest_profile_chat_inbound SET guest_id=$1 WHERE id=$2',[erased,blocked]);
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[erased]);
  const owner={db:pg,transaction:(database,fn)=>database.transaction(fn),env};
  expect(await enc.ownerRun({...owner,mode:'verify'})).toMatchObject({failed:2,erasedBlocked:1});
  // Restore two fixtures only via exact old body update invalidation/backfill.
  await pg.query('UPDATE guest_profile_chat_inbound SET message=message WHERE id IN ($1,$2)',[original,other]);
  expect(await enc.ownerRun({...owner,mode:'backfill'})).toMatchObject({staged:2});
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({activeKeyMismatch:7,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'rotate',env:rotated})).toMatchObject({rotated:7,erasedBlocked:1});
  mockEnv=rotated;
  const fresh=await get('/detail/'+original);expect(fresh.status).toBe(200);
  await pg.exec("CREATE FUNCTION reject_inbound_shadow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic'; END $$; CREATE TRIGGER reject_inbound_shadow BEFORE INSERT ON guest_inbound_body_envelopes FOR EACH ROW EXECUTE FUNCTION reject_inbound_shadow();");
  await expect(enc.seedFirstBody(pg,p,'ignored again',{...opts,env:rotated})).rejects.toThrow();
  expect((await pg.query('SELECT guest_messages_count,message FROM guest_profile_chat_inbound WHERE id=$1',[p])).rows[0]).toMatchObject({message:'First actual seed',guest_messages_count:2});
  expect((await get('/detail/'+p)).status).toBe(200);
  await pg.exec('DROP TRIGGER reject_inbound_shadow ON guest_inbound_body_envelopes;');
  // Actual missing legacy counter column enters the existing compatible
  // body-only update, still transactionally authenticating the shadow.
  await pg.exec('ALTER TABLE guest_profile_chat_inbound DROP COLUMN guest_messages_count');
  await enc.seedFirstBody(pg,nullId,'Fallback seed',{...opts,env:rotated});
  expect((await get('/detail/'+nullId)).body.last_message).toBe('Fallback seed');
  await pg.query('DELETE FROM guest_profile_chat_inbound WHERE id=$1',[other]);
  expect((await pg.query('SELECT 1 FROM guest_inbound_body_envelopes WHERE session_id=$1',[other])).rows).toHaveLength(0);
 }finally{mockStage=false;mockRead=false;mockChildRead=false;await pg.close();}
},90000);
