'use strict';
// Synthetic socket-only PG16; no real card, account, provider, key or DSN.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto');
const bin=process.env.CREDIT_CARD_SHIPPING_NATIVE_PG_BIN;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
process.env.NODE_ENV='test';
const service=require('../security/creditCardShippingAddressEncryption'),stage=service.testOnly;
const env={OXSTEED_KEK:'a1'.repeat(32),OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:'a1'.repeat(32),version:'synthetic'}))};
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',card=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
test('source literal OFF; no configuration, connection, or writer call',async()=>{
 a.deepEqual(require('../security/creditCardShippingAddressActivation'),{dualWrite:false,ownerMaintenance:false});
 a.equal(service.prepareWriter(),null);let calls=0;
 await service.persistAfterInsert({query(){calls++;throw Error('unexpected');}},card(1),owner,null);
 await a.rejects(service.runOwnerMaintenance({pool:{connect(){calls++;throw Error('unexpected');}}}));
 a.equal(calls,0);
});
test('native exact snapshot, source/sidecar pair, role filtering, trigger mode and CAS', {skip:!bin,timeout:120000},async()=>{
 const {Pool}=require(process.env.CREDIT_CARD_SHIPPING_NATIVE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'shipping-proof-'))),data=path.join(root,'d'),sock=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(sock,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool,role,admin,runner;
 try{
  a(path.isAbsolute(bin));run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${sock} -p ${port} -c shared_buffers=16MB -c max_connections=6`,'-w','start']);started=true;
  pool=new Pool({host:sock,port,user:'fixture_admin',database:'postgres',max:2});admin=await pool.connect();
  await admin.query(`CREATE TABLE public.oxsteed_credit_cards(id uuid PRIMARY KEY, customer_id uuid NOT NULL, shipping_address jsonb, unrelated_private text);
    CREATE ROLE fixture_shipping LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT;
    GRANT SELECT(id,customer_id,shipping_address),UPDATE(id) ON public.oxsteed_credit_cards TO fixture_shipping;`);
  await admin.query(fs.readFileSync(path.join(__dirname,'../migrations/20261227055000_credit_card_shipping_address_encryption.sql'),'utf8'));
  await admin.query('GRANT SELECT,INSERT,UPDATE ON public.credit_card_shipping_address_private TO fixture_shipping');
  for(const [n,customer,raw] of [[1,owner,'{"large":900719925474099312345,"address":"synthetic"}'],[2,owner,null],[3,other,'null']])
    await admin.query('INSERT INTO public.oxsteed_credit_cards VALUES($1,$2,$3::jsonb,$4)',[card(n),customer,raw,'not granted']);
  role=new Pool({host:sock,port,user:'fixture_shipping',database:'postgres',max:1});runner=await role.connect();
  let proof=await stage.verify(runner,{env,batchSize:1,maxRows:1});
  a.equal(proof.complete,false);a.equal(proof.shadowProofReady,false);
  proof=await stage.verify(runner,{env});a.equal(proof.checked,3);a.equal(proof.missing,2);a.equal(proof.sqlNullWithoutShadow,1);
  a.equal((await stage.repairBatch(runner,{env})).changed,2);
  proof=await stage.verify(runner,{env});a.equal(proof.authenticatedCurrent,2);a.equal(proof.sqlNullWithoutShadow,1);a.equal(proof.shadowProofReady,true);a.equal(proof.activationReady,false);
  a.equal((await stage.repairBatch(runner,{env})).changed,0);
  await a.rejects(runner.query('SELECT unrelated_private FROM public.oxsteed_credit_cards'),{code:'42501'});
  await a.rejects(runner.query('CREATE TABLE public.nope(i int)'),{code:'42501'});
  // Real UPDATE trigger invalidates the old shadow; no source rewrite by repair.
  await admin.query('UPDATE public.oxsteed_credit_cards SET shipping_address=$2::jsonb WHERE id=$1',[card(1),'{"address":"replacement"}']);
  a.equal((await stage.verify(runner,{env})).missing,1);a.equal((await stage.repairBatch(runner,{env})).changed,1);
  // Same value copied across row and customer does not authenticate.
  await admin.query('UPDATE public.credit_card_shipping_address_private p SET shipping_address_encrypted=q.shipping_address_encrypted FROM public.credit_card_shipping_address_private q WHERE p.card_id=$1 AND q.card_id=$2',[card(3),card(1)]);
  proof=await stage.verify(runner,{env});a.equal(proof.invalid,1);a.equal(proof.shadowProofReady,false);
  // RLS policy could hide a whole record; row_security OFF must refuse.
  await admin.query('ALTER TABLE public.oxsteed_credit_cards ENABLE ROW LEVEL SECURITY; CREATE POLICY hide_cards ON public.oxsteed_credit_cards FOR SELECT TO fixture_shipping USING (false)');
  await a.rejects(stage.verify(runner,{env}));await a.rejects(stage.repairBatch(runner,{env}));
  await admin.query('ALTER TABLE public.oxsteed_credit_cards DISABLE ROW LEVEL SECURITY');
  await admin.query("SET session_replication_role='replica'");
  await a.rejects(stage.verify(admin,{env}));await a.rejects(stage.repairBatch(admin,{env}));
  await admin.query("SET session_replication_role='origin'");
  await admin.query('CREATE TABLE public.shadow_inheritor() INHERITS(public.credit_card_shipping_address_private)');
  await a.rejects(stage.verify(runner,{env}));await a.rejects(stage.repairBatch(runner,{env}));
 }finally{if(runner)runner.release();if(admin)admin.release();if(role)await role.end();if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});}
});
