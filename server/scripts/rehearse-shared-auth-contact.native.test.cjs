'use strict';
// Actual middleware function bodies, actual strict reader and native PG16.
// Synthetic HS256 signer/verifier isolates the unavailable full JWT package;
// the actual source access-token allowlist is executed. Full module JWT and
// Express integration is checked in a separate hosted Jest fixture.
const {test,before,after,beforeEach}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),vm=require('node:vm');
const {Pool}=require('pg'),{userContactColumns}=require('../security/contactFields'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {createUserContactReader,sharedAuthContactRead,userContactRead,primarySessionContactRead,recoveryContactRead}=require('../security/userContactRead');
const {currentPracticeContext,normalizeWorldId,PRACTICE_PERSONAS,withPracticeWorld}=require('../practice/worldScope');
const {isDiditIdentitySatisfied}=require('../utils/diditGate');
const env={ENCRYPTION_KEY:'41'.repeat(32),OXSTEED_KEK:'42'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'43'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'sharedauthfix'}));
const strict=createUserContactReader({encrypted:true,env}),secret='synthetic-shared-auth-fixture-secret';
assert.equal(sharedAuthContactRead.encrypted,false);assert.equal(userContactRead.encrypted,false);assert.equal(primarySessionContactRead.encrypted,true);assert.equal(recoveryContactRead.encrypted,true);
const source=fs.readFileSync(path.join(__dirname,'../middleware/auth.js'),'utf8'),accessSource=fs.readFileSync(path.join(__dirname,'../utils/accessToken.js'),'utf8');
function slice(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a);assert(a>=0&&b>a);return s.slice(a,b);}
const body=slice(source,'function computeOnboardingStep(', 'function requireRole(')+'\n'+slice(source,'function readAccessCookie(', 'module.exports =');
function sign(claims,wrong=false){const header=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),payload=Buffer.from(JSON.stringify({...claims,exp:Math.floor(Date.now()/1000)+300})).toString('base64url'),content=header+'.'+payload;return content+'.'+crypto.createHmac('sha256',wrong?'wrong-synthetic-fixture-secret':secret).update(content).digest('base64url');}
class JWTError extends Error{constructor(message){super(message);this.name='JsonWebTokenError';}}
const jwt={JsonWebTokenError:JWTError,verify(token,key,opts){
 if(key!==secret||opts?.algorithms?.length!==1||opts.algorithms[0]!=='HS256')throw new JWTError('fixture token refused');
 const [head,pay,sig,...rest]=String(token).split('.');if(rest.length||!head||!pay||!sig)throw new JWTError('fixture token refused');
 const header=JSON.parse(Buffer.from(head,'base64url'));if(header.alg!=='HS256')throw new JWTError('fixture token refused');
 const actual=Buffer.from(sig,'base64url'),expected=crypto.createHmac('sha256',key).update(head+'.'+pay).digest();if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))throw new JWTError('fixture token refused');
 const claims=JSON.parse(Buffer.from(pay,'base64url'));if(!Number.isInteger(claims.exp)||claims.exp<=Math.floor(Date.now()/1000))throw new JWTError('fixture token expired');return claims;
}};
// Execute the complete access-token and rotation source modules in the same
// isolated fixture boundary. Only the JWT cryptographic library is synthetic
// here; runtime gate selection, fallback and token-type checks are actual.
const rotationSource=fs.readFileSync(path.join(__dirname,'../utils/accessSigningRotationPrep.cjs'),'utf8');
const fixtureProcess={env:{JWT_SECRET:secret,NODE_ENV:'test'}};
const lifetime=require('../utils/accessTokenLifetime');
let access,rotation;
function evaluateModule(src,filename,resolve){
 const module={exports:{}};
 vm.runInNewContext(src,{module,exports:module.exports,require:resolve,process:fixtureProcess,Buffer},{filename});
 return module.exports;
}
access=evaluateModule(accessSource,'exact-access-token.js',name=>{
 if(name==='jsonwebtoken')return jwt;
 if(name==='./accessTokenLifetime')return lifetime;
 if(name==='./accessSigningRotationPrep.cjs'&&rotation)return rotation;
 throw Error('unexpected access module');
});
rotation=evaluateModule(rotationSource,'exact-access-signing-rotation.js',name=>{
 if(name==='jsonwebtoken')return jwt;
 if(name==='node:crypto')return crypto;
 if(name==='./accessToken')return access;
 if(name==='./accessTokenLifetime')return lifetime;
 throw Error('unexpected rotation module');
});
assert.equal(rotation.SOURCE_ACCESS_SIGNING_ROTATION_ENABLED,false);
assert.equal(rotation.SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED,false);
assert.equal(rotation.SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED,false);
assert.equal(rotation.getRuntimeAccessSigningAdapter(secret),null);
const {isAccessTokenPayload,verifyAccessToken,verifyAccessTokenSignature,allowsLegacyGuestTokenFallback}=access;
assert.equal(allowsLegacyGuestTokenFallback(secret),true);
let root,data,socket,port,bin,real,started=false,auth,legacy,queries,expiry,revoked,revokedImpersonation,practice,provider,replaceIdentity;
const sql=(q,a)=>real.query(q,a);
function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},stdio:'pipe',timeout:30000});}
function res(){return {code:200,body:null,status(c){this.code=c;return this;},json(v){this.body=JSON.parse(JSON.stringify(v));return this;}};}
const normalize=x=>JSON.parse(JSON.stringify(x));
function token(u,extras={}){return sign({typ:'access',id:u.id,sid:'fixture-session',email:'stale-token@example.invalid',role:'super_admin',iat:123,...extras});}
function request(t,{cookie=false,path='/protected',method='GET',stale=false}={}){
 const req={headers:t?(cookie?{cookie:'oxsteed_access='+encodeURIComponent(t)}:{authorization:'Bearer '+t}):{},baseUrl:'',path,method};
 if(stale)Object.assign(req,{user:{id:'stale-user',email:'stale@example.invalid',role:'super_admin'},isAdmin:true,isSuperAdmin:true,isImpersonated:true,impersonatedBy:'stale-admin',impersonationJti:'stale-jti'});
 return req;
}
async function invoke(fn,req){const r=res();let next=0;await fn(req,r,()=>{next++;});return {r,next,req};}
function noIdentity(req){assert.equal(req.user,undefined);assert.equal(req.isAdmin,false);assert.equal(req.isSuperAdmin,false);assert.equal(req.isImpersonated,undefined);}
function noMetadata(user){for(const k of ['email_encrypted','email_blind_index','phone_encrypted','phone_blind_index'])assert.equal(Object.hasOwn(user,k),false);}
before(async()=>{
 assert.notEqual(process.getuid(),0);bin=fs.realpathSync(process.env.SHARED_AUTH_NATIVE_PG_BIN||'');assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
 root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-shared-auth-contact-')));data=path.join(root,'data');socket=path.join(root,'socket');fs.mkdirSync(socket,{mode:0o700});port=23000+process.pid%20000;
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 const opts={host:socket,port,user:'fixture',database:'postgres',password:'',ssl:false,max:4,connectionTimeoutMillis:3000,statement_timeout:10000},bootstrap=new Pool(opts);
 try{await bootstrap.query('CREATE DATABASE shared_auth_contact_fixture');}finally{await bootstrap.end();}
 real=new Pool({...opts,database:'shared_auth_contact_fixture'});
 assert.deepEqual((await sql("SELECT current_database() db,host(inet_server_addr()) addr,current_setting('data_directory') dir,current_setting('listen_addresses') listen")).rows[0],{db:'shared_auth_contact_fixture',addr:null,dir:data,listen:''});
 await sql(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_blind_index text,phone_blind_index text,deleted_at timestamptz,is_active bool DEFAULT true,
 first_name text DEFAULT 'Fixture',last_name text DEFAULT 'User',role text DEFAULT 'customer',totp_enabled bool DEFAULT false,email_verified bool DEFAULT true,is_verified bool DEFAULT true,
 onboarding_status text,onboarding_completed bool,contact_completed bool,profile_completed bool,tier_selected bool,w9_completed bool,terms_accepted bool,
 tier text,membership_tier text,subscription_status text,id_verified bool,background_check_passed bool,address_line1 text,address_line2 text,city text,state text,zip_code text,country text,
 country_confirmed bool,bio text,profile_photo_url text,preferred_language text DEFAULT 'ht',display_name_preference text,didit_status text DEFAULT 'skipped',didit_verified_at timestamptz,
 is_suspended bool DEFAULT false,suspended_until timestamptz,suspended_reason text,is_restricted bool DEFAULT false,restriction_reason text,didit_enforcement_required bool DEFAULT false,
 trial_started_at timestamptz,trial_ends_at timestamptz,default_mode text,logistics_role text);
 CREATE TABLE businesses(user_id uuid,is_primary bool,business_name text);
 CREATE TABLE helper_profiles(user_id uuid,is_listed bool,allow_guest_contact bool,allow_booking bool,allow_scheduling bool,allow_live_chat bool);
 CREATE TABLE connect_accounts(user_id uuid,stripe_account_id text,charges_enabled bool,payouts_enabled bool,onboarding_complete bool);
 CREATE TABLE user_impersonation_log(token_jti text UNIQUE,ended_at timestamptz,admin_id uuid REFERENCES users(id),target_user_id uuid REFERENCES users(id),
 started_at timestamptz DEFAULT NOW(),exchange_code_used_at timestamptz,exchange_code_expires_at timestamptz);`);
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 const pool={async query(q,a){queries.push([q,a]);const r=await sql(q,a);if(replaceIdentity&&q.includes('FROM users u'))return {rows:[replaceIdentity]};return r;}};
 provider={env:{}};
 const context={pool,contactRead:strict,jwt,crypto,Date,Buffer,JWT_SECRET:secret,isAccessTokenPayload,verifyAccessToken,verifyAccessTokenSignature,allowsLegacyGuestTokenFallback,
  logger:{error(){},warn(){}},tokenRevocationService:{async isRevoked(t,id){return revoked.has(id);},async isImpersonationSessionRevoked(j){return revokedImpersonation.has(j);}},
  isDiditIdentitySatisfied,liftExpiredSuspension:async()=>{throw Error('unexpected suspension fixture');},isPracticeMode:()=>practice,currentPracticeContext,normalizeWorldId,PRACTICE_PERSONAS,
  process:provider,diditUnconfiguredWarned:false,require(name){if(name==='../services/businessMembershipExpiry')return {async expireForUser(id){expiry.push(id);}};throw Error('unexpected module');}};
 auth=vm.runInNewContext(body+'\n({authenticate,optionalAuth,authenticateIfPresent,parseAuthIdentity,hydrateSharedAuthIdentity,verifyImpersonationSession});',context,{filename:'exact-shared-auth-middleware-bodies.js'});
 legacy=vm.runInNewContext(body+'\n({verifyImpersonationSession});',{...context,contactRead:userContactRead},{filename:'exact-legacy-impersonation-verifier.js'});
});
after(async()=>{if(real)await real.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch(_){}if(root)fs.rmSync(root,{recursive:true,force:true});});
beforeEach(async()=>{await sql('TRUNCATE users,businesses,helper_profiles,connect_accounts,user_impersonation_log');queries=[];expiry=[];revoked=new Set();revokedImpersonation=new Set();practice=false;provider.env={};replaceIdentity=null;});
async function seed({phone='+15550102222',active=true,deleted=false,corrupt=false,suspended=false,restricted=false,didit='skipped'}={}){
 const id=crypto.randomUUID(),email='shared-'+id+'@example.invalid',x=userContactColumns(id,{email,phone},env);
 await sql(`INSERT INTO users(id,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index,is_active,deleted_at,is_suspended,is_restricted,didit_status)
 VALUES($1,$2,'poisoned-legacy-phone',$3,$4,$5,$6,$7,CASE WHEN $8 THEN NOW() ELSE NULL END,$9,$10,$11)`,[id,'poison-'+id+'@example.invalid',corrupt?'bad-cipher':x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index,active,deleted,suspended,restricted,didit]);
 return{id,email,phone,x};
}
test('required signed access token gets current authenticated DB email/phone and role, not stale claims or legacy plaintext',async()=>{
 const u=await seed();const a=await invoke(auth.authenticate,request(token(u)));assert.equal(a.next,1);assert.equal(a.req.user.id,u.id);assert.equal(a.req.user.email,u.email);assert.equal(a.req.user.phone,u.phone);assert.equal(a.req.user.role,'customer');assert.equal(a.req.isAdmin,false);noMetadata(a.req.user);
 const [q,params]=queries[0];assert.match(q,/u\.email_encrypted, u\.email_blind_index, u\.phone_encrypted, u\.phone_blind_index/);assert.doesNotMatch(q,/u\.(?:email|phone)\s*,/);assert.deepEqual(Array.from(params),[u.id]);assert.deepEqual(expiry,[u.id]);
});
test('optional/global and presented-session strict reads only email, no phone or crypto metadata; valid cookie CSRF subject separate',async()=>{
 const u=await seed({phone:null}),t=token(u);for(const name of ['optionalAuth','authenticateIfPresent','parseAuthIdentity']){
  queries=[];const a=await invoke(auth[name],request(t,{cookie:true,stale:true}));assert.equal(a.next,1);assert.equal(a.req.user.email,u.email);assert.equal(a.req.user.role,'customer');assert.equal(a.req.isAdmin,false);assert.equal(a.req.isImpersonated,undefined);assert.equal(Object.hasOwn(a.req.user,'phone'),false);noMetadata(a.req.user);
  assert.match(queries[0][0],/u\.email_encrypted, u\.email_blind_index/);assert.doesNotMatch(queries[0][0],/phone_encrypted|phone_blind_index|u\.email\s*,/);
  if(name==='parseAuthIdentity'){assert.equal(a.req.csrfIdentity.id,u.id);assert.equal(a.req.csrfSid,'fixture-session');assert.equal(a.req.csrfCookieSession,true);}
 }
 const required=await invoke(auth.authenticate,request(t));assert.equal(required.req.user.phone,null);
});
test('corrupt/missing/misbound ciphertext cannot attach identity; presented money session denies instead of guest, CSRF binding remains',async()=>{
 const bad=await seed({corrupt:true}),good=await seed(),t=token(bad);
 const a=await invoke(auth.authenticate,request(t,{stale:true}));assert.equal(a.next,0);assert.equal(a.r.code,401);noIdentity(a.req);
 const optional=await invoke(auth.optionalAuth,request(t,{stale:true}));assert.equal(optional.next,1);noIdentity(optional.req);
 const money=await invoke(auth.authenticateIfPresent,request(t,{stale:true}));assert.equal(money.next,0);assert.equal(money.r.code,401);assert.equal(money.r.body.code,'session_invalid');noIdentity(money.req);
 const csrf=await invoke(auth.parseAuthIdentity,request(t,{stale:true,cookie:true}));assert.equal(csrf.next,1);noIdentity(csrf.req);assert.equal(csrf.req.csrfIdentity.id,bad.id);assert.equal(csrf.req.csrfSid,'fixture-session');
 await sql('UPDATE users SET email_encrypted=$1 WHERE id=$2',[good.x.email_encrypted,bad.id]);const mis=await invoke(auth.optionalAuth,request(t));noIdentity(mis.req);
 await sql('UPDATE users SET email_encrypted=NULL,email_blind_index=NULL WHERE id=$1',[bad.id]);const missing=await invoke(auth.authenticate,request(t));assert.equal(missing.r.code,401);
 replaceIdentity={id:good.id,email_encrypted:good.x.email_encrypted,email_blind_index:good.x.email_blind_index};const wrong=await invoke(auth.optionalAuth,request(t));noIdentity(wrong.req);assert.deepEqual(expiry,[]);
});
test('duplicate required-auth join refuses ambiguity before hydration; optional still exact unique user',async()=>{
 const u=await seed();await sql("INSERT INTO businesses VALUES($1,true,'one'),($1,true,'two')",[u.id]);
 const a=await invoke(auth.authenticate,request(token(u),{stale:true}));assert.equal(a.next,0);assert.equal(a.r.code,401);noIdentity(a.req);assert.deepEqual(expiry,[]);
 const b=await invoke(auth.optionalAuth,request(token(u)));assert.equal(b.req.user.id,u.id);assert.deepEqual(expiry,[u.id]);
});
test('bad signature, nonaccess token, revoked identity never query or attach; guest and presented-session semantics unchanged',async()=>{
 const u=await seed(),bad=sign({typ:'access',id:u.id,sid:'fixture'},true),mfa=sign({typ:'access',id:u.id,sid:'fixture',isMfaToken:true});
 for(const t of [bad,mfa]){const a=await invoke(auth.authenticate,request(t));assert.equal(a.r.code,401);assert.equal(a.next,0);const b=await invoke(auth.optionalAuth,request(t,{stale:true}));noIdentity(b.req);}
 // Signature-invalid legacy browser artifact may continue only as a guest
 // while rotation is hard-OFF; a signature-valid non-access token must deny.
 const staleGuest=await invoke(auth.authenticateIfPresent,request(bad,{stale:true}));assert.equal(staleGuest.next,1);noIdentity(staleGuest.req);
 const nonAccess=await invoke(auth.authenticateIfPresent,request(mfa,{stale:true}));assert.equal(nonAccess.next,0);assert.equal(nonAccess.r.code,401);noIdentity(nonAccess.req);
 const tokenless=await invoke(auth.authenticateIfPresent,request(null,{stale:true}));assert.equal(tokenless.next,1);noIdentity(tokenless.req);
 revoked.add(u.id);const a=await invoke(auth.authenticate,request(token(u),{stale:true}));assert.equal(a.r.code,401);noIdentity(a.req);const b=await invoke(auth.authenticateIfPresent,request(token(u),{stale:true}));assert.equal(b.r.code,401);noIdentity(b.req);
 const guest=await invoke(auth.optionalAuth,request(null,{stale:true}));noIdentity(guest.req);assert.deepEqual(queries,[]);assert.deepEqual(expiry,[]);
});
test('deleted/inactive/suspended/restricted and Didit denial still enforced by original boundaries',async()=>{
 for(const opts of [{deleted:true},{active:false},{suspended:true},{restricted:true}]){const u=await seed(opts),t=token(u);const a=await invoke(auth.authenticate,request(t));assert.equal(a.next,0);assert([401,403].includes(a.r.code));const b=await invoke(auth.optionalAuth,request(t));noIdentity(b.req);}
 const restricted=await seed({restricted:true});const support=await invoke(auth.optionalAuth,request(token(restricted),{path:'/api/support/case'}));assert.equal(support.req.user.id,restricted.id);
 const pending=await seed({didit:'pending'});provider.env.DIDIT_API_KEY='synthetic-no-provider-call';const a=await invoke(auth.authenticate,request(token(pending)));assert.equal(a.r.code,403);assert.equal(a.r.body.code,'DIDIT_REQUIRED');const b=await invoke(auth.optionalAuth,request(token(pending)));assert.equal(b.req.user.id,pending.id);
});
test('practice subject/world/persona mismatch denies before DB; matching isolated context attaches exact subject',async()=>{
 const u=await seed(),world=crypto.randomUUID(),foreign=crypto.randomUUID();practice=true;
 await withPracticeWorld(world,async()=>{
  const wrong=await invoke(auth.optionalAuth,request(token(u,{practice_world_id:foreign,practice_persona:'customer'}),{stale:true}));noIdentity(wrong.req);assert.deepEqual(queries,[]);
  const denied=await invoke(auth.authenticate,request(token(u,{practice_world_id:foreign,practice_persona:'customer'})));assert.equal(denied.r.code,401);assert.deepEqual(queries,[]);
  const good=await invoke(auth.authenticate,request(token(u,{practice_world_id:world,practice_persona:'customer'})));assert.equal(good.next,1);assert.equal(good.req.user.id,u.id);assert.equal(good.req.user.practice_world_id,world);
 },'customer',{userId:u.id});
});
test('ended/revoked existing impersonation audit remains denied, no contact output',async()=>{
 const u=await seed(),admin=crypto.randomUUID(),jti='synthetic-impersonation';await sql('INSERT INTO user_impersonation_log(token_jti,ended_at) VALUES($1,NOW())',[jti]);const t=token(u,{impersonation:true,impersonated_by:admin,jti});
 const a=await invoke(auth.authenticate,request(t));assert.equal(a.r.code,401);const b=await invoke(auth.optionalAuth,request(t,{stale:true}));noIdentity(b.req);
 assert(!queries.some(([q])=>q.includes('FROM users u')));assert.deepEqual(expiry,[]);
});

async function ceremony({use=true,ended=false}={}){
 const target=await seed(),actor=await seed(),jti=crypto.randomUUID();
 await sql("UPDATE users SET role='super_admin',totp_enabled=true WHERE id=$1",[actor.id]);
 await sql(`INSERT INTO user_impersonation_log(token_jti,admin_id,target_user_id,started_at,exchange_code_used_at,exchange_code_expires_at,ended_at)
 VALUES($1,$2,$3,NOW()-interval '5 sec',CASE WHEN $4 THEN NOW() ELSE NULL END,NOW()+interval '1 min',CASE WHEN $5 THEN NOW() ELSE NULL END)`,[jti,actor.id,target.id,use,ended]);
 const claims={impersonation:true,impersonated_by:actor.id,jti};return{target,actor,jti,claims};
}
test('strict impersonation exact current exchanged audit actor/target allowed in required, optional and direct socket verifier',async()=>{
 const c=await ceremony(),t=token(c.target,c.claims),decoded={id:c.target.id,iat:123,...c.claims};
 const direct=await auth.verifyImpersonationSession(t,decoded);assert.equal(direct.valid,true);
 for(const name of ['authenticate','optionalAuth','authenticateIfPresent','parseAuthIdentity']){
  const a=await invoke(auth[name],request(t,{stale:true}));assert.equal(a.next,1);assert.equal(a.req.user.id,c.target.id);assert.equal(a.req.user.email,c.target.email);assert.equal(a.req.isImpersonated,true);assert.equal(a.req.impersonatedBy,c.actor.id);noMetadata(a.req.user);
 }
 assert(queries.some(([q,p])=>q.includes('l.admin_id = $2')&&p[1]===c.actor.id&&p[2]===c.target.id));
});
test('strict missing/foreign/unexchanged/ended audit and malformed claims fail before contact projection; literal OFF legacy unchanged',async()=>{
 const c=await ceremony(),other=await seed(),pending=await ceremony({use:false}),ended=await ceremony({ended:true});
 const cases=[[c.target,{...c.claims,jti:crypto.randomUUID()}],[c.target,{...c.claims,impersonated_by:other.id}],[other,c.claims],[pending.target,pending.claims],[ended.target,ended.claims],[c.target,{...c.claims,impersonation:'true'}],[c.target,{...c.claims,impersonated_by:c.target.id}]];
 for(const [u,claims] of cases){queries=[];const t=token(u,claims);const a=await invoke(auth.authenticate,request(t,{stale:true}));assert.equal(a.r.code,401);noIdentity(a.req);const b=await invoke(auth.optionalAuth,request(t,{stale:true}));noIdentity(b.req);assert(!queries.some(([q])=>q.includes('FROM users u')));}
 const absent={id:c.target.id,iat:123,...c.claims,jti:crypto.randomUUID()};assert.equal((await legacy.verifyImpersonationSession(token(c.target,absent),absent)).valid,true);
});
test('strict existing audit never authorizes actor demotion/deactivation/TOTP loss or target promotion/suspension',async()=>{
 for(const [side,statement] of [['actor',"UPDATE users SET role='admin' WHERE id=$1"],['actor','UPDATE users SET is_active=false WHERE id=$1'],['actor','UPDATE users SET totp_enabled=false WHERE id=$1'],['actor','UPDATE users SET is_suspended=true WHERE id=$1'],['actor','UPDATE users SET is_restricted=true WHERE id=$1'],['target',"UPDATE users SET role='super_admin' WHERE id=$1"],['target','UPDATE users SET is_suspended=true WHERE id=$1'],['target','UPDATE users SET deleted_at=NOW() WHERE id=$1']]){
  const c=await ceremony();await sql(statement,[c[side].id]);queries=[];const t=token(c.target,c.claims);const a=await invoke(auth.authenticateIfPresent,request(t,{stale:true}));assert.equal(a.r.code,401);noIdentity(a.req);assert(!queries.some(([q])=>q.includes('FROM users u')));assert.equal((await auth.verifyImpersonationSession(t,{id:c.target.id,iat:123,...c.claims})).valid,false);
 }
});

test('strict target promoted after exchanged audit snapshot is still denied at current HTTP identity hydration',async()=>{
 const c=await ceremony(),t=token(c.target,c.claims);
 replaceIdentity={id:c.target.id,role:'super_admin',is_active:true,email_verified:true,...c.target.x};
 const a=await invoke(auth.authenticate,request(t,{stale:true}));assert.equal(a.r.code,401);noIdentity(a.req);
 const b=await invoke(auth.optionalAuth,request(t,{stale:true}));noIdentity(b.req);
 const m=await invoke(auth.authenticateIfPresent,request(t,{stale:true}));assert.equal(m.r.code,401);noIdentity(m.req);assert.deepEqual(expiry,[]);
});
