'use strict';
// Explicit test-only substitution, limited to this disposable fixture process.
const fixtureOwnerGate=require.resolve('../security/messageOwnerMaintenanceGates');
require.cache[fixtureOwnerGate]={id:fixtureOwnerGate,filename:fixtureOwnerGate,loaded:true,exports:Object.freeze({primaryOwnerMaintenanceEnabled:()=>true,editHistoryOwnerMaintenanceEnabled:()=>true,scheduledMessageOwnerMaintenanceEnabled:()=>true,notificationOutboxOwnerMaintenanceEnabled:()=>true,newMessageNotificationOwnerMaintenanceEnabled:()=>true})};
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process');
const {Pool}=require('pg'),ring=require('../utils/encryptionKeyring');
const {readAtomicMessageShadowFixtureCensus,runAtomicMessageShadowFixture,runLiveAtomicMessageShadowBackfill,runSyntheticOwnerAtomicMessageShadowBackfill}=require('./atomicMessageShadowBackfill.cjs');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const MIGRATIONS=['20261227025504_restaurant_support_message_encryption.sql','20261227030600_guest_profile_message_encryption.sql',
 '20261227034000_primary_message_content_envelopes.sql','20261227040000_message_edit_history_envelopes.sql',
 '20261227040400_scheduled_message_content_envelopes.sql','20261227041200_message_notification_outbox_envelopes.sql',
 '20261227042600_new_message_notification_envelopes.sql','20261227044200_support_transcript_content_envelopes.sql',
 '20261227051000_guest_inbound_body_envelopes.sql','20261227051600_guest_message_queue_content_encryption.sql'];
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const DB='atomic_message_shadow_fixture';
const DDL=`
CREATE TABLE _migrations(filename text PRIMARY KEY,status text NOT NULL,checksum text);
CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz);
CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid REFERENCES users(id),message_type text,client_message_id uuid,content text,deleted_at timestamptz,metadata jsonb);
CREATE TABLE message_edit_history(id uuid PRIMARY KEY,message_id uuid REFERENCES messages(id),user_id uuid REFERENCES users(id),previous_content text);
CREATE TABLE scheduled_messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid REFERENCES users(id),client_message_id uuid,content text,status text,updated_at timestamptz);
CREATE TABLE message_notification_outbox(id bigint PRIMARY KEY,message_id uuid REFERENCES messages(id),conversation_id uuid,recipient_id uuid REFERENCES users(id),payload jsonb,status text,sent_at timestamptz,locked_at timestamptz,lease_token text,updated_at timestamptz);
CREATE TABLE guest_profile_chat_inbound(id uuid PRIMARY KEY,client_request_id uuid,guest_id uuid REFERENCES users(id),claimed_user_id uuid REFERENCES users(id),message text);
CREATE TABLE chat_message_queue(id bigint PRIMARY KEY,session_id uuid REFERENCES guest_profile_chat_inbound(id),sender_type text,sender_id uuid REFERENCES users(id),message text,processed_at timestamptz);
CREATE TABLE guest_profile_chat_messages(id bigint PRIMARY KEY,session_id uuid REFERENCES guest_profile_chat_inbound(id),sender_type text,sender_name text,message text,client_message_id uuid,metadata jsonb);
CREATE TABLE notifications(id bigint PRIMARY KEY,type text,user_id uuid REFERENCES users(id),delivery_key text,data jsonb,title text,body text);
CREATE TABLE restaurant_support_case_messages(id bigint PRIMARY KEY,case_id bigint,sender_user_id uuid REFERENCES users(id),sender_type text,internal_note bool,language text,created_at timestamptz,client_message_id uuid,message text,translated_message text);
CREATE TABLE msg_support_transcripts(id uuid PRIMARY KEY,conversation_id uuid,created_by uuid REFERENCES users(id),message_count int,expires_at timestamptz,redacted_text text);
`;
async function fixture(t){
 const bin=fs.realpathSync(process.env.ATOMIC_MESSAGE_NATIVE_PG_BIN||'');
 assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-atomic-message-shadow-')));
 const data=path.join(root,'data'),socket=path.join(root,'socket'),journalDirectory=path.join(root,'journal');
 fs.mkdirSync(socket,{mode:0o700});fs.mkdirSync(journalDirectory,{mode:0o700});
 const clean={PATH:bin+':/usr/bin:/bin',LC_ALL:'C',HOME:root},port=23000+process.pid%20000;
 let pool,started=false;
 function run(name,args){return cp.execFileSync(path.join(bin,name),args,{env:clean,stdio:'pipe',timeout:30000});}
 t.after(async()=>{try{if(pool)await pool.end();}finally{if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch(_){}fs.rmSync(root,{recursive:true,force:true});}});
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
 run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 const options={host:socket,port,user:'fixture',database:DB,password:'',ssl:false,max:5,connectionTimeoutMillis:3000};
 const bootstrap=new Pool({...options,database:'postgres'});try{await bootstrap.query('CREATE DATABASE '+DB);}finally{await bootstrap.end();}
 pool=new Pool(options);
 await pool.query(DDL);
 for(const file of MIGRATIONS){const raw=fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8');await pool.query(raw);await pool.query("INSERT INTO _migrations VALUES($1,'applied',$2)",[file,hash(raw)]);}
 const user=uuid(1),recipient=uuid(2),conversation=uuid(3),msg=uuid(4),guest=uuid(5),guestNull=uuid(6);
 await pool.query('INSERT INTO users(id) VALUES($1),($2)',[user,recipient]);
 await pool.query("INSERT INTO messages VALUES($1,$2,$3,'text',NULL,'Synthetic retained primary body',NULL,'{\"flag\":true}')",[msg,conversation,user]);
 await pool.query("INSERT INTO message_edit_history VALUES($1,$2,$3,'Prior synthetic body')",[uuid(7),msg,user]);
 await pool.query("INSERT INTO scheduled_messages VALUES($1,$2,$3,$4,'Scheduled fixture','pending',NOW())",[uuid(8),conversation,user,uuid(9)]);
 await pool.query("INSERT INTO message_notification_outbox(id,message_id,conversation_id,recipient_id,payload,status) VALUES(1,$1,$2,$3,$4,'pending')",
 [msg,conversation,recipient,{body:'queued fixture',senderName:null,safe:'retained'}]);
 await pool.query("INSERT INTO guest_profile_chat_inbound VALUES($1,NULL,NULL,NULL,'Guest fixture'),($2,NULL,NULL,NULL,NULL)",[guest,guestNull]);
 await pool.query("INSERT INTO chat_message_queue VALUES(1,$1,'guest',NULL,'Queued guest fixture',NULL)",[guest]);
 await pool.query("INSERT INTO guest_profile_chat_messages VALUES(1,$1,'helper','Fixture name','Profile reply',NULL,'{}')",[guest]);
 await pool.query("INSERT INTO notifications VALUES(1,'new_message',$1,$2,$3,'Fixture subject','Fixture body'),(2,'other',$1,NULL,'{}','Other title','Untouched non-message')",
 [recipient,'message:'+msg+':'+recipient,{messageId:msg,conversationId:conversation}]);
 await pool.query("INSERT INTO restaurant_support_case_messages VALUES(1,1,$1,'restaurant',false,'ht',NOW(),NULL,'Restaurant fixture',NULL)",[user]);
 await pool.query("INSERT INTO msg_support_transcripts VALUES($1,$2,$3,1,NOW()+interval '1 day','Already redacted fixture')",[uuid(10),conversation,user]);
 const catalog=(await pool.query('SELECT filename,status,checksum FROM _migrations ORDER BY filename COLLATE "C"')).rows;
 const scope={databaseName:DB,roleName:'fixture',dataDirectory:data,schemaMigrationCount:MIGRATIONS.length,migrationCatalogSha256:hash(JSON.stringify(catalog.map(r=>[r.filename,r.status,r.checksum])))};
 const kek='b'.repeat(64),legacy='a'.repeat(64),env={ENCRYPTION_KEY:legacy,OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy,version:'atomicfixture'}))};
 const expectedMessagingKeyId='messaging-atomicfixture';
 const expectedCensus=await readAtomicMessageShadowFixtureCensus({pool,scope});
 const input={pool,scope,expectedCensus,env,expectedMessagingKeyId,journalDirectory};
 const journal=()=>fs.readdirSync(journalDirectory).filter(name=>name.endsWith('.jsonl')).map(name=>fs.readFileSync(path.join(journalDirectory,name),'utf8').trim().split('\n').map(line=>JSON.parse(line).state));
 const census=()=>readAtomicMessageShadowFixtureCensus({pool,scope});
 let tlsPolicy=null;
 async function enableSyntheticTcp(authMethod='scram-sha-256',tlsEnabled=true){
  const role='fixture_tls';
  await pool.query(`CREATE ROLE fixture_tls LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD 'synthetic-fixture-password-only';
    GRANT SELECT,UPDATE ON _migrations,users,messages,message_edit_history,scheduled_messages,message_notification_outbox,guest_profile_chat_inbound,chat_message_queue,guest_profile_chat_messages,notifications,restaurant_support_case_messages,msg_support_transcripts,message_content_envelopes,message_edit_history_envelopes,scheduled_message_content_envelopes,message_notification_outbox_envelopes,guest_inbound_body_envelopes,new_message_notification_envelopes,support_transcript_content_envelopes TO fixture_tls;
    GRANT INSERT ON message_content_envelopes,message_edit_history_envelopes,scheduled_message_content_envelopes,message_notification_outbox_envelopes,guest_inbound_body_envelopes,new_message_notification_envelopes,support_transcript_content_envelopes TO fixture_tls;
    GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO fixture_tls;
    GRANT pg_read_all_settings TO fixture_tls WITH INHERIT TRUE, SET FALSE, ADMIN FALSE`);
  scope.roleName=role;
  await pool.end();pool=null;
  run('pg_ctl',['-D',data,'-m','fast','-w','stop']);started=false;
  const tlsDir=path.join(root,'tls');fs.mkdirSync(tlsDir,{mode:0o700});
  const openssl=(args)=>cp.execFileSync('/usr/bin/openssl',args,{env:clean,stdio:'pipe',timeout:30000});
  const cert=name=>path.join(tlsDir,name+'.crt'),key=name=>path.join(tlsDir,name+'.key');
  const caConfig=path.join(tlsDir,'ca.cnf'),serverConfig=path.join(tlsDir,'server.cnf'),csr=path.join(tlsDir,'server.csr');
  fs.writeFileSync(caConfig,'[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=Fixture-only CA\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n');
  fs.writeFileSync(serverConfig,'[server]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:pg-fixture.invalid\n');
  for(const name of ['ca','wrong-ca']){
   openssl(['ecparam','-name','prime256v1','-genkey','-noout','-out',key(name)]);
   openssl(['req','-new','-x509','-sha256','-key',key(name),'-days','1','-config',caConfig,'-out',cert(name)]);
   fs.chmodSync(key(name),0o600);
  }
  openssl(['ecparam','-name','prime256v1','-genkey','-noout','-out',key('server')]);
  openssl(['req','-new','-key',key('server'),'-subj','/CN=pg-fixture.invalid','-out',csr]);
  openssl(['x509','-req','-sha256','-in',csr,'-CA',cert('ca'),'-CAkey',key('ca'),'-set_serial','1','-days','1','-extfile',serverConfig,'-extensions','server','-out',cert('server')]);fs.chmodSync(key('server'),0o600);
  const caPem=fs.readFileSync(cert('ca'),'utf8'),wrongCaPem=fs.readFileSync(cert('wrong-ca'),'utf8');
  tlsPolicy={caPem,caSha256:hash(caPem),serverName:'pg-fixture.invalid',wrongCaPem};
  const hba=path.join(data,'pg_hba.conf');assert(['scram-sha-256','trust','password'].includes(authMethod));
  fs.writeFileSync(hba,'local all all trust\n'+(tlsEnabled?'hostssl':'host')+' atomic_message_shadow_fixture fixture_tls 127.0.0.1/32 '+authMethod+'\n',{mode:0o600});
  const sslOptions=tlsEnabled?` -c ssl=on -c ssl_cert_file='${cert('server')}' -c ssl_key_file='${key('server')}'`:' -c ssl=off';
  run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses=127.0.0.1 -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB${sslOptions}`,'-w','start']);started=true;
  const tcpOptions={...options,host:'127.0.0.1',user:role,password:'synthetic-fixture-password-only',
   ssl:tlsEnabled?{ca:caPem,servername:'pg-fixture.invalid',rejectUnauthorized:true,minVersion:'TLSv1.2'}:false};
  pool=new Pool(tcpOptions);return pool;
 }
 return {pool,scope,env,input,journal,census,enableSyntheticTcp,tlsPolicy:()=>tlsPolicy};
}
function rejects(p,code){return assert.rejects(p,e=>e.code==='atomic_message_shadow_'+code&&e.message==='Atomic message shadow operation refused');}
function proxyPool(pool,intercept){
 return {options:pool.options,connect:async()=>{const c=await pool.connect();return {query:(q,a)=>intercept(c,q,a),release:destroy=>c.release(destroy)};}};
}
test('real PG16 all ten families, same serializable transaction locks, one commit and distinct physical verify',async t=>{
 assert(!Object.keys(require.cache).some(p=>p.endsWith('/server/db.js')),'No default application DB pool imported');
 const f=await fixture(t);let writePid=null,commitCount=0,observedLocks=false;
 const target=proxyPool(f.pool,async(c,q,a)=>{
  if(/^COMMIT$/.test(q))commitCount++;
  if(/^\s*(INSERT INTO|UPDATE)\b/.test(q)){
   const {rows:[r]}=await c.query("SELECT pg_backend_pid() pid,current_setting('transaction_isolation') isolation");
   assert.equal(r.isolation,'serializable');if(writePid===null)writePid=r.pid;assert.equal(r.pid,writePid);
   if(!observedLocks){
    const lock=(await c.query(`SELECT cls.relname,l.mode FROM pg_locks l JOIN pg_class cls ON cls.oid=l.relation
      JOIN pg_namespace n ON n.oid=cls.relnamespace WHERE l.pid=pg_backend_pid() AND l.granted AND n.nspname='public'
      AND l.mode IN ('ShareRowExclusiveLock','ShareLock')`)).rows;
    assert.equal(lock.filter(x=>x.mode==='ShareRowExclusiveLock').length,17);assert.equal(lock.filter(x=>x.mode==='ShareLock'&&['users','_migrations'].includes(x.relname)).length,2);
    const other=await f.pool.connect();try{
     await other.query('BEGIN');await other.query("SET LOCAL lock_timeout='100ms'");
     await assert.rejects(other.query("UPDATE msg_support_transcripts SET redacted_text='must not happen'"),e=>e.code==='55P03');
     await other.query('ROLLBACK');
    }finally{other.release(true);}
    observedLocks=true;
   }
  }
  return c.query(q,a);
 });
 const result=await runAtomicMessageShadowFixture({...f.input,pool:target});
 assert.equal(result.reports.length,10);assert.equal(result.totalVerified,11);assert.equal(result.reports.reduce((n,r)=>n+r.staged,0),11);
 assert.equal(commitCount,1);assert(observedLocks);assert.equal(result.independentPhysicalReadback,true);assert.equal(result.productionChanged,false);
 assert(!JSON.stringify(result).includes('fixture body'));assert.deepEqual(f.journal(),[['reserved','commit-entering','committed','verified']]);
 const after=await f.census();for(const [family,before] of Object.entries(f.input.expectedCensus)){
  assert.equal(after[family].sourceDigest,before.sourceDigest);assert.equal(after[family].shadowRows,before.sourceRows);
 }
 assert.equal((await f.pool.query('SELECT body FROM notifications WHERE id=2')).rows[0].body,'Untouched non-message');
 await rejects(runAtomicMessageShadowFixture(f.input),'journal_refused_or_replay');
});
test('late family trigger failure leaves all ten unmodified and cannot replay even known rollback',async t=>{
 const f=await fixture(t);
 await f.pool.query(`CREATE FUNCTION refuse_last_shadow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic fixture'; END $$;
 CREATE TRIGGER refuse_last BEFORE INSERT ON support_transcript_content_envelopes FOR EACH ROW EXECUTE FUNCTION refuse_last_shadow()`);
 await rejects(runAtomicMessageShadowFixture(f.input),'family_incomplete');
 assert.deepEqual(await f.census(),f.input.expectedCensus);assert.deepEqual(f.journal(),[['reserved','aborted']]);
 assert(!fs.existsSync(path.join(f.input.journalDirectory,'atomic-message-shadow.lock')));
 await rejects(runAtomicMessageShadowFixture(f.input),'journal_refused_or_replay');
});
test('changed census, unsupported key state, source mutation and live entry refuse',async t=>{
 const f=await fixture(t);
 await assert.rejects(runLiveAtomicMessageShadowBackfill({actualOwnerAuthorized:true}),{code:'atomic_message_owner_refused'});
 await rejects(runAtomicMessageShadowFixture({...f.input,expectedMessagingKeyId:'messaging-bootstrap-1'}),'invalid_keyring');
 assert.deepEqual(f.journal(),[]);
 await f.pool.query("UPDATE messages SET metadata='{\"changed\":true}'");
 await rejects(runAtomicMessageShadowFixture(f.input),'census_changed');assert((await f.census()).messages.shadowRows===0);
 const expected=await f.census();
 await f.pool.query(`CREATE FUNCTION fixture_side_effect() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE messages SET metadata='{"unapproved":true}' WHERE id=(SELECT id FROM messages LIMIT 1); RETURN NEW; END $$;
 CREATE TRIGGER side_effect AFTER INSERT ON support_transcript_content_envelopes FOR EACH ROW EXECUTE FUNCTION fixture_side_effect()`);
 await rejects(runAtomicMessageShadowFixture({...f.input,expectedCensus:expected}),'census_changed');
 assert.deepEqual(await f.census(),expected);
});
test('actual COMMIT with lost acknowledgment leaves entering+ambiguous and refuses replay, no false rollback claim',async t=>{
 const f=await fixture(t),p=proxyPool(f.pool,async(c,q,a)=>{
  const result=await c.query(q,a);if(q==='COMMIT')throw Error('synthetic lost commit reply');return result;
 });
 await rejects(runAtomicMessageShadowFixture({...f.input,pool:p}),'reconciliation_required');
 assert.deepEqual(f.journal(),[['reserved','commit-entering','ambiguous']]);
 assert(fs.existsSync(path.join(f.input.journalDirectory,'atomic-message-shadow.lock')));
 const after=await f.census();for(const [k,before] of Object.entries(f.input.expectedCensus)){
  assert.equal(after[k].sourceDigest,before.sourceDigest);assert.equal(after[k].shadowRows,before.sourceRows);
 }
 await rejects(runAtomicMessageShadowFixture(f.input),'journal_refused_or_replay');
});

test('deferred unrelated trigger mutation is forced before commit and all families roll back',async t=>{
 const f=await fixture(t);
 await f.pool.query(`ALTER TABLE users ADD COLUMN fixture_marker text;
 CREATE FUNCTION deferred_unrelated_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE users SET fixture_marker='synthetic side effect'; RETURN NEW; END $$;
 CREATE CONSTRAINT TRIGGER deferred_side_effect AFTER INSERT ON support_transcript_content_envelopes
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION deferred_unrelated_write()`);
 await rejects(runAtomicMessageShadowFixture(f.input),'unexpected_write');
 assert.deepEqual(await f.census(),f.input.expectedCensus);
 assert.equal((await f.pool.query('SELECT count(*)::int n FROM users WHERE fixture_marker IS NOT NULL')).rows[0].n,0);
});
test('capped census and partial existing shadow are not eligible for initial coordinator',async t=>{
 const f=await fixture(t);
 await f.pool.query("INSERT INTO messages SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,conversation_id,sender_id,message_type,client_message_id,content,deleted_at,metadata FROM messages CROSS JOIN generate_series(100,199) i");
 await rejects(f.census(),'count_cap');
 // Restore original one row; a synthetic valid shadow now needs separate
 // reviewed reconciliation, never the initial-only coordinator.
 await f.pool.query("DELETE FROM messages WHERE id<>$1",[uuid(4)]);
 await f.pool.query("INSERT INTO message_content_envelopes VALUES($1,'synthetic fixture opaque',2,NOW())",[uuid(4)]);
 const occupied=await f.census();assert.equal(occupied.messages.shadowRows,1);
 await rejects(runAtomicMessageShadowFixture({...f.input,expectedCensus:occupied}),'invalid_census');
 assert.deepEqual(f.journal(),[]);
});
test('reused physical readback session cannot claim verification after a real commit',async t=>{
 const f=await fixture(t);let committed=false,first=null;
 const p={options:f.pool.options,connect:async()=>{
  const c=await f.pool.connect(),pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  if(first===null)first=pid;else assert.equal(pid,first); // intentionally reuse same physical session
  return {query:async(q,a)=>{const r=await c.query(q,a);if(q==='COMMIT')committed=true;return r;},
   release:()=>c.release(false)};
 }};
 await rejects(runAtomicMessageShadowFixture({...f.input,pool:p}),'reconciliation_required');
 assert(committed);assert.deepEqual(f.journal(),[['reserved','commit-entering','committed','ambiguous']]);
 assert.equal((await f.census()).messages.shadowRows,1);
});

function canonicalOwner(x){if(x===null||typeof x!=='object')return JSON.stringify(x);if(Array.isArray(x))return '['+x.map(canonicalOwner).join(',')+']';return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonicalOwner(x[k])).join(',')+'}';}
function signOwner(x,key){const body=canonicalOwner(x);return {body,signature:crypto.sign(null,Buffer.from(body),key).toString('base64')};}
async function ownerFixture(t,tcp=false,authMethod,tlsEnabled=true,directSocket=false){
 const f=await fixture(t);if(tcp)f.pool=await f.enableSyntheticTcp(authMethod,tlsEnabled);
 const {rows:[r]}=await f.pool.query(`SELECT (pg_control_system()).system_identifier::text cluster_id,(SELECT oid::text FROM pg_database WHERE datname=current_database()) db_oid,to_char(pg_postmaster_start_time() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') started`);
 if(tcp){
  const {rows:[acl]}=await f.pool.query(`SELECT current_user=session_user AS direct_login,NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolinherit AS restricted,
    NOT has_table_privilege(current_user,'public.messages','DELETE,TRUNCATE,INSERT,TRIGGER') AS source_deny,
    NOT has_table_privilege(current_user,'public.message_content_envelopes','DELETE,TRUNCATE,TRIGGER') AS shadow_deny,
    has_table_privilege(current_user,'public.message_content_envelopes','INSERT') AS shadow_insert,
    EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.roleid WHERE m.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND g.rolname='pg_read_all_settings' AND m.inherit_option AND NOT m.set_option AND NOT m.admin_option) AS exact_settings_read
    FROM pg_roles WHERE rolname=current_user`);
  assert.deepEqual(acl,{direct_login:true,restricted:true,source_deny:true,shadow_deny:true,shadow_insert:true,exact_settings_read:true});
 }
 // Fixture pool may retain an idle physical connection; destroy it before
 // authorizing and replace with the same exact socket-only pool options.
 const opts={...f.pool.options};await f.pool.end();f.pool.end=async()=>{};const pool=tcp||directSocket?null:new Pool(opts);if(pool)t.after(()=>pool.end());
 const owner=crypto.generateKeyPairSync('ed25519'),fence=crypto.generateKeyPairSync('ed25519'),pub=k=>k.publicKey.export({format:'pem',type:'spki'}).toString();
 const p={sourceSha:'54fdea56df47b087d02b669b2d30540df84a97f7',backupSha256:hash('synthetic-backup'),keyringSha256:hash(f.env.OXSTEED_DEK_KEYRING),purpose:'messaging',messagingKeyId:f.input.expectedMessagingKeyId,scope:f.scope,target:{clusterId:r.cluster_id,databaseOid:r.db_oid,host:opts.host,port:opts.port,transport:tcp?'synthetic-loopback-tls':'socket',postmasterStartedAt:r.started,hostBinding:null,tls:tcp?{caPem:f.tlsPolicy().caPem,caSha256:f.tlsPolicy().caSha256,serverName:f.tlsPolicy().serverName}:null,socketAuth:null},leases:['synthetic-app-fence','synthetic-worker-fence'],ownerPublicKey:pub(owner),fencePublicKey:pub(fence),journalDirectory:f.input.journalDirectory,questionSha256:hash('synthetic-question'),answerSha256:hash('synthetic-answer'),maxRows:139,coreSha256:hash('synthetic-core'),adapterSha256:hash('synthetic-adapter')};
 const issuedAt=Date.now(),expiresAt=issuedAt+120000;
 const body={contract:'atomic-message-owner-v1',sourceSha:p.sourceSha,backupSha256:p.backupSha256,keyringSha256:p.keyringSha256,purposes:['messaging'],messagingKeyId:p.messagingKeyId,censusSha256:hash(canonicalOwner(f.input.expectedCensus)),maxRows:139,totalRows:11,questionSha256:p.questionSha256,answerSha256:p.answerSha256,nonce:hash('nonce'),issuedAt,expiresAt,scopeSha256:hash(canonicalOwner(p.scope)),targetSha256:hash(canonicalOwner(p.target)),policySha256:hash(canonicalOwner(p))};
 const phases=[];
 function reply(challenge){phases.push(challenge.phase);if(challenge.physical){assert.equal(challenge.physical.tlsVerified,tcp);if(tcp)assert(['TLSv1.2','TLSv1.3'].includes(challenge.physical.tlsVersion));else assert.equal(challenge.physical.tlsVersion,null);}const t=Date.now();return signOwner({challengeSha256:hash(canonicalOwner(challenge)),leaseId:hash('synthetic-held-lease'),heldLeases:p.leases,writersAbsent:true,issuedAt:t,expiresAt:t+15000,hostFenceSha256:null},fence.privateKey);}
 const input={pool,approval:signOwner(body,owner.privateKey),challengeFence:reply,expectedCensus:f.input.expectedCensus,env:f.env,expectedMessagingKeyId:p.messagingKeyId,databasePassword:tcp?Buffer.from('synthetic-fixture-password-only'):null};
 return {f,p,input,body,owner,fence,phases,reply};
}
test('separate synthetic signed owner authority actual PG16, six fresh fence challenges and distinct readback',async t=>{
 const a=await ownerFixture(t);
 const result=await runSyntheticOwnerAtomicMessageShadowBackfill(a.input,a.p);
 assert.equal(result.totalVerified,11);assert.equal(result.actualOwnerAuthorized,false);assert.equal(result.fixtureOnly,true);
 assert.deepEqual(a.phases,['reserve','connected','locked','precommit','readback-connected','readback-verified']);
 await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill(a.input,a.p),{code:'atomic_message_shadow_journal_refused_or_replay'});
});
test('signed owner/fence denial: wrong purpose/nonce/count/policy, stale challenge',async t=>{
 const a=await ownerFixture(t);
 for(const change of [{totalRows:12},{purposes:['contact']},{nonce:'bad'},{questionSha256:hash('wrong')},{expiresAt:Date.now()-1}]){
  await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill({...a.input,approval:signOwner({...a.body,...change},a.owner.privateKey)},a.p),{code:'atomic_message_owner_refused'});
 }
 let old;await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill({...a.input,challengeFence:challenge=>{old??=a.reply(challenge);return old;}},a.p));
 assert.deepEqual(a.f.journal(),[['reserved','aborted']]);
});

