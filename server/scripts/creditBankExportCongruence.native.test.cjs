'use strict';
// Fresh socket-only synthetic PG. Never accepts a live DB DSN/provider/key.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const bin=process.env.CREDIT_BANK_EXPORT_NATIVE_PG_BIN;
const source=fs.readFileSync(path.join(__dirname,'../services/creditBankPayoutService.js'),'utf8');
const writer=fs.readFileSync(path.join(__dirname,'../services/creditPayoutDestinationService.js'),'utf8');
const priorFingerprint=require('../security/creditPayoutFingerprintInput');
const keyring=require('../utils/encryptionKeyring');
const ENV={OXSTEED_KEK:'b1'.repeat(32),ENCRYPTION_KEY:'b2'.repeat(32),OXSTEED_TIN_HMAC_KEY:'b3'.repeat(32)};
ENV.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:ENV.OXSTEED_KEK,oldEncryptionKeyHex:ENV.ENCRYPTION_KEY}));
const A='00000000-0000-4000-8000-000000000801',B='00000000-0000-4000-8000-000000000802';
const details=accountNumber=>({accountNumber,bankCode:'TEST',bankName:'Fixture Bank',holderName:'Fixture Holder'});
const context=userId=>({purpose:'payout',table:'credit_payout_destinations',column:'encrypted_details',rowId:userId});
const makeRow=(account,owner=A,id='1')=>{
 const d=details(account);
 return {id:'11',destination_id:id,destination_proof_id:id,user_id:owner,destination_user_id:owner,country_code:'HT',currency_code:'HTG',destination_country_code:'HT',destination_currency_code:'HTG',
  holder_name:d.holderName,bank_name:d.bankName,bank_code:d.bankCode,destination_last4:d.accountNumber.slice(-4),destination_fingerprint:keyring.hashTinValue(priorFingerprint.fingerprintInput({countryCode:'HT',bankCode:d.bankCode,accountNumber:d.accountNumber}),ENV),encrypted_details:keyring.encryptValue(JSON.stringify(d),context(owner),ENV)};
};
function syntheticModule(){
 const p=require.resolve('../security/creditBankExportCongruence');delete require.cache[p];const prev=process.env.NODE_ENV;process.env.NODE_ENV='test';
 const m=require(p);if(prev===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;return m;
}
test('source OFF, shared exact fingerprint domain, synthetic congruence blocks same-owner and cross-owner swap',()=>{
 const m=syntheticModule(),s=m.testOnly;
 a.deepEqual(require('../security/creditBankExportCongruenceActivation'),{strictExportCongruence:false});
 a.equal(m.prepareExport(),null);a.throws(()=>m.proveForExport({},{}),/unavailable/);
 a.match(writer,/normalizeAccountNumber, fingerprintInput/);
 a.equal(priorFingerprint.fingerprintInput({countryCode:'HT',bankCode:'test',accountNumber:'Ab c-1234'}),'credit-payout-destination:v1:HT:TEST:ABC1234');
 const keys=s.prepare(ENV),x=makeRow('FIXTUREA1234'),sameOwner=makeRow('FIXTUREB1234',A,'2'),foreign=makeRow('FIXTUREA1234',B,'3');
 a.deepEqual(s.prove(x,keys),details('FIXTUREA1234'));
 // Demonstrate the actual existing user-bound decryption accepts a
 // transposed ciphertext for another destination of the same owner.
 a.deepEqual(JSON.parse(keyring.decryptValue(sameOwner.encrypted_details,context(A),ENV)),details('FIXTUREB1234'));
 a.throws(()=>s.prove({...x,encrypted_details:sameOwner.encrypted_details},keys),/unavailable/);
 a.throws(()=>s.prove({...x,encrypted_details:foreign.encrypted_details},keys),/unavailable/);
 for(const patch of [{holder_name:'Other fixture holder'},{bank_name:'Other bank'},{bank_code:'OTHER'},{destination_last4:'9999'},
  {destination_proof_id:'2'},{user_id:B},{destination_country_code:'US'},{destination_currency_code:'USD'},
  {destination_fingerprint:'f'.repeat(64)},{destination_fingerprint:undefined},{encrypted_details:'damaged'}]){
  a.throws(()=>s.prove({...x,...patch},keys),/unavailable/);
 }
 a.throws(()=>s.prepare({...ENV,OXSTEED_TIN_HMAC_KEY:undefined}),/unavailable/);
 a.throws(()=>s.prepare({...ENV,OXSTEED_TIN_HMAC_KEY:ENV.OXSTEED_KEK}),/unavailable/);
});
test('native actual bank export transaction OFF parity, strict synthetic mismatch rolls whole batch back', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const {Pool}=require(process.env.CREDIT_BANK_EXPORT_PG_MODULE||'pg');
 const m=syntheticModule(),s=m.testOnly,keys=s.prepare(ENV);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bankproof-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:3});
  await pool.query(`CREATE TABLE credit_payout_destinations(id bigint PRIMARY KEY,user_id uuid,country_code text,currency_code text,holder_name text,bank_name text,bank_code text,account_last4 text,account_fingerprint text,encrypted_details text,status text);
   CREATE TABLE credit_bank_payout_instructions(id bigint PRIMARY KEY,destination_id bigint,user_id uuid,country_code text,currency_code text,amount_minor bigint,payment_reference text,purpose text,status text,batch_id bigint,updated_at timestamptz);
   CREATE TABLE credit_bank_payout_batches(id bigserial PRIMARY KEY,country_code text,currency_code text,instruction_count int,total_minor bigint,file_sha256 text,exported_by uuid);
   CREATE TABLE audit_fixture(n int);`);
  const x=makeRow('FIXTUREA1234'),y=makeRow('FIXTUREB1234',A,'2');
  for(const r of [x,y])await pool.query("INSERT INTO credit_payout_destinations VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'verified')",[r.destination_id,r.user_id,r.country_code,r.currency_code,r.holder_name,r.bank_name,r.bank_code,r.destination_last4,r.destination_fingerprint,r.encrypted_details]);
  await pool.query("INSERT INTO credit_bank_payout_instructions(id,destination_id,user_id,country_code,currency_code,amount_minor,payment_reference,purpose,status) VALUES(11,1,$1,'HT','HTG',1000,'fixture-ref1','cashout','pending_export'),(12,2,$1,'HT','HTG',2000,'fixture-ref2','cashout','pending_export')",[A]);
  const withTransaction=async(p,fn)=>{const c=await p.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
  // Isolate actual service bytes; only DB/rail-independent audit fixture and
  // source gate are injected. Never load actual provider or credentials.
  const make=strict=>{
   const service={exports:{}};
   const deps={'crypto':crypto,'../security/creditBankExportCongruence':strict?{prepareExport:()=>keys,proveForExport:s.prove,DESTINATION_PROOF_SELECT:m.DESTINATION_PROOF_SELECT}:m,
    '../db':pool,'../middleware/errorHandler':require('../middleware/errorHandler'),'../utils/transaction':{withTransaction},'./creditCompliance/audit':{insertComplianceAudit:async c=>c.query('INSERT INTO audit_fixture VALUES(1)')},'../utils/csv':require('../utils/csv'),'../validation/money':require('../validation/money'),
    './creditPayoutDestinationService':{decryptDetails:r=>JSON.parse(keyring.decryptValue(r.encrypted_details,context(r.destination_user_id||r.user_id),ENV))}};
   vm.runInNewContext(source,{module:service,exports:service.exports,require(name){a(Object.hasOwn(deps,name),name);return deps[name];},process:{env:{}}});return service.exports;
  };
  const old=make(false),next=make(true),input={actorUserId:B,countryCode:'HT',currencyCode:'HTG'};
  const legacy=await old.exportBatch(input);
  a.equal(legacy.batch.count,2);a.equal(legacy.batch.total_minor,'3000');
  a(legacy.csv.includes('FIXTUREA1234')&&legacy.csv.includes('FIXTUREB1234'));
  const reset=async()=>pool.query("UPDATE credit_bank_payout_instructions SET status='pending_export',batch_id=NULL; DELETE FROM credit_bank_payout_batches; DELETE FROM audit_fixture");
  await reset();
  const strict=await next.exportBatch(input);
  a.equal(strict.csv,legacy.csv);a.equal(strict.batch.sha256,legacy.batch.sha256);a.equal(strict.batch.total_minor,legacy.batch.total_minor);
  await reset();
  // Swap same-owner envelope with same bank/name/last4 but different account.
  await pool.query('UPDATE credit_payout_destinations SET encrypted_details=$1 WHERE id=2',[x.encrypted_details]);
  await a.rejects(next.exportBatch(input),/proof unavailable/);
  const after=(await pool.query("SELECT (SELECT count(*)::int FROM credit_bank_payout_instructions WHERE status='pending_export') AS pending,(SELECT count(*)::int FROM credit_bank_payout_batches) AS batches,(SELECT count(*)::int FROM audit_fixture) AS audit")).rows[0];
  a.deepEqual(after,{pending:2,batches:0,audit:0});
  // Actual legacy path illustrates the vulnerability (synthetic CSV only).
  const bad=await old.exportBatch(input);a.equal((bad.csv.match(/FIXTUREA1234/g)||[]).length,2);a(!bad.csv.includes('FIXTUREB1234'));
 }finally{if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});}
});
