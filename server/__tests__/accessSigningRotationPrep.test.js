'use strict';
const testCase=typeof global.test==='function'?global.test:require('node:test');
const assert=require('node:assert/strict');
const jwt=require('jsonwebtoken');
const crypto=require('node:crypto');
const prep=require('../utils/accessSigningRotationPrep.cjs');
const {verifyAccessToken}=require('../utils/accessToken');
const {hashLowEntropyCode}=require('../security/bearerTokens');
const LEGACY='synthetic-only-fixture-signing-secret-shared-with-other-hmacs';
const NEXT=crypto.randomBytes(32), ID='next-fixture-key';
const access={id:'synthetic-user',role:'customer',sid:'synthetic-session',jti:'synthetic-jti',typ:'access'};
const config=phase=>({version:1,phase,nextKeyId:ID,nextKeyBase64:NEXT.toString('base64')});
const adapter=phase=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:config(phase)});
const original=(payload=access, options={})=>jwt.sign(payload,LEGACY,{algorithm:'HS256',expiresIn:300,...options});
const nextToken=(payload=access,options={})=>jwt.sign(payload,NEXT,{algorithm:'HS256',expiresIn:300,keyid:ID,...options});
const refuses=fn=>assert.throws(fn,{code:'access_signing_rotation_refused'});