test('signed lease cannot override actual physical writer absence, before any staging',async t=>{
 const a=await ownerFixture(t);const other=await a.input.pool.connect();
 try{await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill(a.input,a.p),{code:'atomic_message_shadow_fixture_refused'});
 assert.deepEqual(a.f.journal(),[['reserved','aborted']]);assert.deepEqual(a.phases,['reserve']);
 const {rows:[r]}=await other.query('SELECT count(*)::int n FROM message_content_envelopes');assert.equal(r.n,0);
 }finally{other.release(true);}
});

test('real disposable PG16 verified TLS + SCRAM-PLUS restricted login and exact physical identity, only synthetic policy',async t=>{
 const a=await ownerFixture(t,true);
 const result=await runSyntheticOwnerAtomicMessageShadowBackfill(a.input,a.p);
 assert.equal(result.totalVerified,11);assert.equal(result.actualOwnerAuthorized,false);assert.equal(result.fixtureOnly,true);
 assert.deepEqual(a.phases,['reserve','connected','locked','precommit','readback-connected','readback-verified']);
});
test('TCP policy refuses generic/external/DNS/production transport and wrong password before mutation',async t=>{
 const a=await ownerFixture(t,true);
 for(const host of ['8.8.8.8','localhost','127.0.0.2','169.254.169.254']){
  await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill(a.input,{...a.p,target:{...a.p.target,host}}),{code:'atomic_message_owner_refused'});
 }
 await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill(a.input,{...a.p,target:{...a.p.target,transport:'private-docker-tls'}}),{code:'atomic_message_owner_refused'});
 await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill({...a.input,databasePassword:Buffer.from('wrong-fixture-password')},a.p),{code:'atomic_message_shadow_fixture_refused'});
 assert.deepEqual(a.f.journal(),[['reserved','aborted']]);assert.deepEqual(a.phases,['reserve']);
});

