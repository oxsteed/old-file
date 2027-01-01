'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net');
const {Client,Pool}=require('pg');
const family=require('../security/customer360ProfileJsonbInPlace');
const {convertCurrent,proveExactProfileCohort,openText}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'42'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'c360fixture'}));
const OWNER='synthetic_c360_owner',WRITER='synthetic_c360_stage',LEGACY='synthetic_c360_other',MAINT='synthetic_c360_maintenance',DB='synthetic_c360_fixture';
const uid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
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
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-native-c360-inplace.'));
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
  await owner.query('CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,pseudonymized_at timestamptz)');
  await owner.query(migration('20261103121000_customer360_summaries.sql'));
  // Minimal source projections used by the actual producer's derived SQL.
  // Other unavailable source tables exercise its existing savepoint fallback.
  await owner.query(`CREATE TABLE customer_events(id bigint PRIMARY KEY,customer_id uuid,occurred_at timestamptz,event_type text);
   CREATE TABLE customer_health_scores(customer_id uuid PRIMARY KEY,churn_band text,payment_band text,support_band text,computed_at timestamptz);
   CREATE TABLE customer_lifecycle(customer_id uuid PRIMARY KEY,stage text,stage_since timestamptz,transactions_90d int,computed_at timestamptz);
   CREATE TABLE customer_anomalies(customer_id uuid,kind text,status text);
   CREATE TABLE customer360_queue_items(customer_id uuid,topic text,status text,sla_breached_at timestamptz)`);
  await owner.query('ALTER TABLE customer360_summaries ENABLE ROW LEVEL SECURITY');
  for(const [role,scope] of [[WRITER,uid(1)],[LEGACY,uid(2)]]){
   await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,INSERT,UPDATE ON customer360_summaries TO ${role};
    GRANT SELECT ON users,customer_events,customer_health_scores,customer_lifecycle,customer_anomalies,customer360_queue_items TO ${role};
    CREATE POLICY p_${role} ON customer360_summaries TO ${role} USING (customer_id='${scope}'::uuid) WITH CHECK (customer_id='${scope}'::uuid)`);
  }
  await owner.query(`GRANT USAGE ON SCHEMA public TO ${MAINT};GRANT SELECT,UPDATE ON customer360_summaries TO ${MAINT};GRANT SELECT,UPDATE(id) ON users TO ${MAINT}`);
  for(let i=1;i<=12;i++)await owner.query('INSERT INTO users(id) VALUES($1)',[uid(i)]);
  await owner.query("INSERT INTO customer_events VALUES(9007199254740993,$1,NOW(),'synthetic')",[uid(1)]);
  await owner.query("INSERT INTO customer_health_scores VALUES($1,'low','high','medium',NOW())",[uid(1)]);
  await owner.query("INSERT INTO customer_lifecycle VALUES($1,'active',NOW(),3,NOW())",[uid(1)]);
  const pools=[];
  function poolFor(role){const p=new Pool({host:'127.0.0.1',port,user:role,password:secrets[role],database:DB,ssl:false,max:1});pools.push(p);return p;}
  const appPool=poolFor(WRITER),maint=poolFor(MAINT);
  try{
    // Only inject the fixture connection; use actual service/source SQL and
    // actual presentation and watermark code, without loading the live db.
    const Module=require('node:module'),originalLoad=Module._load;
    Module._load=function(request,parentNode,...rest){
      if(request==='../db'&&parentNode?.filename.endsWith('/services/customer360Summaries.js'))return appPool;
      return originalLoad.call(this,request,parentNode,...rest);
    };
    let service;try{service=require('../services/customer360Summaries');}finally{Module._load=originalLoad;}
    const computed=await service.computeOne(uid(1));assert.equal(computed.event_watermark,'9007199254740993');
    assert.equal(computed.summary.health.paymentBand,'high');
    assert.equal(service.staleness({...computed,dirty_since:null},'9007199254740994').state,'dirty');
    assert.equal(service.staleness({...computed,dirty_since:null},'9007199254740993').state,'fresh');
    assert.throws(()=>family.watermark(9007199254740992),/unavailable/);
    // Exact runtime branch under a disposable injected stage adapter; no
    // production source literal flips. The actual service executes every
    // SQL statement against its real restricted fixture LOGIN.
    await owner.query(`GRANT UPDATE(id) ON public.users TO ${WRITER}`);
    const adapter={...family,WRITE_PROFILE_PATHS_ACTIVE:true,
      lockActorIfStaged:family.testOnly.lockProfileActor,
      prepareWriteIfStaged:(client,id,model,summary,watermark)=>family.testOnly.prepareProfileWrite(client,id,model,summary,watermark,env),
      writeIfStaged:async(client,row,prepared)=>family.testOnly.proveProfileWrite(row,prepared,env),
      privateProfile:(row,options)=>family.privateProfile(row,{...options,strict:true,env})};
    delete require.cache[require.resolve('../services/customer360Summaries')];
    Module._load=function(request,parentNode,...rest){
      if(parentNode?.filename.endsWith('/services/customer360Summaries.js')){
       if(request==='../db')return appPool;
       if(request==='../security/customer360ProfileJsonbInPlace')return adapter;
      }
      return originalLoad.call(this,request,parentNode,...rest);
    };
    let protectedService;try{protectedService=require('../services/customer360Summaries');}finally{Module._load=originalLoad;}
    await owner.query('DELETE FROM customer360_summaries WHERE customer_id=$1',[uid(1)]);
    // Any plaintext private tuple, even an intermediate INSERT followed by
    // encryption in the same transaction, is rejected by this native guard.
    await owner.query(`CREATE FUNCTION synthetic_assert_typed_profile() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
     IF NOT ((NEW.summary->'health') ? '$encPath' AND (NEW.summary->'lifecycle') ? '$encPath') THEN
      RAISE EXCEPTION 'synthetic plaintext profile tuple'; END IF; RETURN NEW; END$$;
     CREATE TRIGGER synthetic_assert_typed_profile BEFORE INSERT OR UPDATE OF summary ON customer360_summaries FOR EACH ROW EXECUTE FUNCTION synthetic_assert_typed_profile()`);
    const strictInsert=await protectedService.computeOne(uid(1));
    assert.equal(strictInsert.event_watermark,'9007199254740993');
    assert.deepEqual(JSON.parse(openText(strictInsert,strictInsert.summary,env).health),computed.summary.health);
    assert.deepEqual(JSON.parse(openText(strictInsert,strictInsert.summary,env).lifecycle),computed.summary.lifecycle);
    assert(!JSON.stringify(strictInsert.summary).includes('paymentBand'));
    await owner.query("UPDATE customer360_summaries SET event_watermark=9007199254740999 WHERE customer_id=$1",[uid(1)]);
    const strictRecompute=await protectedService.computeOne(uid(1));
    assert.equal(strictRecompute.event_watermark,'9007199254740999');
    assert.deepEqual(JSON.parse(openText(strictRecompute,strictRecompute.summary,env).health),computed.summary.health);
    const shownStrict=await protectedService.present({row:strictRecompute,staleness:{state:'fresh'},computedNow:true},{can:async d=>d.key==='tickets'});
    assert.equal(shownStrict.health.paymentBand,undefined);assert.equal(shownStrict.health.supportBand,'medium');
    const rawBefore=(await owner.query('SELECT * FROM customer360_summaries WHERE customer_id=$1',[uid(1)])).rows[0];
    await owner.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[uid(1)]);
    assert.equal(await protectedService.computeOne(uid(1)),null);
    await owner.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[uid(1)]);
    await owner.query(`CREATE FUNCTION synthetic_z_drift_profile() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
      NEW.summary=jsonb_set(NEW.summary,'{health}',jsonb_build_object('$encPath','invalid'));RETURN NEW; END$$;
      CREATE TRIGGER synthetic_z_drift_profile BEFORE UPDATE OF summary ON customer360_summaries FOR EACH ROW EXECUTE FUNCTION synthetic_z_drift_profile()`);
    await assert.rejects(protectedService.computeOne(uid(1)),/unavailable/);
    assert.deepEqual((await owner.query('SELECT * FROM customer360_summaries WHERE customer_id=$1',[uid(1)])).rows[0],rawBefore);
    await owner.query('DROP TRIGGER synthetic_z_drift_profile ON customer360_summaries; DROP FUNCTION synthetic_z_drift_profile(); DROP TRIGGER synthetic_assert_typed_profile ON customer360_summaries; DROP FUNCTION synthetic_assert_typed_profile()');
    await owner.query('DELETE FROM customer360_summaries WHERE customer_id=$1',[uid(1)]);
    await service.computeOne(uid(1)); // restore legacy fixture only
    const sampleHealth=computed.summary.health,sampleLife=computed.summary.lifecycle;
    for(let i=2;i<=12;i++){
     const summary={sources:{},events:{n:i},anomalies:{},queues:{},health:sampleHealth,lifecycle:i<=8?sampleLife:null};
     await owner.query('INSERT INTO customer360_summaries(customer_id,model_version,summary,event_watermark) VALUES($1,$2,$3::jsonb,$4)',[uid(i),'c360-summary-v1',JSON.stringify(summary),'9007199254740993']);
    }
    const read=async(client,id)=>(await client.query(`SELECT *,extract(epoch FROM computed_at)::text AS computed_epoch FROM customer360_summaries WHERE customer_id=$1`,[id])).rows[0];
    const initial=await read(stage,uid(1));
    assert.equal(await read(stage,uid(2)),undefined);assert.equal(await read(legacy,uid(1)),undefined);
    await stage.query('BEGIN');await assert.rejects(convertCurrent(stage,uid(2),env),/unavailable/);await stage.query('ROLLBACK');
    await stage.query('BEGIN');const converted=await convertCurrent(stage,uid(1),env);assert(converted.converted);
    const encoded=converted.row.summary;
    assert(!JSON.stringify(encoded.health).includes('paymentBand'));assert.deepEqual(JSON.parse(openText(converted.row,encoded,env).health),sampleHealth);
    for(const wrong of [{customer_id:uid(2)},{model_version:'bad'},{event_watermark:'9007199254740994'},{computed_epoch:'1.000000'}]){
     assert.throws(()=>openText({...converted.row,...wrong},encoded,env),/unavailable/);
    }
    assert.throws(()=>openText(converted.row,{...encoded,lifecycle:encoded.health},env),/unavailable/);
    const wrongEnv={OXSTEED_KEK:'43'.repeat(32)};
    wrongEnv.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrongEnv.OXSTEED_KEK,version:'c360fixture'}));
    assert.throws(()=>openText(converted.row,encoded,wrongEnv),/unavailable/);
    const fixtureOld=process.env;process.env={...fixtureOld,...env};
    try{
     const shown=await service.present({row:converted.row,staleness:{state:'fresh'},computedNow:false},{can:async d=>d.key==='tickets'});
     assert.equal(shown.health.churnBand,'low');assert.equal(shown.health.supportBand,'medium');assert.equal(shown.health.paymentBand,undefined);
     assert.deepEqual(shown.lifecycle,sampleLife);
     const denied=await family.privateProfile({...converted.row,summary:{...encoded,lifecycle:sampleLife}},{can:async()=>true,env}).then(()=>false,()=>true);
     assert(denied,'mixed typed/plaintext pair fails closed');
    }finally{process.env=fixtureOld;}
    await stage.query('ROLLBACK');assert.deepEqual(await read(stage,uid(1)),initial);
    const pre=await proveExactProfileCohort(maint,{apply:false,env});
    assert.equal(pre.pending,12);assert.equal(pre.strictReady,false);
    const {rows:[shape]}=await owner.query(family.PROFILE_CENSUS_SQL);
    assert.equal(shape.health_object,12);assert.equal(shape.lifecycle_object,8);assert.equal(shape.lifecycle_null,4);
    // Unknown nested profile shape aborts the entire bounded transaction.
    await owner.query("UPDATE customer360_summaries SET summary=jsonb_set(summary,'{health}',jsonb_build_object('unexpected','synthetic')) WHERE customer_id=$1",[uid(12)]);
    await assert.rejects(proveExactProfileCohort(maint,{apply:true,env}),/unavailable/);
    assert.deepEqual(await read(stage,uid(1)),initial);
    await owner.query("UPDATE customer360_summaries SET summary=jsonb_set(summary,'{health}',$2::jsonb) WHERE customer_id=$1",[uid(12),JSON.stringify(sampleHealth)]);
    const receipt=await proveExactProfileCohort(maint,{apply:true,env});
    assert.deepEqual(receipt,{total:12,converted:12,pending:0,authenticatedCurrent:12,activeKeyId:'jsonb-c360fixture',strictReady:true});
    assert.equal((await proveExactProfileCohort(maint,{apply:true,env})).converted,0);
    const rotated={OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:JSON.stringify([
     ...generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture2'}),
     ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))])};
    await assert.rejects(proveExactProfileCohort(maint,{apply:true,env:rotated}),/unavailable/);
    const saved=await read(stage,uid(1));assert.equal(saved.event_watermark,initial.event_watermark);assert.equal(saved.computed_epoch,initial.computed_epoch);
    assert.deepEqual(saved.summary.sources,initial.summary.sources);assert.deepEqual(saved.summary.events,initial.summary.events);
    const {rows:[savedNull]}=await owner.query("SELECT *,extract(epoch FROM computed_at)::text AS computed_epoch FROM customer360_summaries WHERE customer_id=$1",[uid(12)]);
    assert.equal(openText(savedNull,savedNull.summary,env).lifecycle,'null');
    await owner.query('DELETE FROM users WHERE id=$1',[uid(12)]);assert.equal(await read(owner,uid(12)),undefined);
    console.log('PASS native Customer360 in-place exact migration, actual producer bigint watermark and presentation role masking, restricted LOGIN, wrong actor/revision/path, exact12/nullable proof, atomic rollback/idempotence, actual producer no plaintext tuple, lifecycle refusal, exact revision and precommit drift rollback, operational parity, cascade; source OFF');
  }finally{for(const p of pools)await p.end();}
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic C360 proof failed:',error.code||error.name);process.exitCode=1;});