testCase('uninstalled source refuses actual activation before inspecting any secret input',()=>{
 assert.deepEqual(prep.readiness({OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED:'true',OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED:'true'}),{
   sourceEnabled:false,verifyRequested:true,signRequested:true,verificationEnabled:false,signingEnabled:false,runtimeActivationAllowed:false});
 refuses(()=>prep.createRuntimeAccessSigningAdapter(new Proxy({}, {get(){throw Error('must not inspect');}})));
});
testCase('compatibility preserves existing no-kid sessions and verifies only the known next generation',()=>{
 const c=adapter('compatibility'),legacy=original(),n=nextToken();
 assert.equal(c.verifyAccess(legacy).sid,access.sid);assert.equal(c.verifyAccess(n).sid,access.sid);
 const signed=c.signAccess(access,300);
 assert.equal(jwt.decode(signed,{complete:true}).header.kid,undefined);
 assert.equal(verifyAccessToken(signed,LEGACY).sid,access.sid);
 assert.equal(c.metadata.signsLegacyNoKid,true);
});
testCase('active signing uses new kid, preserves old session token bytes and rollback reads both',()=>{
 // Snapshot the actual legacy utility's HMAC and a synthetic existing
 // refresh-session hash before enabling the fixture's next signer.
 const legacyEnv=Object.freeze({JWT_SECRET:LEGACY});
 const storedOtp=hashLowEntropyCode('123456',legacyEnv);
 const refresh=jwt.sign({id:access.id,type:'refresh',jti:'synthetic-refresh'},LEGACY,{algorithm:'HS256',expiresIn:600});
 const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
 const sessionRows=new Map([[hash(refresh),{sid:access.sid,id:access.id}]]);
 const a=adapter('active'),legacy=original(),signed=a.signAccess(access,300);
 assert.equal(jwt.decode(signed,{complete:true}).header.kid,ID);
 assert.equal(a.verifyAccess(signed).sid,access.sid);assert.equal(a.verifyAccess(legacy).sid,access.sid);
 assert.throws(()=>verifyAccessToken(signed,LEGACY));
 const c=adapter('compatibility');assert.equal(c.verifyAccess(signed).jti,access.jti);
 assert.equal(prep.testOnly.verifyTransition(config('active'),config('compatibility'),'rollback-compatibility').sameNextGeneration,true);
 // Refresh session lookup is byte-hash based; adapter never rewrites existing
 // cookie or DB token material. Original fallback HMAC secret stays exact.
 assert.deepEqual(sessionRows.get(hash(refresh)),{sid:access.sid,id:access.id});
 assert.equal(sessionRows.has(hash(signed)),false);
 refuses(()=>a.verifyAccess(refresh));
 assert.equal(hashLowEntropyCode('123456',legacyEnv),storedOtp);
 assert.notEqual(hashLowEntropyCode('123456',{JWT_SECRET:NEXT.toString('base64')}),storedOtp);
});
testCase('unknown or malformed kid never falls back and HS256/type/expiry requirements remain strict',()=>{
 const a=adapter('active');
 const signedHeader=header=>{
   const b=Buffer.from(header).toString('base64url')+'.'+nextToken().split('.')[1];
   return b+'.'+crypto.createHmac('sha256',NEXT).update(b).digest('base64url');
 };
 for(const token of [
   signedHeader('{"alg":"HS256","typ":"JWT","kid":"other","kid":"'+ID+'"}'),
   signedHeader('{"alg":"HS256","typ":"JWT","kid":"'+ID+'","jku":"https://example.invalid"}'),
   signedHeader('{"alg":"HS256","typ":"JWT","kid":null}'),
   original(access,{keyid:'unknown'}), original(access,{keyid:ID}), nextToken(access,{keyid:'unknown'}),
   jwt.sign(access,NEXT,{algorithm:'HS256',expiresIn:300}), // new key without kid
   jwt.sign(access,NEXT,{algorithm:'HS384',expiresIn:300,keyid:ID}),
   jwt.sign({...access,exp:Math.floor(Date.now()/1000)-1},NEXT,{algorithm:'HS256',keyid:ID}),
   jwt.sign(access,NEXT,{algorithm:'HS256',keyid:ID}), // missing expiry
   nextToken({...access,isMfaToken:true}),nextToken({...access,isInternalAccessToken:true}),
   nextToken({...access,isPasskeyToken:true}),nextToken({...access,type:'refresh'}),
   nextToken({...access,aud:'wrong-purpose'}),nextToken({...access,typ:'guest'}),
   'not-a-token',
 ]) refuses(()=>a.verifyAccess(token));
 refuses(()=>a.signAccess({...access,type:'refresh'},300));
 refuses(()=>a.signAccess(access,0));refuses(()=>a.signAccess(access,31*86400));
 const impersonation={id:'synthetic-target',role:'customer',typ:'access',impersonation:true,jti:'synthetic-imp',impersonated_by:'synthetic-admin'};
 assert.equal(a.verifyAccess(a.signAccess(impersonation,60)).impersonation,true);
});
testCase('legacy retirement and exact transition do not reactivate old verification or replace key material',()=>{
 const retired=adapter('legacy-retired');refuses(()=>retired.verifyAccess(original()));
 assert.equal(retired.verifyAccess(retired.signAccess(access,300)).sid,access.sid);
 const step=prep.testOnly.verifyTransition;
 assert.equal(step(config('compatibility'),config('active'),'advance').sameNextGeneration,true);
 assert.equal(step(config('active'),config('legacy-retired'),'advance').nextPhase,'legacy-retired');
 refuses(()=>step(config('compatibility'),config('legacy-retired'),'advance'));
 refuses(()=>step(config('legacy-retired'),config('compatibility'),'rollback-compatibility'));
 refuses(()=>step(config('compatibility'),{...config('active'),nextKeyBase64:crypto.randomBytes(32).toString('base64')},'advance'));
 refuses(()=>step(config('compatibility'),{...config('active'),nextKeyId:'other-key'},'advance'));
 refuses(()=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:{...config('active'),nextKeyBase64:Buffer.from(LEGACY).toString('base64')}}));
 refuses(()=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:{...config('active'),nextKeyBase64:'malformed'}}));
 refuses(()=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:{...config('active'),unexpected:true}}));
});

