'use strict';
// PostgreSQL16 disposable native fixture; no live DSN/credentials/providers.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto'),{Client}=require('pg');
const family=require('../security/careerScreenerAnswers'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {encode,encodeScoped,decodeScoped,writeScopedApplicationAnswers}=family.testOnly;
const {sourceVariant}=require('./career-screener-read-source-fixture.cjs');
const compatible=sourceVariant({COMPATIBLE_READ_ACTIVE:true});
const writer=sourceVariant({COMPATIBLE_READ_ACTIVE:true,WRITE_ACTIVE:true});
// Mount the exact service adapter with the actual source-selected writer;
// unrelated notification/catalog/retention dependencies cannot run in this proof.
const screenModule={exports:{}};
new Function('require','module','exports',fs.readFileSync(path.join(__dirname,'../services/careers/marketplace/screeners.js'),'utf8'))(name=>{
 if(name==='../../../security/careerScreenerAnswers')return writer;
 if(name==='node:crypto')return require(name);
 return {};
},screenModule,screenModule.exports);
const screeners=screenModule.exports;
const env={OXSTEED_KEK:'82'.repeat(32),ENCRYPTION_KEY:'83'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'careeranswer'}));
const uid='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const userApp='9007199254740993',guestApp='9007199254740994',foreign='9007199254740995',guestRequest='9007199254740996';
const answers=[
 {question_id:'9007199254740993',preset_code:null,prompt:'Synthetic question?',answer_type:'text',answer:'Synthetic private response',dealbreaker:false},
 {question_id:'9007199254740994',preset_code:'shift_availability',prompt:'Shift?',answer_type:'choice',answer:['mornings','evenings'],dealbreaker:false},
 {question_id:'9007199254740995',preset_code:null,prompt:'Number?',answer_type:'number',answer:0,dealbreaker:false},
 {question_id:'9007199254740996',preset_code:null,prompt:'Yes?',answer_type:'yes_no',answer:false,dealbreaker:false},
 {question_id:'9007199254740997',preset_code:null,prompt:'Optional?',answer_type:'text',answer:null,dealbreaker:false}];
