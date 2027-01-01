'use strict';
// Disposable PostgreSQL16 fixture with synthetic values, no production DSN.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto'),{Client}=require('pg'),ring=require('../utils/encryptionKeyring');
const off=require('../security/w9TinIntegrity');
const family={exports:{}},source=fs.readFileSync(path.join(__dirname,'../security/w9TinIntegrity.js'),'utf8');
assert.equal(source.split('const ACTIVE=false;').length,2);assert.equal(off.ACTIVE,false);
new Function('require','module','exports',source.replace('const ACTIVE=false;','const ACTIVE=true;'))(r=>{assert.equal(r,'../utils/encryptionKeyring');return ring;},family,family.exports);
const enabled=family.exports,uid='10000000-0000-4000-8000-000000000001',tin='000123456',ctx={purpose:'tax',table:'w9_records',column:'tin_encrypted',rowId:uid};
const env={OXSTEED_KEK:'67'.repeat(32),ENCRYPTION_KEY:'68'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'fixturetax'}));
const cipher=ring.encryptValue(tin,ctx,env);
function command(name,args){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin));return execFileSync(path.join(bin,name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-w9-tin-proof.')),dir=path.join(root,'data'),pwfile=path.join(root,'pw'),port=await freePort();
 fs.chmodSync(root,0o700);const pw=randomBytes(32).toString('hex'),wpw=randomBytes(32).toString('hex');fs.writeFileSync(pwfile,pw+'\n',{mode:0o600});
 let started=false,stopped=false;const clients=[];
 async function login(user,password){const c=new Client({host:'127.0.0.1',port,user,password,database:'postgres',ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();clients.push(c);return c;}
 try{
  command('initdb',['-D',dir,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
  started=true;command('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${root} -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);
  const owner=await login('fixture_owner',pw);await owner.query(`CREATE ROLE fixture_w9 LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${wpw}'`);
  await owner.query("REVOKE ALL ON SCHEMA public FROM PUBLIC;CREATE TABLE public.users(id uuid PRIMARY KEY,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz,w9_completed boolean NOT NULL DEFAULT false,w9_on_file boolean NOT NULL DEFAULT false,tax_id_last4 varchar(4))");
  const migration=fs.readFileSync(path.join(__dirname,'../migrations/025_merge_legacy_unique_fields.sql'),'utf8');
  const create=migration.match(/CREATE TABLE IF NOT EXISTS w9_records \([\s\S]*?\);/)?.[0];assert(create);await owner.query(create);
  await owner.query('INSERT INTO public.users(id) VALUES($1)',[uid]);
  await owner.query("GRANT USAGE ON SCHEMA public TO fixture_w9;GRANT SELECT(id,is_active,deleted_at,pseudonymized_at,w9_completed,w9_on_file,tax_id_last4),UPDATE(w9_completed,w9_on_file,tax_id_last4) ON public.users TO fixture_w9;GRANT SELECT(id,user_id,tin_encrypted,ssn_last4),INSERT(user_id,legal_name,tax_classification,ssn_last4,tin_encrypted,address,signature_data,signed_at,ip_address,year_applicable) ON public.w9_records TO fixture_w9;GRANT USAGE ON SEQUENCE public.w9_records_id_seq TO fixture_w9");
  const app=await login('fixture_w9',wpw),observer=await login('fixture_owner',pw);
  assert.deepEqual((await app.query('SELECT current_user AS role,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) privileged')).rows[0],{role:'fixture_w9',privileged:false});
  await assert.rejects(app.query("UPDATE public.w9_records SET ssn_last4=NULL"),e=>e.code==='42501');
  const insert=()=>app.query(`INSERT INTO public.w9_records(user_id,legal_name,tax_classification,ssn_last4,tin_encrypted,address,signature_data,signed_at,ip_address,year_applicable)
     VALUES($1,'Synthetic owner','individual',$2,$3,'Synthetic address','Synthetic signature',NOW(),'fixture',2026) RETURNING id::text,user_id::text`,[uid,tin.slice(-4),cipher]);
  const complete=()=>app.query('UPDATE public.users SET w9_completed=TRUE,w9_on_file=TRUE,tax_id_last4=$1 WHERE id=$2',[tin.slice(-4),uid]);
  const begin=options=>enabled.beginIfStaged(app,{userId:uid,tin,cipher,env,...options});
  const initial=async()=>{
   const {rows:[r]}=await owner.query('SELECT (SELECT count(*)::int FROM public.w9_records) n,w9_completed,w9_on_file FROM public.users WHERE id=$1',[uid]);
   assert.deepEqual(r,{n:0,w9_completed:false,w9_on_file:false});
  };
  await initial();
  await app.query('BEGIN');const proof=await begin(),inserted=await insert();assert(await proof.verify(inserted));
  await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM public.users WHERE id=$1 FOR UPDATE NOWAIT',[uid]),e=>e.code==='55P03');await observer.query('ROLLBACK');
  assert(await proof.verifyCompletion(inserted,await complete()));await app.query('ROLLBACK');await initial();
  for(const bad of [ring.encryptValue(tin,{...ctx,rowId:'10000000-0000-4000-8000-000000000002'},env),ring.encryptValue('000123455',ctx,env),'v2.invalid']){
   await app.query('BEGIN');await assert.rejects(begin({cipher:bad}),/integrity unavailable/);await app.query('ROLLBACK');
  }
  await initial();
  // Narrow owner-only adversarial trigger; fixture app cannot directly
  // mutate the append-only tax row. No callable PUBLIC definer.
  await owner.query(`CREATE FUNCTION public.synthetic_w9_after() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN
   UPDATE public.w9_records SET ssn_last4=NULL WHERE id=NEW.id;RETURN NULL;END$$;
   REVOKE ALL ON FUNCTION public.synthetic_w9_after() FROM PUBLIC;
   CREATE TRIGGER synthetic_w9_after AFTER INSERT ON public.w9_records FOR EACH ROW EXECUTE FUNCTION public.synthetic_w9_after()`);
  await app.query('BEGIN');const after=await begin(),afterInserted=await insert();await assert.rejects(after.verify(afterInserted),/integrity unavailable/);await app.query('ROLLBACK');await initial();
  await owner.query('DROP TRIGGER synthetic_w9_after ON public.w9_records;DROP FUNCTION public.synthetic_w9_after()');
  await owner.query(`CREATE FUNCTION public.synthetic_w9_completion_drift() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN
   UPDATE public.w9_records SET ssn_last4=NULL WHERE user_id=NEW.id;RETURN NULL;END$$;
   REVOKE ALL ON FUNCTION public.synthetic_w9_completion_drift() FROM PUBLIC;
   CREATE TRIGGER synthetic_w9_completion_drift AFTER UPDATE OF w9_completed ON public.users FOR EACH ROW EXECUTE FUNCTION public.synthetic_w9_completion_drift()`);
  await app.query('BEGIN');const later=await begin(),laterInserted=await insert();assert(await later.verify(laterInserted));await assert.rejects(later.verifyCompletion(laterInserted,await complete()),/integrity unavailable/);await app.query('ROLLBACK');await initial();
  await owner.query('DROP TRIGGER synthetic_w9_completion_drift ON public.users;DROP FUNCTION public.synthetic_w9_completion_drift()');
  await app.query('BEGIN');const done=await begin(),doneInserted=await insert();assert(await done.verify(doneInserted));assert(await done.verifyCompletion(doneInserted,await complete()));await app.query('COMMIT');
  const record=(await owner.query('SELECT tin_encrypted,ssn_last4 FROM public.w9_records WHERE user_id=$1',[uid])).rows[0];
  assert.equal(ring.decryptValue(record.tin_encrypted,ctx,env),tin);assert.equal(record.ssn_last4,tin.slice(-4));
  assert.deepEqual((await owner.query('SELECT w9_completed,w9_on_file FROM public.users WHERE id=$1',[uid])).rows[0],{w9_completed:true,w9_on_file:true});
  console.log('PASS native W9 TIN exact restricted LOGIN, active owner lock, current-key AEAD, AFTER drift and completion rollback, persisted completion, literal OFF');
 }finally{
  for(const c of clients.reverse())await c.end().catch(()=>{});
  if(started){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}
  if(!started||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error('Synthetic W9 TIN integrity proof failed:',e.code||e.name);process.exitCode=1;});
