'use strict';
// Standalone native proof of the exact controller function bodies and actual
// strict reader. The full-module Jest fixture is a separate hosted check.
// Only delivery/growth/grant side effects are synthetic, no app DB import.
const {test,before,after,beforeEach}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),vm=require('node:vm');
const {recheckRecoveryDelivery}=require('../security/recoveryDeliveryRecheck');
const {verificationStaffAuthorized,recheckVerificationResend}=require('../security/verificationResendDelivery');
const {Pool}=require('pg'),{userContactColumns}=require('../security/contactFields'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {createUserContactReader,recoveryContactRead,primarySessionContactRead,userContactRead,verificationResendContactRead}=require('../security/userContactRead'),{issueBearerToken,bearerTokenCandidates}=require('../security/bearerTokens'),{validate,rules}=require('../utils/validate');
const env={ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'recoveryfixture'}));
const otp='123456',OTP_HMAC_SECRET='synthetic-native-recovery-hmac',hashOtp=x=>crypto.createHmac('sha256',OTP_HMAC_SECRET).update(String(x)).digest('hex');
const neutral={message:'OTP sent'},generic={message:'If that email exists, a reset link has been sent.'},invalid={error:'Invalid or expired OTP'};
const source=fs.readFileSync(path.join(__dirname,'../controllers/authController.js'),'utf8');
function slice(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert(a>=0&&b>a);return source.slice(a,b);}
const bodies=slice('async function requestOTP(', '// Hard cap on a refresh-token family')+'\n'+slice('async function forgotPassword(', '// ===== SETTINGS PAGE ENDPOINTS =====')+'\n'+slice('async function resendVerification(', '// Switch a user\'s account-type');
const strict=createUserContactReader({encrypted:true,env});assert.equal(recoveryContactRead.encrypted,true);assert.equal(verificationResendContactRead.encrypted,true);assert.equal(userContactRead.encrypted,false);assert.equal(primarySessionContactRead.encrypted,true);Object.assign(process.env,env);
let typedAuth,typedPurpose,typedPractice=false,typedEvents=[],typedEventPayloads=[],beforeVerifyTransactionHook=null;
let root,data,socket,port,bin,real,started=false,auth,legacy,legacyResend,deliveries,grants,queries,revocations,deliveryHook,actualGrants,actualInviteMint,adminId,hasGlobalGrant,claimHook,providerResult,playbookCheck,workspaceTarget,guardMismatch,beforeRecheckHook,afterRecheckHook;
function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},stdio:'pipe',timeout:30000});}
const sql=(q,a)=>real.query(q,a);
function res(){return {code:200,body:null,status(code){this.code=code;return this;},json(body){this.body=JSON.parse(JSON.stringify(body));return this;}};}
const req=body=>({body,headers:{},ip:'127.0.0.1'});
before(async()=>{
 assert.notEqual(process.getuid(),0);bin=fs.realpathSync(process.env.CONTACT_RECOVERY_NATIVE_PG_BIN||'');assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
 root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-recovery-cohort-node-')));data=path.join(root,'data');socket=path.join(root,'socket');fs.mkdirSync(socket,{mode:0o700});port=22000+process.pid%20000;
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 const opts={host:socket,port,user:'fixture',database:'postgres',password:'',ssl:false,max:6,connectionTimeoutMillis:3000,statement_timeout:10000,lock_timeout:8000},bootstrap=new Pool(opts);
 try{await bootstrap.query('CREATE DATABASE recovery_cohort_fixture');}finally{await bootstrap.end();}
 real=new Pool({...opts,database:'recovery_cohort_fixture'});
 assert.deepEqual((await sql("SELECT current_database() db,host(inet_server_addr()) addr,current_setting('data_directory') dir,current_setting('listen_addresses') listen")).rows[0],{db:'recovery_cohort_fixture',addr:null,dir:data,listen:''});
 await sql(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_blind_index text,phone_blind_index text,deleted_at timestamptz,is_active bool NOT NULL DEFAULT true,
 preferred_language text DEFAULT 'ht',phone_verified bool DEFAULT true,phone_number text,phone_verified_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,otp_code text,otp_expires_at timestamptz,otp_attempts int DEFAULT 0,otp_locked_until timestamptz,otp_last_sent_at timestamptz,email_verified bool DEFAULT false,role text DEFAULT 'customer',totp_enabled bool DEFAULT false,country text DEFAULT 'HT',membership_tier text DEFAULT 'starter',reset_token text,reset_token_expires timestamptz,updated_at timestamptz DEFAULT NOW(),password_hash text DEFAULT 'synthetic-old-password',is_restricted bool DEFAULT false,is_suspended bool DEFAULT false,suspended_until timestamptz);CREATE TABLE sessions(user_id uuid,is_valid bool DEFAULT true,is_revoked bool DEFAULT false);CREATE UNIQUE INDEX uq_users_email_lower ON users(lower(email));`);
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261227025501_user_internal_system_classification.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/049_admin_search_and_permissions.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/646_delegation_grants.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/115_super_admin_regions.sql'),'utf8'));
 const grantAuth=fs.readFileSync(path.join(__dirname,'../middleware/adminAuth.js'),'utf8');
 const grantBody=grantAuth.slice(grantAuth.indexOf('const GRANT_LOOKUP_SQL'),grantAuth.indexOf('exports.hasGlobalGrant ='));
 hasGlobalGrant=vm.runInNewContext(grantBody+'\nhasGlobalGrant;',{db:{query:sql},exports:{}});

 await sql(fs.readFileSync(path.join(__dirname,'../migrations/643_user_passkeys.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/410_admin_passkeys.sql'),'utf8'));
 // Exact migration subsets for the feature grant+invite contract; no seed
 // from a real database. Investor tables are empty (out of scope).
 const featureDDL=fs.readFileSync(path.join(__dirname,'../migrations/20261203230000_access_control_center.sql'),'utf8');
 await sql(featureDDL.slice(featureDDL.indexOf('CREATE TABLE IF NOT EXISTS platform_features ('),featureDDL.indexOf('-- One current license record')));
 await sql(featureDDL.slice(featureDDL.indexOf('-- Who holds invite_only'),featureDDL.indexOf('-- Request-an-invite queue.')));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261207170100_credit25_invite_gating.sql'),'utf8'));
 await sql('CREATE TABLE investor_admissions(user_id uuid,invitation_id uuid,status text);CREATE TABLE investor_invitations(id uuid,created_by uuid,consumed_at timestamptz,revoked_at timestamptz);');
 const grantSource=fs.readFileSync(path.join(__dirname,'../services/access/featureAccessService.js'),'utf8');
 const grantText=grantSource.slice(grantSource.indexOf('async function grantAccess('),grantSource.indexOf('/** Revoke the bundle children'));
 const {getFeatureDefinition}=require('../services/access/featureCatalog');
 const grantAccess=vm.runInNewContext(grantText+'\ngrantAccess;',{getFeatureDefinition});
 const inviteSource=fs.readFileSync(path.join(__dirname,'../services/access/inviteAutoGrant.js'),'utf8');
 const inviteText=inviteSource.slice(inviteSource.indexOf('function normalizeEmail('),inviteSource.indexOf('async function mintInvestorGrant('))+
  inviteSource.slice(inviteSource.indexOf('async function mintVerifiedInviteGrants('),inviteSource.indexOf('module.exports ='));
 actualInviteMint=vm.runInNewContext(inviteText+'\n({mintFeatureInviteGrants,mintVerifiedInviteGrants});',{grantAccess,mintInvestorInviteGrants(){throw Error('investor fixture must remain empty');}});
 const pool={query:async(q,a)=>{queries.push([q,a]);const recoveryRecheck=q.includes('FOR SHARE')&&q.includes('contact_credential_generation = $2')&&q.includes('SELECT id FROM users WHERE id = $1');if(recoveryRecheck&&beforeRecheckHook)await beforeRecheckHook(q,a);const result=await sql(q,a);if(recoveryRecheck&&afterRecheckHook)await afterRecheckHook(q,a,result);if(claimHook&&/UPDATE users SET otp_code/.test(q)&&result.rows.length) await claimHook();return result;},connect:()=>real.connect()};
 const withTransaction=async(p,fn)=>{const c=await p.connect();try{await c.query('BEGIN');if(beforeVerifyTransactionHook)await beforeVerifyTransactionHook();const r=await fn({query:(q,a)=>{queries.push([q,a]);return c.query(q,a);}});await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
 const deliver=kind=>async(...a)=>{deliveries.push({kind,args:a});if(deliveryHook)await deliveryHook(kind,a);return providerResult;};
 const context={pool,usersOtpPurpose:require('../security/usersOtpPurpose'),recheckRecoveryDelivery,verificationStaffAuthorized,recheckVerificationResend,contactNormalizers:require('../utils/blindIndex').NORMALIZERS,recoveryContactRead:strict,verificationResendContactRead:strict,contactRead:userContactRead,crypto,Buffer,Date,hashOtp,OTP_RESEND_COOLDOWN_MS:60000,validate,rules,issueBearerToken,bearerTokenCandidates,withTransaction,
  isSignupPasswordValid:p=>typeof p==='string'&&p.length>=8,bcrypt:{async hash(p){return 'fixture-hash-'+crypto.createHash('sha256').update(p).digest('hex');}},SALT_ROUNDS:10,
  tokenRevocationService:{async revokeAllUserTokens(id){revocations.push(id);}},extractRequestDetails:()=>({ipAddress:null,userAgent:null}),logSecurityEvent:async()=>{},
  process:{env:{APP_URL:'https://fixture.invalid'}},logger:{info(){},warn(){},error(){}},sendOTPEmail:deliver('email'),sendOTPSMS:deliver('sms'),sendPasswordResetEmail:deliver('reset'),
  require(name){if(name==='../middleware/adminAuth')return {hasGlobalGrant};if(name==='../growth/emit')return {emitDomainEvent:async()=>{}};if(name==='../services/access/inviteAutoGrant')return {mintVerifiedInviteGrants:async(c,x)=>{grants.push(JSON.parse(JSON.stringify(x)));return actualGrants?actualInviteMint.mintVerifiedInviteGrants(c,x):{feature:[],investor:[]};}};throw Error('unexpected fixture dependency');}};
 auth=vm.runInNewContext(bodies+'\n({requestOTP,verifyOTP,forgotPassword,resetPassword,resendVerification,issueEmailVerificationCode});',context,{filename:'exact-recovery-controller-bodies.js'});
 legacy=vm.runInNewContext(bodies+'\n({requestOTP,verifyOTP,forgotPassword,resetPassword});',{...context,recoveryContactRead:createUserContactReader({encrypted:false,env})},{filename:'exact-legacy-recovery-controller-bodies.js'});
 guardMismatch=vm.runInNewContext(bodies+'\n({requestOTP,verifyOTP,forgotPassword});',{...context,verificationResendContactRead:createUserContactReader({encrypted:false,env})},{filename:'exact-recovery-resend-mismatch.js'});
 // Independently source-selected synthetic purpose mode. Original module
 // remains hard OFF and existing fixtures still exercise that exact path.
 const purposeSource=fs.readFileSync(path.join(__dirname,'../security/usersOtpPurpose.js'),'utf8');
 assert.equal(require('../security/usersOtpPurpose').enabled(),false);
 assert.equal(purposeSource.split('const ENABLED=false;').length,2);
 const purposeModule={exports:{}};
 vm.runInNewContext(purposeSource.replace('const ENABLED=false;','const ENABLED=true;'),{module:purposeModule,exports:purposeModule.exports,require(name){
  if(name==='node:crypto')return crypto;if(name==='../practice/runtime')return {isPracticeMode:()=>typedPractice};throw Error('Unexpected purpose fixture dependency');
 }});
 typedPurpose=purposeModule.exports;
 function selectedRecheck(name){
  const module={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../security',name+'.js'),'utf8'),{module,exports:module.exports,Date,require(n){assert.equal(n,'./usersOtpPurpose');return typedPurpose;}});
  return module.exports;
 }
 typedAuth=vm.runInNewContext(bodies+'\n({requestOTP,verifyOTP,resendVerification,issueEmailVerificationCode});',{...context,usersOtpPurpose:typedPurpose,
  ...selectedRecheck('recoveryDeliveryRecheck'),...selectedRecheck('verificationResendDelivery'),OTP_HMAC_SECRET,isPracticeMode:()=>typedPractice,
  require(name){if(name==='../growth/emit')return {emitDomainEvent:async(_,event,payload)=>{typedEvents.push(event);typedEventPayloads.push(JSON.parse(JSON.stringify(payload)));}};return context.require(name);}
 },{filename:'exact-purpose-otp-controller-bodies.js'});
 const workspaceSource=fs.readFileSync(path.join(__dirname,'../services/customer360Workspace.js'),'utf8');
 const onboardingSource=fs.readFileSync(path.join(__dirname,'../services/helperOnboarding.js'),'utf8');
 const onboardingColumns=onboardingSource.match(/const ONBOARDING_COLUMNS = `([^`]+)`;/)[1];
 const existing=new Set((await sql("SELECT column_name FROM information_schema.columns WHERE table_name='users'")).rows.map(r=>r.column_name));
 const fixtureColumns=[...onboardingColumns.split(',').map(x=>x.trim()),'didit_enforcement_required','didit_verified_at','is_suspended','is_restricted','w9_completed','last_login_at'];
 for(const name of fixtureColumns)if(!existing.has(name)){assert.match(name,/^[a-z_][a-z0-9_]*$/);await sql('ALTER TABLE users ADD COLUMN '+name+' text');}
 const body=workspaceSource.slice(workspaceSource.indexOf('async function target('),workspaceSource.indexOf('function access(req)'));
 workspaceTarget=vm.runInNewContext(body+'\ntarget;',{ONBOARDING_COLUMNS:onboardingColumns,UUID:/^[0-9a-f-]{36}$/i,db:pool,verificationResendContactRead:strict,contactRead:userContactRead,verificationStaffAuthorized,hasGlobalGrant,AppError:class extends Error{constructor(message,status,code){super(message);this.status=status;this.code=code;}}});
 const playbookSource=fs.readFileSync(path.join(__dirname,'../services/customer360Playbooks.js'),'utf8');
 const checkBody=playbookSource.slice(playbookSource.indexOf('async run({ customerId, adminId })'),playbookSource.indexOf('{ key: "resend_verification"'));
 playbookCheck=vm.runInNewContext('({'+checkBody.replace(/}\s*,\s*$/, '')+'}).run',{db:pool,verificationStaffAuthorized,verificationResendContactRead:strict,userContactRead,require:context.require});
 legacyResend=vm.runInNewContext(bodies+'\n({resendVerification,issueEmailVerificationCode});',{...context,verificationResendContactRead:createUserContactReader({encrypted:false,env})},{filename:'exact-legacy-verification-controller-bodies.js'});
});
after(async()=>{if(real)await real.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch(_){}if(root)fs.rmSync(root,{recursive:true,force:true});});
beforeEach(async()=>{typedPractice=false;typedEvents=[];typedEventPayloads=[];beforeVerifyTransactionHook=null;deliveries=[];grants=[];queries=[];revocations=[];deliveryHook=null;actualGrants=false;claimHook=null;beforeRecheckHook=null;afterRecheckHook=null;providerResult={success:true};await sql('TRUNCATE admin_search_log,admin_permission_grants,admin_regions,delegation_grants,users,sessions,user_passkeys,user_passkey_challenges,admin_passkeys,admin_passkey_challenges,platform_features,platform_feature_grants,platform_feature_invites,investor_admissions,investor_invitations');await sql("INSERT INTO platform_features(key,sector,access_level) VALUES('templates','fixture','invite_only')");adminId=(await seed({verified:true})).id;await sql("UPDATE users SET role='super_admin',totp_enabled=true WHERE id=$1",[adminId]);});
async function seed({corrupt=false,active=true,deleted=false,verified=false,phone='+15550102222'}={}){
 const id=crypto.randomUUID(),email='recovery-'+id+'@example.invalid',x=userContactColumns(id,{email,phone},env),decoy='legacy-'+id+'@example.invalid';
 await sql(`INSERT INTO users(id,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index,is_active,deleted_at,phone_number,otp_code,otp_expires_at,reset_token,reset_token_expires,email_verified) VALUES($1,$2,'+15559990000',$3,$4,$5,$6,$7,CASE WHEN $8 THEN NOW() ELSE NULL END,$9,$10,NOW()+interval '10 minutes','old-synthetic-reset',NOW()+interval '10 minutes',$11)`,[id,decoy,corrupt?'invalid':x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index,active,deleted,phone,hashOtp(otp),verified]);
 return{id,email,phone,x,decoy};
}
async function read(u){return(await sql('SELECT otp_code,otp_attempts,otp_last_sent_at,email_verified,reset_token,contact_credential_generation FROM users WHERE id=$1',[u.id])).rows[0];}
function lookup(u){assert.match(queries[0][0],/email_blind_index = \$1/);assert.doesNotMatch(queries[0][0],/\bemail\s*=|\bphone\s*[,=]/i);assert.deepEqual(Array.from(queries[0][1]),[u.x.email_blind_index]);}
async function race(u,kind,call){
 const c=await real.connect();let p;
 try{await c.query('BEGIN');const pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  if(kind==='email'){const x=userContactColumns(u.id,{email:'replacement-'+u.id+'@example.invalid',phone:u.phone},env);await c.query('UPDATE users SET email=$1,email_encrypted=$2,email_blind_index=$3 WHERE id=$4',[x.email,x.email_encrypted,x.email_blind_index,u.id]);}
  else if(kind==='email-cipher')await c.query("UPDATE users SET email_encrypted='corrupt-concurrent' WHERE id=$1",[u.id]);
  else if(kind==='phone'){const x=userContactColumns(u.id,{email:u.email,phone:'+15550103333'},env);await c.query('UPDATE users SET phone=$1,phone_encrypted=$2,phone_blind_index=$3,phone_number=$1 WHERE id=$4',[x.phone,x.phone_encrypted,x.phone_blind_index,u.id]);}
  else if(kind==='verification')await c.query('UPDATE users SET phone_verified=false WHERE id=$1',[u.id]);
  else await c.query('UPDATE users SET is_active=false WHERE id=$1',[u.id]);
  p=call();let blocked=false;for(let i=0;i<250&&!blocked;i++){blocked=(await sql('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) blocked',[pid])).rows[0].blocked;if(!blocked)await new Promise(r=>setTimeout(r,20));}
  assert(blocked);await c.query('COMMIT');await p;
 }finally{await c.query('ROLLBACK').catch(()=>{});c.release();if(p)await p;}
}
test('actual approved primary-session reader remains independently strict on same native fixture',async()=>{
 const u=await seed(),reader=primarySessionContactRead,l=reader.emailLookup(u.email);
 const {rows}=await sql(`SELECT id,${reader.project(['email','phone'])} FROM users WHERE ${l.where}`,l.params);
 assert.equal(rows.length,1);const hydrated=reader.hydrate(rows[0],['email','phone'],{matchedEmail:u.email});assert.equal(hydrated.email,u.email);assert.equal(hydrated.phone,u.phone);
 const poison=reader.emailLookup(u.decoy);assert.equal((await sql(`SELECT id FROM users WHERE ${poison.where}`,poison.params)).rows.length,0);
 assert.equal(recoveryContactRead.encrypted,true);assert.equal(userContactRead.encrypted,false);
});
test('native strict email and SMS issuance/reset use only authenticated contact despite poisoned retained plaintext',async()=>{
 const u=await seed({verified:true}),r=res();await auth.requestOTP(req({email:u.email,channel:'sms',phone:'+15559997777'}),r);lookup(u);assert.deepEqual(r.body,neutral);assert.equal(deliveries[0].kind,'sms');assert.equal(deliveries[0].args[0],u.phone);
 await sql('UPDATE users SET otp_last_sent_at=NULL WHERE id=$1',[u.id]);queries=[];await auth.requestOTP(req({email:u.email}),res());lookup(u);assert.equal(deliveries[1].kind,'email');assert.equal(deliveries[1].args[0],u.email);
 queries=[];await auth.forgotPassword(req({email:u.email}),res());lookup(u);assert.equal(deliveries[2].kind,'reset');assert.equal(deliveries[2].args[0],u.email);assert.notEqual((await read(u)).reset_token,'old-synthetic-reset');
});
test('actual verify consumes exactly matching email and grants only current AAD-bound user, replay denies',async()=>{
 const u=await seed(),r=res();await auth.verifyOTP(req({email:u.email,otp}),r);lookup(u);assert.deepEqual(r.body,{message:'Email verified'});assert.deepEqual(grants,[{userId:u.id,email:u.email}]);assert.equal((await read(u)).email_verified,true);
 const replay=res();await auth.verifyOTP(req({email:u.email,otp}),replay);assert.equal(replay.code,400);assert.equal(grants.length,1);
});
test('legacy-only lookup, malformed ciphertext, inactive and deleted all deny with no sends or verification',async()=>{
 const good=await seed(),bad=await seed({corrupt:true}),inactive=await seed({active:false}),deleted=await seed({deleted:true});
 for(const email of [good.decoy,bad.email,inactive.email,deleted.email]){let r=res();await auth.requestOTP(req({email}),r);assert.deepEqual(r.body,neutral);r=res();await auth.forgotPassword(req({email}),r);assert.deepEqual(r.body,generic);r=res();await auth.verifyOTP(req({email,otp}),r);assert.equal(r.code,400);assert.deepEqual(r.body,invalid);}
 assert.deepEqual(deliveries,[]);assert.deepEqual(grants,[]);
});
for(const [kind,action] of [['email','otp'],['email-cipher','otp'],['phone','sms'],['verification','sms'],['email','reset'],['email-cipher','reset'],['email','verify'],['email','attempt'],['inactive','reset']])test('native locked '+kind+' wins against '+action,async()=>{
 const u=await seed({verified:action==='sms'}),before=await read(u),r=res(),body={email:u.email,otp:action==='attempt'?'000000':otp,...(action==='sms'?{channel:'sms'}:{})};
 await race(u,kind,()=>action==='reset'?auth.forgotPassword(req(body),r):['verify','attempt'].includes(action)?auth.verifyOTP(req(body),r):auth.requestOTP(req(body),r));
 assert.deepEqual(await read(u),{...before,otp_code:null,reset_token:null,contact_credential_generation:String(BigInt(before.contact_credential_generation)+1n)});assert.deepEqual(deliveries,[]);assert.deepEqual(grants,[]);
 if(action==='reset')assert.deepEqual(r.body,generic);else if(['verify','attempt'].includes(action)){assert.equal(r.code,400);assert.deepEqual(r.body,invalid);}else assert.deepEqual(r.body,neutral);
});

