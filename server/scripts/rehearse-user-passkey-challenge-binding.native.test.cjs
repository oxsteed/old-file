'use strict';
// Real PG16, real credential-generation trigger, exact controller and challenge
// helper bodies. Only JWT/WebAuthn/session side effects are local synthetic
// recorders. No live credentials, endpoints, or app DB module.
const {test,before,after,beforeEach}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),vm=require('node:vm');
const {Pool}=require('pg'),binding=require('../security/userPasskeyChallengeBinding'),{userContactRead}=require('../security/userContactRead');
const {challengeFromResponse}=require('../utils/webauthnChallenge');
const { userPasskeyChallengeBinding }=require('../security/userContactReadActivation');
assert.equal(userPasskeyChallengeBinding,false);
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
let root,data,socket,port,bin,real,started=false,auth,legacy,queries,verified,generated,nextCalls,sessionCalls;
const sql=(q,a)=>real.query(q,a);
function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},stdio:'pipe',timeout:30000});}
function res(){return{code:200,body:null,status(c){this.code=c;return this;},json(v){this.body=JSON.parse(JSON.stringify(v));return this;}};}
async function invoke(fn,body){const r=res();await fn({body,headers:{},ip:'127.0.0.1'},r,e=>{if(e)nextCalls.push(e);});assert.deepEqual(nextCalls,[]);return r;}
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
 first_name text DEFAULT 'Fixture',last_name text DEFAULT 'Admin',role text DEFAULT 'admin',totp_enabled bool DEFAULT true,login_locked_until timestamptz,terms_accepted bool, onboarding_completed bool,onboarding_status text,profile_completed bool,tier_selected bool,w9_completed bool,contact_completed bool,membership_tier text);`);
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8'));
 await sql(fs.readFileSync(path.join(__dirname,'../migrations/643_user_passkeys.sql'),'utf8'));
 const db={query(q,a){queries.push([q,a]);return sql(q,a);}};
 const context={db,contactRead:userContactRead,...binding,JWT_SECRET:secret,jwt,PASSKEY_LOGIN_AUDIENCE:audience,PASSKEY_LOGIN_TOKEN_TYPE:tokenType,RP_ID:'fixture.invalid',ORIGIN:'https://fixture.invalid',Date,Buffer,Uint8Array,challengeFromResponse,process:{env:{JWT_SECRET:secret}},
  generateAuthenticationOptions:async()=>{const c=raw();generated.push(c);return {challenge:c};},verifyAuthenticationResponse:async(x)=>{assert.equal(x.expectedChallenge,challengeFromResponse(x.response));verified.push(x.expectedChallenge);return {verified:true,authenticationInfo:{newCounter:1}};},assertLoginAgreement(){throw Error('unexpected nonadmin fixture');},recordLoginAgreement(){throw Error('unexpected agreement fixture');},issueUserSession(){sessionCalls++;throw Error('session must not be minted by fixture');}};
 auth=vm.runInNewContext(body+'\n({authenticationOptions,verifyAuthentication});',{...context,userPasskeyChallengeBinding:true});
 legacy=vm.runInNewContext(body+'\n({authenticationOptions,verifyAuthentication});',{...context,userPasskeyChallengeBinding:false});
});
after(async()=>{if(real)await real.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch(_){}if(root)fs.rmSync(root,{recursive:true,force:true});});
beforeEach(async()=>{queries=[];verified=[];generated=[];nextCalls=[];sessionCalls=0;await sql('TRUNCATE users,user_passkeys,user_passkey_challenges');});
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