test('TCP requires actual SCRAM, refuses trust and cleartext PostgreSQL authentication',async t=>{
 for(const method of ['trust','password'])await t.test(method,async t=>{
  const a=await ownerFixture(t,true,method);
  await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill(a.input,a.p),{code:'atomic_message_shadow_fixture_refused'});
  assert.deepEqual(a.f.journal(),[['reserved','aborted']]);assert.deepEqual(a.phases,['reserve']);
 });
});

test('fresh correctly signed TLS policy rejects wrong CA, wrong SAN and server SSL downgrade before mutation',async t=>{
 for(const mode of ['wrong-ca','wrong-hostname','tls-downgrade'])await t.test(mode,async t=>{
  const a=await ownerFixture(t,true,'scram-sha-256',mode!=='tls-downgrade');
  const policyTls={...a.p.target.tls};
  if(mode==='wrong-ca'){policyTls.caPem=a.f.tlsPolicy().wrongCaPem;policyTls.caSha256=hash(policyTls.caPem);}
  if(mode==='wrong-hostname')policyTls.serverName='wrong-fixture.invalid';
  const p={...a.p,target:{...a.p.target,tls:policyTls}};
  const body={...a.body,targetSha256:hash(canonicalOwner(p.target)),policySha256:hash(canonicalOwner(p))};
  await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill({...a.input,approval:signOwner(body,a.owner.privateKey)},p),{code:'atomic_message_shadow_fixture_refused'});
  assert.deepEqual(a.f.journal(),[['reserved','aborted']]);assert.deepEqual(a.phases,['reserve']);
 });
});

