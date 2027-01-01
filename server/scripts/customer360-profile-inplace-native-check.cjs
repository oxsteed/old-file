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
const {seal,openText,currentGeneration,isTyped,activeKey}=family.testOnly;
const {watermark}=family;
const fail=()=>new Error('Customer summary profile protection unavailable'),ok=value=>{if(!value)throw fail();};
// Arbitrary synthetic fixture cardinalities only, no operational scope.
const EXAMPLE_TOTAL=7,EXAMPLE_LIFECYCLE=5,EXAMPLE_NULL=EXAMPLE_TOTAL-EXAMPLE_LIFECYCLE;

// Synthetic owner-transaction rehearsal lives only in this test executable.
const exactSelect=`SELECT *, extract(epoch FROM computed_at)::text AS computed_epoch,
 (summary->'health')::text AS health_text,(summary->'lifecycle')::text AS lifecycle_text,
 (summary - 'health' - 'lifecycle')::text AS operational_text,summary::text AS canonical_text
 FROM public.customer360_summaries WHERE customer_id=$1 FOR UPDATE`;
async function convertCurrent(client,customerId,env=process.env){
 const id=activeKey(env),{rows:[row]}=await client.query(exactSelect,[customerId]);
 ok(row&&String(row.customer_id)===String(customerId));
 if(isTyped(row.summary)){
  openText(row,row.summary,env);ok(currentGeneration(row.summary,id));return {row,converted:false};
 }
 const encoded=seal(row,env),decoded=openText(row,encoded,env);
 ok(decoded.health===row.health_text&&decoded.lifecycle===row.lifecycle_text&&currentGeneration(encoded,id));
 // Native JSONB updates only these two exact paths; retain every operational
 // key and all row metadata. Existing size CHECK still applies, fail closed.
 const changed=await client.query(`UPDATE public.customer360_summaries SET
 summary=jsonb_set(jsonb_set(summary,'{health}',$5::jsonb,false),'{lifecycle}',$6::jsonb,false)
 WHERE customer_id=$1 AND model_version=$2 AND event_watermark=$3::bigint
 AND extract(epoch FROM computed_at)::text=$4 AND summary=$7::jsonb`,
 [row.customer_id,row.model_version,watermark(row.event_watermark),row.computed_epoch,JSON.stringify(encoded.health),JSON.stringify(encoded.lifecycle),row.canonical_text]);
 ok(changed.rowCount===1);
 const {rows:[after]}=await client.query(exactSelect,[customerId]);
 ok(after&&after.operational_text===row.operational_text&&after.model_version===row.model_version&&
 watermark(after.event_watermark)===watermark(row.event_watermark)&&after.computed_epoch===row.computed_epoch&&
 ['compute_ms','dirty_since','claimed_until','failed_sources'].every(k=>JSON.stringify(after[k])===JSON.stringify(row[k])));
 const decodedAfter=openText(after,after.summary,env);
 ok(decodedAfter.health===decoded.health&&decodedAfter.lifecycle===decoded.lifecycle&&currentGeneration(after.summary,id));
 return {row:after,converted:true};
}
// Synthetic fixture shape query only; no individual record values emitted.
const PROFILE_CENSUS_SQL=`SELECT count(*)::int total,
 count(*) FILTER(WHERE model_version='c360-summary-v1')::int current_model,
 count(*) FILTER(WHERE summary ? 'health' AND summary ? 'lifecycle')::int paired,
 count(*) FILTER(WHERE jsonb_typeof(summary->'health')='object')::int health_object,
 count(*) FILTER(WHERE jsonb_typeof(summary->'lifecycle')='object')::int lifecycle_object,
 count(*) FILTER(WHERE summary->'health'='null'::jsonb)::int health_null,
 count(*) FILTER(WHERE summary->'lifecycle'='null'::jsonb)::int lifecycle_null,
 count(*) FILTER(WHERE jsonb_typeof(summary->'health')='object' AND jsonb_typeof(summary->'lifecycle')='object'
   AND (summary->'health') ? '$encPath' AND (summary->'lifecycle') ? '$encPath')::int typed_pair,
 count(*) FILTER(WHERE pg_column_size(summary)>14000)::int near_size_limit
 FROM public.customer360_summaries`;
