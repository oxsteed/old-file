'use strict';
// Real socket-only PostgreSQL16, actual profile controller and mode helper
// source, actual canonical writer/reader/generation trigger. JWT admission,
// session issuance and address hook invocation are separately bounded
// synthetic adapters; mounted existing routers are covered in hosted Jest.
const {test,before,after,beforeEach}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),vm=require('node:vm');
const {Pool}=require('pg'),{userContactColumns}=require('../security/contactFields'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const contacts=require('../security/userContactRead'),{NORMALIZERS}=require('../utils/blindIndex');
const {finishUserContactSuccessorWrite}=require('../security/userContactSuccessor');
const {afterStreetWrite}=require('../security/userProfileStreetEncryption');
const env={ENCRYPTION_KEY:'51'.repeat(32),OXSTEED_KEK:'52'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'53'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'selfprofiletest'}));
for(const k of Object.keys(env))assert.equal(process.env[k],undefined);
Object.assign(process.env,env);
assert.equal(contacts.selfProfileContactRead.encrypted,true);
assert.equal(contacts.userContactRead.encrypted,false);
assert.equal(contacts.primarySessionContactRead.encrypted,true);
const strict=contacts.selfProfileContactRead,legacy=contacts.userContactRead;
const src=fs.readFileSync(path.join(__dirname,'../controllers/authController.js'),'utf8');
function section(a,b){const x=src.indexOf(a),y=src.indexOf(b,x);assert(x>=0&&y>x);return src.slice(x,y);}
const body=section('function selfProfileGeneration(','async function changePassword(');
const formatter=section('function formatAuthUser(','// LOGIN - Updated');
const language=section('function normalizeSupportedLanguage(','function formatAuthUser(');
const routesAuth=fs.readFileSync(path.join(__dirname,'../routes/auth.js'),'utf8'),routesUsers=fs.readFileSync(path.join(__dirname,'../routes/users.js'),'utf8');
assert.match(routesAuth,/router.put\('\/profile', authLimiter, authenticate, updateProfile\)/);
assert.match(routesAuth,/router.patch\('\/me', authLimiter, authenticate, updateProfile\)/);
assert.match(routesUsers,/router.patch\('\/me', authenticate, rejectImpersonated, updateProfile\)/);
const AppError=require('../utils/appError');
let root,data,socket,port,bin,real,started=false,strictUpdate,legacyUpdate,queries=[],streetCalls=[],successorCalls=[],sessions=[],revocations=[],modeGranted=true,practice=false,forcedGeneration=false,forcedId=false;
const sql=(q,a)=>real.query(q,a);
function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},stdio:'pipe',timeout:30000});}
const db={async connect(){const realClient=await real.connect();return {async query(q,args){queries.push([q,args]);const result=await realClient.query(q,args);
 if(/^UPDATE users\n\s+SET/.test(q)&&q.includes('profile_generation')&&(forcedGeneration||forcedId))return {rows:result.rows.map(row=>({...row,...(forcedGeneration?{profile_generation:'0'}:{}),...(forcedId?{id:crypto.randomUUID()}: {})}))};
 return result;},release:()=>realClient.release()};}};
