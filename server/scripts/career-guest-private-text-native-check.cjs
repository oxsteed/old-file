'use strict';
// Disposable PostgreSQL 16 only. No live DSN/provider/credentials.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto'),net=require('node:net');
const {Client}=require('pg');
const family=require('../security/careerGuestApplicationPayload'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {encodePrivateText,decodePrivateText,insertPrivateTextGuestRequest}=family.testOnly;
const env={OXSTEED_KEK:'72'.repeat(32),ENCRYPTION_KEY:'73'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'careertext'}));
const token='a'.repeat(64),other='b'.repeat(64),scope={openingId:'11',tokenHash:token};
const payload={first_name:'Synthetic A',last_name:'Synthetic B',phone:null,resume_url:null,city:'Synthetic city',authorized_to_work:true,needs_sponsorship:false,preferred_location_ids:[5],languages:['en:fluent'],cover_letter:'Synthetic private cover letter مثال',accommodation_requested:false,ai_notice_shown:false,
 screener:{answers:[
 {question_id:'9007199254740993',preset_code:null,prompt:'Synthetic question A',answer_type:'text',answer:'Synthetic private answer',dealbreaker:false},
 {question_id:'9007199254740994',preset_code:'shift_availability',prompt:'Synthetic question B',answer_type:'choice',answer:['mornings','evenings'],dealbreaker:false},
 {question_id:'9007199254740995',preset_code:null,prompt:'Synthetic question C',answer_type:'number',answer:0,dealbreaker:false},
 {question_id:'9007199254740996',preset_code:null,prompt:'Synthetic question D',answer_type:'yes_no',answer:false,dealbreaker:false},
 {question_id:'9007199254740997',preset_code:null,prompt:'Synthetic question E',answer_type:'text',answer:null,dealbreaker:false}],passed:true,failed:[]}};
