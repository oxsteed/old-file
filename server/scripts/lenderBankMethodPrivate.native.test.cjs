'use strict';

// Optional native synthetic fixture: starts its own socket-only PostgreSQL
// cluster in a new private temp path. Never accepts a target DSN, database
// URL, production secret, or provider. No network listener.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const {testOnly:s}=require('../security/lenderBankMethodPrivate');
const keyring=require('../utils/encryptionKeyring');
const bin=process.env.LENDER_BANK_METHOD_NATIVE_PG_BIN;
const A='00000000-0000-4000-8000-000000000111',B='00000000-0000-4000-8000-000000000222';
const env={OXSTEED_KEK:'81'.repeat(32),ENCRYPTION_KEY:'82'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const input=(userId,suffix)=>({userId,expectedCustomerId:'cus_FIXTURE_'+(userId===A?'A':'B'),accountId:'fca_FIXTURE_'+suffix,paymentMethodId:'pm_FIXTURE_'+suffix,lastFour:'1234'});

test('native socket-only PG: owner-bound writer, concurrent link, old restricted writer invalidation, rollback, cascade', {skip:!bin,timeout:120000},async()=>{
 assert(path.isAbsolute(bin));
 const {Pool}=require(process.env.LENDER_BANK_METHOD_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/lbm-pg-')),data=path.join(root,'data'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});
 const cleanEnv={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:cleanEnv,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let pool;
 try{
  run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=12`,'-w','start']);
  pool=new Pool({host:socket,port,user:'fixture',password:'',database:'postgres',ssl:false,max:5,connectionTimeoutMillis:5000});
  const q=(sql,params=[])=>pool.query(sql,params);
  const schema=`CREATE TABLE public.users(id UUID PRIMARY KEY);
    CREATE TABLE public.lender_profiles(
      user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
      status varchar(24) NOT NULL DEFAULT 'pending_activation',
      agreement_signed_at timestamptz,bank_account_linked_at timestamptz,bank_account_label varchar(200),
      bank_account_last_four varchar(4),updated_at timestamptz NOT NULL DEFAULT now(),
      stripe_customer_id varchar(255),stripe_fc_account_id varchar(255),stripe_bank_payment_method_id varchar(255)
    );`;
  await q(schema);
  await q('INSERT INTO public.users VALUES($1),($2)',[A,B]);
  await q('INSERT INTO public.lender_profiles(user_id,stripe_customer_id,agreement_signed_at) VALUES($1,$3,now()),($2,$4,now())',[A,B,input(A,'A').expectedCustomerId,input(B,'B').expectedCustomerId]);
  await q(fs.readFileSync(path.join(__dirname,'../migrations/20261231003840_lender_bank_method_private.sql'),'utf8'));
  const read=async id=>(await q('SELECT l.*,p.payment_method_encrypted FROM public.lender_profiles l LEFT JOIN public.lender_bank_method_private p USING(user_id) WHERE l.user_id=$1',[id])).rows[0];
  const keys=s.prepareKeys(env);
  const verify=async id=>{const r=await read(id);assert.deepEqual(s.authenticate(r,r.payment_method_encrypted,keys),{matches:true,current:true});return r;};
  await s.stageUpdate(pool,input(A,'A1'),env);
  await s.stageUpdate(pool,input(B,'B1'),env);
  let a=await verify(A),b=await verify(B);
  assert.equal(a.stripe_bank_payment_method_id,'pm_FIXTURE_A1');assert.equal(b.stripe_bank_payment_method_id,'pm_FIXTURE_B1');
  // A provider customer reassignment after prior owner check cannot update.
  await assert.rejects(s.stageUpdate(pool,{...input(A,'CROSS'),expectedCustomerId:input(B,'B').expectedCustomerId},env),/protection unavailable/);
  assert.equal((await read(A)).stripe_bank_payment_method_id,'pm_FIXTURE_A1');
  // Actual simultaneous transactions serialize on the canonical parent row.
  await Promise.all([s.stageUpdate(pool,input(A,'A2'),env),s.stageUpdate(pool,input(A,'A3'),env)]);
  a=await verify(A);assert(['pm_FIXTURE_A2','pm_FIXTURE_A3'].includes(a.stripe_bank_payment_method_id));
  assert.equal((await q('SELECT count(*)::int n FROM public.lender_bank_method_private WHERE user_id=$1',[A])).rows[0].n,1);
  // A transplanted shadow cannot be silently replaced by a provider re-link.
  await q('UPDATE public.lender_bank_method_private SET payment_method_encrypted=$2 WHERE user_id=$1',[A,b.payment_method_encrypted]);
  await assert.rejects(s.stageUpdate(pool,input(A,'BAD'),env),/protection unavailable/);
  assert.equal((await read(A)).stripe_bank_payment_method_id,a.stripe_bank_payment_method_id);
  await q('UPDATE public.lender_bank_method_private SET payment_method_encrypted=$2 WHERE user_id=$1',[A,a.payment_method_encrypted]);
  // Fail shadow write after parent update. The transaction restores both
  // original canonical reference and original invalidated shadow.
  await q('ALTER TABLE public.lender_bank_method_private ADD CONSTRAINT fixture_refuse CHECK(false) NOT VALID');
  await assert.rejects(s.stageUpdate(pool,input(A,'FAIL'),env),/protection unavailable/);
  const afterFailure=await verify(A);
  assert.equal(afterFailure.stripe_bank_payment_method_id,a.stripe_bank_payment_method_id);
  assert.equal(afterFailure.payment_method_encrypted,a.payment_method_encrypted);
  await q('ALTER TABLE public.lender_bank_method_private DROP CONSTRAINT fixture_refuse');
  // Restricted old parent-only writer lacks sidecar/trigger direct grant,
  // yet exact legacy source updates invalidate derived data transactionally.
  await q('CREATE ROLE fixture_legacy_writer NOLOGIN; GRANT SELECT,UPDATE ON public.lender_profiles TO fixture_legacy_writer');
  const {rows:[priv]}=await q(`SELECT has_table_privilege('fixture_legacy_writer','public.lender_bank_method_private','SELECT') AS rd,
   has_table_privilege('fixture_legacy_writer','public.lender_bank_method_private','DELETE') AS del,
   has_function_privilege('fixture_legacy_writer','public.invalidate_lender_bank_method_private()','EXECUTE') AS fn`);
  assert.deepEqual(priv,{rd:false,del:false,fn:false});
  const legacy=await pool.connect();
  try{
   await legacy.query('BEGIN');await legacy.query('SET LOCAL ROLE fixture_legacy_writer');
   await legacy.query("UPDATE public.lender_profiles SET bank_account_label='Updated fixture label' WHERE user_id=$1",[A]);
   await legacy.query('COMMIT');
   assert.equal((await read(A)).payment_method_encrypted,a.payment_method_encrypted);
   await legacy.query('BEGIN');await legacy.query('SET LOCAL ROLE fixture_legacy_writer');
   await legacy.query("UPDATE public.lender_profiles SET stripe_bank_payment_method_id='pm_FIXTURE_LEGACY' WHERE user_id=$1",[A]);
   await legacy.query('COMMIT');
   assert.equal((await read(A)).payment_method_encrypted,null);
   assert.equal((await read(A)).stripe_bank_payment_method_id,'pm_FIXTURE_LEGACY');
  }finally{legacy.release();}
  await s.stageUpdate(pool,input(A,'A4'),env);await verify(A);
  await q('DELETE FROM public.users WHERE id=$1',[A]);
  assert.equal((await q('SELECT count(*)::int n FROM public.lender_bank_method_private WHERE user_id=$1',[A])).rows[0].n,0);
  await verify(B);
 }finally{
  if(pool)await pool.end();
  if(fs.existsSync(path.join(data,'postmaster.pid'))){
   // Never remove a cluster directory whose actual stop has not succeeded.
   run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
  }
  fs.rmSync(root,{recursive:true,force:true});
 }
});
