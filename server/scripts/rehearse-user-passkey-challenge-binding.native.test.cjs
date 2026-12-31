'use strict';
// Real PG16, real credential-generation trigger, exact controller and challenge
// helper bodies and actual session insertion/cookie helpers. JWT, WebAuthn,
// agreement/CSRF/telemetry side effects are local synthetic recorders. No live credentials, endpoints, or app DB module.
const {test,before,after,beforeEach}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),vm=require('node:vm');
const {Pool}=require('pg'),binding=require('../security/userPasskeyChallengeBinding'),{userContactRead}=require('../security/userContactRead');
const {challengeFromResponse}=require('../utils/webauthnChallenge');
const { userPasskeyChallengeBinding, userPasskeyPostVerifyCommit }=require('../security/userContactReadActivation');
const postCommit=require('../security/userPasskeyPostVerifyCommit'),{insertSession,setIssuedSessionCookies}=require('../utils/sessionIssuance'),{bodyTokens}=require('../utils/authCookies');
assert.equal(userPasskeyChallengeBinding,false);assert.equal(userPasskeyPostVerifyCommit,false);
const source=fs.readFileSync(path.join(__dirname,'../controllers/userPasskeyController.js'),'utf8');
function slice(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert(a>=0&&b>a);return source.slice(a,b);}
const body=slice('function validationError(', 'async function listPasskeys(')+slice('async function authenticationOptions(', 'async function issueUserSession(')+slice('async function verifyAuthentication(', 'module.exports =');
const secret='fixture-only-passkey-secret',audience='oxsteed:passkey-login',tokenType='passkey_login';
function sign(payload){const text=Buffer.from(JSON.stringify(payload)).toString('base64url');return text+'.'+crypto.createHmac('sha256',secret).update(text).digest('base64url');}
const jwt={sign(payload,key){assert.equal(key,secret);return sign(payload);},verify(token,key,opts){
 assert.equal(key,secret);assert.deepEqual(Array.from(opts.algorithms),['HS256']);assert.equal(opts.audience,audience);
 const [text,sig,...rest]=String(token).split('.');if(!text||!sig||rest.length)throw Error('bad token');
 const mac=Buffer.from(crypto.createHmac('sha256',secret).update(text).digest('base64url')),got=Buffer.from(sig);if(mac.length!==got.length||!crypto.timingSafeEqual(mac,got))throw Error('bad token');return JSON.parse(Buffer.from(text,'base64url'));
}};
let root,data,socket,port,bin,real,started=false,auth,legacy,hardened,queries,verified,generated,nextCalls,sessionCalls,verifyHook,nextCounterValue,cookies,commits,contactGateMismatch,agreementGateMismatch,loseCommitAck;
const sql=(q,a)=>real.query(q,a);
function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},stdio:'pipe',timeout:30000});}
function res(){return{code:200,body:null,status(c){this.code=c;return this;},json(v){this.body=JSON.parse(JSON.stringify(v));return this;},cookie(name,value,options){assert(commits>0);cookies.push({name,value,options});}};}
async function invoke(fn,body){const r=res();await fn({body:{termsAgreed:true,agreementName:'Fixture Admin',...body},headers:{},ip:'127.0.0.1'},r,e=>{if(e)nextCalls.push(e);});assert.deepEqual(nextCalls,[]);return r;}
const wire=(challenge)=>({id:'fixture-key',response:{clientDataJSON:Buffer.from(JSON.stringify({challenge})).toString('base64url')}});
const raw=()=>crypto.randomBytes(32).toString('base64url');
before(async()=>{
 assert.notEqual(process.getuid(),0);bin=fs.realpathSync(process.env.PASSKEY_BINDING_NATIVE_PG_BIN||'');assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
 root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-passkey-binding-')));data=path.join(root,'data');socket=path.join(root,'socket');fs.mkdirSync(socket,{mode:0o700});port=24000+process.pid%20000;
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 const opts={host:socket,port,user:'fixture',database:'postgres',password:'',ssl:false,max:6,connectionTimeoutMillis:3000,statement_timeout:10000,lock_timeout:8000},bootstrap=new Pool(opts);
 try{await bootstrap.query('CREATE DATABASE passkey_binding_fixture');}finally{await bootstrap.end();}
 real=new Pool({...opts,database:'passkey_binding_fixture'});
 assert.deepEqual((await sql("SELECT current_database() db,host(inet_server_addr()) addr,current_setting('data_directory') dir,current_setting('listen_addresses') listen")).rows[0],{db:'passkey_binding_fixture',addr:null,dir:data,listen:''});
 await sql(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_blind_index text,phone_blind_index text,deleted_at timestamptz,is_active bool DEFAULT true,
 phone_verified bool DEFAULT false,phone_number text,phone_verified_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,otp_code text,otp_expires_at timestamptz,otp_attempts int DEFAULT 0,otp_locked_until timestamptz,otp_last_sent_at timestamptz,email_verified bool DEFAULT true,reset_token text,reset_token_expires timestamptz,
 first_name text DEFAULT 'Fixture',last_name text DEFAULT 'Admin',role text DEFAULT 'admin',totp_enabled bool DEFAULT true,login_locked_until timestamptz,terms_accepted bool, onboarding_completed bool,onboarding_status text,profile_completed bool,tier_selected bool,w9_completed bool,contact_completed bool,membership_tier text,password_hash text DEFAULT 'synthetic-password-hash',is_suspended bool DEFAULT false,is_restricted bool DEFAULT false);
 CREATE TABLE sessions(user_id uuid NOT NULL REFERENCES users(id),refresh_token text NOT NULL,access_token_hash text NOT NULL,expires_at timestamptz NOT NULL,absolute_expires_at timestamptz,remember_me bool,csrf_sid text,parent_session_id bigint,regenerated_from_session_id bigint,last_activity_at timestamptz);
 CREATE TABLE fixture_agreements(user_id uuid NOT NULL,signature_name text NOT NULL);
 CREATE TABLE user_login_history(user_id uuid,ip_address text,user_agent text,success bool);`);
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/643_user_passkeys.sql'),'utf8'));
 const db={query(q,a){queries.push([q,a]);return sql(q,a);},async connect(){const c=await real.connect();return {async query(q,a){queries.push([q,a]);const r=await c.query(q,a);if(q==='COMMIT'&&r.command==='COMMIT'){if(loseCommitAck)throw Error('synthetic lost commit acknowledgement');commits++;}return r;},release(e){c.release(e);}};}};
 const context={db,contactRead:userContactRead,loginAgreementIpActivation:{dualWrite:false},...binding,...postCommit,insertSession,setIssuedSessionCookies,bodyTokens,JWT_SECRET:secret,jwt,PASSKEY_LOGIN_AUDIENCE:audience,PASSKEY_LOGIN_TOKEN_TYPE:tokenType,RP_ID:'fixture.invalid',ORIGIN:'https://fixture.invalid',Date,Buffer,Uint8Array,challengeFromResponse,process:{env:{JWT_SECRET:secret}},
  generateAuthenticationOptions:async()=>{const c=raw();generated.push(c);return {challenge:c};},verifyAuthenticationResponse:async(x)=>{assert.equal(x.expectedChallenge,challengeFromResponse(x.response));verified.push(x.expectedChallenge);if(verifyHook)await verifyHook();return {verified:true,authenticationInfo:{newCounter:nextCounterValue}};},assertLoginAgreement(body,user){assert.equal(body.agreementName,'Fixture Admin');assert.equal(body.termsAgreed,true);assert.equal(user.first_name+' '+user.last_name,'Fixture Admin');},async recordLoginAgreement(req,user,agreement,client){assert(client);assert(!Object.hasOwn(user,'password_hash'));await client.query('INSERT INTO fixture_agreements VALUES($1,$2)',[user.id,agreement]);},
  generateTokens(user){assert(!Object.hasOwn(user,'password_hash'));sessionCalls++;return {accessToken:'fixture-access-'+crypto.randomUUID(),refreshToken:'fixture-refresh-'+crypto.randomUUID(),sid:crypto.randomUUID()};},
  async issueSessionCsrf(res,id,sid){assert.equal((await sql('SELECT count(*)::int n FROM sessions WHERE user_id=$1 AND csrf_sid=$2',[id,sid])).rows[0].n,1);},writeLastLoginIp:async()=>{},formatAuthUser(user){assert(!Object.hasOwn(user,'password_hash'));return {id:user.id,email:user.email,role:user.role};},issueUserSession(){throw Error('legacy session must not be minted by fixture');}};
 auth=vm.runInNewContext(body+'\n({authenticationOptions,verifyAuthentication});',{...context,userPasskeyChallengeBinding:true,userPasskeyPostVerifyCommit:false});
 legacy=vm.runInNewContext(body+'\n({authenticationOptions,verifyAuthentication});',{...context,userPasskeyChallengeBinding:false,userPasskeyPostVerifyCommit:false});
 hardened=vm.runInNewContext(body+'\n({authenticationOptions,verifyAuthentication});',{...context,userPasskeyChallengeBinding:true,userPasskeyPostVerifyCommit:true});
 contactGateMismatch=vm.runInNewContext(body+'\n({authenticationOptions,verifyAuthentication});',{...context,userPasskeyChallengeBinding:false,userPasskeyPostVerifyCommit:true});
 agreementGateMismatch=vm.runInNewContext(body+'\n({authenticationOptions,verifyAuthentication});',{...context,loginAgreementIpActivation:{dualWrite:true},userPasskeyChallengeBinding:true,userPasskeyPostVerifyCommit:true});
});
after(async()=>{if(real)await real.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch(_){}if(root)fs.rmSync(root,{recursive:true,force:true});});
beforeEach(async()=>{queries=[];verified=[];generated=[];nextCalls=[];sessionCalls=0;verifyHook=null;nextCounterValue=1;cookies=[];commits=0;loseCommitAck=false;await sql('TRUNCATE users,user_passkeys,user_passkey_challenges,sessions,fixture_agreements,user_login_history');});
async function seed(){const id=crypto.randomUUID(),email=id+'@example.invalid';await sql('INSERT INTO users(id,email) VALUES($1,$2)',[id,email]);await sql("INSERT INTO user_passkeys(user_id,credential_id,public_key) VALUES($1,'fixture-key',$2)",[id,Buffer.from([1,2,3])]);return{id,email};}
async function issue(u,c=auth){const r=await invoke(c.authenticationOptions,{email:u.email});assert.equal(r.code,200);return r.body;}
async function finish(x,c=auth,challenge=x.options.challenge){return invoke(c.verifyAuthentication,{token:x.token,response:wire(challenge)});}
async function count(u){return (await sql('SELECT count(*)::int n FROM user_passkey_challenges WHERE user_id=$1',[u.id])).rows[0].n;}
async function change(u){await sql('UPDATE users SET email=$2 WHERE id=$1',[u.id,'changed-'+u.email]);}
async function race(u,call){const c=await real.connect();let p;try{await c.query('BEGIN');const pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;await c.query('UPDATE users SET email=$2 WHERE id=$1',[u.id,'changed-'+u.email]);p=call();let blocked=false;for(let i=0;i<250&&!blocked;i++){blocked=(await sql('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) blocked',[pid])).rows[0].blocked;if(!blocked)await new Promise(r=>setTimeout(r,20));}assert(blocked);await c.query('COMMIT');return await p;}finally{await c.query('ROLLBACK').catch(()=>{});c.release();if(p)await p;}}
test('generation-bound controller issue and exact wire challenge consume once; hashed namespace never returned',async()=>{
 const u=await seed(),x=await issue(u);const c=(await sql('SELECT challenge FROM user_passkey_challenges WHERE user_id=$1',[u.id])).rows[0].challenge;
 assert.match(c,/^contact-v1:[A-Za-z0-9_-]{43}$/);assert.notEqual(c,x.options.challenge);assert(!JSON.stringify(x).includes(c));
 const r=await finish(x);assert.equal(r.code,200);assert.equal(r.body.requiresTwoFactor,true);assert.deepEqual(verified,[x.options.challenge]);assert.equal(await count(u),0);assert.equal(sessionCalls,0);
 assert.equal((await finish(x)).code,400);assert.equal(verified.length,1);
});
test('changed contact generation, including reversion, rejects stale token before WebAuthn and mutation',async()=>{
 const u=await seed(),x=await issue(u);await change(u);await sql('UPDATE users SET email=$2 WHERE id=$1',[u.id,u.email]);
 assert.equal((await finish(x)).code,401);assert.deepEqual(verified,[]);assert.equal(await count(u),1);assert.equal((await sql('SELECT counter FROM user_passkeys WHERE user_id=$1',[u.id])).rows[0].counter,'0');
 const y=await issue(u);assert.equal((await finish(y)).code,200);assert.deepEqual(verified,[y.options.challenge]);
});
test('issue waits for concurrent contact mutation and cannot mint stale token or challenge',async()=>{
 const u=await seed(),r=await race(u,()=>invoke(auth.authenticationOptions,{email:u.email}));assert.equal(r.code,404);assert.equal(await count(u),0);assert.equal(r.body.token,undefined);assert.deepEqual(verified,[]);
});
test('consume waits for concurrent contact mutation and cannot invoke WebAuthn or mutate credential',async()=>{
 const u=await seed(),x=await issue(u),r=await race(u,()=>finish(x));assert.equal(r.code,400);assert.deepEqual(verified,[]);assert.equal(await count(u),1);assert.equal((await sql('SELECT counter FROM user_passkeys WHERE user_id=$1',[u.id])).rows[0].counter,'0');
});
test('token and ceremony cannot be swapped, legacy tokens fail before consumption, bound claim cannot deliver legacy wire',async()=>{
 const u=await seed(),a=await issue(u),b=await issue(u);assert.equal((await finish(a,auth,b.options.challenge)).code,401);assert.equal(await count(u),2);assert.equal(verified.length,0);
 const old=await issue(u,legacy);assert.equal((await finish(old)).code,401);assert.equal(await count(u),3);
 assert.equal((await finish(a,legacy)).code,400);assert.equal(verified.length,0);assert.equal((await finish(b)).code,200);
});
test('same exact challenge concurrent consume only once, malformed/overflow input no SQL, expired/revoked denied',async()=>{
 const u=await seed(),x=await issue(u),c=x.options.challenge;
 const two=await Promise.all([binding.consumeBoundAuthenticationChallenge(real,u.id,'0',c,secret),binding.consumeBoundAuthenticationChallenge(real,u.id,'0',c,secret)]);assert.equal(two.filter(Boolean).length,1);
 assert.equal(binding.validGeneration('9223372036854775808'),false);assert.equal(binding.validGeneration(0),false);assert.equal(binding.validGeneration('00'),false);assert.equal(binding.validRawChallenge('raw:invalid'),false);
 const noSql={query(){throw Error('invalid input reached DB');}};assert.equal(await binding.saveBoundAuthenticationChallenge(noSql,u.id,'0','invalid',secret),false);assert.equal(await binding.consumeBoundAuthenticationChallenge(noSql,u.id,'-1',c,secret),null);
 const y=await issue(u);await sql("UPDATE user_passkey_challenges SET expires_at=NOW()-interval '1 sec' WHERE user_id=$1",[u.id]);assert.equal((await finish(y)).code,400);
 const z=await issue(u);await sql('UPDATE user_passkeys SET revoked_at=NOW() WHERE user_id=$1',[u.id]);assert.equal((await finish(z)).code,401);assert.deepEqual(verified,[]);
});
test('literal-OFF legacy options and verify preserve raw stored challenge and historical generation-free token',async()=>{
 const u=await seed(),x=await issue(u,legacy);assert.equal((await sql('SELECT challenge FROM user_passkey_challenges WHERE user_id=$1',[u.id])).rows[0].challenge,x.options.challenge);
 const payload=JSON.parse(Buffer.from(x.token.split('.')[0],'base64url'));assert.equal(payload.contactGeneration,undefined);assert.equal(payload.boundChallenge,undefined);assert.equal((await finish(x,legacy)).code,200);assert.deepEqual(verified,[x.options.challenge]);
});
test('generation namespace cannot cross account or purpose; duplicate stored challenge is consumed but denied',async()=>{
 const u=await seed(),x=await issue(u),c=x.options.challenge,otherId=crypto.randomUUID();await sql("INSERT INTO users(id,email) VALUES($1,'other-fixture@example.invalid')",[otherId]);
 assert.equal(await binding.consumeBoundAuthenticationChallenge(real,otherId,'0',c,secret),null);
 const h=(await sql('SELECT challenge FROM user_passkey_challenges WHERE user_id=$1',[u.id])).rows[0].challenge;
 await sql("INSERT INTO user_passkey_challenges(user_id,challenge,purpose,expires_at) VALUES($1,$2,'registration',NOW()+interval '5 min')",[u.id,h]);
 await sql("INSERT INTO user_passkey_challenges(user_id,challenge,purpose,expires_at) VALUES($1,$2,'authentication',NOW()+interval '5 min')",[u.id,h]);
 assert.equal((await finish(x)).code,400);assert.deepEqual(verified,[]);
 assert.deepEqual((await sql('SELECT purpose FROM user_passkey_challenges WHERE user_id=$1',[u.id])).rows,[{purpose:'registration'}]);
});

async function directSeed(){const u=await seed();await sql("UPDATE users SET role='customer',totp_enabled=false WHERE id=$1",[u.id]);return u;}
async function state(u){return (await sql(`SELECT (SELECT counter FROM user_passkeys WHERE user_id=$1) counter,
 (SELECT count(*)::int FROM sessions WHERE user_id=$1) sessions,(SELECT count(*)::int FROM fixture_agreements WHERE user_id=$1) agreements`,[u.id])).rows[0];}
test('post-WebAuthn direct candidate atomically records actual hashed session, counter, agreement before cookie publication',async()=>{
 const u=await directSeed(),x=await issue(u,hardened),r=await finish(x,hardened);assert.equal(r.code,200);assert.equal(r.body.success,true);assert.equal(r.body.user.email,u.email);assert.equal(sessionCalls,1);assert.equal(commits,1);assert.deepEqual(await state(u),{counter:'1',sessions:1,agreements:1});
 const stored=(await sql('SELECT refresh_token,access_token_hash,expires_at,csrf_sid FROM sessions WHERE user_id=$1',[u.id])).rows[0];
 assert.equal(stored.refresh_token,crypto.createHash('sha256').update(r.body.refreshToken).digest('hex'));assert.equal(stored.access_token_hash,crypto.createHash('sha256').update(r.body.accessToken).digest('hex'));
 assert.deepEqual(cookies.map(c=>c.name),['oxsteed_access','oxsteed_rt']);assert(cookies.every(c=>c.options.httpOnly));assert.equal((await finish(x,hardened)).code,400);assert.equal(sessionCalls,1);
});
for(const [name,statement,expected] of [
 ['contact',"UPDATE users SET email='changed@example.invalid' WHERE id=$1",'0'],
 ['password',"UPDATE users SET password_hash='changed-synthetic-hash' WHERE id=$1",'0'],
 ['role',"UPDATE users SET role='helper' WHERE id=$1",'0'],
 ['MFA',"UPDATE users SET totp_enabled=true WHERE id=$1",'0'],
 ['lockout',"UPDATE users SET login_locked_until=NOW()+interval '1 hour' WHERE id=$1",'0'],
 ['suspension',"UPDATE users SET is_suspended=true WHERE id=$1",'0'],
 ['restriction',"UPDATE users SET is_restricted=true WHERE id=$1",'0'],
 ['deactivation',"UPDATE users SET is_active=false WHERE id=$1",'0'],
 ['revoked credential',"UPDATE user_passkeys SET revoked_at=NOW() WHERE user_id=$1",'0'],
 ['replaced key',"UPDATE user_passkeys SET public_key=decode('040506','hex') WHERE user_id=$1",'0'],
 ['changed transports',"UPDATE user_passkeys SET transports=ARRAY['usb'] WHERE user_id=$1",'0'],
 ['advanced counter',"UPDATE user_passkeys SET counter=7 WHERE user_id=$1",'7'],
]) test('post-WebAuthn committed '+name+' change refuses counter/session/cookies',async()=>{
 const u=await directSeed(),x=await issue(u,hardened);verifyHook=async()=>sql(statement,[u.id]);const r=await finish(x,hardened);
 assert.equal(r.code,401);assert.equal(verified.length,1);assert.deepEqual(await state(u),{counter:expected,sessions:0,agreements:0});assert.equal(sessionCalls,0);assert.deepEqual(cookies,[]);
});
for(const [name,statement] of [['user',"UPDATE users SET email='held@example.invalid' WHERE id=$1"],['credential','UPDATE user_passkeys SET revoked_at=NOW() WHERE user_id=$1']])test('post-WebAuthn '+name+' lock contention observes actual blocked waiter and denies stale completion',async()=>{
 const u=await directSeed(),x=await issue(u,hardened),c=await real.connect();let pending,pid,changed=false;
 try{verifyHook=async()=>{await c.query('BEGIN');pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;await c.query(statement,[u.id]);changed=true;};pending=finish(x,hardened);
 let blocked=false;for(let i=0;i<250&&!blocked;i++){if(changed)blocked=(await sql('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) blocked',[pid])).rows[0].blocked;if(!blocked)await new Promise(r=>setTimeout(r,20));}assert(blocked);await c.query('COMMIT');
 assert.equal((await pending).code,401);assert.deepEqual(await state(u),{counter:'0',sessions:0,agreements:0});assert.deepEqual(cookies,[]);}
 finally{await c.query('ROLLBACK').catch(()=>{});c.release();if(pending)await pending;}
});
test('two distinct challenges verified against same observed positive-next counter permit only one atomic session',async()=>{
 const u=await directSeed(),a=await issue(u,hardened),b=await issue(u,hardened);
 let count=0,release;const ready=new Promise(r=>release=r);verifyHook=async()=>{if(++count===2)release();await ready;};
 const pair=await Promise.all([finish(a,hardened),finish(b,hardened)]);assert.deepEqual(pair.map(r=>r.code).sort(),[200,401]);assert.equal(verified.length,2);assert.deepEqual(await state(u),{counter:'1',sessions:1,agreements:1});assert.equal(sessionCalls,1);assert.equal(cookies.length,2);
});
test('actual session INSERT failure rolls back counter and agreement; no cookie, no retry',async()=>{
 const u=await directSeed(),x=await issue(u,hardened);await sql('ALTER TABLE sessions ADD CONSTRAINT fixture_forced_session_failure CHECK(false) NOT VALID');
 try{const r=res();await hardened.verifyAuthentication({body:{token:x.token,response:wire(x.options.challenge),termsAgreed:true,agreementName:'Fixture Admin'},headers:{},ip:'127.0.0.1'},r,e=>nextCalls.push(e));
 assert.equal(nextCalls.length,1);assert.equal(nextCalls[0].message,'Bound passkey transaction failed');assert.equal(r.body,null);assert.deepEqual(await state(u),{counter:'0',sessions:0,agreements:0});assert.deepEqual(cookies,[]);assert.equal(commits,0);}
 finally{await sql('ALTER TABLE sessions DROP CONSTRAINT fixture_forced_session_failure');}
});
test('MFA/admin and mismatched prerequisite gate fail closed without counter or session; synced zero-counter direct case still works',async()=>{
 const u=await seed(),x=await issue(u,hardened);const noDirect=await finish(x,hardened);assert.equal(noDirect.code,401);assert.deepEqual(await state(u),{counter:'0',sessions:0,agreements:0});
 await sql("UPDATE users SET role='customer',totp_enabled=false WHERE id=$1",[u.id]);const y=await issue(u,hardened);assert.equal((await finish(y,contactGateMismatch)).code,401);assert.equal((await finish(y,agreementGateMismatch)).code,401);assert.equal(await count(u),1);
 nextCounterValue=0;assert.equal((await finish(y,hardened)).code,200);assert.deepEqual(await state(u),{counter:'0',sessions:1,agreements:1});
});

test('actual committed transaction with simulated lost acknowledgement never publishes credentials or retries',async()=>{
 const u=await directSeed(),x=await issue(u,hardened);loseCommitAck=true;
 const r=res();await hardened.verifyAuthentication({body:{token:x.token,response:wire(x.options.challenge),termsAgreed:true,agreementName:'Fixture Admin'},headers:{},ip:'127.0.0.1'},r,e=>nextCalls.push(e));
 assert.equal(nextCalls.length,1);assert.equal(nextCalls[0].message,'Bound passkey transaction failed');assert.equal(r.body,null);assert.deepEqual(cookies,[]);assert.equal(commits,0);
 assert.deepEqual(await state(u),{counter:'1',sessions:1,agreements:1});assert.equal(sessionCalls,1);loseCommitAck=false;nextCalls=[];
 assert.equal((await finish(x,hardened)).code,400);assert.equal(sessionCalls,1);
});