const fixture={openingId:'11',email:'fixture@example.invalid',tokenHash:token,ipHash:'c'.repeat(64),payload,locale:'en',ttlHours:24,env};
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
function command(name,args){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin));return execFileSync(path.join(bin,name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function main(){
 assert.deepEqual([family.WRITE_ACTIVE,family.STRICT_READ_ACTIVE,family.BACKFILL_ACTIVE,family.PRIVATE_TEXT_WRITE_ACTIVE,family.PRIVATE_TEXT_STRICT_READ_ACTIVE,family.PRIVATE_TEXT_CUTOVER_APPROVED],[false,false,false,false,false,false]);
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-career-private-text-pg.')),dir=path.join(root,'pg'),pwfile=path.join(root,'pw'),port=await freePort();
 fs.chmodSync(root,0o700);const ownerPw=randomBytes(32).toString('hex'),writerPw=randomBytes(32).toString('hex');
 fs.writeFileSync(pwfile,ownerPw+'\n',{mode:0o600});let started=false,stopped=false;const clients=[];
 async function login(user,password,database='postgres'){const c=new Client({host:'127.0.0.1',port,user,password,database,ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();clients.push(c);return c;}
 try{
  command('initdb',['-D',dir,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
  started=true;command('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${root} -c max_connections=10 -c shared_buffers=16MB`,'-w','start']);
  const owner=await login('fixture_owner',ownerPw);
  await owner.query('CREATE DATABASE synthetic_career_text');
  await owner.query(`CREATE ROLE fixture_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${writerPw}'`);
  const db=await login('fixture_owner',ownerPw,'synthetic_career_text');
  const app=await login('fixture_writer',writerPw,'synthetic_career_text'),second=await login('fixture_writer',writerPw,'synthetic_career_text');
  const {rows:[identity]}=await app.query('SELECT current_user AS role,session_user AS login,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) privileged');
  assert.deepEqual(identity,{role:'fixture_writer',login:'fixture_writer',privileged:false});
  // Exact relevant DDL copied from the historical migration, not an
  // invented replacement schema. Only referenced PK fixtures are synthetic.
  const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261026170000_careers_phase0_fixes.sql'),'utf8');
  const ddl=migration.match(/CREATE TABLE IF NOT EXISTS career_guest_apply_requests \([\s\S]*?\);\nCREATE INDEX IF NOT EXISTS idx_career_guest_requests_email[^;]+;\nCREATE INDEX IF NOT EXISTS idx_career_guest_requests_ip[^;]+;/)?.[0];
  assert(ddl);
  await db.query("REVOKE ALL ON SCHEMA public FROM PUBLIC; CREATE TABLE career_openings(id bigint PRIMARY KEY);CREATE TABLE career_applications(id bigint PRIMARY KEY); INSERT INTO career_openings VALUES(11),(12)");
  await db.query(ddl);
  await db.query("GRANT USAGE ON SCHEMA public TO fixture_writer;GRANT SELECT,INSERT,UPDATE(confirmed_at,application_id) ON career_guest_apply_requests TO fixture_writer;GRANT USAGE,SELECT ON career_guest_apply_requests_id_seq TO fixture_writer");
  await db.query("SELECT setval('career_guest_apply_requests_id_seq',9007199254740992)");
  const source=fs.readFileSync(path.join(__dirname,'../services/careers/applications.js'),'utf8');
  const tokenQuery=source.match(/`(SELECT \* FROM career_guest_apply_requests WHERE token_hash = \$1 AND opening_id = \$2 FOR UPDATE)`/)?.[1];
  assert(tokenQuery);
  assert(source.indexOf('request.confirmed_at')<source.indexOf('readPayload(request.payload, request.id, {openingId:request.opening_id,tokenHash:request.token_hash})'));
  assert(source.indexOf('readPayload(request.payload, request.id, {openingId:request.opening_id,tokenHash:request.token_hash})')<source.indexOf('INSERT INTO career_applications',source.indexOf('async function confirmGuestApplication')));
  // Existing source OFF path exact legacy write, no preallocation change.
  await family.insertGuestRequest(app,{...fixture,tokenHash:'d'.repeat(64)});
  const legacy=(await db.query("SELECT payload FROM career_guest_apply_requests WHERE token_hash=$1",['d'.repeat(64)])).rows[0];
  assert.deepEqual(legacy.payload,payload);
  await db.query(`CREATE FUNCTION synthetic_no_private_plaintext() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   IF NOT ((NEW.payload->'cover_letter') ? '$encPath') OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.payload->'screener'->'answers') a WHERE NOT ((a->'answer') ? '$encPath' AND (a->'prompt') ? '$encPath')) THEN
    RAISE EXCEPTION 'synthetic plaintext private leaf'; END IF;RETURN NEW;END$$;
   CREATE TRIGGER synthetic_no_private_plaintext BEFORE INSERT ON career_guest_apply_requests FOR EACH ROW EXECUTE FUNCTION synthetic_no_private_plaintext()`);
  await app.query('BEGIN');const inserted=await insertPrivateTextGuestRequest(app,fixture);assert.deepEqual(inserted,{rowCount:1});await app.query('COMMIT');
  await app.query('BEGIN');const {rows:[saved]}=await app.query(tokenQuery,[token,'11']);
  assert.equal(saved.id,'9007199254740994');
  assert.equal(saved.payload.first_name,payload.first_name);assert.equal(saved.payload.screener.passed,true);
  for(const term of [payload.cover_letter,payload.screener.answers[0].answer,payload.screener.answers[0].prompt])assert(!JSON.stringify(saved.payload).includes(term));
  assert.deepEqual(decodePrivateText(saved.payload,saved.id,scope,{strict:true,env}),payload);
  const previousEnv=process.env;process.env={...previousEnv,...env};try{
   assert.deepEqual(family.readPayload(saved.payload,saved.id,{openingId:saved.opening_id,tokenHash:saved.token_hash}),payload);
  }finally{process.env=previousEnv;}
  // Actual selected request scope; wrong token or opening cannot select.
  assert.equal((await app.query(tokenQuery,[other,'11'])).rowCount,0);
  assert.equal((await app.query(tokenQuery,[token,'12'])).rowCount,0);
  for(const [id,wrong] of [[String(BigInt(saved.id)+1n),scope],[saved.id,{...scope,openingId:'12'}],[saved.id,{...scope,tokenHash:other}]])
   assert.throws(()=>decodePrivateText(saved.payload,id,wrong,{env}),/unavailable/);
  const altered=structuredClone(saved.payload);[altered.screener.answers[0],altered.screener.answers[1]]=[altered.screener.answers[1],altered.screener.answers[0]];
  assert.throws(()=>decodePrivateText(altered,saved.id,scope,{env}),/unavailable/);
  const swapped=structuredClone(saved.payload);swapped.screener.answers[0].answer=swapped.screener.answers[0].prompt;
  assert.throws(()=>decodePrivateText(swapped,saved.id,scope,{env}),/unavailable/);
  const mixed=structuredClone(saved.payload);mixed.screener.answers[0].answer='Synthetic plaintext';
  assert.throws(()=>decodePrivateText(mixed,saved.id,scope,{env}),/unavailable/);
  const wrongQuestion=structuredClone(saved.payload);wrongQuestion.screener.answers[0].question_id='7';
  assert.throws(()=>decodePrivateText(wrongQuestion,saved.id,scope,{env}),/unavailable/);
  const changedType=structuredClone(saved.payload);changedType.screener.answers[0].answer_type='choice';
  assert.throws(()=>decodePrivateText(changedType,saved.id,scope,{env}),/unavailable/);
  const corrupt=structuredClone(saved.payload);corrupt.cover_letter.$encPath='v2.invalid';
  assert.throws(()=>decodePrivateText(corrupt,saved.id,scope,{env}),/unavailable/);
  const wrongKey={...env,OXSTEED_KEK:'74'.repeat(32)};wrongKey.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrongKey.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'careertext'}));
  assert.throws(()=>decodePrivateText(saved.payload,saved.id,scope,{env:wrongKey}),/unavailable/);
  const duplicateQ=structuredClone(payload);duplicateQ.screener.answers[1].question_id=duplicateQ.screener.answers[0].question_id;
  assert.throws(()=>encodePrivateText(duplicateQ,saved.id,scope,env),/unavailable/);
  assert.throws(()=>encodePrivateText({...payload,unknown:'synthetic'},saved.id,scope,env),/unavailable/);
  assert.throws(()=>encodePrivateText(payload,saved.id,scope,{ENCRYPTION_KEY:env.ENCRYPTION_KEY}),/unavailable/);
  const both=family.testOnly.encodePayload(payload,saved.id,{active:true,env});
  const bothEncoded=encodePrivateText(both,saved.id,scope,env);
  assert.deepEqual(family.testOnly.decodePayload(decodePrivateText(bothEncoded,saved.id,scope,{strict:true,env}),saved.id,{strict:true,env}),payload);
  // Lock held by actual authorized confirmation prevents concurrent updates.
  await second.query('BEGIN');await assert.rejects(second.query("SELECT id FROM career_guest_apply_requests WHERE id=$1 FOR UPDATE NOWAIT",[saved.id]),e=>e.code==='55P03');await second.query('ROLLBACK');
  await app.query('ROLLBACK');
  // Trigger returning corrupted persisted marker must abort before commit.
  await db.query(`CREATE FUNCTION synthetic_z_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   NEW.payload=jsonb_set(NEW.payload,'{cover_letter}',jsonb_build_object('$encPath','invalid'));RETURN NEW;END$$;
   CREATE TRIGGER synthetic_z_drift BEFORE INSERT ON career_guest_apply_requests FOR EACH ROW EXECUTE FUNCTION synthetic_z_drift()`);
  await app.query('BEGIN');await assert.rejects(insertPrivateTextGuestRequest(app,{...fixture,tokenHash:other}),/unavailable/);await app.query('ROLLBACK');
  assert.equal((await db.query('SELECT count(*)::int n FROM career_guest_apply_requests WHERE token_hash=$1',[other])).rows[0].n,0);
  await db.query('DROP TRIGGER synthetic_z_drift ON career_guest_apply_requests;DROP FUNCTION synthetic_z_drift()');
  // Actual one-time unique hash serializes duplicate inserts.
  await app.query('BEGIN');await insertPrivateTextGuestRequest(app,{...fixture,tokenHash:other});
  await second.query('BEGIN');const collision=insertPrivateTextGuestRequest(second,{...fixture,tokenHash:other}).then(()=>false,e=>e.code==='23505');
  await app.query('COMMIT');assert.equal(await collision,true);await second.query('ROLLBACK');
  assert.equal((await db.query('SELECT count(*)::int n FROM career_guest_apply_requests WHERE token_hash=$1',[other])).rows[0].n,1);
  console.log('PASS native pending career private text: exact migration/restricted LOGIN, actual owner token/opening row lock, precise typed cover/answer/prompt, bigint/typed parity, no plaintext insert, wrong row/opening/token/question/path/key and mixed denial, receipt rollback, unique retry, legacy OFF; downstream remains separate');
 }finally{
  for(const c of clients.reverse())await c.end().catch(()=>{});
  if(started){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}
  if(!started||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error('Synthetic career private text proof failed:',e.code||e.name);process.exitCode=1;});