test('strict SMS never proves a previously unverified email; authenticated email delivery then consumes exact code',async()=>{
 const u=await seed(),r=res();await auth.requestOTP(req({email:u.email,channel:'sms',phone:'+15559998888'}),r);
 assert.deepEqual(r.body,neutral);assert.equal(deliveries.length,1);assert.equal(deliveries[0].kind,'email');assert.equal(deliveries[0].args[0],u.email);
 const confirm=res();await auth.verifyOTP(req({email:u.email,otp:deliveries[0].args[1]}),confirm);
 assert.deepEqual(confirm.body,{message:'Email verified'});assert.deepEqual(grants,[{userId:u.id,email:u.email}]);
});
test('strict verified SMS passes only explicit canonical international destination; raw local or 00 alias never guesses',async()=>{
 const exact=await seed({verified:true,phone:'+509 1234 5678'});await auth.requestOTP(req({email:exact.email,channel:'sms'}),res());
 assert.equal(deliveries[0].kind,'sms');assert.equal(deliveries[0].args[0],'+50912345678');assert.match(queries[1][0],/phone_verified IS TRUE AND email_verified IS TRUE/);
 for(const phone of ['12345678','0050912345678','+0123456789']){const u=await seed({verified:true,phone});await auth.requestOTP(req({email:u.email,channel:'sms'}),res());assert.equal(deliveries.at(-1).kind,'email');assert.equal(deliveries.at(-1).args[0],u.email);}
});
test('legacy SMS challenge is indistinguishable in stored fields: expiry/drain is mandatory before strict activation',async()=>{
 const u=await seed();await sql('UPDATE users SET email=$1,phone=$2 WHERE id=$3',[u.email,u.phone,u.id]);
 await legacy.requestOTP(req({email:u.email,channel:'sms'}),res());assert.equal(deliveries[0].kind,'sms');assert.equal(deliveries[0].args[0],u.phone);
 const outstanding=await sql('SELECT count(*)::int n FROM users WHERE is_active IS TRUE AND deleted_at IS NULL AND email_verified IS NOT TRUE AND otp_code IS NOT NULL AND otp_expires_at > NOW()');assert.equal(outstanding.rows[0].n,1);
 // Current schema cannot identify the original delivery channel. Rehearse
 // natural expiry, not a live destructive sweep or invented channel claim.
 await sql("UPDATE users SET otp_expires_at=NOW()-interval '1 sec' WHERE id=$1",[u.id]);
 const drained=await sql('SELECT count(*)::int n FROM users WHERE is_active IS TRUE AND deleted_at IS NULL AND email_verified IS NOT TRUE AND otp_code IS NOT NULL AND otp_expires_at > NOW()');assert.equal(drained.rows[0].n,0);
 const r=res();await auth.verifyOTP(req({email:u.email,otp:deliveries[0].args[1]}),r);assert.equal(r.code,400);assert.deepEqual(grants,[]);assert.equal((await read(u)).email_verified,false);
});
test('negative pre-drain rehearsal: a still-live legacy unverified-email SMS code is indistinguishable from email proof',async()=>{
 const u=await seed();await sql('UPDATE users SET email=$1,phone=$2 WHERE id=$3',[u.email,u.phone,u.id]);
 await legacy.requestOTP(req({email:u.email,channel:'sms'}),res());assert.equal(deliveries[0].kind,'sms');
 assert.equal((await read(u)).email_verified,false);
 const r=res();await auth.verifyOTP(req({email:u.email,otp:deliveries[0].args[1]}),r);
 // This demonstrates the exact unsafe pre-drain condition, not a proposed
 // production operation or approved behavior. The channel was never stored.
 assert.equal(r.code,200);assert.equal((await read(u)).email_verified,true);assert.deepEqual(grants,[{userId:u.id,email:u.email}]);
});
test('postclaim contact transition invalidates delayed OTP and reset credentials, even same canonical email',async()=>{
 const u=await seed();deliveryHook=async()=>sql('UPDATE users SET phone_verified=false WHERE id=$1',[u.id]);
 await auth.requestOTP(req({email:u.email}),res());assert.equal(deliveries[0].args[0],u.email);assert.equal((await read(u)).otp_code,null);
 const r=res();await auth.verifyOTP(req({email:u.email,otp:deliveries[0].args[1]}),r);assert.equal(r.code,400);assert.deepEqual(grants,[]);
 deliveryHook=async()=>sql('UPDATE users SET phone_verified=true WHERE id=$1',[u.id]);
 await auth.forgotPassword(req({email:u.email}),res());const token=new URL(deliveries.at(-1).args[1]).pathname.split('/').at(-1);assert.equal((await read(u)).reset_token,null);
 const reset=res();await auth.resetPassword(req({token,password:'NewPass123!'}),reset);assert.equal(reset.code,400);assert.deepEqual(revocations,[]);
 assert.equal((await sql('SELECT password_hash FROM users WHERE id=$1',[u.id])).rows[0].password_hash,'synthetic-old-password');
});
test('issued strict reset bearer redeems exactly once and atomically revokes actual session/passkey rows',async()=>{
 const u=await seed();await sql('INSERT INTO sessions(user_id) VALUES($1)',[u.id]);for(const table of ['user_passkeys','admin_passkeys'])await sql(`INSERT INTO ${table}(user_id,credential_id,public_key) VALUES($1,$2,$3)`,[u.id,'fixture-'+table,Buffer.from([1,2,3])]);
 await auth.forgotPassword(req({email:u.email}),res());const token=new URL(deliveries[0].args[1]).pathname.split('/').at(-1),stored=(await read(u)).reset_token;
 assert.notEqual(stored,token);assert.equal(bearerTokenCandidates(token,{legacyPlaintext:false})[0],stored);
 const leak=res();await auth.resetPassword(req({token:stored,password:'NewPass123!'}),leak);assert.equal(leak.code,400);assert.deepEqual(revocations,[]);
 const reset=res();await auth.resetPassword(req({token,password:'NewPass123!'}),reset);assert.equal(reset.code,200);assert.deepEqual(reset.body,{message:'Password reset successful.'});assert.deepEqual(revocations,[u.id]);
 assert.deepEqual((await sql('SELECT is_valid,is_revoked FROM sessions WHERE user_id=$1',[u.id])).rows,[{is_valid:false,is_revoked:true}]);
 for(const table of ['user_passkeys','admin_passkeys'])assert.equal((await sql(`SELECT revoked_at IS NOT NULL revoked FROM ${table} WHERE user_id=$1`,[u.id])).rows[0].revoked,true);
 assert.equal((await read(u)).reset_token,null);const replay=res();await auth.resetPassword(req({token,password:'NewPass123!'}),replay);assert.equal(replay.code,400);assert.deepEqual(revocations,[u.id]);
});
test('actual source scoped reset limiter normalizes case and whitespace to one budget; legacy untouched',()=>{
 const limiter=fs.readFileSync(path.join(__dirname,'../middleware/rateLimiter.js'),'utf8'),start=limiter.indexOf('const passwordResetLimiter = rateLimit('),end=limiter.indexOf('const passwordResetVerifyLimiter',start),snippet=limiter.slice(start,end);
 const load=enabled=>vm.runInNewContext(snippet+'\npasswordResetLimiter.keyGenerator',{rateLimit:x=>x,createStoreOption:()=>({}),recoveryActivation:{encryptedReads:false,recoveryReads:enabled}});
 const active=load(true),old=load(false),request=email=>({body:{email},ip:'127.0.0.1'});
 for(const email of ['person@example.invalid',' PERSON@example.invalid','person@example.invalid  ','\tPERSON@example.invalid\t'])assert.equal(active(request(email)),'person@example.invalid');
 assert.equal(active(request({unexpected:'input'})),'127.0.0.1');assert.notEqual(old(request(' person@example.invalid')),'person@example.invalid');
});

