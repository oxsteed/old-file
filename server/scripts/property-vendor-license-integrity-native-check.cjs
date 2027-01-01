'use strict';
// Disposable PostgreSQL16 only; no production configuration or values.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto'),{Client}=require('pg'),ring=require('../utils/encryptionKeyring');
assert.equal(require('../security/propertyVendorReadActivation').PROPERTY_VENDOR_STRICT_READ,false);
const src=fs.readFileSync(path.join(__dirname,'../security/propertyVendorIdentity.js'),'utf8'),m={exports:{}};
new Function('require','module','exports',src)(r=>r==='crypto'?crypto:r==='../utils/encryptionKeyring'?ring:{PROPERTY_VENDOR_STRICT_READ:true},m,m.exports);
const strict=m.exports,actor='cccccccc-cccc-4ccc-8ccc-cccccccccccc',kek='22'.repeat(32);
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'fixture1'}))};
function command(name,args){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin));return execFileSync(path.join(bin,name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-vendor-license-proof.')),dir=path.join(root,'data'),pwfile=path.join(root,'pw'),port=await freePort();
 fs.chmodSync(root,0o700);const pw=crypto.randomBytes(32).toString('hex'),wpw=crypto.randomBytes(32).toString('hex');fs.writeFileSync(pwfile,pw+'\n',{mode:0o600});
 let started=false,stopped=false;const clients=[];
 async function login(user,password){const c=new Client({host:'127.0.0.1',port,user,password,database:'postgres',ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();clients.push(c);return c;}
 try{
  command('initdb',['-D',dir,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
  started=true;command('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${root} -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);
  const owner=await login('fixture_owner',pw);await owner.query(`CREATE ROLE fixture_vendor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${wpw}'`);
  await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC;CREATE TABLE public.users(id uuid PRIMARY KEY);CREATE TABLE public.businesses(id integer PRIMARY KEY);INSERT INTO public.businesses VALUES(7),(8)');
  await owner.query('INSERT INTO public.users VALUES($1)',[actor]);
  const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  const create=migration('20261123200000_property_manager_ops.sql').match(/CREATE TABLE IF NOT EXISTS property_vendors \([\s\S]*?\n\);/)?.[0];assert(create);await owner.query(create);
  await owner.query(migration('20261227025502_property_vendor_license_encryption.sql'));
  await owner.query('GRANT USAGE ON SCHEMA public TO fixture_vendor;GRANT SELECT ON public.property_vendors TO fixture_vendor;GRANT INSERT(id,business_id,created_by,name,license_number,license_number_encrypted,license_number_present),UPDATE(name,license_number,license_number_encrypted,license_number_present,updated_at) ON public.property_vendors TO fixture_vendor');
  const app=await login('fixture_vendor',wpw),observer=await login('fixture_owner',pw);
  assert.deepEqual((await app.query('SELECT current_user AS role,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) privileged')).rows[0],{role:'fixture_vendor',privileged:false});
  await assert.rejects(app.query('UPDATE public.property_vendors SET business_id=8'),e=>e.code==='42501');
  const insert=(businessId,value='SYNTHETIC-LICENSE')=>strict.insertVendorRow(app,{businessId,actor,fields:{name:'Synthetic vendor',license_number:value}},env);
  const update=(row,value)=>strict.updateVendorRow(app,{businessId:row.business_id,vendorId:row.id,fields:{license_number:value}},env);
  const read=async()=> (await owner.query('SELECT * FROM public.property_vendors ORDER BY id')).rows;
  await assert.rejects(insert(7),/integrity unavailable/);assert.deepEqual(await read(),[]);
  await app.query('BEGIN');const first=await insert(7);assert.equal(strict.strictVendorLicense(first,env),'SYNTHETIC-LICENSE');
  await app.query('COMMIT');const stored=await read();
  await assert.rejects(update(first,null),/integrity unavailable/);assert.deepEqual(await read(),stored);
  await app.query('BEGIN');const same=await strict.updateVendorRow(app,{businessId:7,vendorId:first.id,fields:{name:'Synthetic edited'}},env);
  assert.equal(same.license_number_encrypted,first.license_number_encrypted);
  await observer.query('BEGIN');await assert.rejects(observer.query('SELECT id FROM public.property_vendors WHERE id=$1 FOR UPDATE NOWAIT',[first.id]),e=>e.code==='55P03');await observer.query('ROLLBACK');
  assert.equal(await strict.updateVendorRow(app,{businessId:8,vendorId:first.id,fields:{name:'Foreign'}},env),undefined);
  const copy=await insert(8,strict.vendorLicenseForTransfer(first,env));assert.notEqual(copy.id,first.id);assert.notEqual(copy.license_number_encrypted,first.license_number_encrypted);
  assert.throws(()=>strict.strictVendorLicense({...copy,license_number_encrypted:first.license_number_encrypted},env));
  assert.equal(strict.strictVendorLicense(await update(first,null),env),null);
  await app.query('ROLLBACK');assert.deepEqual(await read(),stored);
  // Nested fixture UPDATE uses existing restricted writer grant, only its
  // own row; no additional definer or tenant privileges. AFTER RETURNING
  // writes a discriminator-valid but unauthenticated ciphertext.
  await owner.query(`CREATE FUNCTION public.synthetic_vendor_after() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN
    UPDATE public.property_vendors SET license_number_encrypted='v2.fixture-tampered' WHERE id=NEW.id;RETURN NULL;END$$;
    CREATE TRIGGER synthetic_vendor_after AFTER INSERT OR UPDATE OF license_number_encrypted ON public.property_vendors FOR EACH ROW
    WHEN (NEW.license_number_encrypted IS DISTINCT FROM 'v2.fixture-tampered') EXECUTE FUNCTION public.synthetic_vendor_after()`);
  await app.query('BEGIN');await assert.rejects(insert(8),/integrity unavailable/);await app.query('ROLLBACK');assert.deepEqual(await read(),stored);
  await app.query('BEGIN');await assert.rejects(update(first,'SYNTHETIC-CHANGED'),/integrity unavailable/);await app.query('ROLLBACK');assert.deepEqual(await read(),stored);
  await owner.query('DROP TRIGGER synthetic_vendor_after ON public.property_vendors;DROP FUNCTION public.synthetic_vendor_after()');
  console.log('PASS native vendor license current-key typed writer, XID fence, tenant-scoped lock, copy AAD, nullable parity, restricted LOGIN and actual AFTER-trigger rollback; strict gate remains OFF');
 }finally{for(const c of clients.reverse())await c.end().catch(()=>{});if(started){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}if(!started||stopped)fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error('Synthetic vendor license proof failed:',e.code||e.name);process.exitCode=1;});
