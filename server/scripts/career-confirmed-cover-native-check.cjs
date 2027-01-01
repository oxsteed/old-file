'use strict';
// PostgreSQL16 disposable native fixture; no live DSN/credentials/providers.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto'),{Client}=require('pg');
const pending=require('../security/careerGuestApplicationPayload'),family=require('../security/careerApplicationCoverLetter'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {encode,decode,writeNewCoverLetter,PREFIX}=family.testOnly;
const env={OXSTEED_KEK:'82'.repeat(32),ENCRYPTION_KEY:'83'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'careeranswer'}));
const uid='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const userApp='9007199254740993',guestApp='9007199254740994',foreign='9007199254740995',guestRequest='9007199254740996';
function command(name,args){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin));return execFileSync(path.join(bin,name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 assert.deepEqual([family.COMPATIBLE_READ_ACTIVE,family.WRITE_ACTIVE,family.STRICT_READ_ACTIVE,family.CUTOVER_APPROVED],[false,false,false,false]);
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-confirmed-career-cover.')),dir=path.join(root,'data'),pwfile=path.join(root,'pw'),port=await freePort();
 fs.chmodSync(root,0o700);const pw=randomBytes(32).toString('hex'),wpw=randomBytes(32).toString('hex');fs.writeFileSync(pwfile,pw+'\n',{mode:0o600});
 let started=false,stopped=false;const connections=[];
 async function login(user,password,database='postgres'){const c=new Client({host:'127.0.0.1',port,user,password,database,ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();connections.push(c);return c;}
 try{
  command('initdb',['-D',dir,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
  started=true;command('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${root} -c max_connections=10 -c shared_buffers=16MB`,'-w','start']);
  const admin=await login('fixture_owner',pw);await admin.query('CREATE DATABASE synthetic_career_cover');
  await admin.query(`CREATE ROLE fixture_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${wpw}'`);
  const db=await login('fixture_owner',pw,'synthetic_career_cover'),observer=await login('fixture_owner',pw,'synthetic_career_cover'),app=await login('fixture_writer',wpw,'synthetic_career_cover');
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
  await db.query("INSERT INTO public.career_applications(id,opening_id,user_id,applicant_email,first_name,last_name,cover_letter,is_guest,guest_email_verified_at) VALUES($1,7,$4,'a@example.invalid','A','B',NULL,false,NULL),($2,7,NULL,'g@example.invalid','G','B',NULL,true,NOW()),($3,8,$5,'b@example.invalid','B','B','Synthetic foreign cover',false,NULL)",[userApp,guestApp,foreign,uid,other]);
  await db.query("INSERT INTO public.career_guest_apply_requests(id,opening_id,email,token_hash,payload,expires_at,confirmed_at,application_id) VALUES($1,7,'g@example.invalid',$2,'{}',NOW()+interval '1h',NOW(),$3)",[guestRequest,'a'.repeat(64),guestApp]);
  await db.query("GRANT USAGE ON SCHEMA public TO fixture_writer;GRANT SELECT(id,opening_id,user_id,is_guest,anonymized_at,stage,created_at,updated_at,screener_answers,screener_passed,cover_letter),UPDATE(screener_answers,screener_passed,cover_letter) ON public.career_applications TO fixture_writer;GRANT SELECT(id,is_active,deleted_at,pseudonymized_at),UPDATE(id) ON public.users TO fixture_writer;GRANT SELECT(id,opening_id,application_id,confirmed_at,token_hash,expires_at,payload),UPDATE(confirmed_at) ON public.career_guest_apply_requests TO fixture_writer;GRANT SELECT(id),UPDATE(id) ON public.career_openings TO fixture_writer");

  const user={id:userApp,opening_id:'7',user_id:uid,is_guest:false},guestApplication={id:guestApp,opening_id:'7',user_id:null,is_guest:true};
  const value='Synthetic private cover letter مثال';
  const args={application:user,opening:{id:'7'},actor:{kind:'user',userId:uid},value,env};
  const read=async(id)=>(await db.query('SELECT id,opening_id,user_id,is_guest,stage,anonymized_at,cover_letter,created_at::text,updated_at::text FROM public.career_applications WHERE id=$1',[id])).rows[0];
  assert.equal(family.initialValue(value),value);
  const literalCollision=PREFIX+'historical ordinary text';
  assert.equal(family.readCoverLetter(literalCollision,userApp),literalCollision);
  assert.equal(family.initialValue(literalCollision),literalCollision);
  assert.equal(await family.writeNewCoverLetterIfActive({query(){throw Error('OFF must not query')}},args),false);
  assert.throws(()=>family.assertPendingWriterCompatible({PRIVATE_TEXT_WRITE_ACTIVE:true}),/unauthenticated/);
  assert.throws(()=>family.assertPendingWriterCompatible({PRIVATE_TEXT_STRICT_READ_ACTIVE:true}),/unauthenticated/);
  family.assertPendingWriterCompatible(pending);
  // Native guard disallows even a committed intermediate raw private tuple.
  await db.query(`CREATE FUNCTION synthetic_no_plain_cover() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   IF NEW.cover_letter IS NOT NULL AND NEW.cover_letter NOT LIKE 'oxsteed-cover-letter-v1:v2.%' THEN
    RAISE EXCEPTION 'Synthetic plaintext cover';END IF;RETURN NEW;END$$;
   CREATE TRIGGER synthetic_no_plain_cover BEFORE INSERT OR UPDATE OF cover_letter ON public.career_applications FOR EACH ROW EXECUTE FUNCTION synthetic_no_plain_cover()`);
  const before=await read(userApp);
  // A connection without a caller transaction cannot pass the XID fence,
  // even if it can read the actor and source row.
  await assert.rejects(writeNewCoverLetter(app,args),/unauthenticated/);
  assert.deepEqual(await read(userApp),before);
  for(const wrong of [{...args,actor:{kind:'user',userId:other}},{...args,opening:{id:'8'}}]){
   await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,wrong),/unauthenticated/);await app.query('ROLLBACK');
  }
  await db.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[uid]);
  await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,args),/unauthenticated/);await app.query('ROLLBACK');
  await db.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[uid]);
  await app.query('BEGIN');const wire=await writeNewCoverLetter(app,args);
  assert.equal(await writeNewCoverLetter(app,args),wire); // same scoped current retry
  await assert.rejects(writeNewCoverLetter(app,{...args,value:'Synthetic wrong retry'}),/unauthenticated/);
  await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM users WHERE id=$1 FOR UPDATE NOWAIT',[uid]),e=>e.code==='55P03');await observer.query('ROLLBACK');
  await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM career_openings WHERE id=7 FOR UPDATE NOWAIT'),e=>e.code==='55P03');await observer.query('ROLLBACK');
  await app.query('COMMIT');
  const saved=await read(userApp);assert.equal(saved.cover_letter,wire);assert.equal(saved.stage,before.stage);assert.equal(saved.updated_at,before.updated_at);
  assert(!wire.includes(value));assert.match(wire,/^oxsteed-cover-letter-v1:v2.jsonb-careeranswer./);
  const access={compatible:true,strict:true,env};
  assert.equal(decode(wire,userApp,'7',access),value);
  assert.equal(decode(wire,userApp,'7',{...access,strict:false}),value);
  assert.equal(decode(literalCollision,userApp,'7'),literalCollision);
  assert.throws(()=>decode(literalCollision,userApp,'7',access),/unauthenticated/);
  assert.throws(()=>decode('historical plaintext',userApp,'7',access),/unauthenticated/);
  assert.equal(decode('historical plaintext',userApp,'7',{...access,strict:false}),'historical plaintext');
  for(const [id,opening] of [[foreign,'7'],[userApp,'8']])assert.throws(()=>decode(wire,id,opening,access),/unauthenticated/);
  assert.throws(()=>decode(PREFIX+'v2.invalid',userApp,'7',access),/unauthenticated/);
  assert.throws(()=>decode(wire,userApp,'7',{...access,anonymizedAt:new Date()}),/unauthenticated/);
  const wrongEnv={...env,OXSTEED_KEK:'85'.repeat(32)};
  wrongEnv.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrongEnv.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'careeranswer'}));
  assert.throws(()=>decode(wire,userApp,'7',{...access,env:wrongEnv}),/unauthenticated/);
  // Exact existing pending encrypted payload is opened only after the
  // same token/opening row lock and confirmed application binding.
  const tokenHash='a'.repeat(64),payload={first_name:'Synthetic G',last_name:'B',phone:null,resume_url:null,city:null,
   authorized_to_work:true,needs_sponsorship:false,preferred_location_ids:[],languages:[],cover_letter:value,
   accommodation_requested:false,ai_notice_shown:false,screener:null};
  const pendingWire=pending.testOnly.encodePrivateText(payload,guestRequest,{openingId:'7',tokenHash},env);
  await db.query('UPDATE career_guest_apply_requests SET payload=$2::jsonb WHERE id=$1',[guestRequest,JSON.stringify(pendingWire)]);
  const guestArgs={...args,application:guestApplication,actor:{kind:'guest',requestId:guestRequest,tokenHash}};
  for(const bad of [{...guestArgs,actor:{...guestArgs.actor,requestId:'1'}},{...guestArgs,actor:{...guestArgs.actor,tokenHash:'b'.repeat(64)}}]){
   await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,bad),/unauthenticated/);await app.query('ROLLBACK');
  }
  await db.query('UPDATE career_guest_apply_requests SET confirmed_at=NULL WHERE id=$1',[guestRequest]);
  await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,guestArgs),/unauthenticated/);await app.query('ROLLBACK');
  await db.query('UPDATE career_guest_apply_requests SET confirmed_at=NOW(),expires_at=NOW()-interval \'1s\' WHERE id=$1',[guestRequest]);
  await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,guestArgs),/unauthenticated/);await app.query('ROLLBACK');
  await db.query('UPDATE career_guest_apply_requests SET expires_at=NOW()+interval \'1h\' WHERE id=$1',[guestRequest]);
  await app.query('BEGIN');const selected=(await app.query('SELECT id,payload,token_hash,opening_id FROM career_guest_apply_requests WHERE token_hash=$1 AND opening_id=$2 FOR UPDATE',[tokenHash,'7'])).rows[0];
  const opened=pending.testOnly.decodePrivateText(selected.payload,selected.id,{openingId:selected.opening_id,tokenHash:selected.token_hash},{strict:true,env});
  const guestCover=await writeNewCoverLetter(app,{...guestArgs,value:opened.cover_letter});
  await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM career_guest_apply_requests WHERE id=$1 FOR UPDATE NOWAIT',[guestRequest]),e=>e.code==='55P03');await observer.query('ROLLBACK');
  await app.query('COMMIT');
  assert.equal(decode(guestCover,guestApp,'7',access),value);assert.notEqual(guestCover,wire);
  // Guest claim changes mutable user, not the immutable application AAD.
  await db.query('UPDATE career_applications SET user_id=$2,is_guest=false WHERE id=$1',[guestApp,other]);
  assert.equal(decode((await read(guestApp)).cover_letter,guestApp,'7',access),value);
  // Exact fresh synthetic source row; trigger drift must roll back even
  // with valid current generation and authenticated actor.
  await db.query('UPDATE career_applications SET cover_letter=NULL WHERE id=$1',[userApp]);
  const empty=await read(userApp);
  await app.query('BEGIN');assert.equal(await writeNewCoverLetter(app,{...args,value:null}),null);await app.query('COMMIT');assert.deepEqual(await read(userApp),empty);
  await db.query(`CREATE FUNCTION synthetic_z_cover_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.stage='withdrawn';RETURN NEW;END$$;
   CREATE TRIGGER synthetic_z_cover_drift BEFORE UPDATE OF cover_letter ON public.career_applications FOR EACH ROW EXECUTE FUNCTION synthetic_z_cover_drift()`);
  await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,args),/unauthenticated/);await app.query('ROLLBACK');assert.deepEqual(await read(userApp),empty);
  await db.query('DROP TRIGGER synthetic_z_cover_drift ON career_applications;DROP FUNCTION synthetic_z_cover_drift()');
  // PostgreSQL RETURNING can be valid while a subsequent AFTER trigger changes the actual row.
  // Clear the authorized cover column under the same restricted LOGIN; do not
  // grant stage UPDATE just for this test. The WHEN predicate ends recursion.
  await db.query(`CREATE FUNCTION synthetic_after_cover_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   UPDATE public.career_applications SET cover_letter=NULL WHERE id=NEW.id;RETURN NULL;END$$;
   CREATE TRIGGER synthetic_after_cover_drift AFTER UPDATE OF cover_letter ON public.career_applications FOR EACH ROW
   WHEN (NEW.cover_letter IS NOT NULL) EXECUTE FUNCTION synthetic_after_cover_drift()`);
  await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,args),/unauthenticated/);await app.query('ROLLBACK');assert.deepEqual(await read(userApp),empty);
  await db.query('DROP TRIGGER synthetic_after_cover_drift ON career_applications;DROP FUNCTION synthetic_after_cover_drift()');
  await app.query('BEGIN');await writeNewCoverLetter(app,args);await app.query('COMMIT');
  await db.query('UPDATE career_applications SET cover_letter=NULL,anonymized_at=NOW(),user_id=NULL WHERE id=$1',[userApp]);
  assert.equal((await read(userApp)).cover_letter,null);
  await app.query('BEGIN');await assert.rejects(writeNewCoverLetter(app,args),/unauthenticated/);await app.query('ROLLBACK');
  const sources=fs.readFileSync(path.join(__dirname,'../services/careers/applications.js'),'utf8');
  assert.equal((sources.match(/privateCoverLetter\.initialValue\(/g)||[]).length,2);
  assert.equal((sources.match(/privateCoverLetter\.writeNewCoverLetterIfActive\(db,/g)||[]).length,2);
  assert(sources.indexOf("actor:{kind:'guest',requestId:request.id,tokenHash:request.token_hash}")>sources.indexOf('UPDATE career_guest_apply_requests SET confirmed_at'));
  console.log('PASS native confirmed cover letter: existing exact TEXT/guest schema, restricted LOGIN, literal OFF collision, no plaintext bind, XID/autocommit fence, owner/opening/token/expiry locks, pending-to-confirmed current typed parity, retry/tamper/erasure/rollback and compatibility');
 }finally{
  for(const c of connections.reverse())await c.end().catch(()=>{});
  if(started){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}
  if(!started||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error('Synthetic confirmed-career cover letter proof failed:',e.code||e.name);process.exitCode=1;});
