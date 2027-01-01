'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net');
const {Client,Pool}=require('pg');
const family=require('../security/mediaVerificationDetails');
const {encodeBoundDetails,decodeBoundDetails,planOwnerBoundBackfill,encodeDetails,proveExactOneNote,lockWriteActor,proveWrittenRequest}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'35'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'mediafixture'}));
const OWNER='synthetic_media_owner',WRITER='synthetic_media_stage',LEGACY='synthetic_media_other',MAINT='synthetic_media_maintenance',DB='synthetic_media_fixture';
const uid='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',c='10000000-0000-4000-8000-000000000003',d='10000000-0000-4000-8000-000000000004';
const notes={notes:'Synthetic private review note'};
function executable(name){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin),'Provide absolute PG16_BIN_DIR');return path.join(bin,name);}
function command(name,args){return execFileSync(executable(name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function freePort(){
 const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
const password=()=>randomBytes(32).toString('hex');
function migration(file){return fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8');}
async function verifyConnection(client,dir,role,database){
 const {rows:[r]}=await client.query("SELECT current_database() db,current_user role,host(inet_server_addr()) addr,current_setting('server_version_num')::int v");
 assert.equal(r.db,database);assert.equal(r.role,role);assert.equal(r.addr,'127.0.0.1');
 assert(r.v>=160000&&r.v<170000);
 if(role===OWNER){const {rows:[d]}=await client.query('SHOW data_directory');assert.equal(fs.realpathSync(d.data_directory),fs.realpathSync(dir));}
}
async function main(){
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-native-media-details.'));
 fs.chmodSync(root,0o700);
 const dir=path.join(root,'data'),pwfile=path.join(root,'synthetic-pw'),port=await freePort();
 const secrets={[OWNER]:password(),[WRITER]:password(),[LEGACY]:password(),[MAINT]:password()};
 fs.writeFileSync(pwfile,secrets[OWNER]+'\n',{mode:0o600});
 let startAttempted=false,stopped=false;const connections=[];
 async function connect(role,database){
  const client=new Client({host:'127.0.0.1',port,user:role,password:secrets[role],database,ssl:false,connectionTimeoutMillis:3000,query_timeout:10000,statement_timeout:8000});
  await client.connect();connections.push(client);await verifyConnection(client,dir,role,database);return client;
 }
 try {
  command('initdb',['-D',dir,'--username='+OWNER,'--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);
  fs.unlinkSync(pwfile);
  startAttempted=true;
  command('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${root} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);
  const admin=await connect(OWNER,'postgres');
  await admin.query('CREATE DATABASE '+DB);
  for(const role of [WRITER,LEGACY])await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${secrets[role]}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
  const owner=await connect(OWNER,DB),stage=await connect(WRITER,DB),legacy=await connect(LEGACY,DB);
  await admin.query(`CREATE ROLE ${MAINT} LOGIN PASSWORD '${secrets[MAINT]}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS`);
  const {rows:actualRoles}=await owner.query('SELECT pid,usename,datname FROM pg_stat_activity WHERE pid=ANY($1::int[]) ORDER BY usename',[[stage.processID,legacy.processID]]);
  assert.deepEqual(actualRoles,[{pid:legacy.processID,usename:LEGACY,datname:DB},{pid:stage.processID,usename:WRITER,datname:DB}]);


  await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await owner.query('CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,pseudonymized_at timestamptz,is_active boolean NOT NULL DEFAULT true);CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,deleted_at timestamptz);CREATE TABLE food_restaurants(id bigint PRIMARY KEY,owner_user_id uuid,status text)');
  await owner.query(migration('737_oxsteed_media_verification_requests.sql'));
  await owner.query('ALTER TABLE media_verification_requests ENABLE ROW LEVEL SECURITY');
  for(const [role,scope] of [[WRITER,uid],[LEGACY,other]]){
   await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,UPDATE(details) ON media_verification_requests TO ${role};
    CREATE POLICY p_${role} ON media_verification_requests TO ${role} USING (requester_user_id='${scope}'::uuid) WITH CHECK (requester_user_id='${scope}'::uuid)`);
  }
  await owner.query('INSERT INTO users(id) VALUES($1),($2)',[uid,other]);
  await owner.query("INSERT INTO food_restaurants VALUES(7,$1,'active'),(9,$2,'active')",[uid,other]);
  await owner.query(`GRANT USAGE ON SCHEMA public TO ${MAINT};GRANT SELECT,UPDATE ON media_verification_requests TO ${MAINT};GRANT SELECT,UPDATE(id) ON users,businesses,food_restaurants TO ${MAINT}`);
  const old=encodeDetails(notes,c,{active:true,env});
  for(const [id,subject,entity,details] of [[a,uid,'7',notes],[b,other,'9',notes],[c,uid,'8',old],[d,uid,'9',{notes:{private:'synthetic'}}]]){
   await owner.query('INSERT INTO media_verification_requests(id,requester_user_id,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5::jsonb)',[id,subject,'restaurant',entity,JSON.stringify(details)]);
  }
  const read=async(client,id)=>(await client.query('SELECT id,requester_user_id,entity_type,entity_id,details,status,updated_at::text FROM media_verification_requests WHERE id=$1',[id])).rows[0];
  // Restricted application-role active-writer rehearsal: actor/entity
  // locks and exact persisted typed receipt in its own transaction.
  await owner.query(`GRANT SELECT(id,is_active,deleted_at,pseudonymized_at),UPDATE(id) ON public.users TO ${WRITER};
   GRANT SELECT(id,owner_user_id,status),UPDATE(id) ON public.food_restaurants TO ${WRITER}`);
  await stage.query('BEGIN');try{
   assert.equal(await lockWriteActor(stage,uid),true);
   assert.equal(await lockWriteActor(stage,'00000000-0000-4000-8000-000000000099'),false);
   const entity=await stage.query("SELECT id::text FROM public.food_restaurants WHERE id=7 AND owner_user_id=$1 AND status<>'suspended' FOR SHARE",[uid]);
   assert.equal(entity.rowCount,1);
   await owner.query('BEGIN');
   await assert.rejects(owner.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE NOWAIT',[uid]),e=>e.code==='55P03');
   await owner.query('ROLLBACK');
   await owner.query('BEGIN');
   await assert.rejects(owner.query('SELECT 1 FROM food_restaurants WHERE id=7 FOR UPDATE NOWAIT'),e=>e.code==='55P03');
   await owner.query('ROLLBACK');
   const current=await read(stage,a),scope={id:a,requester_user_id:uid,entity_type:'restaurant',entity_id:'7'};
   const typed=encodeBoundDetails(notes,scope,env);
   const {rows:[saved]}=await stage.query('UPDATE media_verification_requests SET details=$2 WHERE id=$1 RETURNING id,requester_user_id,entity_type,entity_id,details,status',[a,JSON.stringify(typed)]);
   assert.deepEqual(proveWrittenRequest(saved,scope,notes,env).details,notes);
   for(const bad of [{...saved,status:'withdrawn'},{...saved,entity_id:'9'},{...saved,details:notes},{...saved,details:encodeBoundDetails({notes:'other synthetic'},scope,env)},{...saved,details:{notes:{'$encPath':'invalid'}}}]){
    assert.throws(()=>proveWrittenRequest(bad,scope,notes,env));
   }
   assert.deepEqual(proveWrittenRequest({...saved,details:{}},scope,{},env).details,{});
   assert.throws(()=>proveWrittenRequest({...saved,details:null},scope,{},env));
   // A trigger-mutated persisted result is detected before COMMIT; rollback
   // restores existing plaintext and timestamps (no false-success request).
   const rotated={OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:JSON.stringify([
    ...generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'writefixture2'}),
    ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))])};
   assert.throws(()=>proveWrittenRequest(saved,scope,notes,rotated));
  }finally{await stage.query('ROLLBACK');}
  assert.deepEqual((await read(stage,a)).details,notes);
  await owner.query(`CREATE FUNCTION synthetic_writer_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.details=jsonb_build_object('notes','synthetic wrong');RETURN NEW;END$$;
    CREATE TRIGGER synthetic_writer_drift BEFORE UPDATE OF details ON media_verification_requests FOR EACH ROW EXECUTE FUNCTION synthetic_writer_drift()`);
  await stage.query('BEGIN');try{
   const scope={id:a,requester_user_id:uid,entity_type:'restaurant',entity_id:'7'};
   const typed=encodeBoundDetails(notes,scope,env);
   const {rows:[drift]}=await stage.query('UPDATE media_verification_requests SET details=$2 WHERE id=$1 RETURNING id,requester_user_id,entity_type,entity_id,details,status',[a,JSON.stringify(typed)]);
   assert.throws(()=>proveWrittenRequest(drift,scope,notes,env));
  }finally{await stage.query('ROLLBACK');}
  await owner.query('DROP TRIGGER synthetic_writer_drift ON media_verification_requests; DROP FUNCTION synthetic_writer_drift()');
  assert.deepEqual((await read(stage,a)).details,notes);
  await owner.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[uid]);
  await stage.query('BEGIN');try{assert.equal(await lockWriteActor(stage,uid),false);}finally{await stage.query('ROLLBACK');}
  await owner.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[uid]);
  // Execute actual controller create/duplicate/resubmit branches with its
  // synthetic restricted LOGIN and actual literal-active runtime security
  // module. Only unrelated process integrations are replaced; SQL is real.
  await owner.query(`ALTER TABLE public.food_restaurants ADD COLUMN display_name text DEFAULT 'Synthetic entity', ADD COLUMN is_verified boolean DEFAULT false;
    GRANT SELECT(display_name,is_verified) ON public.food_restaurants TO ${WRITER};
    GRANT INSERT(id,requester_user_id,entity_type,entity_id,details),
      UPDATE(status,reviewer_note,reviewed_by,reviewed_at,submitted_at,updated_at) ON public.media_verification_requests TO ${WRITER}`);
  await owner.query("INSERT INTO food_restaurants(id,owner_user_id,status) VALUES(11,$1,'active')",[uid]);
  const routePool=new Pool({host:'127.0.0.1',port,user:WRITER,password:secrets[WRITER],database:DB,ssl:false,max:1});
  const previousEnv=process.env;process.env={...previousEnv,...env};
  try{
   const Module=require('node:module'),originalLoad=Module._load;
   Module._load=function(request,parentNode,...args){
    if(parentNode?.filename.endsWith('/controllers/mediaVerificationController.js')){
     if(request==='../db')return routePool;
     if(request==='../security/userContactRead')return {userContactRead:{encrypted:false}};
     if(request==='../utils/logger')return {error(){}};
     if(request==='../utils/mediaError')return {sendMediaError:(res)=>res.status(500).json({error:'synthetic fixture error'})};
     if(request==='../utils/storage')return {normalizeStoredPublicUrl:v=>v};
     if(request==='../utils/diditGate')return {isDiditVerificationFresh:()=>true};
    }
    return originalLoad.call(this,request,parentNode,...args);
   };
   let controller;try{controller=require('../controllers/mediaVerificationController');}finally{Module._load=originalLoad;}
   const call=async(note,{entityId='11',userId=uid}={})=>{
    const response={code:200,status(n){this.code=n;return this;},json(v){this.body=v;return this;}};
    await controller.createRequest({user:{id:userId},body:{entity_type:'restaurant',entity_id:entityId,details:{notes:note}}},response);
    return response;
   };
   assert.deepEqual([family.WRITE_ACTIVE,family.STRICT_READ_ACTIVE,family.BACKFILL_ACTIVE,family.EXACT_MAINTENANCE_ACTIVE],[true,true,false,false]);
   // Exact existing plaintext duplicate has different semantics in the two
   // releases: writer-first still reads legacy; strict never returns it.
   const legacyDuplicate=await call('Synthetic duplicate',{entityId:'7'});
   assert.equal(legacyDuplicate.code,500);
   assert(!JSON.stringify(legacyDuplicate.body).includes(notes.notes));
   assert.equal((await call('Synthetic wrong entity',{entityId:'9'})).code,404);
   await owner.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[uid]);
   assert.equal((await call('Synthetic erased actor')).code,404);
   await owner.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[uid]);
   await owner.query(`CREATE FUNCTION synthetic_typed_route_guard() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
    IF NOT ((NEW.details->'notes') ? '$encPath') THEN RAISE EXCEPTION 'synthetic plaintext note'; END IF;RETURN NEW;END$$;
    CREATE TRIGGER synthetic_typed_route_guard BEFORE INSERT OR UPDATE OF details ON media_verification_requests FOR EACH ROW EXECUTE FUNCTION synthetic_typed_route_guard()`);
   const created=await call('Synthetic route evidence');assert.equal(created.code,201);
   const routeId=created.body.request.id;assert.deepEqual(created.body.request.details,{notes:'Synthetic route evidence'});
   const duplicate=await call('Synthetic duplicate');assert.equal(duplicate.code,409);assert.deepEqual(duplicate.body.request.details,{notes:'Synthetic route evidence'});
   await owner.query("UPDATE media_verification_requests SET status='needs_changes' WHERE id=$1",[routeId]);
   const revised=await call('Synthetic revised route evidence');assert.equal(revised.code,201);assert.equal(revised.body.request.id,routeId);
   assert.deepEqual(revised.body.request.details,{notes:'Synthetic revised route evidence'});
   await owner.query("UPDATE media_verification_requests SET status='needs_changes' WHERE id=$1",[routeId]);
   const routeBefore=await read(owner,routeId);
   await owner.query(`CREATE FUNCTION synthetic_z_route_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
    NEW.details=jsonb_build_object('notes',jsonb_build_object('$encPath','invalid'));RETURN NEW;END$$;
    CREATE TRIGGER synthetic_z_route_drift BEFORE UPDATE OF details ON media_verification_requests FOR EACH ROW EXECUTE FUNCTION synthetic_z_route_drift()`);
   assert.equal((await call('Synthetic refused drift')).code,500);
   assert.deepEqual(await read(owner,routeId),routeBefore);
   await owner.query('DROP TRIGGER synthetic_z_route_drift ON media_verification_requests;DROP FUNCTION synthetic_z_route_drift();DROP TRIGGER synthetic_typed_route_guard ON media_verification_requests;DROP FUNCTION synthetic_typed_route_guard()');
   await owner.query('DELETE FROM media_verification_requests WHERE id=$1',[routeId]);
   console.log('PASS actual literal-active Media mounted-controller writer SQL, typed-only insert/retry/review resubmit, compatible duplicate read and precommit drift rollback');
  }finally{process.env=previousEnv;await routePool.end();}
  const before=await read(stage,a);
  assert.equal(await read(stage,b),undefined);assert.equal(await read(legacy,a),undefined);
  assert.deepEqual([family.WRITE_ACTIVE,family.STRICT_READ_ACTIVE,family.BACKFILL_ACTIVE,family.EXACT_MAINTENANCE_ACTIVE],[true,true,false,false]);
  const priorRuntimeEnv=process.env;process.env={...priorRuntimeEnv,...env};
  const activeWriter=family.writeDetails(notes,a,before);
  assert.deepEqual(family.readRequest({...before,details:activeWriter}).details,notes);
  assert.match(activeWriter.notes.$encPath,/^v2\.jsonb-mediafixture\./);assert(!JSON.stringify(activeWriter).includes(notes.notes));
  assert.throws(()=>family.readRequest({...before,id:b,details:activeWriter}),/authenticate/);
  assert.throws(()=>family.readRequest(before),/Owner-bound/);
  assert.throws(()=>decodeBoundDetails(before.details,before,{strict:true,env}),/Owner-bound/);
  assert.throws(()=>family.readRequest({...before,id:c,details:old}),/Owner-bound/);
  assert.throws(()=>decodeBoundDetails(old,{...before,id:c},{strict:true,env}),/Owner-bound/);
  process.env=priorRuntimeEnv;
  await assert.rejects(family.backfillOwnerDetails({query(){throw Error('must not query')}},{requesterUserId:uid}),/inactive/);
  const wrongScope=await planOwnerBoundBackfill(legacy,{requesterUserId:uid,apply:true,env});
  assert.equal(wrongScope.scanned,0);
  const dry=await planOwnerBoundBackfill(stage,{requesterUserId:uid,env});assert.equal(dry.pending,1);assert.equal(dry.quarantined,2);assert.equal(dry.rowOnly,1);
  await stage.query('BEGIN');
  const applied=await planOwnerBoundBackfill(stage,{requesterUserId:uid,apply:true,env});assert.equal(applied.converted,1);
  const captured=await read(stage,a),encoded=captured.details;
  assert(!JSON.stringify(encoded).includes(notes.notes));assert.deepEqual(decodeBoundDetails(encoded,before,{strict:true,env}),notes);
  // Actual production presentation helpers, using only fixture keys in
  // this disposable process, authenticate typed notes under current scope.
  const priorRuntimeEnv2=process.env;process.env={...priorRuntimeEnv2,...env};
  assert.deepEqual(family.readRequest(captured).details,notes);
  assert.deepEqual(family.readCenterRequest({request_id:a,request_details:encoded},before).request_details,notes);
  assert.throws(()=>family.readCenterRequest({request_id:a,request_details:encoded},{...before,requester_user_id:other}),/Cannot authenticate/);
  const emptyCenter={id:'7',request_id:null,request_details:null};
  assert.equal(family.readCenterRequest(emptyCenter,before),emptyCenter);
  assert.throws(()=>family.readRequest({...captured,entity_id:'9'}),/Cannot authenticate/);
  process.env=priorRuntimeEnv2;

  assert.equal(captured.updated_at,before.updated_at);assert.equal(captured.status,before.status);
  for(const wrong of [{id:b},{requester_user_id:other},{entity_type:'business'},{entity_id:'9'}]){
   assert.throws(()=>decodeBoundDetails(encoded,{...before,...wrong},{strict:true,env}),/Cannot authenticate/);
  }
  const wrongEnv={OXSTEED_KEK:'45'.repeat(32)};
  wrongEnv.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrongEnv.OXSTEED_KEK,version:'mediafixture'}));
  assert.throws(()=>decodeBoundDetails(encoded,before,{strict:true,env:wrongEnv}),/Cannot authenticate/);
  assert.throws(()=>decodeBoundDetails(old,{...before,id:c},{strict:true,env}),/Owner-bound/);
  assert.deepEqual(decodeBoundDetails(old,{...before,id:c},{strict:false,env}),notes);
  for(const details of [{notes:{private:'synthetic'}},{notes:'x',nested:{private:'synthetic'}},{notes:'\ud800'}]){
   assert.throws(()=>encodeBoundDetails(details,before,env),/Invalid|Unknown/);
  }
  await stage.query('ROLLBACK');assert.deepEqual(await read(stage,a),before);
  // Actual independent owner mutation races the maintenance scan, changing
  // the entity scope while preserving the original note. CAS must refuse.
  const raceAdapter={query:async(sql,params)=>{
   if(sql.startsWith('UPDATE'))await owner.query("UPDATE media_verification_requests SET entity_id='10' WHERE id=$1",[a]);
   return stage.query(sql,params);
  }};
  const race=await planOwnerBoundBackfill(raceAdapter,{requesterUserId:uid,apply:true,env});
  assert.equal(race.raced,1);assert.deepEqual((await read(stage,a)).details,notes);
  assert.equal((await read(stage,a)).entity_id,'10');
  const final=await planOwnerBoundBackfill(stage,{requesterUserId:uid,apply:true,env});assert.equal(final.converted,1);
  const saved=await read(stage,a);assert.deepEqual(decodeBoundDetails(saved.details,saved,{strict:true,env}),notes);
  assert.deepEqual((await read(owner,b)).details,notes);
  assert.deepEqual((await read(owner,c)).details,old);
  await owner.query('DELETE FROM users WHERE id=$1',[uid]);assert.equal(await read(owner,a),undefined);
  // Exactly one real-shaped row remains. Use dedicated actual LOGIN pools.
  const poolFor=role=>new Pool({host:'127.0.0.1',port,user:role,password:secrets[role],database:DB,ssl:false,max:1});
  const maintenance=poolFor(MAINT),filtered=poolFor(LEGACY);
  try{
   // Role identities are checked; no bypass role outside this fixture.
   for(const [pool,role] of [[maintenance,MAINT],[filtered,LEGACY]]){
    const client=await pool.connect();try{await verifyConnection(client,dir,role,DB);}finally{client.release();}
   }
   await assert.rejects(family.exactMediaNotesMaintenance({connect(){throw Error('must not connect')}},{apply:true}),/inactive/);
   await assert.rejects(proveExactOneNote(filtered,{apply:true,env}),/proof unavailable/);
   const original=await read(owner,b);
   const pre=await proveExactOneNote(maintenance,{apply:false,env});
   assert.deepEqual(pre,{total:1,converted:0,authenticatedCurrent:0,pending:1,rowOnly:0,activeKeyId:'jsonb-mediafixture',strictReady:false});
   assert.deepEqual(await read(owner,b),original);
   // Row-only or malformed historical marker cannot be treated as an
   // owner-bound receipt, and a wrong entity cannot satisfy ownership.
   const rowOnly=encodeDetails(notes,b,{active:true,env});
   await owner.query('UPDATE media_verification_requests SET details=$2::jsonb WHERE id=$1',[b,JSON.stringify(rowOnly)]);
   await assert.rejects(proveExactOneNote(maintenance,{apply:true,env}),/proof unavailable/);
   assert.deepEqual((await read(owner,b)).details,rowOnly);
   await owner.query('UPDATE media_verification_requests SET details=$2::jsonb WHERE id=$1',[b,JSON.stringify(notes)]);
   await owner.query('UPDATE food_restaurants SET owner_user_id=$1 WHERE id=9',[uid]);
   await assert.rejects(proveExactOneNote(maintenance,{apply:true,env}),/proof unavailable/);
   await owner.query('UPDATE food_restaurants SET owner_user_id=$1 WHERE id=9',[other]);
   // A synthetic database trigger simulates an unexpected update side
   // effect. Readback detects timestamp/status drift and rolls back both.
   await owner.query(`CREATE FUNCTION synthetic_bad_media_update() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.status='withdrawn'; RETURN NEW; END$$;
    CREATE TRIGGER synthetic_bad_media_update BEFORE UPDATE OF details ON media_verification_requests FOR EACH ROW EXECUTE FUNCTION synthetic_bad_media_update()`);
   await assert.rejects(proveExactOneNote(maintenance,{apply:true,env}),/proof unavailable/);
   assert.deepEqual(await read(owner,b),original);
   await owner.query('DROP TRIGGER synthetic_bad_media_update ON media_verification_requests;DROP FUNCTION synthetic_bad_media_update()');
   const receipt=await proveExactOneNote(maintenance,{apply:true,env});
   assert.deepEqual(receipt,{total:1,converted:1,authenticatedCurrent:1,pending:0,rowOnly:0,activeKeyId:'jsonb-mediafixture',strictReady:true});
   const rerun=await proveExactOneNote(maintenance,{apply:true,env});
   assert.equal(rerun.converted,0);assert.equal(rerun.strictReady,true);
   const after=await read(owner,b);
   assert.deepEqual(decodeBoundDetails(after.details,after,{strict:true,env}),notes);
   assert.equal(after.status,original.status);assert.equal(after.updated_at,original.updated_at);
   const rotated={OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:JSON.stringify([
    ...generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture2'}),
    ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))])};
   await assert.rejects(proveExactOneNote(maintenance,{apply:true,env:rotated}),/proof unavailable/);
   assert.deepEqual(await read(owner,b),after);
  }finally{await maintenance.end();await filtered.end();}

  console.log('PASS native media verification private notes: exact migration, restricted LOGIN owner RLS, owner/entity/path/key denial, legacy row-only quarantine, nested shape refusal, rollback, entity CAS, status/timestamp parity, cascade, exact one-row maintenance, current-generation receipt, drift rollback and idempotence, literal-active writer, pinned reader and maintenance OFF; strict codec/active actor and entity locks/exact precommit write receipt/trigger drift rollback verified separately');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic media verification proof failed:',error.code||error.name);process.exitCode=1;});