async function fixtureInvite(email,userId=null,{expires='15 minutes'}={}){
 const {rows}=await sql("INSERT INTO platform_feature_invites(feature_key,email,user_id,code_hash,expires_at) VALUES('templates',$1,$2,$3,clock_timestamp()+$4::interval) RETURNING id",[email,userId,crypto.randomUUID(),expires]);return rows[0].id;
}
async function inviteState(id){return (await sql('SELECT status,user_id,redeemed_by FROM platform_feature_invites WHERE id=$1',[id])).rows[0];}
async function granted(){return (await sql('SELECT feature_key,user_id,source,source_id FROM platform_feature_grants WHERE revoked_at IS NULL ORDER BY id')).rows;}
test('actual OTP verification never auto-grants another account-bound invite sharing a recycled email',async()=>{
 const current=await seed(),previous=await seed(),id=await fixtureInvite(current.email,previous.id);actualGrants=true;
 const r=res();await auth.verifyOTP(req({email:current.email,otp}),r);assert.equal(r.code,200);assert.equal((await read(current)).email_verified,true);
 assert.deepEqual(await inviteState(id),{status:'sent',user_id:previous.id,redeemed_by:null});assert.deepEqual(await granted(),[]);
});
for(const bound of [true,false])test('actual OTP verification atomically claims '+(bound?'exact bound':'genuinely email-only')+' invite and mints one real grant',async()=>{
 const u=await seed(),id=await fixtureInvite(u.email,bound?u.id:null);actualGrants=true;
 const r=res();await auth.verifyOTP(req({email:u.email,otp}),r);assert.equal(r.code,200);
 assert.deepEqual(await inviteState(id),{status:'redeemed',user_id:u.id,redeemed_by:u.id});assert.deepEqual(await granted(),[{feature_key:'templates',user_id:u.id,source:'invite',source_id:id}]);
 const replay=res();await auth.verifyOTP(req({email:u.email,otp}),replay);assert.equal(replay.code,400);assert.equal((await granted()).length,1);
});
test('parallel actual OTP transactions can consume verification and invite/grant only once',async()=>{
 const u=await seed(),id=await fixtureInvite(u.email);actualGrants=true;const a=res(),b=res();
 await Promise.all([auth.verifyOTP(req({email:u.email,otp}),a),auth.verifyOTP(req({email:u.email,otp}),b)]);
 assert.deepEqual([a.code,b.code].sort(),[200,400]);assert.deepEqual(await inviteState(id),{status:'redeemed',user_id:u.id,redeemed_by:u.id});
 assert.deepEqual(await granted(),[{feature_key:'templates',user_id:u.id,source:'invite',source_id:id}]);
});
test('actual invite claimant lock serializes: wait observed then duplicate claimant cannot mint',async()=>{
 const u=await seed(),id=await fixtureInvite(u.email);const first=await real.connect(),second=await real.connect();let pending;
 try{
  await first.query('BEGIN');await second.query('BEGIN');const pid=(await first.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  const a=await actualInviteMint.mintFeatureInviteGrants(first,{userId:u.id,email:u.email});assert.equal(a.length,1);
  pending=actualInviteMint.mintFeatureInviteGrants(second,{userId:u.id,email:u.email});let blocked=false;
  for(let i=0;i<250&&!blocked;i++){blocked=(await sql('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) blocked',[pid])).rows[0].blocked;if(!blocked)await new Promise(r=>setTimeout(r,20));}
  assert(blocked);await first.query('COMMIT');assert.equal((await pending).length,0);await second.query('COMMIT');
  assert.deepEqual(await granted(),[{feature_key:'templates',user_id:u.id,source:'invite',source_id:id}]);
 }finally{await first.query('ROLLBACK').catch(()=>{});await second.query('ROLLBACK').catch(()=>{});first.release();second.release();if(pending)await pending;}
});
test('real grant INSERT constraint failure rolls back invite claim and OTP verification together',async()=>{
 const u=await seed(),id=await fixtureInvite(u.email);actualGrants=true;await sql("ALTER TABLE platform_feature_grants ADD CONSTRAINT fixture_deny_invite CHECK(source <> 'invite') NOT VALID");
 try{const r=res();await auth.verifyOTP(req({email:u.email,otp}),r);assert.equal(r.code,500);
 assert.deepEqual(await inviteState(id),{status:'sent',user_id:null,redeemed_by:null});assert.deepEqual(await granted(),[]);const state=await read(u);assert.equal(state.email_verified,false);assert.equal(state.otp_code,hashOtp(otp));}
 finally{await sql('ALTER TABLE platform_feature_grants DROP CONSTRAINT fixture_deny_invite');}
});
test('expired invite never grants during actual verification transaction',async()=>{
 const u=await seed(),id=await fixtureInvite(u.email,u.id,{expires:'-1 second'});actualGrants=true;const r=res();await auth.verifyOTP(req({email:u.email,otp}),r);
 assert.equal(r.code,200);assert.deepEqual(await inviteState(id),{status:'sent',user_id:u.id,redeemed_by:null});assert.deepEqual(await granted(),[]);
});

const resendReq=u=>({user:{id:u.id},body:{email:u.decoy},headers:{},ip:'127.0.0.1'});
test('strict customer and staff resend share one generation-bound cooldown, current cipher email only',async()=>{
 const u=await seed(),r=res();
 await auth.resendVerification(resendReq(u),r);assert.equal(r.code,200);assert.equal(deliveries.length,1);assert.equal(deliveries[0].args[0],u.email);assert.equal(deliveries[0].args[2],'ht');
 assert.match(queries[0][0],/email_encrypted, email_blind_index/);assert.doesNotMatch(queries[0][0],/\bemail\s*[,=]/);assert.deepEqual(Array.from(queries[0][1]),[u.id]);
 assert.match(queries[1][0],/contact_credential_generation = \$5/);assert.equal(queries[1][1][5],u.x.email_blind_index);assert.equal(queries[1][1][6],u.x.email_encrypted);
 assert.deepEqual(JSON.parse(JSON.stringify(await auth.issueEmailVerificationCode(u.id,adminId))),{sent:false,reason:'not_eligible_or_cooldown'});
 await sql('UPDATE users SET otp_last_sent_at=NULL WHERE id=$1',[u.id]);queries=[];
 assert.deepEqual(JSON.parse(JSON.stringify(await auth.issueEmailVerificationCode(u.id,adminId))),{sent:true});assert.equal(deliveries.length,2);assert.equal(deliveries[1].args[0],u.email);
 const claim=queries.find(([q])=>/UPDATE users SET otp_code/.test(q));assert.match(claim[0],/contact_credential_generation = \$4/);assert.equal(claim[1][4],u.x.email_blind_index);assert.equal(claim[1][5],u.x.email_encrypted);
 const cooldown=res();await auth.resendVerification(resendReq(u),cooldown);assert.equal(cooldown.code,429);assert.equal(deliveries.length,2);
});
test('strict resend rejects corrupt, inactive, deleted, mismatched, verified and locked without mutating any credential or budget',async()=>{
 const good=await seed(),bad=await seed({corrupt:true}),inactive=await seed({active:false}),deleted=await seed({deleted:true}),wrong=await seed(),verified=await seed(),locked=await seed();
 await sql('UPDATE users SET email_encrypted=$1 WHERE id=$2',[good.x.email_encrypted,wrong.id]);await sql('UPDATE users SET email_verified=true WHERE id=$1',[verified.id]);await sql("UPDATE users SET otp_locked_until=NOW()+interval '10 minutes' WHERE id=$1",[locked.id]);
 for(const [u,code] of [[bad,500],[inactive,404],[deleted,404],[wrong,500],[verified,400],[locked,429]]){const before=await read(u),r=res();await auth.resendVerification(resendReq(u),r);assert.equal(r.code,code);assert.equal((await auth.issueEmailVerificationCode(u.id,adminId)).sent,false);assert.deepEqual(await read(u),before);}
 assert.deepEqual(deliveries,[]);
});
for(const kind of ['email','email-cipher','inactive'])for(const action of ['customer','staff'])test('native locked '+kind+' wins against '+action+' resend, no send or budget claim',async()=>{
 const u=await seed(),before=await read(u),r=res();let result;
 await race(u,kind,async()=>{result=action==='customer'?await auth.resendVerification(resendReq(u),r):await auth.issueEmailVerificationCode(u.id,adminId);});
 assert.deepEqual(await read(u),{...before,otp_code:null,reset_token:null,contact_credential_generation:String(BigInt(before.contact_credential_generation)+1n)});assert.deepEqual(deliveries,[]);
 if(action==='customer')assert.equal(r.code,429);else assert.equal(result.sent,false);
});
test('customer and staff parallel claims serialize to exactly one delivery',async()=>{
 const u=await seed(),r=res();const [,staff]=await Promise.all([auth.resendVerification(resendReq(u),r),auth.issueEmailVerificationCode(u.id,adminId)]);
 assert.equal(deliveries.length,1);assert.equal(Number(r.code===200)+Number(staff.sent),1);assert.equal(deliveries[0].args[0],u.email);
});

test('literal OFF keeps historical customer and staff plaintext behavior and query shape',async()=>{
 const u=await seed(),r=res();await legacyResend.resendVerification(resendReq(u),r);assert.equal(r.code,200);assert.equal(deliveries[0].args[0],u.decoy);
 assert.match(queries[0][0],/SELECT id, email,/);assert.doesNotMatch(queries[0][0],/email_encrypted|email_blind_index/);assert.equal(queries[1][1].length,5);
 await sql('UPDATE users SET otp_last_sent_at=NULL WHERE id=$1',[u.id]);queries=[];
 assert.equal((await legacyResend.issueEmailVerificationCode(u.id)).sent,true);assert.equal(deliveries[1].args[0],u.decoy);assert.equal(queries.length,1);assert.match(queries[0][0],/RETURNING email, preferred_language/);
});

test('actual native staff precheck uses encrypted email and current actor/target authorization',async()=>{
 const u=await seed();assert.equal((await workspaceTarget({params:{userId:u.id},user:{id:adminId,role:'super_admin'}},{verificationResend:true})).id,u.id);
 await assert.rejects(workspaceTarget({params:{userId:u.id},user:{id:adminId,role:'super_admin'},isImpersonated:true},{verificationResend:true}),{code:'permission_denied'});
 assert.deepEqual(JSON.parse(JSON.stringify(await playbookCheck({customerId:u.id,adminId}))),{result:{verified:false}});
 assert(!queries.some(([q])=>/email IS NOT NULL|lower\(email\)/.test(q)));
 const actor=(await seed()).id;await sql("UPDATE users SET role='admin',totp_enabled=true WHERE id=$1",[actor]);
 assert.equal(await verificationStaffAuthorized({query:sql},actor,u.id,hasGlobalGrant),false);
 const region=(await sql("INSERT INTO admin_regions(name,boundary_definition,created_by) VALUES('fixture','{}',$1) RETURNING id",[adminId])).rows[0].id;
 await sql("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at,region_id) VALUES($1,$2,'[\"manage_users\"]',NOW()+interval '1 hour',$3)",[adminId,actor,region]);
 assert.equal(await verificationStaffAuthorized({query:sql},actor,u.id,hasGlobalGrant),false);
 await sql("UPDATE admin_permission_grants SET region_id=NULL WHERE grantee_id=$1",[actor]);
 assert.equal(await verificationStaffAuthorized({query:sql},actor,u.id,hasGlobalGrant),true);
 await sql("UPDATE users SET role='admin' WHERE id=$1",[u.id]);
 assert.equal(await verificationStaffAuthorized({query:sql},actor,u.id,hasGlobalGrant),false);
 await sql("UPDATE users SET role='customer' WHERE id=$1",[u.id]);
 await sql("UPDATE admin_permission_grants SET revoked_at=NOW() WHERE grantee_id=$1",[actor]);
 assert.equal(await verificationStaffAuthorized({query:sql},actor,u.id,hasGlobalGrant),false);
 await sql("INSERT INTO delegation_grants(grantor_admin_id,grantee_admin_id,scopes,expires_at) VALUES($1,$2,ARRAY['manage_users'],NOW()+interval '1 hour')",[adminId,actor]);
 assert.equal(await verificationStaffAuthorized({query:sql},actor,u.id,hasGlobalGrant),true);
 await sql("UPDATE users SET totp_enabled=false WHERE id=$1",[actor]);
 assert.equal(await verificationStaffAuthorized({query:sql},actor,u.id,hasGlobalGrant),false);
});
for(const staff of [false,true])test('postclaim changed generation suppresses '+(staff?'staff':'customer')+' send, provider result not forged',async()=>{
 const u=await seed(),r=res();claimHook=async()=>{claimHook=null;await sql("UPDATE users SET phone_verified=false WHERE id=$1",[u.id]);};
 if(staff)assert.equal((await auth.issueEmailVerificationCode(u.id,adminId)).sent,false);else{await auth.resendVerification(resendReq(u),r);assert.equal(r.code,409);}
 assert.equal(deliveries.length,0);assert.equal((await read(u)).otp_code,null);
});
test('staff actor deactivation after claim denies provider delivery',async()=>{
 const u=await seed();claimHook=async()=>{claimHook=null;await sql("UPDATE users SET is_active=false WHERE id=$1",[adminId]);};
 assert.equal((await auth.issueEmailVerificationCode(u.id,adminId)).sent,false);assert.equal(deliveries.length,0);
});
test('explicit provider failure is not reported as success by selected customer/staff path',async()=>{
 const u=await seed(),v=await seed(),r=res();providerResult={success:false};await auth.resendVerification(resendReq(u),r);assert.equal(r.code,503);
 assert.deepEqual(JSON.parse(JSON.stringify(await auth.issueEmailVerificationCode(v.id,adminId))),{sent:false,reason:'delivery_failed'});assert.equal(deliveries.length,2);
});

test('selected customer impersonation is denied before a recipient query or claim',async()=>{
 const u=await seed(),r=res();await auth.resendVerification({...resendReq(u),isImpersonated:true},r);assert.equal(r.code,403);assert.deepEqual(queries,[]);assert.deepEqual(deliveries,[]);
});
for(const field of ['otp_code','otp_expires_at','otp_locked_until','email_verified'])test('exact postclaim '+field+' mismatch suppresses delivery',async()=>{
 const u=await seed(),r=res();claimHook=async()=>{claimHook=null;const change={otp_code:"otp_code='synthetic-other-hash'",otp_expires_at:"otp_expires_at=NOW()-interval '1 second'",otp_locked_until:"otp_locked_until=NOW()+interval '1 minute'",email_verified:"email_verified=true"}[field];await sql('UPDATE users SET '+change+' WHERE id=$1',[u.id]);};
 await auth.resendVerification(resendReq(u),r);assert.equal(r.code,409);assert.deepEqual(deliveries,[]);
});
test('provider boundary does not hold row lock; subsequent contact change invalidates already accepted OTP',async()=>{
 const u=await seed(),r=res();deliveryHook=async()=>sql("UPDATE users SET phone_verified=false WHERE id=$1",[u.id]);await auth.resendVerification(resendReq(u),r);
 assert.equal(r.code,200);assert.equal(deliveries.length,1);assert.equal((await read(u)).otp_code,null);
});

test('guarded current email/SMS/reset claims pass exact native recheck; OTP refuses when resend prerequisite is OFF',async()=>{
 const email=await seed(),sms=await seed({verified:true}),reset=await seed();
 await auth.requestOTP(req({email:email.email}),res());await auth.requestOTP(req({email:sms.email,channel:'sms'}),res());await auth.forgotPassword(req({email:reset.email}),res());
 assert.deepEqual(deliveries.map(x=>[x.kind,x.args[0]]),[['email',email.email],['sms',sms.phone],['reset',reset.email]]);
 const checks=queries.filter(([q])=>q.includes('FOR SHARE'));assert.equal(checks.length,3);
 assert.match(checks[0][0],/otp_code = \$3 AND otp_expires_at = \$4::timestamptz/);
 assert.match(checks[1][0],/phone_blind_index = \$7 AND phone_encrypted = \$8 AND phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM \$9/);
 assert.match(checks[2][0],/reset_token = \$3 AND reset_token_expires = \$4::timestamptz/);
 assert.equal(checks[0][1][2],hashOtp(deliveries[0].args[1]));assert.equal(checks[1][1][8],sms.phone);
 queries=[];deliveries=[];
 await guardMismatch.requestOTP(req({email:email.email}),res());const denied=res();await guardMismatch.verifyOTP(req({email:email.email,otp:otp}),denied);assert.equal(denied.code,400);assert.deepEqual(queries,[]);assert.deepEqual(deliveries,[]);
 const password=res();await guardMismatch.forgotPassword(req({email:reset.email}),password);assert.deepEqual(password.body,generic);assert.equal(deliveries.length,1);assert.equal(deliveries[0].kind,'reset');
});
for(const [name,kind,statement] of [
 ['email representation','email',"UPDATE users SET email_encrypted='corrupt-committed' WHERE id=$1"],
 ['generation-only verification state','email','UPDATE users SET phone_verified=false WHERE id=$1'],
 ['account deactivation','email','UPDATE users SET is_active=false WHERE id=$1'],
 ['replaced code same generation','email',"UPDATE users SET otp_code='superseded' WHERE id=$1"],
 ['changed expiry same generation','email',"UPDATE users SET otp_expires_at=otp_expires_at+interval '1 minute' WHERE id=$1"],
 ['new lockout same generation','email',"UPDATE users SET otp_locked_until=NOW()+interval '1 hour' WHERE id=$1"],
 ['verified SMS alias','sms',"UPDATE users SET phone_number='+15550999999' WHERE id=$1"],
 ['revoked email verification SMS','sms','UPDATE users SET email_verified=false WHERE id=$1'],
 ['replaced reset bearer','reset',"UPDATE users SET reset_token='superseded' WHERE id=$1"],
 ['reset expiry','reset',"UPDATE users SET reset_token_expires=NOW()-interval '1 second' WHERE id=$1"],
])test('postclaim but pre-recheck '+name+' suppresses external delivery with uniform response',async()=>{
 const u=await seed({verified:kind==='sms'});beforeRecheckHook=async()=>sql(statement,[u.id]);
 const r=res();if(kind==='reset')await auth.forgotPassword(req({email:u.email}),r);else await auth.requestOTP(req({email:u.email,channel:kind==='sms'?'sms':'email'}),r);
 assert.deepEqual(r.body,kind==='reset'?generic:neutral);assert.deepEqual(deliveries,[]);assert.equal(queries.filter(([q])=>q.includes('FOR SHARE')).length,1);
});
test('fresh pre-delivery recheck waits on actual conflicting user writer and suppresses stale SMS after commit',async()=>{
 const u=await seed({verified:true}),holder=await real.connect();let running,pid,changed=false;
 try{
  beforeRecheckHook=async()=>{await holder.query('BEGIN');pid=(await holder.query('SELECT pg_backend_pid() pid')).rows[0].pid;await holder.query("UPDATE users SET phone_number='+15550999999' WHERE id=$1",[u.id]);changed=true;};
  const r=res();running=auth.requestOTP(req({email:u.email,channel:'sms'}),r);
  let blocked=false;for(let i=0;i<250&&!blocked;i++){if(changed)blocked=(await sql('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) blocked',[pid])).rows[0].blocked;if(!blocked)await new Promise(r=>setTimeout(r,20));}
  assert(blocked);await holder.query('COMMIT');await running;assert.deepEqual(r.body,neutral);assert.deepEqual(deliveries,[]);assert.equal((await read(u)).otp_code,null);
 }finally{await holder.query('ROLLBACK').catch(()=>{});holder.release();if(running)await running;}
});
test('recheck DB error suppresses send instead of falling back to previously claimed destination',async()=>{
 const u=await seed();beforeRecheckHook=async()=>{throw Error('synthetic fresh read unavailable');};const r=res();
 await auth.forgotPassword(req({email:u.email}),r);assert.deepEqual(r.body,generic);assert.deepEqual(deliveries,[]);
});
test('negative proof: after final read releases its lock, concurrent contact change can precede provider acceptance; credential is invalidated',async()=>{
 const u=await seed();afterRecheckHook=async(q,a,r)=>{assert.equal(r.rows.length,1);await sql('UPDATE users SET phone_verified=false WHERE id=$1',[u.id]);};
 const r=res();await auth.requestOTP(req({email:u.email}),r);assert.deepEqual(r.body,neutral);assert.equal(deliveries.length,1);assert.equal(deliveries[0].args[0],u.email);
 assert.equal((await read(u)).otp_code,null);const verify=res();await auth.verifyOTP(req({email:u.email,otp:deliveries[0].args[1]}),verify);assert.equal(verify.code,400);assert.deepEqual(grants,[]);
});

test('selected recovery suppresses account-dependent provider or DB exceptions with identical neutral bodies',async()=>{
 const u=await seed(),v=await seed();deliveryHook=async()=>{throw Error('synthetic transport failure');};
 const issue=res(),reset=res();await auth.requestOTP(req({email:u.email}),issue);await auth.forgotPassword(req({email:v.email}),reset);
 assert.equal(issue.code,200);assert.deepEqual(issue.body,neutral);assert.equal(reset.code,200);assert.deepEqual(reset.body,generic);
 for(const body of [{email:'not-an-email'},{email:['valid@example.invalid']},undefined]){const bad=res();await auth.forgotPassword(req(body),bad);assert.equal(bad.code,400);assert.equal(bad.body.error,'validation_failed');}
});

function signedPurpose(user,body,extra={}){
 const r=req(body);r.user={id:user.id,role:'customer'};Object.assign(r,extra);
 const out=res();let admitted=false;
 typedPurpose.guardTyped((_req,_res,next)=>next())(r,out,err=>{assert(!err);admitted=true;});
 assert(admitted);return r;
}
async function issueTyped(u,issue='request'){
 const r=res();
 if(issue==='request')await typedAuth.requestOTP(signedPurpose(u,{email:u.email,type:'email_verification'}),r);
 else if(issue==='signed')await typedAuth.resendVerification({...req({}),user:{id:u.id,role:'customer'}},r);
 else {const result=await typedAuth.issueEmailVerificationCode(u.id,adminId);assert.equal(result.sent,true);}
 assert.equal(deliveries.at(-1).kind,'email');assert.equal(deliveries.at(-1).args[0],u.email);
 const stored=(await read(u)).otp_code;assert.match(stored,/^ev1\.e\.[0-9a-f]{64}$/);return deliveries.at(-1).args[1];
}
test('purpose codec pins exact owner, generation, channel, six-digit code; legacy has no typed authority',()=>{
 const u='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',v='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',base={purpose:'email_verification',channel:'email',userId:u,generation:'0',otp};
 const encoded=typedPurpose.encode(base,OTP_HMAC_SECRET);
 assert.equal(typedPurpose.incoming(encoded,base.purpose,u,'0',otp,OTP_HMAC_SECRET),encoded);
 for(const [id,g,code] of [[v,'0',otp],[u,'1',otp],[u,'0','654321']])assert.notEqual(typedPurpose.incoming(encoded,base.purpose,id,g,code,OTP_HMAC_SECRET),encoded);
 assert.equal(typedPurpose.incoming(encoded,'verified_contact',u,'0',otp,OTP_HMAC_SECRET),'');assert.equal(typedPurpose.parse(hashOtp(otp)),null);
 assert.throws(()=>typedPurpose.encode({...base,channel:'sms'},OTP_HMAC_SECRET));assert.throws(()=>typedPurpose.encode({...base,generation:'00'},OTP_HMAC_SECRET));
});
test('typed email request bound to signed ordinary actor, denies wrong account/channel/legacy aliases/privacy without send',async()=>{
 const a=await seed(),b=await seed();
 for(const x of [req({email:a.email,type:'email_verification'}),signedPurpose(b,{email:a.email,type:'email_verification'}),signedPurpose(a,{email:a.email,type:'email_verification',channel:'sms'}),req({email:a.email}),req({email:a.email,type:'login'})]){
  const r=res();await typedAuth.requestOTP(x,r);assert.deepEqual(r.body,neutral);
 }
 assert.deepEqual(deliveries,[]);assert.equal((await read(a)).otp_code,hashOtp(otp));
 const deniedReq=req({type:'email_verification'}),out=res();deniedReq.user={id:a.id,internal_access_id:'synthetic'};
 typedPurpose.guardTyped((_q,_r,next)=>next())(deniedReq,out,()=>{throw Error('admitted excluded actor')});assert.equal(out.code,403);
 typedPractice=true;const r=res();await typedAuth.requestOTP(req({email:a.email}),r);assert.deepEqual(deliveries,[]);typedPractice=false;
});
test('all three email issuers produce one purpose; signed consume once, real pending invite atomic; public aliases cannot redeem',async()=>{
 for(const issuer of ['request','signed','staff']){
  deliveries=[];typedEvents=[];grants=[];
  const u=await seed(),invite=await fixtureInvite(u.email,u.id);actualGrants=true;
  const code=await issueTyped(u,issuer);
  const wrong=res();await typedAuth.verifyOTP(req({email:u.email,otp:code}),wrong);assert.equal(wrong.code,400);
  const other=await seed(),foreign=res();await typedAuth.verifyOTP(signedPurpose(other,{email:u.email,otp:code,type:'email_verification'}),foreign);assert.equal(foreign.code,400);
  const run=async()=>{const r=res();await typedAuth.verifyOTP(signedPurpose(u,{email:u.email,otp:code,type:'email_verification'}),r);return r;};
  const results=await Promise.all([run(),run()]);assert.deepEqual(results.map(r=>r.code).sort(),[200,400]);
  assert.equal((await read(u)).email_verified,true);assert.equal((await read(u)).otp_code,null);assert.deepEqual(typedEvents,['account.verified']);assert.equal(grants.length,1);
  assert.equal((await inviteState(invite)).status,'redeemed');
 }
});
test('typed verification event uses committed country even when prior SELECT differs',async()=>{
 const u=await seed(),code=await issueTyped(u),r=res();
 await sql("UPDATE users SET country='HT' WHERE id=$1",[u.id]);
 beforeVerifyTransactionHook=async()=>{await sql("UPDATE users SET country='US' WHERE id=$1",[u.id]);};
 try{await typedAuth.verifyOTP(signedPurpose(u,{email:u.email,otp:code,type:'email_verification'}),r);}finally{beforeVerifyTransactionHook=null;}
 assert.equal(r.code,200);assert.deepEqual(typedEvents,['account.verified']);
 assert.equal(typedEventPayloads.length,1);assert.equal(typedEventPayloads[0].country,'US');
 assert.equal((await sql('SELECT country FROM users WHERE id=$1',[u.id])).rows[0].country,'US');
});
for(const channel of ['sms','email'])test('verified-account '+channel+' is a distinct challenge: no email authority, no event/invite grant, no typed redemption',async()=>{
 const u=await seed({verified:true}),invite=await fixtureInvite(u.email,u.id);actualGrants=true;
 const issue=res();await typedAuth.requestOTP(req({email:u.email,channel,...(channel==='sms'?{phone:'+15559997777'}:{})}),issue);
 assert.deepEqual(issue.body,neutral);assert.equal(deliveries[0].kind,channel);assert.equal(deliveries[0].args[0],channel==='sms'?u.phone:u.email);
 const code=deliveries[0].args[1],stored=(await read(u)).otp_code;assert.match(stored,channel==='sms'?/^vc1\.s\.[0-9a-f]{64}$/:/^vc1\.e\.[0-9a-f]{64}$/);
 const unverified=await seed();await sql("UPDATE users SET otp_code=$2,otp_expires_at=NOW()+interval '5 minutes' WHERE id=$1",[unverified.id,stored]);
 const wrongPurpose=res();await typedAuth.verifyOTP(signedPurpose(unverified,{email:unverified.email,otp:code,type:'email_verification'}),wrongPurpose);assert.equal(wrongPurpose.code,400);assert.equal((await read(unverified)).otp_attempts,0);
 const typed=res();await typedAuth.verifyOTP(signedPurpose(u,{email:u.email,otp:code,type:'email_verification'}),typed);assert.equal(typed.code,400);
 const old=res();await typedAuth.verifyOTP(req({email:u.email,otp:code}),old);assert.deepEqual(old.body,{message:'OTP verified'});
 assert.equal((await read(u)).otp_code,null);assert.equal((await read(u)).email_verified,true);assert.deepEqual(typedEvents,[]);assert.deepEqual(grants,[]);assert.equal((await inviteState(invite)).status,'sent');
});
test('purpose generation/recipient changes suppress actual send/consume, hash transplant and invalid old code cannot verify',async()=>{
 const a=await seed(),b=await seed();const code=await issueTyped(a);
 await sql("UPDATE users SET otp_code=$2,otp_expires_at=NOW()+interval '5 minutes' WHERE id=$1",[b.id,(await read(a)).otp_code]);
 const transplanted=res();await typedAuth.verifyOTP(signedPurpose(b,{email:b.email,otp:code,type:'email_verification'}),transplanted);assert.equal(transplanted.code,400);
 await sql('UPDATE users SET phone_verified=false WHERE id=$1',[a.id]);const stale=res();await typedAuth.verifyOTP(signedPurpose(a,{email:a.email,otp:code,type:'email_verification'}),stale);assert.equal(stale.code,400);assert.equal((await read(a)).otp_code,null);
 const c=await seed();deliveries=[];beforeRecheckHook=async()=>sql('UPDATE users SET is_restricted=true WHERE id=$1',[c.id]);const send=res();await typedAuth.requestOTP(signedPurpose(c,{email:c.email,type:'email_verification'}),send);
 assert.deepEqual(send.body,neutral);assert.deepEqual(deliveries,[]);
 const d=await seed();const legacy=res();await typedAuth.verifyOTP(signedPurpose(d,{email:d.email,type:'email_verification',otp}),legacy);assert.equal(legacy.code,400);assert.equal((await read(d)).otp_attempts,0);assert.equal((await read(d)).email_verified,false);assert.deepEqual(grants,[]);
});

test('purpose wrong guesses use existing lock/cooldown budget and failed invite grant rolls back verification',async()=>{
 const u=await seed();await issueTyped(u);
 for(const expected of [400,400,429]){
  const r=res();await typedAuth.verifyOTP(signedPurpose(u,{email:u.email,type:'email_verification',otp:'000000'}),r);assert.equal(r.code,expected);
 }
 assert.equal((await read(u)).otp_attempts,3);deliveries=[];const blocked=res();await typedAuth.requestOTP(signedPurpose(u,{email:u.email,type:'email_verification'}),blocked);
 assert.deepEqual(blocked.body,neutral);assert.deepEqual(deliveries,[]);assert.equal((await read(u)).otp_attempts,3);
 const other=await seed(),id=await fixtureInvite(other.email,other.id),code=await issueTyped(other);actualGrants=true;
 await sql("ALTER TABLE platform_feature_grants ADD CONSTRAINT purpose_fixture_deny_invite CHECK(source <> 'invite') NOT VALID");
 try{const r=res();await typedAuth.verifyOTP(signedPurpose(other,{email:other.email,type:'email_verification',otp:code}),r);assert.equal(r.code,500);assert.equal((await read(other)).email_verified,false);assert.match((await read(other)).otp_code,/^ev1\.e\./);assert.equal((await inviteState(id)).status,'sent');}finally{await sql('ALTER TABLE platform_feature_grants DROP CONSTRAINT purpose_fixture_deny_invite');}
});
