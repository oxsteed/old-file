'use strict';
// Exact mounted route and dispatch function bodies with disposable PG16;
// providers are synthetic callbacks and nothing contacts the network.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const bin=process.env.MOBILE_PUSH_SCOPE_NATIVE_PG_BIN;
const keyring=require('../utils/encryptionKeyring');
const gate=require('../security/mobilePushTokenActivation'),fixtureGate={...gate};
const f=require.resolve('../security/mobilePushTokenActivation');require.cache[f]={id:f,filename:f,loaded:true,exports:fixtureGate};
const loggerFile=require.resolve('../utils/logger');require.cache[loggerFile]={id:loggerFile,filename:loggerFile,loaded:true,exports:{info(){},warn(){},error(){},debug(){}}};
const strict=require('../security/mobilePushTokenEncryption');
const usable=require('../security/usableSecrets');
const user='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const env={OXSTEED_KEK:'c1'.repeat(32),OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:'c1'.repeat(32),version:'fixture'}))};
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const controllerSource=read('controllers/mobileController.js'),serviceSource=read('services/mobilePushService.js');
const routeFns=controllerSource.slice(controllerSource.indexOf('exports.registerPushToken ='),controllerSource.indexOf('exports.uploadHelperGallery ='));
const senderFn=serviceSource.slice(serviceSource.indexOf('exports.sendToUser ='));
test('literal gates OFF; no provider or DB action by disabled owner proof; exact source keeps old SQL path',async()=>{
 a.deepEqual(gate,{strict:false,ownerProof:false});a.equal(strict.strict,false);
 let calls=0;await a.rejects(strict.verifyAll({connect(){calls++;throw Error('unexpected');}}));a.equal(calls,0);
 a.match(routeFns,/token_hash = \$2 OR token = \$3/);
 a.match(senderFn,/resolvePushToken\(stored\)/);
 const sweep=read('services/encryptionRotationSweeper.js');
 a.match(sweep,/pushActivation\.strict && !dryRun && entry\.table==='public\.mobile_push_tokens'/);
 a.match(read('services/notificationService.js'),/DeviceNotRegistered' && !require\('\.\.\/security\/mobilePushTokenActivation'\)\.strict/);
});
test('native exact schema/writer/unregister, hash/AAD authentication, provider-response CAS and complete restricted census', {skip:!bin,timeout:120000},async()=>{
 const {Pool}=require(process.env.MOBILE_PUSH_SCOPE_NATIVE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'mobile-push-scope-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,db,runner;
 const previous=Object.fromEntries([...Object.keys(env),'ENCRYPTION_KEY'].map(k=>[k,process.env[k]]));
 try{
  Object.assign(process.env,env);delete process.env.ENCRYPTION_KEY;fixtureGate.ownerProof=true;fixtureGate.strict=true;
  a(path.isAbsolute(bin));run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=8`,'-w','start']);started=true;
  db=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:3});
  await db.query('CREATE TABLE public.users(id uuid PRIMARY KEY)');
  await db.query('INSERT INTO public.users VALUES($1),($2)',[user,other]);
  await db.query(read('migrations/183_mobile_push_tokens.sql'));
  const sql=read('migrations/20261218180000_encryption_phase2_usable_secrets.sql');
  await db.query(sql.slice(sql.indexOf('ALTER TABLE public.mobile_push_tokens'),sql.indexOf('ALTER TABLE public.business_integrations')));
  await db.query(`CREATE ROLE fixture_push_reader LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT;
    GRANT SELECT(id,user_id,provider,token_hash,token_encrypted,token) ON public.mobile_push_tokens TO fixture_push_reader;`);
  runner=new Pool({host:socket,port,user:'fixture_push_reader',database:'postgres',max:1});
  // Exact deployed route function bodies; auth is represented only by the
  // validated synthetic req.user.id. No live session or provider object.
  const route=vm.runInNewContext(routeFns+'\nexports',{exports:{},pool:db,strictPush:{...strict,strict:true},encryptPushToken:usable.encryptPushToken,hashPushToken:usable.hashPushToken,
    normalizeString:(v,n)=>typeof v==='string'&&v.trim()?v.trim().slice(0,n):null,
    VALID_PROVIDERS:new Set(['apns','fcm']),VALID_PLATFORMS:new Set(['ios','android','web']),AppError:Error});
  const call=async(fn,owner,body)=>{let output,error;await fn({user:{id:owner},body},{json(x){output=x;}},e=>{error=e;});if(error)throw error;return output;};
  const register=async(owner,token,provider='apns')=>call(route.registerPushToken,owner,{token,provider,platform:provider==='apns'?'ios':'android'});
  const unregister=(owner,token)=>call(route.unregisterPushToken,owner,{token});
  const get=async token=>(await db.query('SELECT * FROM mobile_push_tokens WHERE token_hash=$1',[usable.hashPushToken(token)])).rows[0];
  const A='synthetic-device-a',B='synthetic-device-b';
  const response=await register(user,A);a(!JSON.stringify(response).includes(A));await register(user,B,'fcm');
  const first=await get(A),second=await get(B);
  a.equal(first.token,null);a.equal(strict.read(first,user,strict.prepare(env)).token,A);
  a.throws(()=>strict.read(first,other,strict.prepare(env)));
  a.throws(()=>strict.read({...first,token_encrypted:second.token_encrypted},user,strict.prepare(env)));
  a.throws(()=>strict.read({...first,token_encrypted:null,token:A},user,strict.prepare(env)));
  a.throws(()=>strict.read({...first,token_hash:'0'.repeat(64)},user,strict.prepare(env)));
  const entries=JSON.parse(env.OXSTEED_DEK_KEYRING),active=entries.find(k=>k.purpose==='tokens'),kek=Buffer.from(env.OXSTEED_KEK,'hex');
  const reused={...env,OXSTEED_DEK_KEYRING:JSON.stringify(entries.map(k=>k===active?{...k,wrapped:keyring.wrapDek(kek,k.keyId,k.purpose,keyring.deriveBootstrapDek(kek,'identity'))}:k))};
  a.throws(()=>strict.prepare(reused));
  const next='tokens-nextfixture',rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...entries.map(k=>k===active?{...k,status:'retired'}:k),{keyId:next,purpose:'tokens',status:'active',wrapped:keyring.wrapDek(kek,next,'tokens',crypto.randomBytes(32))}])};
  a.deepEqual(strict.read(first,user,strict.prepare(rotated)),{token:A,current:false});

  await unregister(other,A);a.equal((await get(A)).enabled,true);
  await unregister(user,A);a.equal((await get(A)).enabled,false);
  await register(user,A);a.equal((await get(A)).enabled,true);
  a.equal(await strict.stillCurrent(db,first,user),false);
  a.equal(await strict.disableCurrent(db,first,user,'synthetic stale'),false);
  // Actual APNs/FCM sender loop with synthetic network boundary. Reassign
  // APNs token while old callback is pending; stale failure must not disable
  // new owner. Re-register FCM while preparing dispatch authorization; the
  // callback check rejects the stale snapshot before provider request.
  let apnsCalls=0,fcmCalls=0;
  const sender=vm.runInNewContext(senderFn+'\nexports.sendToUser',{exports:{},db,strictPush:{...strict,strict:true},
    isPracticeMode:()=>false,normalizeData:()=>({}),resolvePushToken:usable.resolvePushToken,
    apnsConfigured:()=>true,fcmConfigured:()=>true,
    sendApns:async()=>{apnsCalls++;await register(other,A);return {status:410,body:{reason:'Unregistered'}};},
    sendFcm:async(_token,_payload,before)=>{await register(user,B,'fcm');if(!await before())return {suppressed:true};fcmCalls++;return {statusCode:200};},
    shouldDisableApns:()=>true,shouldDisableFcm:()=>true,disableToken:()=>{throw Error('legacy failure path used');},logger:{warn(){}}});
  const result=await sender(user,{title:'fixture',body:'fixture'});
  a.equal(apnsCalls,1);a.equal(fcmCalls,0);a.equal(result.skipped,1);a.equal((await get(A)).user_id,other);a.equal((await get(A)).enabled,true);
  a.equal((await get(B)).enabled,true);
  await a.rejects(strict.verifyAll(db,{env})); // Never use superuser as proof.
  a.equal((await strict.verifyAll(runner,{env,maxRows:1})).complete,false);
  a.equal((await strict.verifyAll(runner,{env,batchSize:1})).ready,true);
  await db.query("UPDATE mobile_push_tokens SET token='synthetic plaintext' WHERE id=$1",[first.id]);
  const legacy=await strict.verifyAll(runner,{env});a.equal(legacy.legacyPlaintext,1);a.equal(legacy.ready,false);
  await db.query('UPDATE mobile_push_tokens SET token=NULL WHERE id=$1',[first.id]);
  await db.query('ALTER TABLE mobile_push_tokens ENABLE ROW LEVEL SECURITY; CREATE POLICY deny ON mobile_push_tokens FOR SELECT TO fixture_push_reader USING(false)');
  await a.rejects(strict.verifyAll(runner,{env}));
  await db.query('ALTER TABLE mobile_push_tokens DISABLE ROW LEVEL SECURITY');
  a.equal((await strict.verifyAll(runner,{env})).ready,true);
 }finally{
  if(runner)await runner.end();if(db)await db.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}
  fs.rmSync(root,{recursive:true,force:true});
  for(const[k,v]of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;
  Object.assign(fixtureGate,gate);
 }
});