function command(name,args){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin));return execFileSync(path.join(bin,name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 assert.deepEqual([family.COMPATIBLE_READ_ACTIVE,family.WRITE_ACTIVE,family.STRICT_READ_ACTIVE,family.BACKFILL_ACTIVE,family.SCOPED_CUTOVER_APPROVED],[false,false,false,false,false]);
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-confirmed-career-answer.')),dir=path.join(root,'data'),pwfile=path.join(root,'pw'),port=await freePort();
 fs.chmodSync(root,0o700);const pw=randomBytes(32).toString('hex'),wpw=randomBytes(32).toString('hex');fs.writeFileSync(pwfile,pw+'\n',{mode:0o600});
 let started=false,stopped=false;const connections=[];
 async function login(user,password,database='postgres'){const c=new Client({host:'127.0.0.1',port,user,password,database,ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();connections.push(c);return c;}
 try{
  command('initdb',['-D',dir,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
  started=true;command('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${root} -c max_connections=10 -c shared_buffers=16MB`,'-w','start']);
  const admin=await login('fixture_owner',pw);await admin.query('CREATE DATABASE synthetic_career_answers');
  await admin.query(`CREATE ROLE fixture_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${wpw}'`);
  const db=await login('fixture_owner',pw,'synthetic_career_answers'),observer=await login('fixture_owner',pw,'synthetic_career_answers'),app=await login('fixture_writer',wpw,'synthetic_career_answers');
  const {rows:[identity]}=await app.query('SELECT current_user role,session_user login,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) privileged');
  assert.deepEqual(identity,{role:'fixture_writer',login:'fixture_writer',privileged:false});
  const migration=f=>fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8');
  const base=migration('531_career_hiring.sql').match(/CREATE TABLE IF NOT EXISTS career_applications \([\s\S]*?\);/)?.[0];
  const phase0=migration('20261026170000_careers_phase0_fixes.sql'),add=phase0.match(/ALTER TABLE career_applications\n  ADD COLUMN IF NOT EXISTS profile_snapshot[\s\S]*?;/)?.[0],guest=phase0.match(/CREATE TABLE IF NOT EXISTS career_guest_apply_requests \([\s\S]*?\);/)?.[0];
  const screen=migration('20261110150000_careers_marketplace.sql').match(/ALTER TABLE career_applications\n  ADD COLUMN IF NOT EXISTS screener_answers[\s\S]*?;/)?.[0];
  assert(base&&add&&guest&&screen);
  await db.query("REVOKE ALL ON SCHEMA public FROM PUBLIC;CREATE TABLE public.users(id uuid PRIMARY KEY,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz);CREATE TABLE public.career_openings(id bigint PRIMARY KEY);INSERT INTO public.career_openings VALUES(7),(8)");
  await db.query(base);await db.query(add);await db.query(screen);await db.query(guest);
  await db.query('INSERT INTO public.users(id) VALUES($1),($2)',[uid,other]);
  await db.query("INSERT INTO public.career_applications(id,opening_id,user_id,applicant_email,first_name,last_name,cover_letter,is_guest,guest_email_verified_at) VALUES($1,7,$4,'a@example.invalid','A','B','Synthetic cover',false,NULL),($2,7,NULL,'g@example.invalid','G','B','Synthetic guest cover',true,NOW()),($3,8,$5,'b@example.invalid','B','B','Synthetic foreign cover',false,NULL)",[userApp,guestApp,foreign,uid,other]);
  await db.query("INSERT INTO public.career_guest_apply_requests(id,opening_id,email,token_hash,payload,expires_at,confirmed_at,application_id) VALUES($1,7,'g@example.invalid',$2,'{}',NOW()+interval '1h',NOW(),$3)",[guestRequest,'a'.repeat(64),guestApp]);
  await db.query("GRANT USAGE ON SCHEMA public TO fixture_writer;GRANT SELECT(id,opening_id,user_id,is_guest,anonymized_at,screener_answers,screener_passed,cover_letter,stage,created_at,updated_at),UPDATE(screener_answers,screener_passed,cover_letter) ON public.career_applications TO fixture_writer;GRANT SELECT(id,is_active,deleted_at,pseudonymized_at),UPDATE(id) ON public.users TO fixture_writer;GRANT SELECT(id,opening_id,application_id,confirmed_at,token_hash,expires_at),UPDATE(confirmed_at) ON public.career_guest_apply_requests TO fixture_writer;GRANT SELECT(id),UPDATE(id) ON public.career_openings TO fixture_writer");
  const user={id:userApp,opening_id:'7',user_id:uid,is_guest:false},candidate={id:guestApp,opening_id:'7',user_id:null,is_guest:true};
  const args={application:user,opening:{id:'7'},screen:{answers,passed:false,failed:['fixture']},actor:{kind:'user',userId:uid},env};
  const guestArgs={...args,application:candidate,screen:{answers,passed:true,failed:[]},actor:{kind:'guest',requestId:guestRequest,tokenHash:'a'.repeat(64)}};
  assert.equal(await family.writeApplicationAnswersIfActive({query(){throw Error('OFF must not query')}},args),false);
  assert.equal(family.readAnswers(answers,userApp),answers);
  await db.query('UPDATE career_applications SET screener_answers=$2::jsonb,screener_passed=false WHERE id=$1',[foreign,JSON.stringify(answers)]);
  await db.query(`CREATE FUNCTION synthetic_no_plain_screener() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   IF NEW.screener_answers IS NOT NULL AND NOT (NEW.screener_answers->>'scopeVersion'='opening-v1' AND (NEW.screener_answers->'content') ? '$encPath') THEN RAISE EXCEPTION 'Synthetic plaintext answer snapshot';END IF;RETURN NEW;END$$;
   CREATE TRIGGER synthetic_no_plain_screener BEFORE UPDATE OF screener_answers ON public.career_applications FOR EACH ROW EXECUTE FUNCTION synthetic_no_plain_screener()`);
  const read=async(id)=>(await db.query('SELECT id,opening_id,user_id,is_guest,screener_answers,screener_passed,anonymized_at,cover_letter,stage,created_at::text AS created_text,updated_at::text AS updated_text FROM public.career_applications WHERE id=$1',[id])).rows[0];
  const originalUser=await read(userApp);
  // Autocommit releases the initial row lock and changes XID; cannot write.
  await assert.rejects(writeScopedApplicationAnswers(app,args),/unauthenticated/);assert.deepEqual(await read(userApp),originalUser);
  await app.query('BEGIN');const proof=await writeScopedApplicationAnswers(app,args);
  assert.deepEqual(proof,{transactionId:(await app.query('SELECT pg_current_xact_id()::text AS transaction_id')).rows[0].transaction_id,applicationId:userApp,openingId:'7',passed:false,actorBinding:family.confirmedActorBinding(args.actor),decisionBinding:family.confirmedScreenBinding(args.screen)});
  await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM users WHERE id=$1 FOR UPDATE NOWAIT',[uid]),e=>e.code==='55P03');await observer.query('ROLLBACK');
  await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM career_openings WHERE id=7 FOR UPDATE NOWAIT'),e=>e.code==='55P03');await observer.query('ROLLBACK');await app.query('COMMIT');
  const saved=await read(userApp);assert.equal(saved.screener_passed,false);assert.equal(saved.cover_letter,'Synthetic cover');
  // Same current scoped tuple is a read-only idempotent retry; altered
  // value/decision and autocommit retry cannot overwrite or certify it.
  await app.query('BEGIN');assert.equal((await writeScopedApplicationAnswers(app,args)).applicationId,userApp);await app.query('COMMIT');assert.deepEqual(await read(userApp),saved);
  await assert.rejects(writeScopedApplicationAnswers(app,args),/unauthenticated/);assert.deepEqual(await read(userApp),saved);
  const oldRing=JSON.parse(env.OXSTEED_DEK_KEYRING),nextJson=generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'careeranswernext'}).find(k=>k.purpose==='jsonb');
  const nextEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...oldRing.map(k=>k.purpose==='jsonb'?{...k,status:'retired'}:k),nextJson])};
  await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,{...args,env:nextEnv}),/unauthenticated/);await app.query('ROLLBACK');assert.deepEqual(await read(userApp),saved);
  for(const screen of [{...args.screen,passed:true,failed:[]},{...args.screen,answers:[{...answers[0],answer:'different fixture answer'},...answers.slice(1)]}]){await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,{...args,screen}),/unauthenticated/);await app.query('ROLLBACK');assert.deepEqual(await read(userApp),saved);}
  const foreignArgs={...args,application:{id:foreign,opening_id:'8',user_id:other,is_guest:false},opening:{id:'8'},actor:{kind:'user',userId:other}};
  const legacyForeign=await read(foreign);await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,foreignArgs),/unauthenticated/);await app.query('ROLLBACK');assert.deepEqual(await read(foreign),legacyForeign);
  await db.query('UPDATE career_applications SET screener_answers=NULL,screener_passed=false WHERE id=$1',[foreign]);
  const halfForeign=await read(foreign);await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,foreignArgs),/unauthenticated/);await app.query('ROLLBACK');assert.deepEqual(await read(foreign),halfForeign);
  await db.query("UPDATE career_applications SET screener_passed=NULL,stage='screening' WHERE id=$1",[foreign]);
  const wrongStage=await read(foreign);await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,foreignArgs),/unauthenticated/);await app.query('ROLLBACK');assert.deepEqual(await read(foreign),wrongStage);
  await db.query("UPDATE career_applications SET stage='received' WHERE id=$1",[foreign]);
  assert.deepEqual(decodeScoped(saved.screener_answers,userApp,'7',{env}),answers);
  assert(!JSON.stringify(saved.screener_answers).includes('Synthetic private response'));
  const oldEnv=process.env;process.env={...oldEnv,...env};try{
   assert.throws(()=>family.readAnswers(saved.screener_answers,userApp,{openingId:'7'}),/unauthenticated/);
   assert.deepEqual(compatible.readAnswers(saved.screener_answers,userApp,{openingId:'7'}),answers);
   assert.throws(()=>compatible.readAnswers(saved.screener_answers,userApp,{openingId:'7',anonymizedAt:new Date()}),/unauthenticated/);
   assert.deepEqual(family.readAnswers(encode(answers,userApp,env),userApp),answers); // historical row-only compatibility
  }finally{process.env=oldEnv;}
  for(const [id,opening] of [[foreign,'7'],[userApp,'8']])assert.throws(()=>decodeScoped(saved.screener_answers,id,opening,{env}),/unauthenticated/);
  assert.throws(()=>decodeScoped({...saved.screener_answers,scopeVersion:'wrong'},userApp,'7',{env}),/unauthenticated/);
  assert.throws(()=>decodeScoped({...saved.screener_answers,content:{$encPath:'v2.invalid'}},userApp,'7',{env}),/unauthenticated/);
  assert.throws(()=>encodeScoped([answers[0],answers[0]],userApp,'7',env),/unauthenticated/);
  // Wrong actor/opening, erased user and unconfirmed guest cannot write.
  for(const bad of [{...args,actor:{kind:'user',userId:other}},{...args,opening:{id:'8'}},{...guestArgs,actor:{kind:'guest',requestId:'1',tokenHash:'a'.repeat(64)}},{...guestArgs,actor:{kind:'guest',requestId:guestRequest,tokenHash:'b'.repeat(64)}}]){
   await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,bad),/unauthenticated/);await app.query('ROLLBACK');
  }
  await db.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[uid]);await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,args),/unauthenticated/);await app.query('ROLLBACK');await db.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[uid]);
  await db.query('UPDATE career_guest_apply_requests SET confirmed_at=NULL WHERE id=$1',[guestRequest]);await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,guestArgs),/unauthenticated/);await app.query('ROLLBACK');await db.query('UPDATE career_guest_apply_requests SET confirmed_at=NOW() WHERE id=$1',[guestRequest]);
  await db.query("UPDATE career_guest_apply_requests SET expires_at=NOW()-interval '1 minute' WHERE id=$1",[guestRequest]);
  await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,guestArgs),/unauthenticated/);await app.query('ROLLBACK');
  assert.equal((await read(guestApp)).screener_answers,null);
  await db.query("UPDATE career_guest_apply_requests SET expires_at=NOW()+interval '1 hour' WHERE id=$1",[guestRequest]);
  // Actual source-selected writer + actual prepared outcome adapter, native
  // restricted login and independently observed custody. No provider path.
  const previous=process.env;process.env={...previous,...env};
  try{
   await app.query('BEGIN');const receipt=await screeners.prepareOutcomeIfActive(app,guestArgs);assert(receipt);
   await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM career_guest_apply_requests WHERE id=$1 FOR UPDATE NOWAIT',[guestRequest]),e=>e.code==='55P03');await observer.query('ROLLBACK');
   await assert.rejects(screeners.applyOutcome(app,{...guestArgs,actor:{...guestArgs.actor,tokenHash:'b'.repeat(64)},preparedWrite:receipt}),/Invalid confirmed screener write receipt/);
   assert.deepEqual(await screeners.applyOutcome(app,{...guestArgs,preparedWrite:receipt}),{autoRejected:false});await app.query('COMMIT');
   await app.query('BEGIN');const stale=await screeners.prepareOutcomeIfActive(app,guestArgs);await app.query('COMMIT');
   await app.query('BEGIN');await assert.rejects(screeners.applyOutcome(app,{...guestArgs,preparedWrite:stale}),/Invalid confirmed screener write receipt/);await app.query('ROLLBACK');
  }finally{process.env=previous;}
  const guestSaved=await read(guestApp);assert.equal(guestSaved.screener_passed,true);assert.deepEqual(decodeScoped(guestSaved.screener_answers,guestApp,'7',{env}),answers);
  // Claiming a verified guest attaches a user to the same immutable
  // application/opening; AAD remains valid without inventing a new subject.
  await db.query('UPDATE career_applications SET user_id=$2 WHERE id=$1',[guestApp,other]);
  assert.deepEqual(decodeScoped((await read(guestApp)).screener_answers,guestApp,'7',{env}),answers);
  // Actual persisted trigger drift rolls back the complete write/decision.
  await db.query(`CREATE FUNCTION synthetic_z_answer_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   NEW.screener_passed=NOT NEW.screener_passed;RETURN NEW;END$$;
   CREATE TRIGGER synthetic_z_answer_drift BEFORE UPDATE OF screener_answers ON public.career_applications FOR EACH ROW EXECUTE FUNCTION synthetic_z_answer_drift()`);
  // A fresh null-pair write, not an idempotent retry, exercises trigger drift.
  const beforeDrift=await read(foreign);
  await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,foreignArgs),/unauthenticated/);await app.query('ROLLBACK');
  assert.deepEqual(await read(foreign),beforeDrift);assert.deepEqual(await read(userApp),saved);
  await db.query('DROP TRIGGER synthetic_z_answer_drift ON public.career_applications;DROP FUNCTION synthetic_z_answer_drift()');
  await db.query(`CREATE FUNCTION synthetic_after_answer_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   UPDATE public.career_applications SET screener_passed=NOT screener_passed WHERE id=NEW.id;RETURN NULL;END$$;
   CREATE TRIGGER synthetic_after_answer_drift AFTER UPDATE OF screener_answers ON public.career_applications FOR EACH ROW EXECUTE FUNCTION synthetic_after_answer_drift()`);
  await app.query('BEGIN');await assert.rejects(writeScopedApplicationAnswers(app,foreignArgs),/unauthenticated/);await app.query('ROLLBACK');
  assert.deepEqual(await read(foreign),beforeDrift);assert.deepEqual(await read(userApp),saved);
  await db.query('DROP TRIGGER synthetic_after_answer_drift ON career_applications;DROP FUNCTION synthetic_after_answer_drift()');
  // Staged cover-letter DDL only: no active migration or actual ciphertext.
  await db.query(fs.readFileSync(path.join(__dirname,'../staging/career-application-cover-letter/schema.sql'),'utf8'));
  const coverShadow='v2.synthetic.'+'a'.repeat(60);
  await db.query('INSERT INTO public.career_application_cover_letter_private VALUES($1,$2)',[userApp,coverShadow]);
  await assert.rejects(app.query('SELECT * FROM public.career_application_cover_letter_private'),e=>e.code==='42501');
  await assert.rejects(app.query('SELECT public.invalidate_career_application_cover_letter_private()'),e=>e.code==='42501');
  await app.query('UPDATE public.career_applications SET cover_letter=$2 WHERE id=$1',[userApp,'Synthetic changed cover']);
  assert.equal((await db.query('SELECT count(*)::int n FROM public.career_application_cover_letter_private')).rows[0].n,0);
  await db.query('INSERT INTO public.career_application_cover_letter_private VALUES($1,$2)',[userApp,coverShadow]);
  await db.query('UPDATE public.career_applications SET anonymized_at=NOW(),cover_letter=NULL,screener_answers=NULL,user_id=NULL WHERE id=$1',[userApp]);
  assert.equal((await read(userApp)).screener_answers,null);
  assert.equal((await db.query('SELECT count(*)::int n FROM public.career_application_cover_letter_private')).rows[0].n,0);
  await db.query('INSERT INTO public.career_application_cover_letter_private VALUES($1,$2)',[foreign,coverShadow]);
  await db.query('DELETE FROM public.career_applications WHERE id=$1',[foreign]);
  assert.equal((await db.query('SELECT count(*)::int n FROM public.career_application_cover_letter_private')).rows[0].n,0);
  console.log('PASS native confirmed screener exact XID/actor/opening/guest token and expiry, null-pair CAS, idempotent retry/overwrite refusal, native prepared receipt stale XID, no plaintext tuple, trigger rollback, guest claim, retention; staged cover sidecar ACL/invalidation/cascade only');
 }finally{
  for(const c of connections.reverse())await c.end().catch(()=>{});
  if(started){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}
  if(!started||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error('Synthetic confirmed career screener proof failed:',e.code||e.name);process.exitCode=1;});
