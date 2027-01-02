'use strict';
// Native proof only, fresh private no-network local PG. No external payment
// request, live keys/customer data, provider or target DSN accepted.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const bin=process.env.DRIVER_PAYOUT_DESTINATION_NATIVE_PG_BIN;
const source=fs.readFileSync(path.join(__dirname,'../services/deliveryDriverPayoutService.js'),'utf8');
const A='00000000-0000-4000-8000-000000000711',B='00000000-0000-4000-8000-000000000712',C='00000000-0000-4000-8000-000000000713';
test('actual writer seam remains source OFF, strict read/apply refuse, original input validation remains',()=>{
 const activation=require('../security/driverPayoutDestinationActivation'),p=require('../security/driverPayoutDestinationPrivate');
 a(Object.values(activation).every(x=>x===false));a.equal(p.prepareWriter(),null);
 a.throws(()=>p.readPrivateDestination({approved:true}),/unavailable/);a.throws(()=>p.runOwnerMaintenance({approved:true}),/unavailable/);
 a.match(source,/await assertEvidenceReferenceUnused\(client, payoutId, reference\);\s+const destinationKeys = driverPayoutDestination.prepareWriter\(\);/);
 a.match(source,/await driverPayoutDestination.afterEvidenceInsert\(client, evidence, destinationKeys\);\s+return evidence;/);
 a.match(source,/destination\.replace\(\/\[\\s-\]\/g, ''\)/);
});
test('native real evidence write, exact tuple authentication, rollback and restricted old writer invalidation', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const {Pool}=require(process.env.DRIVER_PAYOUT_DESTINATION_PG_MODULE||'pg');
 // Load only fixture-specific test surface in a fresh module instance.
 const prev=process.env.NODE_ENV;process.env.NODE_ENV='test';
 const modpath=require.resolve('../security/driverPayoutDestinationPrivate');delete require.cache[modpath];
 const mod=require(modpath),s=mod.testOnly;
 const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
 const env={OXSTEED_KEK:'a1'.repeat(32),ENCRYPTION_KEY:'a2'.repeat(32)};
 env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
 const keys=s.prepareKeys(env);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'drvpaydest-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool;
 const input=(reference,destination='Fixture bank 1234')=>({method:'bank',destination,reference,note:'fixture note',amountCents:2500});
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:4});
  await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY);
   CREATE TABLE delivery_driver_payouts(id bigint PRIMARY KEY,approved_by_user_id uuid,payout_cents bigint,status text,payment_reference text,paid_at timestamptz,paid_by_user_id uuid,note text,updated_at timestamptz);
   INSERT INTO delivery_driver_payouts(id,payout_cents,status) VALUES(1,2500,'approved'),(2,2500,'approved'),(3,2500,'approved'),(4,2500,'approved');`);
  await pool.query('INSERT INTO users VALUES($1),($2),($3)',[A,B,C]);
  await pool.query('UPDATE delivery_driver_payouts SET approved_by_user_id=$1',[A]);
  await pool.query(fs.readFileSync(path.join(__dirname,'../migrations/20261212020000_driver_payout_external_evidence.sql'),'utf8'));
  await pool.query('ALTER TABLE delivery_driver_payout_external_evidence ADD COLUMN amount_cents bigint CHECK(amount_cents IS NULL OR amount_cents>0)');
  await pool.query(fs.readFileSync(path.join(__dirname,'../migrations/20261231004410_driver_payout_destination_private.sql'),'utf8'));
  const make=active=>{
   const m={exports:{}};const dependencies={'../db':pool,'../utils/appError':require('../utils/appError'),'./oxsteedCreditService':{assertCreditRailEnabled:async()=>{}},
    './localDeliveryFunding':require('../services/localDeliveryFunding'),
    '../security/driverPayoutDestinationPrivate':active?{prepareWriter:()=>keys,afterEvidenceInsert:s.stageExact}:mod};
   vm.runInNewContext(source,{module:m,exports:m.exports,require(name){a(Object.hasOwn(dependencies,name),name);return dependencies[name];}});
   return m.exports;
  };
  const staged=make(true),legacy=make(false);
  const tx=async(fn)=>{const c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
  const read=async(id)=>(await pool.query('SELECT e.*,p.destination_encrypted FROM delivery_driver_payout_external_evidence e LEFT JOIN delivery_driver_payout_destination_private p ON p.evidence_id=e.id WHERE e.id=$1',[id])).rows[0];
  // Actual concurrent recorders serialize on the payout lock, one pending
  // evidence. No money movement or new payout authority.
  const results=await Promise.allSettled([tx(c=>staged.recordExternalEvidence(c,1,B,input('ref-fixture-A'))),tx(c=>staged.recordExternalEvidence(c,1,C,input('ref-fixture-B')))]);
  a.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const first=results.find(x=>x.status==='fulfilled').value;
  const current=await read(first.id);a.deepEqual(s.authenticate(current,current.destination_encrypted,keys),{matches:true,current:true});
  a.equal(current.destination,first.destination);a.equal((await pool.query('SELECT COUNT(*)::int n FROM delivery_driver_payout_destination_private')).rows[0].n,1);
  const second=await tx(c=>staged.recordExternalEvidence(c,2,B,input('ref-fixture-C','Fixture different handle')));
  const other=await read(second.id);
  a.throws(()=>s.authenticate(other,current.destination_encrypted,keys),/unavailable/);
  for(const changed of [{destination:'different fixture label'},{reference:'wrong reference'},{amount_cents:'2501'},{method:'other'}])a.equal(s.authenticate({...current,...changed},current.destination_encrypted,keys).matches,false);
  a.throws(()=>s.authenticate({...current,payout_id:'2'},current.destination_encrypted,keys),/unavailable/);
  // An actual old writer still records without shadow. Existing approval and
  // no shared reference guards remain the original service+indexes.
  const old=await tx(c=>legacy.recordExternalEvidence(c,3,B,input('ref-fixture-D')));
  a.equal((await read(old.id)).destination_encrypted,null);
  await a.rejects(tx(c=>staged.recordExternalEvidence(c,4,A,input('ref-fixture-E'))));
  await a.rejects(tx(c=>staged.recordExternalEvidence(c,4,B,input(String(first.reference)))));
  // Shadow failure after parent INSERT rolls both back; no new evidence
  // is left eligible for an accidental attestation.
  await pool.query('ALTER TABLE delivery_driver_payout_destination_private ADD CONSTRAINT deny_fixture CHECK(false) NOT VALID');
  await a.rejects(tx(c=>staged.recordExternalEvidence(c,4,B,input('ref-rollback'))),/unavailable/);
  a.equal((await pool.query('SELECT COUNT(*)::int n FROM delivery_driver_payout_external_evidence WHERE payout_id=4')).rows[0].n,0);
  await pool.query('ALTER TABLE delivery_driver_payout_destination_private DROP CONSTRAINT deny_fixture');
  // Autocommit/pool stage invocation is not an authorized existing transaction.
  await a.rejects(s.stageExact(pool,old,keys),/unavailable/);
  // Restricted old writer may update original row but has no direct table or
  // function permission on private sidecar. Status-only preserves its bytes.
  await pool.query('CREATE ROLE old_writer NOLOGIN; GRANT SELECT,UPDATE ON delivery_driver_payout_external_evidence TO old_writer');
  const priv=(await pool.query("SELECT has_table_privilege('old_writer','public.delivery_driver_payout_destination_private','SELECT') AS rd,has_function_privilege('old_writer','public.invalidate_driver_payout_destination_private()','EXECUTE') AS fn")).rows[0];
  a.deepEqual(priv,{rd:false,fn:false});
  const recorder=first.recorded_by_user_id;
  await tx(c=>legacy.withdrawExternalEvidence(c,1,recorder));
  a.equal((await read(first.id)).destination_encrypted,current.destination_encrypted);
  await tx(async c=>{await c.query('SET LOCAL ROLE old_writer');await c.query("UPDATE delivery_driver_payout_external_evidence SET destination='new fixture label' WHERE id=$1",[first.id]);});
  a.equal((await read(first.id)).destination_encrypted,null);
  a.equal((await read(second.id)).destination_encrypted,other.destination_encrypted);
  // Actual evidence attestation remains two-person on synthetic local rows;
  // the fixture rail prerequisite is explicitly stubbed, no provider I/O.
  await a.rejects(tx(c=>staged.attestExternalEvidence(c,2,B)));
  const attested=await tx(c=>staged.attestExternalEvidence(c,2,C));
  a.equal(attested.payout.status,'paid');
  a.equal(attested.payout.payment_reference,second.reference);
  a.equal((await read(second.id)).destination_encrypted,other.destination_encrypted);
  await pool.query('DELETE FROM delivery_driver_payouts WHERE id=2');
  a.equal((await pool.query('SELECT COUNT(*)::int n FROM delivery_driver_payout_destination_private WHERE evidence_id=$1',[second.id])).rows[0].n,0);
 }finally{if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});delete require.cache[modpath];if(prev===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;}
});