// Execute actual CommonJS issuer/verifier modules with isolated synthetic
// env and only source-gate variant compilation. Never change source on
// disk, process.env, a deployment, or use testOnly for runtime calls.
function runtimeFixture({verify=true,sign=false,retire=false,phase='compatibility',envPatch={}}={}){
 const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
 const root=path.resolve(__dirname,'..'),cache=new Map();
 const env={JWT_SECRET:LEGACY,JWT_EXPIRES_IN:'15m',REFRESH_EXPIRES_IN:'7d',NODE_ENV:'test',
   ...(verify?{OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED:'true',
   OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED:phase==='compatibility'?'false':'true',
   OXSTEED_ACCESS_SIGNING_KEYRING_JSON:JSON.stringify(config(phase))}:{}),...envPatch};
 const files=['utils/accessToken.js','utils/accessSigningRotationPrep.cjs','middleware/auth.js','services/authService.js'];
 const deny=()=>{throw Error('unexpected synthetic provider/DB request');};
 const stubs={
  '../db':{query:deny,connect:deny},'../utils/logger':{},'../services/tokenRevocationService':{},
  '../utils/diditGate':{},'../utils/trial':{},'../utils/suspension':{},
  '../practice/runtime':{isPracticeMode:()=>env.OXSTEED_APP_MODE==='practice'},
  '../practice/worldContext':{},'../practice/worldScope':{PRACTICE_PERSONAS:[]},
  '../security/userContactRead':{sharedAuthContactRead:{encrypted:false}},
  '../utils/adminSessionPolicy':{isAdminRole:r=>r==='admin'||r==='super_admin',adminRefreshExpiresIn:()=>'12h'},
 };
 function load(rel){
  if(cache.has(rel))return cache.get(rel).exports;
  const full=path.join(root,rel),req=createRequire(full),m={exports:{}};cache.set(rel,m);
  let source=fs.readFileSync(full,'utf8');
  if(rel==='utils/accessSigningRotationPrep.cjs')for(const [gate,on] of [
   ['SOURCE_ACCESS_SIGNING_ROTATION_ENABLED',verify],['SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED',sign],
   ['SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED',retire],
  ]){
   const original=`const ${gate} = false;`;assert.equal(source.split(original).length,2);
   source=source.replace(original,`const ${gate} = ${on};`);
  }
  const localRequire=name=>{
   const resolved=name.startsWith('.')?path.relative(root,req.resolve(name)):'';
   if(files.includes(resolved))return load(resolved);
   if(Object.hasOwn(stubs,name))return stubs[name];
   return req(name);
  };
  new Function('require','module','exports','process',source)(localRequire,m,m.exports,{env,exit:deny});
  return m.exports;
 }
 return {env,access:load('utils/accessToken.js'),auth:()=>load('middleware/auth.js'),adminVerifier:()=>load('services/authService.js')};
}
testCase('source OFF accepts only exact unrequested legacy settings without examining other key material',()=>{
 const v='OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED',s='OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED',k='OXSTEED_ACCESS_SIGNING_KEYRING_JSON';
 for(const verify of [undefined,'','false'])for(const sign of [undefined,'','false'])for(const raw of [undefined,'']){
  const env=new Proxy({[v]:verify,[s]:sign,[k]:raw},{get(target,name){assert([v,s,k].includes(name));return target[name];}});
  assert.equal(prep.getRuntimeAccessSigningAdapter(undefined,env),null);
 }
 for(const invalid of ['true','1','yes','on','TRUE','0','False','off',' ',' false ','typo',null,false,0]){
  refuses(()=>prep.getRuntimeAccessSigningAdapter(undefined,{[v]:invalid}));
  refuses(()=>prep.getRuntimeAccessSigningAdapter(undefined,{[s]:invalid}));
 }
 for(const raw of ['{}','malformed',' ',JSON.stringify(config('compatibility')),null,false,0]){
  refuses(()=>prep.getRuntimeAccessSigningAdapter(undefined,{[v]:'false',[s]:'false',[k]:raw}));
 }
});
testCase('source OFF startup, issuer, verifier and optional guest fallback refuse configuration requests or drift',()=>{
 const v='OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED',s='OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED',k='OXSTEED_ACCESS_SIGNING_KEYRING_JSON';
 for(const envPatch of [{[v]:'true'},{[s]:'true'},{[k]:JSON.stringify(config('compatibility'))},{[v]:'garbage'},
  {[v]:'true',[s]:'true',[k]:JSON.stringify(config('active'))},{[v]:'false',[s]:'false',[k]:'{}'}]){
  const f=runtimeFixture({verify:false,envPatch});
  refuses(()=>f.access.assertAccessSigningRuntime(f.env));
  refuses(()=>f.access.verifyAccessToken(original(),LEGACY));
  refuses(()=>f.access.signAccessToken(access,LEGACY,{algorithm:'HS256',expiresIn:'5m'}));
  assert.equal(f.access.allowsLegacyGuestTokenFallback(LEGACY),false);
 }
 for(const mode of ['standard','practice']){
  const f=runtimeFixture({verify:false,envPatch:{OXSTEED_APP_MODE:mode,[v]:'false',[s]:'false',[k]:''}});
  f.access.assertAccessSigningRuntime(f.env);assert.equal(f.access.verifyAccessToken(original(),LEGACY).sid,access.sid);
  assert.equal(f.access.allowsLegacyGuestTokenFallback(LEGACY),true);
  f.env[k]='{}';refuses(()=>f.access.verifyAccessToken(original(),LEGACY));
  assert.equal(f.access.allowsLegacyGuestTokenFallback(LEGACY),false);
 }
 // A future source-enabled standard release still isolates practice;
 // false-like typos and staged keyring configuration are not legacy mode.
 for(const envPatch of [{[v]:'garbage',[s]:'false',[k]:''},{[v]:'false',[s]:'false',[k]:'{}'}]){
  const f=runtimeFixture({envPatch:{OXSTEED_APP_MODE:'practice',...envPatch}});
  refuses(()=>f.access.assertAccessSigningRuntime(f.env));
 }
});
testCase('real issuer and signature callpaths retain default, compatibility and active refresh/session contracts',()=>{
 const user={id:access.id,email:'synthetic@example.invalid',role:'customer'};
 const legacy=runtimeFixture({verify:false});
 legacy.access.assertAccessSigningRuntime(legacy.env);
 const old=legacy.auth().generateTokens(user,{sid:access.sid,authMethod:'password'});
 assert.equal(jwt.decode(old.accessToken,{complete:true}).header.kid,undefined);
 const compatibility=runtimeFixture();
 compatibility.access.assertAccessSigningRuntime(compatibility.env);
 assert.equal(compatibility.access.verifyAccessToken(old.accessToken,LEGACY).sid,access.sid);
 const compat=compatibility.auth().generateTokens(user,{sid:access.sid,authMethod:'password'});
 assert.equal(jwt.decode(compat.accessToken,{complete:true}).header.kid,undefined);
 const active=runtimeFixture({sign:true,phase:'active'});
 active.access.assertAccessSigningRuntime(active.env);
 const minted=active.auth().generateTokens(user,{sid:access.sid,authMethod:'password'});
 assert.equal(jwt.decode(minted.accessToken,{complete:true}).header.kid,ID);
 for(const verifier of [active.access.verifyAccessTokenSignature,active.access.verifyAccessToken,compatibility.access.verifyAccessTokenSignature,active.adminVerifier().verifyToken]){
  assert.equal(verifier(minted.accessToken,LEGACY).sid,access.sid);
 }
 assert.equal(active.access.verifyAccessToken(old.accessToken,LEGACY).sid,access.sid);
 assert.equal(jwt.verify(minted.refreshToken,LEGACY,{algorithms:['HS256']}).type,'refresh');
 assert.equal(jwt.decode(minted.refreshToken,{complete:true}).header.kid,undefined);
 assert.throws(()=>active.access.verifyAccessTokenSignature(minted.refreshToken,LEGACY));
 assert.throws(()=>active.access.verifyAccessTokenSignature(original(access,{keyid:'unknown'}),LEGACY));
 assert.throws(()=>active.access.verifyAccessTokenSignature(nextToken(access,{expiresIn:-1}),LEGACY),{name:'TokenExpiredError'});
 const imp={id:'synthetic-target',role:'customer',typ:'access',impersonation:true,impersonated_by:'synthetic-admin',jti:'synthetic-imp'};
 const impersonation=active.access.signAccessToken(imp,LEGACY,{expiresIn:'30m',algorithm:'HS256'});
 assert.equal(compatibility.access.verifyAccessToken(impersonation,LEGACY).impersonation,true);
 assert.equal(jwt.decode(impersonation,{complete:true}).header.kid,ID);
 const retired=runtimeFixture({sign:true,retire:true,phase:'legacy-retired'});
 assert.throws(()=>retired.access.verifyAccessToken(old.accessToken,LEGACY));
 assert.equal(retired.access.verifyAccessToken(minted.accessToken,LEGACY).sid,access.sid);
});
testCase('actual source phase gates refuse partial activation, runtime drift and practice keyring',()=>{
 for(const f of [
  runtimeFixture({phase:'active'}),
  runtimeFixture({verify:false,sign:true,phase:'active'}),
  runtimeFixture({retire:true}),
  runtimeFixture({sign:true,phase:'legacy-retired'}),
  runtimeFixture({envPatch:{OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED:'false'}}),
  runtimeFixture({envPatch:{OXSTEED_ACCESS_SIGNING_KEYRING_JSON:'malformed'}}),
  runtimeFixture({envPatch:{JWT_EXPIRES_IN:'nonsense'}}),
  runtimeFixture({envPatch:{OXSTEED_APP_MODE:'practice'}}),
 ])assert.throws(()=>f.access.assertAccessSigningRuntime(f.env));
 const compatible=runtimeFixture();compatible.access.assertAccessSigningRuntime(compatible.env);
 compatible.env.OXSTEED_ACCESS_SIGNING_KEYRING_JSON=JSON.stringify(config('active'));
 assert.throws(()=>compatible.access.verifyAccessToken(original(),LEGACY));
 const modeDrift=runtimeFixture();modeDrift.access.assertAccessSigningRuntime(modeDrift.env);
 Object.assign(modeDrift.env,{OXSTEED_APP_MODE:'practice',OXSTEED_ACCESS_SIGNING_KEYRING_JSON:'',
  OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED:'false',OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED:'false'});
 assert.throws(()=>modeDrift.access.verifyAccessToken(original(),LEGACY));
 const practice=runtimeFixture({envPatch:{OXSTEED_APP_MODE:'practice',OXSTEED_ACCESS_SIGNING_KEYRING_JSON:'',
  OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED:'false',OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED:'false'}});
 practice.access.assertAccessSigningRuntime(practice.env);
 assert.equal(practice.access.verifyAccessToken(original(),LEGACY).sid,access.sid);
});
testCase('all standard direct access issuer/verifier boundaries route through source-gated adapter',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
 assert.match(read('middleware/auth.js'),/const accessToken = signAccessToken\(/);
 assert.match(read('middleware/auth.js'),/const refreshToken = jwt.sign\(/);
 assert.equal((read('middleware/auth.js').match(/verifyAccessTokenSignature\(token, JWT_SECRET\)/g)||[]).length,2);
 assert.match(read('controllers/superAdminController.js'),/const impersonationToken = signAccessToken\(/);
 for(const f of ['bootstrap/realtime.js','realtime/chatNamespace.js','services/authService.js']){
  assert.match(read(f),/verifyAccessTokenSignature\(token,/);
  assert.doesNotMatch(read(f),/jwt\.verify\(/);
 }
 assert.match(read('utils/validateEnv.js'),/assertAccessSigningRuntime\(\)/);
 assert.match(read('practice/worldContext.js'),/jwt\.verify\(token, env.JWT_SECRET/);
 assert.equal(prep.SOURCE_ACCESS_SIGNING_ROTATION_ENABLED,false);
 assert.equal(prep.SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED,false);
 assert.equal(prep.SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED,false);
});
testCase('actual required HTTP auth retains expired-token response and denies unknown kid before database work',async()=>{
 const f=runtimeFixture({phase:'active',sign:true}),auth=f.auth();
 function response(){
  return {statusCode:200,body:null,status(n){this.statusCode=n;return this;},json(x){this.body=x;return this;}};
 }
 for(const [token,code] of [[nextToken(access,{expiresIn:-1}),'token_expired'],[original(access,{keyid:'unknown'}),'invalid_token']]){
  const res=response();
  await auth.authenticate({headers:{authorization:'Bearer '+token},cookies:{}},res,()=>{throw Error('unexpected authenticated request');});
  assert.equal(res.statusCode,401);assert.equal(res.body.code,code);
 }
});
testCase('keyring-enabled guest-capable money routes never downgrade a presented invalid/retired/wrong-purpose token to anonymous',async()=>{
 const active=runtimeFixture({phase:'active',sign:true}),retired=runtimeFixture({phase:'legacy-retired',sign:true,retire:true}),legacy=runtimeFixture({verify:false});
 function response(){return {statusCode:200,body:null,status(n){this.statusCode=n;return this;},json(x){this.body=x;return this;}};}
 const refresh=jwt.sign({id:access.id,type:'refresh',jti:'synthetic-refresh'},LEGACY,{algorithm:'HS256',expiresIn:600});
 for(const [f,token] of [[active,refresh],[active,original(access,{keyid:'unknown'})],[active,nextToken(access,{expiresIn:-1})],[retired,original()]]){
  const res=response();let guest=0;
  await f.auth().authenticateIfPresent({headers:{authorization:'Bearer '+token},cookies:{}},res,()=>guest++);
  assert.equal(guest,0);assert.equal(res.statusCode,401);assert.equal(res.body.code,'session_invalid');
 }
 const res=response();let guest=0;
 await active.auth().authenticateIfPresent({headers:{},cookies:{}},res,()=>guest++);
 assert.equal(guest,1);
 // Current production's hard-off source still allows its existing stale artifact exception.
 await legacy.auth().authenticateIfPresent({headers:{authorization:'Bearer '+original(access,{expiresIn:-1})},cookies:{}},res,()=>guest++);
 assert.equal(guest,2);
 const drift=runtimeFixture();drift.access.assertAccessSigningRuntime(drift.env);drift.env.OXSTEED_ACCESS_SIGNING_KEYRING_JSON='malformed';
 const denied=response();await drift.auth().authenticateIfPresent({headers:{authorization:'Bearer '+original()},cookies:{}},denied,()=>guest++);
 assert.equal(denied.statusCode,401);assert.equal(guest,2);
});
testCase('new and legacy-read compatibility access lifetimes cannot outlive existing revocation markers',()=>{
 const a=adapter('active'),c=adapter('compatibility');
 const limits=require('../utils/accessTokenLifetime');
 assert.equal(limits.STANDARD_ACCESS_MAX_SECONDS,900);assert.equal(limits.IMPERSONATION_ACCESS_MAX_SECONDS,1800);
 const imp={id:'synthetic-target',role:'customer',typ:'access',impersonation:true,impersonated_by:'synthetic-admin',jti:'synthetic-imp'};
 assert.equal(a.verifyAccess(a.signAccess(access,900)).exp-a.verifyAccess(a.signAccess(access,900)).iat<=900,true);
 assert.equal(c.verifyAccess(a.signAccess(imp,1800)).impersonation,true);
 for(const [payload,max] of [[access,900],[imp,1800]]){
  refuses(()=>a.signAccess(payload,max+1));refuses(()=>c.signAccess(payload,max+1));
  refuses(()=>a.verifyAccess(nextToken(payload,{expiresIn:max+1})));
  refuses(()=>c.verifyAccess(original(payload,{expiresIn:max+1})));
 }
 refuses(()=>a.verifyAccess(nextToken({...access,iat:Math.floor(Date.now()/1000)+60})));
 const tooLong=runtimeFixture({envPatch:{JWT_EXPIRES_IN:'16m'}});assert.throws(()=>tooLong.access.assertAccessSigningRuntime(tooLong.env));
 const compatible=runtimeFixture();compatible.access.assertAccessSigningRuntime(compatible.env);compatible.env.JWT_EXPIRES_IN='16m';assert.throws(()=>compatible.access.verifyAccessToken(original(),LEGACY));
});

testCase('detached retirement window refuses time-only, stale/replayed or cross-generation evidence',()=>{
 const active=config('active'),retired=config('legacy-retired');
 const fence={activeConfig:active,fenceId:'synthetic-fence-a',cutoffSeconds:1000,legacyMaxSeconds:1800,skewSeconds:5};
 let now=2810;
 const make=(overrides={})=>prep.testOnly.retirementWindowFixture({...fence,clock:()=>now,...overrides});
 const evidence={nextKeyId:ID,fenceId:fence.fenceId,cutoffSeconds:1000,issuerCount:0,rollbackIssuerCount:0,
   socketDrainAtSeconds:2810,legacySocketCount:0,observedAtSeconds:2810};
 const proof=make();
 refuses(()=>proof.observe({}));
 for(const diff of [{socketDrainAtSeconds:2809},{observedAtSeconds:2809},{observedAtSeconds:2811},{issuerCount:1},
   {rollbackIssuerCount:1},{legacySocketCount:1},{fenceId:'other-fence'},{cutoffSeconds:999},{nextKeyId:'other-key'},
   {legacySocketCount:'0'},{unexpected:true}]){
   refuses(()=>proof.observe({...evidence,...diff}));
 }
 refuses(()=>make({legacyMaxSeconds:1799}));
 refuses(()=>make({skewSeconds:-1}));
 refuses(()=>make({cutoffSeconds:Number.MAX_SAFE_INTEGER}));
 const longer=make({legacyMaxSeconds:1801});refuses(()=>longer.observe(evidence));
 now=2809;refuses(()=>proof.observe({...evidence,observedAtSeconds:2809}));now=2810;
 const receipt=proof.observe(evidence);
 refuses(()=>make().verify(active,retired,receipt));
 refuses(()=>proof.verify(active,retired,{...receipt}));
 assert.deepEqual(proof.verify(active,retired,receipt),{windowElapsed:true,issuerAndSocketEvidenceRequired:true,syntheticOnly:true,runtimeActivationAllowed:false});
 refuses(()=>proof.verify(active,retired,receipt));
 refuses(()=>proof.observe(evidence));
 const staleProof=make(),stale=staleProof.observe(evidence);now=2811;refuses(()=>staleProof.verify(active,retired,stale));now=2810;
 refuses(()=>staleProof.verify(active,retired,stale));
 const wrongProof=make(),wrong=wrongProof.observe(evidence);refuses(()=>wrongProof.verify(active,{...retired,nextKeyBase64:crypto.randomBytes(32).toString('base64')},wrong));
 refuses(()=>wrongProof.verify(active,retired,wrong));
 const switchedProof=make(),switched=switchedProof.observe(evidence),different=crypto.randomBytes(32).toString('base64');
 refuses(()=>switchedProof.verify({...active,nextKeyBase64:different},{...retired,nextKeyBase64:different},switched));
 const phaseProof=make(),phase=phaseProof.observe(evidence);refuses(()=>phaseProof.verify(config('compatibility'),retired,phase));
 refuses(()=>phaseProof.verify(active,retired,phase));
});