test('legacy plaintext TCP policy or absent/changed CA pin refuses before reservation',async t=>{
 const a=await ownerFixture(t,true);
 for(const target of [{...a.p.target,transport:'synthetic-loopback-tcp'},{...a.p.target,tls:null},{...a.p.target,tls:{...a.p.target.tls,caSha256:hash('wrong-pin')}}]){
  const p={...a.p,target},body={...a.body,targetSha256:hash(canonicalOwner(target)),policySha256:hash(canonicalOwner(p))};
  await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill({...a.input,approval:signOwner(body,a.owner.privateKey)},p),{code:'atomic_message_owner_refused'});
 }
 assert.deepEqual(a.f.journal(),[]);assert.deepEqual(a.phases,[]);
});

test('exact private socket factory with no listener is supported; permissive directory or missing explicit socket policy refused',async t=>{
 const a=await ownerFixture(t,false,undefined,true,true);
 assert.equal(a.input.pool,null);
 const mode=fs.statSync(a.p.target.host).mode&0o777;
 try{
  fs.chmodSync(a.p.target.host,0o770);
  await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill(a.input,a.p),{code:'atomic_message_owner_refused'});
 }finally{fs.chmodSync(a.p.target.host,mode);}
 assert.deepEqual(a.f.journal(),[]);assert.deepEqual(a.phases,[]);
 const {tls:omitted,...oldTarget}=a.p.target;
 const old={...a.p,target:oldTarget},body={...a.body,targetSha256:hash(canonicalOwner(oldTarget)),policySha256:hash(canonicalOwner(old))};
 await assert.rejects(runSyntheticOwnerAtomicMessageShadowBackfill({...a.input,approval:signOwner(body,a.owner.privateKey)},old),{code:'atomic_message_owner_refused'});
 const result=await runSyntheticOwnerAtomicMessageShadowBackfill(a.input,a.p);
 assert.equal(result.totalVerified,11);assert.equal(result.fixtureOnly,true);
 assert.deepEqual(a.phases,['reserve','connected','locked','precommit','readback-connected','readback-verified']);
});