function loadMode(){
 const code=fs.readFileSync(path.join(__dirname,'../utils/modeRole.js'),'utf8'),module={exports:{}};
 vm.runInNewContext(code,{module,exports:module.exports,require(name){
  if(name==='crypto')return crypto;
  if(name==='../security/userContactRead')return contacts;
  if(name==='../services/tokenRevocationService')return {revokeAccessTokenId:async hash=>revocations.push(hash)};
  if(name==='../services/helperOnboarding')return {loadHelperOnboarding:async()=>({complete:false})};
  throw Error('Unexpected fixture dependency');
 }});
 return module.exports;
}
function loadProfile(reader,projection,sessionReader=contacts.primarySessionContactRead){
 const context={pool:db,contactRead:legacy,sessionContactRead:sessionReader,selfProfileContactRead:reader,selfProfileUserProjection:projection,authUserProjection:contacts.authUserProjection,
  isPracticeMode:()=>practice,countriesUtil:require('../utils/countries'),modeRoleUtil:loadMode(),accessModeGate:{checkModeChange:async()=>modeGranted?{allowed:true}:{allowed:false,code:'fixture_denied',capability:'helper'}},
  contactNormalizers:NORMALIZERS,userContactColumns,AppError,logger:{error(){}},SUPPORTED_LANGUAGE_CODES:new Set(['en','es','fr','ht','ar']),
  getEffectiveTier:u=>u.tier||'free',isTrialActive:()=>false,trialDaysLeft:()=>0,normalizeStoredPublicUrl:v=>v,
  async finishUserContactSuccessorWrite(client,contact,id){successorCalls.push({id,phone:contact.phone});return finishUserContactSuccessorWrite(client,contact,id);},
  async afterStreetWrite(client,input){streetCalls.push(JSON.parse(JSON.stringify(input)));return afterStreetWrite(client,input);},
  generateTokens:user=>{assert(user.id&&user.email&&user.phone);return {sid:'fixture-next',accessToken:'fixture-token'};},
  currentSessionForModeSwitch:async()=>({id:1}),familyContinuity:()=>({}),
  async insertSession(client,{user}){sessions.push(user.id);await client.query('INSERT INTO sessions(id,user_id,is_valid,is_revoked,access_token_hash) VALUES(3,$1,true,false,$2)',[user.id,'new-synthetic-hash']);return {id:3};},
  setIssuedSessionCookies(){},issueSessionCsrf:async()=>{},bodyTokens:()=>({}),Date};
 return vm.runInNewContext(language+formatter+body+'\nupdateProfile;',context,{filename:'actual-self-profile-controller.js'});
}
function response(){return {code:200,body:null,status(n){this.code=n;return this;},json(v){this.body=JSON.parse(JSON.stringify(v));return this;}};}
async function invoke(fn,u,patch,extras={}){const r=response();await fn({user:{id:u.id,role:u.role||'customer',default_mode:u.mode||'customer',country:'US'},body:patch,...extras},r);return r;}
async function seed({phone='+15550101111',legacyPhone=phone,legacyEmail=null,role='customer',mode='customer'}={}){
 const id=crypto.randomUUID(),email=id+'@fixture.invalid',pair=userContactColumns(id,{email,phone});
 await sql(`INSERT INTO users(id,email,phone,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,role,default_mode,country,phone_number,phone_verified,phone_verified_at,otp_code,otp_expires_at,reset_token,reset_token_expires,otp_attempts)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'US',$10,$11,CASE WHEN $11 THEN NOW() ELSE NULL END,'fixture-otp',NOW()+INTERVAL '5 minutes','fixture-reset',NOW()+INTERVAL '5 minutes',3)`,
 [id,legacyEmail||email,legacyPhone,pair.email_encrypted,pair.email_blind_index,pair.phone_encrypted,pair.phone_blind_index,role,mode,phone,Boolean(phone)]);
 return {id,email,phone,role,mode};
}
const get=async u=>(await sql('SELECT * FROM users WHERE id=$1',[u.id])).rows[0];
before(async()=>{
 assert.notEqual(process.getuid(),0);bin=fs.realpathSync(process.env.SELF_PROFILE_NATIVE_PG_BIN||'');assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
 root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-self-profile-contact-')));data=path.join(root,'data');socket=path.join(root,'socket');fs.mkdirSync(socket,{mode:0o700});port=23000+process.pid%18000;
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 real=new Pool({host:socket,port,user:'fixture',database:'postgres',password:'',ssl:false,max:4,connectionTimeoutMillis:3000,statement_timeout:10000});
 assert.deepEqual((await sql("SELECT current_database() db,host(inet_server_addr()) addr,current_setting('data_directory') dir,current_setting('listen_addresses') listen")).rows[0],{db:'postgres',addr:null,dir:data,listen:''});
 await sql(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_blind_index text,phone_blind_index text,deleted_at timestamptz,is_active bool DEFAULT true,
 first_name text DEFAULT 'Fixture',last_name text DEFAULT 'User',role text DEFAULT 'customer',default_mode text DEFAULT 'customer',email_verified bool DEFAULT true,is_verified bool,
 onboarding_status text,onboarding_completed bool,contact_completed bool,profile_completed bool,tier_selected bool,w9_completed bool,terms_accepted bool,
 tier text,membership_tier text,subscription_status text,id_verified bool,background_check_passed bool,address_line1 text,address_line2 text,city text,state text,zip_code text,country text,
 country_confirmed bool,bio text,profile_photo_url text,preferred_language text,display_name_preference text,didit_status text DEFAULT 'skipped',didit_verified_at timestamptz,didit_enforcement_required bool DEFAULT false,
 trial_started_at timestamptz,trial_ends_at timestamptz,logistics_role text,updated_at timestamptz DEFAULT NOW(),
 is_restricted bool DEFAULT false,is_suspended bool DEFAULT false,suspended_until timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,
 phone_number text,phone_verified bool,phone_verified_at timestamptz,otp_code text,otp_expires_at timestamptz,reset_token text,reset_token_expires timestamptz,
 otp_attempts int DEFAULT 0,otp_locked_until timestamptz,otp_last_sent_at timestamptz);
 CREATE TABLE businesses(user_id uuid,is_primary bool,business_name text);
 CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,is_listed bool);
 CREATE TABLE sessions(id int PRIMARY KEY,user_id uuid,is_valid bool,is_revoked bool,access_token_hash text,revoked_at timestamptz);`);
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8'));
 strictUpdate=loadProfile(strict,contacts.selfProfileUserProjection);legacyUpdate=loadProfile(legacy,contacts.authUserProjection);
});
after(async()=>{if(real)await real.end();if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);if(root)fs.rmSync(root,{recursive:true,force:true});});
beforeEach(async()=>{await sql('TRUNCATE users,businesses,helper_profiles,sessions');queries=[];streetCalls=[];successorCalls=[];sessions=[];revocations=[];modeGranted=true;practice=false;forcedGeneration=false;forcedId=false;});
test('strict noncontact edit authenticates canonical pair, not retained decoy and preserves generation',async()=>{
 const u=await seed({legacyEmail:'decoy@fixture.invalid',legacyPhone:'+19999999999'});const result=await invoke(strictUpdate,u,{bio:' hello ',address_line1:'fixture address'});
 assert.equal(result.code,200);assert.equal(result.body.user.email,u.email);assert.equal(result.body.user.phone,u.phone);assert.equal(result.body.user.bio,'hello');assert(!JSON.stringify(result.body).includes('profile_generation'));assert.equal((await get(u)).contact_credential_generation,'0');
 assert.deepEqual(streetCalls,[{id:u.id,expected:{address_line1:'fixture address'}}]);assert.deepEqual(successorCalls,[]);
 assert(queries.some(([q])=>q.includes('FOR UPDATE')&&q.includes('email_encrypted')&&!q.includes('phone_number')));assert(queries.find(([q])=>q.includes('RETURNING')&&q.includes('profile_generation'))[0].includes('phone_encrypted'));
});
test('strict real phone change resets verified proof, preserves last verified alias, invalidates OTP/reset and generation',async()=>{
 const u=await seed(),p='+15550102222',r=await invoke(strictUpdate,u,{phone:p});
 assert.equal(r.code,200);assert.equal(r.body.user.phone,p);const row=await get(u);assert.equal(row.phone_number,u.phone);assert.equal(row.phone_verified,false);assert.equal(row.phone_verified_at,null);assert.equal(row.contact_credential_generation,'1');assert.equal(row.otp_code,null);assert.equal(row.reset_token,null);assert.equal(row.otp_attempts,3);
 assert.equal(strict.hydrate(row,['email','phone']).phone,p);assert.deepEqual(successorCalls,[{id:u.id,phone:p}]);
});
test('formatting-only retains verification; same, blank and omitted do not rewrite',async()=>{
 const u=await seed(),r=await invoke(strictUpdate,u,{phone:'+1 (555) 010-1111'});assert.equal(r.code,200);const row=await get(u);assert.equal(row.phone_verified,true);assert(row.phone_verified_at);assert.equal(row.contact_credential_generation,'1');assert.equal(row.phone_number,u.phone);
 for(const phone of ['+1 (555) 010-1111','  ',null]){assert.equal((await invoke(strictUpdate,u,{phone})).code,200);assert.equal((await get(u)).contact_credential_generation,'1');}
 assert.equal((await invoke(strictUpdate,u,{phone:'15550101111'})).code,200);assert.equal((await get(u)).phone_verified,false);
});
test('strict refuses restricted, suspended, erased, stale role, invalid phone and practice/impersonation without mutation',async()=>{
 for(const field of ['is_restricted','is_suspended','pseudonymized_at','deletion_finalized_at']){
  const u=await seed();await sql(field==='is_restricted'?'UPDATE users SET is_restricted=true WHERE id=$1':field==='is_suspended'?'UPDATE users SET is_suspended=true WHERE id=$1':field==='pseudonymized_at'?'UPDATE users SET pseudonymized_at=NOW() WHERE id=$1':'UPDATE users SET deletion_finalized_at=NOW() WHERE id=$1',[u.id]);
  assert.equal((await invoke(strictUpdate,u,{phone:'+15550102222'})).code,409);assert.equal((await get(u)).phone,u.phone);
 }
 const u=await seed();assert.equal((await invoke(strictUpdate,{...u,role:'helper'},{phone:'+15550102222'})).code,409);
 assert.equal((await invoke(strictUpdate,u,{phone:'not a phone'})).code,400);
 assert.equal((await invoke(strictUpdate,u,{phone:'+15550102222'},{isImpersonated:true})).code,403);
 for(const extra of [{impersonatedBy:'fixture'},{impersonationJti:'fixture'},
   {user:{id:u.id,role:'customer',default_mode:'customer',country:'US',internal_access_id:'fixture'}},
   {user:{id:u.id,role:'customer',default_mode:'customer',country:'US',internal_access_route:'fixture'}},
   {user:{id:u.id,role:'customer',default_mode:'customer',country:'US',practice_world_id:'fixture'}},
   {user:{id:u.id,role:'customer',default_mode:'customer',country:'US',practice_persona:'customer'}}])
  assert.equal((await invoke(strictUpdate,u,{phone:'+15550102222'},extra)).code,403);
 practice=true;assert.equal((await invoke(strictUpdate,u,{phone:'+15550102222'})).code,403);practice=false;assert.equal((await get(u)).contact_credential_generation,'0');
});
test('wrong current or returned index/row generation denies, rolls back actual mutation',async()=>{
 const u=await seed();await sql("UPDATE users SET phone_blind_index='bad' WHERE id=$1",[u.id]);assert.equal((await invoke(strictUpdate,u,{phone:'+15550102222'})).code,500);assert.equal((await get(u)).phone,u.phone);
 const good=await seed();forcedGeneration=true;assert.equal((await invoke(strictUpdate,good,{phone:'+15550102222'})).code,409);forcedGeneration=false;assert.equal((await get(good)).contact_credential_generation,'0');
 forcedId=true;assert.equal((await invoke(strictUpdate,good,{phone:'+15550102222'})).code,409);assert.equal((await get(good)).phone,good.phone);
});
test('concurrent two phone writes serialize on the exact owner and cannot restore verification',async()=>{
 const u=await seed();const results=await Promise.all([invoke(strictUpdate,u,{phone:'+15550103333'}),invoke(strictUpdate,u,{phone:'+15550104444'})]);
 assert(results.every(r=>r.code===200));const row=await get(u);assert.equal(row.contact_credential_generation,'2');assert.equal(row.phone_verified,false);assert.equal(row.phone_number,u.phone);
});
test('strict mode switch uses actual canonical mode helper and calling session only, address hook retained; denied mode stays ordinary',async()=>{
 const u=await seed();await sql("INSERT INTO sessions VALUES(1,$1,true,false,'old-call',NULL),(2,$1,true,false,'other-call',NULL)",[u.id]);
 const r=await invoke(strictUpdate,u,{default_mode:'helper',phone:'+15550102222',address_line2:'fixture line'});assert.equal(r.code,200);assert.equal(r.body.mode_switched,true);assert.equal(r.body.user.role,'helper');assert.equal(r.body.user.phone,'+15550102222');assert.deepEqual(sessions,[u.id]);assert.deepEqual(revocations,['old-call']);assert.deepEqual(streetCalls,[{id:u.id,expected:{address_line2:'fixture line'}}]);
 const states=(await sql('SELECT id,is_valid FROM sessions ORDER BY id')).rows;assert.deepEqual(states,[{id:1,is_valid:false},{id:2,is_valid:true},{id:3,is_valid:true}]);
 modeGranted=false;const other=await seed();const no=await invoke(strictUpdate,other,{default_mode:'helper',bio:'still saved'});assert.equal(no.code,200);assert.equal(no.body.mode_switched,false);assert.equal(no.body.user.role,'customer');assert.equal(no.body.user.bio,'still saved');
});
test('strict mode switch refuses an independently disabled canonical session reader',async()=>{
 const u=await seed(),blocked=loadProfile(strict,contacts.primarySessionUserProjection,legacy);
 const r=await invoke(blocked,u,{default_mode:'helper',phone:'+15550102222'});
 assert.equal(r.code,409);assert.equal((await get(u)).role,'customer');assert.equal((await get(u)).phone,u.phone);assert.deepEqual(sessions,[]);
});
test('literal OFF profile keeps historical response and query path',async()=>{
 const u=await seed({legacyEmail:'legacy@fixture.invalid',legacyPhone:'+19999999999'});const r=await invoke(legacyUpdate,u,{bio:'legacy'});assert.equal(r.code,200);assert.equal(r.body.user.email,'legacy@fixture.invalid');assert.equal(r.body.user.phone,'+19999999999');assert(!queries.some(([q])=>q.includes('profile_generation')));assert(queries.some(([q])=>q.includes('RETURNING *')));
});

// Actual mobile profile route/controller and strict cohort source on the
// same synthetic PG16 fixture. Strict selects actual reviewed source;
// the explicit separate rollback fixture selects only the prior literal.
const mobileCohortSource=fs.readFileSync(path.join(__dirname,'../security/mobileProfileContactCohort.js'),'utf8');
const literalMobile=require('../security/mobileProfileContactCohort');
assert.equal(literalMobile.enabled(),true);
const mobileSource=fs.readFileSync(path.join(__dirname,'../controllers/mobileController.js'),'utf8');
const routesMobile=fs.readFileSync(path.join(__dirname,'../routes/mobile.js'),'utf8');
assert.match(routesMobile,/router.get\('\/profile', authenticate, mobileController.getMobileProfile\)/);
assert.match(routesMobile,/router.patch\('\/profile', authenticate, mobileController.updateMobileProfile\)/);
function mobileSection(a,b){const start=mobileSource.indexOf(a),end=mobileSource.indexOf(b,start);assert(start>=0&&end>start);return mobileSource.slice(start,end);}
function loadMobileCohort(prerequisites=true, rollback=false){
 const module={exports:{}};
 assert.equal(mobileCohortSource.split('const ENABLED = true;').length,2);
 vm.runInNewContext(rollback?mobileCohortSource.replace('const ENABLED = true;','const ENABLED = false;'):mobileCohortSource,{module,exports:module.exports,require(name){
  if(name==='./userContactRead')return {...contacts,selfProfileContactRead:prerequisites?strict:legacy,selfProfileUserProjection:contacts.primarySessionUserProjection};
  if(name==='../utils/blindIndex')return {NORMALIZERS};
  if(name==='../practice/runtime')return {isPracticeMode:()=>practice};
  if(name==='../utils/appError')return AppError;
  throw Error('Unexpected mobile fixture dependency');
 }});
 return module.exports;
}
function loadMobile(cohort){
 const exports={};
 const context={exports,pool:{...db,query:sql},mobileProfileContacts:cohort,contactRead:legacy,authUserProjection:contacts.authUserProjection,
  AppError,userContactColumns,modeRoleUtil:loadMode(),countriesUtil:require('../utils/countries'),
  ...require('../services/access/policyRegistry'),accessFlags:{projectionEnabled:()=>false,clientFlags:()=>({})},accessService:{getProjection:async()=>null},
  require(name){assert.equal(name,'../services/access/modeGate');return {checkModeChange:async()=>modeGranted?{allowed:true}:{allowed:false,code:'fixture_denied',capability:'helper'}};},
  async finishUserContactSuccessorWrite(client,contact,id){successorCalls.push({id,phone:contact.phone});return finishUserContactSuccessorWrite(client,contact,id);},
  async afterStreetWrite(client,input){streetCalls.push(JSON.parse(JSON.stringify(input)));return afterStreetWrite(client,input);}};
 vm.runInNewContext(mobileSection('const INTENT_TO_MODE =','function requireBookingPaymentIntent(')+
  mobileSection('const SUPPORTED_LANGUAGES =','function addCountryCondition(')+
  mobileSection('exports.getMobileProfile =','exports.getFeed ='),context,{filename:'actual-mobile-profile-controller.js'});
 return exports;
}
async function invokeMobile(fn,u,body={},extras={}){
 const r=response();
 await fn({user:{id:u.id,role:u.role||'customer',default_mode:u.mode||'customer',country:'US',email:'auth-decoy@fixture.invalid',phone:'+19999999999',onboarding_step:'fixture-derived'},body,...extras},r,err=>{r.code=err.statusCode||err.status||500;r.body={code:err.code};});
 return r;
}
test('mobile strict GET and noncontact PATCH authenticate canonical contact, preserve existing derived DTO and address hook',async()=>{
 const m=loadMobile(loadMobileCohort()),u=await seed({legacyEmail:'decoy@fixture.invalid',legacyPhone:'+19999999999'});
 const result=await invokeMobile(m.getMobileProfile,u);assert.equal(result.code,200);assert.equal(result.body.data.profile.email,u.email);assert.equal(result.body.data.profile.phone,u.phone);assert.equal(result.body.data.profile.membership.onboardingStep,'fixture-derived');
 const updated=await invokeMobile(m.updateMobileProfile,u,{addressLine1:'fixture street',preferredLanguage:'fr'});
 assert.equal(updated.code,200);assert.equal(updated.body.data.profile.email,u.email);assert.equal(updated.body.data.profile.phone,u.phone);
 assert.equal(updated.body.data.profile.preferences.language,'fr');assert.equal((await get(u)).contact_credential_generation,'0');
 assert.deepEqual(streetCalls,[{id:u.id,expected:{address_line1:'fixture street'}}]);assert.deepEqual(successorCalls,[]);
});
test('mobile strict phone replacement resets verification but not historical alias, preserves attempt budget and serializes',async()=>{
 const m=loadMobile(loadMobileCohort()),u=await seed();
 const outcomes=await Promise.all([invokeMobile(m.updateMobileProfile,u,{phone:'+15550102222'}),invokeMobile(m.updateMobileProfile,u,{phone:'+15550103333'})]);
 assert(outcomes.every(r=>r.code===200));const row=await get(u);assert.equal(row.contact_credential_generation,'2');assert.equal(row.phone_verified,false);assert.equal(row.phone_verified_at,null);assert.equal(row.phone_number,u.phone);assert.equal(row.otp_code,null);assert.equal(row.reset_token,null);assert.equal(row.otp_attempts,3);
 assert(['+15550102222','+15550103333'].includes(strict.hydrate(row,['email','phone']).phone));
});
test('mobile strict formatting only preserves verification and identical/blank/omitted phone is no rewrite',async()=>{
 const m=loadMobile(loadMobileCohort()),u=await seed();
 assert.equal((await invokeMobile(m.updateMobileProfile,u,{phone:'+1 (555) 010-1111'})).code,200);
 for(const body of [{phone:'+1 (555) 010-1111'},{phone:null},{phone:'  '},{}])assert.equal((await invokeMobile(m.updateMobileProfile,u,body)).code,200);
 const row=await get(u);assert.equal(row.contact_credential_generation,'1');assert.equal(row.phone_verified,true);assert(row.phone_verified_at);assert.equal(row.phone_number,u.phone);
});
test('mobile strict denies wrong actor state, corrupt tuple, excluded session, disabled prerequisite, invalid phone before mutation',async()=>{
 const m=loadMobile(loadMobileCohort()),u=await seed();
 for(const extra of [{isImpersonated:true},{impersonatedBy:'x'},{user:{id:u.id,role:'customer',default_mode:'customer',country:'US',internal_access_id:'x'}},{user:{id:u.id,role:'customer',default_mode:'customer',country:'US',practice_world_id:'x'}}])assert.equal((await invokeMobile(m.updateMobileProfile,u,{phone:'+15550102222'},extra)).code,403);
 practice=true;assert.equal((await invokeMobile(m.getMobileProfile,u)).code,403);practice=false;
 assert.equal((await invokeMobile(loadMobile(loadMobileCohort(false)).updateMobileProfile,u,{phone:'+15550102222'})).code,503);
 assert.equal((await invokeMobile(m.updateMobileProfile,u,{phone:'not a phone'})).code,400);
 assert.equal((await invokeMobile(m.updateMobileProfile,{...u,role:'helper'},{phone:'+15550102222'})).code,409);
 await sql('UPDATE users SET is_restricted=true WHERE id=$1',[u.id]);assert.equal((await invokeMobile(m.getMobileProfile,u)).code,409);assert.equal((await get(u)).phone,u.phone);
 const bad=await seed();await sql("UPDATE users SET phone_blind_index='bad' WHERE id=$1",[bad.id]);assert.equal((await invokeMobile(m.getMobileProfile,bad)).code,500);assert.equal((await invokeMobile(m.updateMobileProfile,bad,{phone:'+15550102222'})).code,500);assert.equal((await get(bad)).phone,bad.phone);
 assert.deepEqual(successorCalls,[]);
});
test('mobile strict preserves actual gated mode transition and canonical return; forced CAS evidence rollback; literal OFF legacy unchanged',async()=>{
 const m=loadMobile(loadMobileCohort()),u=await seed();
 forcedGeneration=true;assert.equal((await invokeMobile(m.updateMobileProfile,u,{phone:'+15550102222'})).code,409);forcedGeneration=false;
 assert.equal((await get(u)).contact_credential_generation,'0');
 let r=await invokeMobile(m.updateMobileProfile,u,{intent:'offer_services',phone:'+15550102222'});
 assert.equal(r.code,200);assert.equal(r.body.data.modeSwitched,true);assert.equal(r.body.data.profile.role,'helper');assert.equal(r.body.data.profile.phone,'+15550102222');
 modeGranted=false;const denied=await seed();r=await invokeMobile(m.updateMobileProfile,denied,{intent:'offer_services',preferredLanguage:'fr'});
 assert.equal(r.code,200);assert.equal(r.body.data.modeSwitched,false);assert.equal(r.body.data.profile.role,'customer');assert.equal(r.body.data.profile.preferences.language,'fr');
 const rollback=loadMobileCohort(true,true);assert.equal(rollback.enabled(),false);
 const old=loadMobile(rollback),other=await seed({legacyEmail:'legacy@fixture.invalid',legacyPhone:'+19999999999'});
 r=await invokeMobile(old.updateMobileProfile,other,{});assert.equal(r.code,200);assert.equal(r.body.data.profile.email,'legacy@fixture.invalid');assert.equal(r.body.data.profile.phone,'+19999999999');
});
