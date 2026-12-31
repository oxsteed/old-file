'use strict';
// Standalone, disposable socket-only PG16. Actual two controllers, shared
// policy, permission SQL, transaction and notification-intent writer.
// HTTP authentication and external fanout/provider transports are not tested.
jest.unmock('../utils/transaction');
// Export/archive is not part of send; refuse accidental invocation.
jest.mock('archiver',()=>jest.fn(()=>{throw Error('archive forbidden in fixture')}));
jest.mock('../utils/storage',()=>({
 getSignedDownloadUrl:jest.fn(async()=> 'https://fixture.invalid/download'),
 normalizeStorageKey:jest.fn(s=>s),
 uploadFile:jest.fn(()=>{throw Error('fixture denies storage writes')}),
 deleteFile:jest.fn(()=>{throw Error('fixture denies storage deletes')}),
}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn(async()=>undefined)}));
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const {mockQuery,resetMocks}=require('./setup');
const {requireBusinessMessageAccess}=require('../middleware/requireBusinessMessageAccess');
const direct=require('../controllers/messageController'),hub=require('../controllers/businessMessagingController');
const primary=require('../security/primaryMessageContentEncryption'),ring=require('../utils/encryptionKeyring');
const socket=require('../services/socketService');
const realPg=jest.requireActual('pg');
const nativeBin=process.env.PRIMARY_MESSAGE_CALLER_PG_BIN;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [customer,helper,agent,owner,stranger,personal,linked,thread,foreign]=[1,2,3,4,5,6,7,8,9].map(id);
const ddl=`
 CREATE TABLE users(id uuid PRIMARY KEY, first_name text, last_name text, deleted_at timestamptz,pseudonymized_at timestamptz,role text, is_active bool DEFAULT true);
 CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active bool,business_name text);
 CREATE TABLE business_members(id int PRIMARY KEY,business_id int,member_id uuid,status text,role text,access_valid_until timestamptz,expires_at timestamptz);
 CREATE TABLE team_roles(id int PRIMARY KEY,code text);
 CREATE TABLE team_permissions(id int PRIMARY KEY,code text);
 CREATE TABLE team_role_permissions(role_id int,permission_id int,allow bool);
 CREATE TABLE membership_permission_overrides(membership_id int,permission_id int,effect text,expires_at timestamptz);
 CREATE TABLE user_blocks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),blocker_id uuid,blocked_id uuid,created_at timestamptz DEFAULT now());
 CREATE TABLE booking_requests(conversation_id uuid,site_contact_user_id uuid);
 CREATE TABLE conversations(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,business_id int,job_id uuid,status text,
   archived_at timestamptz,last_message_at timestamptz,updated_at timestamptz,archived_by uuid);
 CREATE TABLE messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id uuid REFERENCES conversations,
   sender_id uuid REFERENCES users,content text,message_type text,attachments jsonb,metadata jsonb,client_message_id uuid,
   reply_to_message_id uuid,deleted_at timestamptz,created_at timestamptz DEFAULT now());
 CREATE UNIQUE INDEX message_request_unique ON messages(conversation_id,client_message_id) WHERE client_message_id IS NOT NULL;
 CREATE TABLE business_conversations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),customer_id uuid,business_id int,conversation_type text,
   status text,legacy_conversation_id uuid,assigned_to_user_id uuid,last_message_at timestamptz,customer_name text,
   customer_email text,customer_phone text,created_by_id uuid,subject text,updated_at timestamptz);
 CREATE TABLE business_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id uuid REFERENCES business_conversations,
   sender_id uuid,sender_name text,sender_email text,sender_type text,content text,message_type text,client_message_id uuid,
   created_at timestamptz DEFAULT now(),legacy_message_id uuid REFERENCES messages,deleted_at timestamptz);
 CREATE UNIQUE INDEX business_message_request_unique ON business_messages(conversation_id,client_message_id) WHERE client_message_id IS NOT NULL;
 CREATE TABLE business_message_attachments(id serial,message_id uuid REFERENCES business_messages,file_name text,file_url text,
   file_size_bytes bigint,file_type text,created_at timestamptz DEFAULT now());
 CREATE TABLE notifications(id bigserial PRIMARY KEY);
 CREATE TABLE conversation_mutes(user_id uuid,conversation_key text);
 CREATE TABLE msg_notify_conversation_prefs(user_id uuid,conversation_id uuid,level text,email_digest bool);
`;
const migration=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
function response(){return { statusCode:200,body:null,status(code){this.statusCode=code;return this},json(body){this.body=body;return this},set(){return this} };}
async function invoke(which,{user,conv,request,content,body={},perms=['business.view','messages.view_assigned','messages.reply'],businessId=4}){
 const req={user:{id:user,first_name:'Synthetic',last_name:'Actor'},params:{conversationId:conv,businessId:String(businessId)},
   body:{content,clientMessageId:request,...body},get:()=>undefined,headers:{},business:{id:businessId},permissions:new Set(perms)};
 const res=response();let err;
 if(which==='hub'){
  let allowed=false;requireBusinessMessageAccess('reply')(req,res,()=>allowed=true);
  if(!allowed)return res;
 }
 await (which==='hub'?hub:direct).sendMessage(req,res,e=>err=e);
 if(which==='hub')await new Promise(resolve=>setImmediate(resolve));
 return {statusCode:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
}
const runNative=nativeBin?test:test.skip;
runNative('both real send callers stage body + bound ciphertext + durable intent atomically on a restricted LOGIN; replay/foreign/failure deny',async()=>{
 expect(jest.requireActual('../security/primaryMessageContentEncryption').STAGE_PRIMARY_MESSAGES).toBe(false);
 expect(primary.READ_PRIMARY_MESSAGES).toBe(false);
 expect(primary.isPrimaryMessageSenderContention(Object.assign(Error('unbranded fixture'),{code:'55P03'}))).toBe(false);
 expect(require('../utils/transaction').withTransaction).toBe(jest.requireActual('../utils/transaction').withTransaction);
 const bin=fs.realpathSync(nativeBin);
 expect(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'})).toMatch(/^postgres \(PostgreSQL\) 16\./);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-primary-callers-')));
 const data=path.join(root,'data'),sock=path.join(root,'s');fs.mkdirSync(sock,{mode:0o700});
 const port=21000+process.pid%20000;
 const clean={PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'};
 const command=(name,args)=>cp.execFileSync(path.join(bin,name),args,{env:clean,stdio:'pipe',timeout:30000});
 let ownerPool,writerPool,started=false,primarySpy;
 const previousMask=process.env.FEATURE_CONTACT_MASKING;
 process.env.FEATURE_CONTACT_MASKING='false';
 const kek='f2'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'callerfixture'}))};
 let keyEnv=env;
 const writes=[],commits=[];
 const writePattern=/^\s*(INSERT INTO (?:messages|message_content_envelopes|business_messages|message_notification_outbox)|UPDATE (?:conversations|business_messages|business_conversations))/i;
 function observeClient(c){
  return {query:async(sql,args)=>{
   const result=await c.query(sql,args);
   if(writePattern.test(sql)){
    const {rows:[proof]}=await c.query('SELECT pg_backend_pid() AS pid,txid_current()::text AS xid,current_user AS role');
    writes.push({sql,...proof});
   }
   if(sql==='COMMIT')commits.push('COMMIT');
   return result;
  },release:()=>c.release()};
 }
 try{
  command('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
  command('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${sock}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=10 -c shared_buffers=16MB`,'-w','start']);started=true;
  const config={host:sock,port,user:'fixture',database:'postgres',ssl:false,max:4,connectionTimeoutMillis:3000};
  ownerPool=new realPg.Pool(config);
  await ownerPool.query('CREATE DATABASE primary_callers_fixture');
  await ownerPool.end();ownerPool=new realPg.Pool({...config,database:'primary_callers_fixture'});
  const q=(sql,args)=>ownerPool.query(sql,args);
  await q(ddl);
  await q(migration('20261227034000_primary_message_content_envelopes.sql'));
  await q(migration('555_message_notification_outbox.sql'));
  await q(`CREATE ROLE caller_writer LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION;
    GRANT USAGE ON SCHEMA public TO caller_writer;
    GRANT SELECT ON users,businesses,business_members,team_roles,team_permissions,team_role_permissions,membership_permission_overrides,user_blocks,booking_requests,conversations,messages,message_content_envelopes,business_conversations,business_messages,business_message_attachments,conversation_mutes,msg_notify_conversation_prefs,message_notification_outbox TO caller_writer;
    GRANT UPDATE(id) ON users TO caller_writer;
    GRANT INSERT ON messages,message_content_envelopes,business_messages,business_message_attachments,message_notification_outbox TO caller_writer;
    GRANT UPDATE ON conversations,business_conversations,business_messages TO caller_writer;
    GRANT USAGE ON SEQUENCE business_message_attachments_id_seq,message_notification_outbox_id_seq TO caller_writer;`);
  await q('INSERT INTO users(id,first_name,last_name,role) SELECT x,\'Synthetic\',\'Actor\',\'customer\' FROM unnest($1::uuid[]) x',[[customer,helper,agent,owner,stranger]]);
  await q("INSERT INTO businesses VALUES(4,$1,true,'Synthetic Business')",[owner]);
  await q("INSERT INTO business_members VALUES(1,4,$1,'active','staff',null,null),(2,4,$2,'active','staff',null,null)",[agent,stranger]);
  await q("INSERT INTO team_roles VALUES(1,'staff'); INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.reply'); INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(1,3,true)");
  await q("INSERT INTO conversations(id,customer_id,helper_id,business_id,status) VALUES($1,$2,$3,NULL,'active'),($4,$2,$5,4,'active'),($6,$7,$3,NULL,'active')",[personal,customer,helper,linked,owner,foreign,stranger]);
  await q("INSERT INTO business_conversations(id,customer_id,business_id,conversation_type,status,legacy_conversation_id,assigned_to_user_id) VALUES($1,$2,4,'customer','active',$3,$4)",[thread,customer,linked,agent]);
  writerPool=new realPg.Pool({...config,user:'caller_writer',database:'primary_callers_fixture'});
  const {rows:[identity]}=await writerPool.query("SELECT current_user AS role,session_user AS login,current_database() AS db,inet_server_addr() IS NULL AS socket_only,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user");
  expect(identity).toEqual({role:'caller_writer',login:'caller_writer',db:'primary_callers_fixture',socket_only:true,rolsuper:false,rolbypassrls:false});
  resetMocks();mockQuery.mockImplementation((sql,args)=>writerPool.query(sql,args));
  require('pg').Pool.mockConnect.mockImplementation(async()=>observeClient(await writerPool.connect()));
  // External notification transports already mocked. Away reply is a separate
  // postcommit writer cohort, not part of either transaction certified here.
  // No away prefs table means it must fail harmlessly; do not claim its proof.
  const actualInsert=primary.insertMessage;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,transactional,values)=>{
   expect(spec).toBe('messageFull');expect(transactional).toBe(true);
   return actualInsert(client,spec,transactional,values,{stage:true,env:keyEnv});
  });
  const count=async()=> {
   const {rows:[r]}=await q(`SELECT (SELECT count(*)::int FROM messages) AS messages,
     (SELECT count(*)::int FROM message_content_envelopes) AS envelopes,
     (SELECT count(*)::int FROM business_messages) AS hub,
     (SELECT count(*)::int FROM message_notification_outbox) AS intents`);
   return r;
  };
  const sendDirect=(request,content,extra={})=>invoke('direct',{user:customer,conv:personal,request,content,...extra});
  const sendHub=(request,content,extra={})=>invoke('hub',{user:agent,conv:thread,request,content,...extra});
  async function verifyNew(send,request,body,expectedConv,expectedSender,expectedRecipient,hubExpected){
   const at=writes.length,prevCommits=commits.length;
   const result=await send(request,body);expect(result.statusCode).toBe(201);
   const observed=writes.slice(at);
   expect(observed.some(r=>/INSERT INTO messages/i.test(r.sql))).toBe(true);
   expect(observed.some(r=>/INSERT INTO message_content_envelopes/i.test(r.sql))).toBe(true);
   expect(observed.some(r=>/INSERT INTO message_notification_outbox/i.test(r.sql))).toBe(true);
   expect(observed.every(r=>r.role==='caller_writer')).toBe(true);
   expect(new Set(observed.map(r=>r.pid+':'+r.xid)).size).toBe(1);
   expect(commits.length-prevCommits).toBe(1);
   const {rows:[row]}=await q(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.client_message_id=$1`,[request]);
   expect(row).toMatchObject({conversation_id:expectedConv,sender_id:expectedSender,content:body,encryption_version:2});
   expect(primary.decrypt(row,env)).toBe(body);expect(row.content_encrypted).not.toContain(body);
   expect(()=>primary.decrypt({...row,sender_id:stranger},env)).toThrow();
   const {rows:intents}=await q('SELECT recipient_id,conversation_id,payload FROM message_notification_outbox WHERE message_id=$1',[row.id]);
   expect(intents).toEqual([{recipient_id:expectedRecipient,conversation_id:expectedConv,payload:expect.objectContaining({body,conversationId:expectedConv,messageId:row.id})}]);
   if(hubExpected){
    const {rows:[copy]}=await q('SELECT conversation_id,sender_id,content,legacy_message_id FROM business_messages WHERE client_message_id=$1',[request]);
    expect(copy).toEqual({conversation_id:thread,sender_id:agent,content:body,legacy_message_id:row.id});
   }
   expect(result.body).not.toHaveProperty('content_encrypted');
   const before=await count(),socketCount=socket.broadcastToUser.mock.calls.length;
   expect((await send(request,body)).statusCode).toBe(200);
   expect((await send(request,'Changed body')).statusCode).toBe(409);
   expect(await count()).toEqual(before);expect(socket.broadcastToUser.mock.calls.length).toBe(socketCount);
  }
  await verifyNew(sendDirect,id(21),'Direct synthetic message',personal,customer,helper,false);
  await verifyNew(sendHub,id(22),'Business synthetic reply',linked,agent,customer,true);
  const baseline=await count();
  expect(baseline).toEqual({messages:2,envelopes:2,hub:1,intents:2});
  const stableParents=async()=> (await q(`SELECT 'direct' AS kind,id,last_message_at FROM conversations
     UNION ALL SELECT 'hub',id,last_message_at FROM business_conversations ORDER BY kind,id`)).rows;
  const parentsBefore=await stableParents();
  const fanout=socket.broadcastToUser.mock.calls.length;
  expect((await sendDirect(id(23),'Foreign subject',{user:stranger})).statusCode).toBe(403);
  expect((await sendDirect(id(21),'Direct synthetic message',{user:helper})).statusCode).toBe(409);
  expect((await sendHub(id(34),'No reply permission',{perms:['business.view','messages.view_assigned']})).statusCode).toBe(403);
  expect((await sendDirect(id(35),'Offline wrong sender',{body:{expectedSenderId:stranger}})).statusCode).toBe(409);
  expect((await sendDirect(id(24),'Foreign reply',{body:{replyToMessageId:(await q('SELECT id FROM messages WHERE conversation_id=$1',[linked])).rows[0].id}})).statusCode).toBe(400);
  expect((await sendHub(id(25),'Unassigned subject',{user:stranger})).statusCode).toBe(404);
  expect((await sendHub(id(26),'Wrong linked subject',{businessId:5})).statusCode).toBe(404);
  await q("UPDATE business_conversations SET customer_id=$1 WHERE id=$2",[stranger,thread]);
  expect((await sendHub(id(27),'Mismatched link')).statusCode).toBe(409);
  await q("UPDATE business_conversations SET customer_id=$1 WHERE id=$2",[customer,thread]);
  // Actual sidecar insert failure after original (and Hub copy) must rollback.
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_deny CHECK (false) NOT VALID');
  for(const [send,key] of [[sendDirect,id(28)],[sendHub,id(29)]])expect((await send(key,'Sidecar insert denial')).statusCode).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_deny');
  // A failed original INSERT and a failed durable outbox after a valid
  // sidecar must each roll back every caller-owned write.
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_original_deny CHECK (false) NOT VALID');
  for(const [send,key] of [[sendDirect,id(36)],[sendHub,id(37)]])expect((await send(key,'Original insert denial')).statusCode).toBe(500);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_original_deny');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_outbox_deny CHECK (false) NOT VALID');
  for(const [send,key] of [[sendDirect,id(38)],[sendHub,id(39)]])expect((await send(key,'Outbox insert denial')).statusCode).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_outbox_deny');
  // Invalid synthetic key after original row insertion, same transaction rollback.
  keyEnv={};
  for(const [send,key] of [[sendDirect,id(30)],[sendHub,id(31)]])expect((await send(key,'Invalid key denial')).statusCode).toBe(503);
  keyEnv=env;
  // Actual concurrent non-key lifecycle update conflicts with sender SHARE NOWAIT.
  for(const [send,key,user] of [[sendDirect,id(32),customer],[sendHub,id(33),agent]]){
   const competitor=await ownerPool.connect();
   try{
    await competitor.query('BEGIN');
    await competitor.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[user]);
    const denied=await send(key,'Lifecycle lock denial');
    if(send===sendDirect){
     expect(denied.statusCode).toBe(500);expect(denied.code).toBe('55P03'); // unchanged raw error; HTTP middleware maps to 503
    }else{
     expect(denied.statusCode).toBe(503);expect(denied.code).toBe('primary_message_sender_busy');
    }
   }finally{await competitor.query('ROLLBACK');competitor.release();}
  }
  expect(await count()).toEqual(baseline);
  expect(await stableParents()).toEqual(parentsBefore);
  expect(socket.broadcastToUser.mock.calls.length).toBe(fanout);
  expect(primarySpy.mock.calls.length).toBe(15);
  // Explicit source-OFF legacy rollback fixture: no structural fence is
  // installed here. The old writer still commits legacy content and intent,
  // without silently claiming new ciphertext coverage.
  primarySpy.mockRestore();primarySpy=null;
  expect((await sendDirect(id(40),'Legacy direct rollback fixture')).statusCode).toBe(201);
  expect((await sendHub(id(41),'Legacy hub rollback fixture')).statusCode).toBe(201);
  // Existing non-sender row-lock failure remains generic in OFF mode.
  // Force an immediate SQLSTATE 55P03 on the ordinary legacy row insert;
  // it must not be mistaken for the new sender lifecycle lock.
  await q(`CREATE FUNCTION fixture_unrelated_busy() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
    RAISE EXCEPTION 'fixture unrelated lock' USING ERRCODE='55P03'; END$$;
    CREATE TRIGGER fixture_unrelated_busy BEFORE INSERT ON business_messages FOR EACH ROW EXECUTE FUNCTION fixture_unrelated_busy()`);
  const offBusy=await sendHub(id(42),'Legacy unrelated lock fixture');
  expect(offBusy.statusCode).toBe(500);expect(offBusy.code).not.toBe('primary_message_sender_busy');
  expect(await count()).toEqual({messages:4,envelopes:2,hub:2,intents:4});
  const {rows:legacy}=await q(`SELECT m.client_message_id,e.message_id FROM messages m
    LEFT JOIN message_content_envelopes e ON e.message_id=m.id
    WHERE m.client_message_id=ANY($1::uuid[]) ORDER BY m.client_message_id`,[[id(40),id(41)]]);
  expect(legacy).toEqual([{client_message_id:id(40),message_id:null},{client_message_id:id(41),message_id:null}]);
 }finally{
  if(primarySpy)primarySpy.mockRestore();
  if(previousMask===undefined)delete process.env.FEATURE_CONTACT_MASKING;else process.env.FEATURE_CONTACT_MASKING=previousMask;
  if(writerPool)await writerPool.end();
  if(ownerPool)await ownerPool.end();
  if(started)command('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
},120000);