async function proveExactProfileCohort(pool,{apply=false,env=process.env}={}){
 ok(process.env.NODE_ENV==='test');
 const id=activeKey(env);ok(typeof apply==='boolean'&&typeof pool?.connect==='function');
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query("SET LOCAL row_security=off; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'");
  const {rows:[visibility]}=await client.query("SELECT row_security_active('public.customer360_summaries'::regclass) AS filtered");
  ok(visibility?.filtered===false);
  await client.query('LOCK TABLE public.customer360_summaries IN SHARE ROW EXCLUSIVE MODE');
  const {rows:[census]}=await client.query(PROFILE_CENSUS_SQL);
  ok(census.total===EXAMPLE_TOTAL&&census.current_model===EXAMPLE_TOTAL&&census.paired===EXAMPLE_TOTAL&&
   (census.typed_pair===EXAMPLE_TOTAL||census.typed_pair===0&&census.health_object===EXAMPLE_TOTAL&&census.lifecycle_object===EXAMPLE_LIFECYCLE&&census.health_null===0&&census.lifecycle_null===EXAMPLE_NULL&&census.near_size_limit===0));
  const {rows}=await client.query('SELECT customer_id FROM public.customer360_summaries ORDER BY customer_id FOR UPDATE');
  ok(rows.length===EXAMPLE_TOTAL);
  let converted=0,authenticatedCurrent=0,pending=0,healthObjects=0,lifecycleObjects=0,lifecycleNull=0;
  function countPair(pair){
   if(pair.health!=='null')healthObjects++;
   if(pair.lifecycle==='null')lifecycleNull++;else lifecycleObjects++;
  }
  for(const {customer_id} of rows){
   const user=await client.query('SELECT 1 FROM public.users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE',[customer_id]);
   ok(user.rowCount===1);
   const {rows:[current]}=await client.query(exactSelect,[customer_id]);
   if(isTyped(current.summary)){
    const decoded=openText(current,current.summary,env);ok(currentGeneration(current.summary,id));countPair(decoded);authenticatedCurrent++;continue;
   }
   const candidate=seal(current,env),decoded=openText(current,candidate,env);
   ok(decoded.health===current.health_text&&decoded.lifecycle===current.lifecycle_text&&currentGeneration(candidate,id));countPair(decoded);
   if(!apply){pending++;continue;}
   const saved=await convertCurrent(client,customer_id,env);ok(saved.converted);converted++;authenticatedCurrent++;
  }
  ok(healthObjects===EXAMPLE_TOTAL&&lifecycleObjects===EXAMPLE_LIFECYCLE&&lifecycleNull===EXAMPLE_NULL);
  if(apply){
   const {rows:[after]}=await client.query(PROFILE_CENSUS_SQL);
   ok(after.total===EXAMPLE_TOTAL&&after.typed_pair===EXAMPLE_TOTAL&&authenticatedCurrent===EXAMPLE_TOTAL);
  }
  await client.query('COMMIT');
  return {total:EXAMPLE_TOTAL,converted,pending,authenticatedCurrent,activeKeyId:id,strictReady:authenticatedCurrent===EXAMPLE_TOTAL};
 }catch{await client.query('ROLLBACK').catch(()=>{});throw fail();}
 finally{client.release();}
}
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
  for(let i=1;i<=EXAMPLE_TOTAL;i++)await owner.query('INSERT INTO users(id) VALUES($1)',[uid(i)]);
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
      writeIfStaged:(client,row,prepared)=>family.testOnly.provePersistedProfileWrite(client,row,prepared,env),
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
    await owner.query('DROP TRIGGER synthetic_z_drift_profile ON customer360_summaries; DROP FUNCTION synthetic_z_drift_profile()');
    // AFTER trigger changes the stored row even when RETURNING was valid.
    await owner.query(`CREATE FUNCTION synthetic_after_profile() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
      UPDATE customer360_summaries SET summary=jsonb_set(summary,'{health}',jsonb_build_object('$encPath','invalid')) WHERE customer_id=NEW.customer_id;
      RETURN NULL; END$$;
      CREATE TRIGGER synthetic_after_profile AFTER UPDATE OF summary ON customer360_summaries
      FOR EACH ROW WHEN(pg_trigger_depth()=0) EXECUTE FUNCTION synthetic_after_profile()`);
    await assert.rejects(protectedService.computeOne(uid(1)),/unavailable/);
    assert.deepEqual((await owner.query('SELECT * FROM customer360_summaries WHERE customer_id=$1',[uid(1)])).rows[0],rawBefore);
    await owner.query('DROP TRIGGER synthetic_after_profile ON customer360_summaries; DROP FUNCTION synthetic_after_profile()');
    await owner.query('DROP TRIGGER synthetic_assert_typed_profile ON customer360_summaries; DROP FUNCTION synthetic_assert_typed_profile()');
    await owner.query('DELETE FROM customer360_summaries WHERE customer_id=$1',[uid(1)]);
    await service.computeOne(uid(1)); // restore legacy fixture only
    const sampleHealth=computed.summary.health,sampleLife=computed.summary.lifecycle;
    for(let i=2;i<=EXAMPLE_TOTAL;i++){
     const summary={sources:{},events:{n:i},anomalies:{},queues:{},health:sampleHealth,lifecycle:i<=EXAMPLE_LIFECYCLE?sampleLife:null};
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
    await assert.rejects(family.exactProfileMaintenance({connect(){throw Error('must not connect');}},{apply:true,env}),/unavailable/);
    const pre=await proveExactProfileCohort(maint,{apply:false,env});
    assert.equal(pre.pending,EXAMPLE_TOTAL);assert.equal(pre.strictReady,false);
    const {rows:[shape]}=await owner.query(PROFILE_CENSUS_SQL);
    assert.equal(shape.health_object,EXAMPLE_TOTAL);assert.equal(shape.lifecycle_object,EXAMPLE_LIFECYCLE);assert.equal(shape.lifecycle_null,EXAMPLE_NULL);
    // Unknown nested profile shape aborts the entire bounded transaction.
    await owner.query("UPDATE customer360_summaries SET summary=jsonb_set(summary,'{health}',jsonb_build_object('unexpected','synthetic')) WHERE customer_id=$1",[uid(EXAMPLE_TOTAL)]);
    await assert.rejects(proveExactProfileCohort(maint,{apply:true,env}),/unavailable/);
    assert.deepEqual(await read(stage,uid(1)),initial);
    await owner.query("UPDATE customer360_summaries SET summary=jsonb_set(summary,'{health}',$2::jsonb) WHERE customer_id=$1",[uid(EXAMPLE_TOTAL),JSON.stringify(sampleHealth)]);
    const receipt=await proveExactProfileCohort(maint,{apply:true,env});
    assert.deepEqual(receipt,{total:EXAMPLE_TOTAL,converted:EXAMPLE_TOTAL,pending:0,authenticatedCurrent:EXAMPLE_TOTAL,activeKeyId:'jsonb-c360fixture',strictReady:true});
    assert.equal((await proveExactProfileCohort(maint,{apply:true,env})).converted,0);
    const rotated={OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:JSON.stringify([
     ...generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture2'}),
     ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))])};
    await assert.rejects(proveExactProfileCohort(maint,{apply:true,env:rotated}),/unavailable/);
    const typedRow=await read(stage,uid(1));
    const presentation={can:async()=>true,paymentsSource:{key:'payments'},ticketsSource:{key:'tickets'}};
    const rotatedRead=await family.privateProfile(typedRow,{...presentation,env:rotated});
    assert.equal(rotatedRead.health.churnBand,'low'); // compatible fallback keeps historical authenticated keys
    await assert.rejects(family.privateProfile(typedRow,{...presentation,env:rotated,strict:true}),/unavailable/);
    const sameIdWrong={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'c360fixture'}))};
    await assert.rejects(family.privateProfile(typedRow,{...presentation,env:sameIdWrong,strict:true}),/unavailable/);
    await assert.rejects(proveExactProfileCohort(maint,{apply:false,env:sameIdWrong}),/unavailable/);
    const ring=require('../utils/encryptionKeyring'),entries=JSON.parse(env.OXSTEED_DEK_KEYRING),current=entries.find(e=>e.purpose==='jsonb'),loaded=ring.loadKeyring(env);
    try{
     for(const material of [loaded.activeByPurpose.get('messaging').dek,ring.deriveBootstrapDek(Buffer.from(env.OXSTEED_KEK,'hex'),'jsonb'),Buffer.from(env.OXSTEED_KEK,'hex')]){
      const duplicate={...env,OXSTEED_DEK_KEYRING:JSON.stringify(entries.map(e=>e.keyId===current.keyId?{...e,wrapped:ring.wrapDek(Buffer.from(env.OXSTEED_KEK,'hex'),e.keyId,e.purpose,material)}:e))};
      assert.throws(()=>family.testOnly.activeKey(duplicate),/unavailable/);
      await assert.rejects(proveExactProfileCohort(maint,{apply:false,env:duplicate}),/unavailable/);
     }
    }finally{for(const k of loaded.keys.values())k.dek.fill(0);}
    const saved=await read(stage,uid(1));assert.equal(saved.event_watermark,initial.event_watermark);assert.equal(saved.computed_epoch,initial.computed_epoch);
    assert.deepEqual(saved.summary.sources,initial.summary.sources);assert.deepEqual(saved.summary.events,initial.summary.events);
    const {rows:[savedNull]}=await owner.query("SELECT *,extract(epoch FROM computed_at)::text AS computed_epoch FROM customer360_summaries WHERE customer_id=$1",[uid(EXAMPLE_TOTAL)]);
    assert.equal(openText(savedNull,savedNull.summary,env).lifecycle,'null');
    await owner.query('DELETE FROM users WHERE id=$1',[uid(EXAMPLE_TOTAL)]);assert.equal(await read(owner,uid(EXAMPLE_TOTAL)),undefined);
    console.log('PASS native Customer360 in-place exact migration, actual producer bigint watermark and presentation role masking, restricted LOGIN, wrong actor/revision/path, bounded synthetic nullable proof, atomic rollback/idempotence, actual producer no plaintext tuple, lifecycle refusal, exact revision and precommit drift rollback, operational parity, cascade; source OFF');
  }finally{for(const p of pools)await p.end();}
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic C360 proof failed:',error.code||error.name);process.exitCode=1;});
