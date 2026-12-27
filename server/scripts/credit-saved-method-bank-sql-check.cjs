'use strict';
// Disposable PGlite fixture only. All Stripe interfaces are injected local
// mocks; no real provider, key, DB URL, top-up, or payment operation.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002';
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));Object.assign(process.env,env);
const source=require('../security/creditSavedMethodBankActivation');assert.deepEqual(source,{dualWrite:false,strictRead:false});
function stub(name,exports){const filename=require.resolve(name);require.cache[filename]={id:filename,filename,loaded:true,exports};}
function mode(dualWrite,strictRead){
 stub('../security/creditSavedMethodBankActivation',Object.freeze({dualWrite,strictRead}));
 for(const name of ['../security/creditSavedMethodBank','../services/creditPaymentMethodService'])delete require.cache[require.resolve(name)];
 return {bank:require('../security/creditSavedMethodBank'),service:require('../services/creditPaymentMethodService')};
}
const read=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
const pick=(s,r)=>{const match=s.match(r);assert(match);return match[0];};
(async()=>{
 const pg=new PGlite();
 try{
  let failSidecar=false;
  const db={calls:[],query:async(sql,args=[])=>{
    db.calls.push([sql,args]);
    if(failSidecar&&sql.startsWith('INSERT INTO credit_saved_method_bank_private'))throw Error('synthetic persistence failure');
    const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
  }};
  db.connect=async()=>({query:db.query,release(){}});
  stub('../db',db);
  await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY)');
  for(const user of [A,B])await db.query('INSERT INTO users VALUES($1)',[user]);
  const original=read('20261207170300_credit25_money_topup_methods.sql');
  await pg.exec(pick(original,/CREATE TABLE IF NOT EXISTS credit_stripe_customers \([\s\S]*?\n\);/));
  await pg.exec(pick(original,/CREATE TABLE IF NOT EXISTS credit_saved_payment_methods \([\s\S]*?\n\);/));
  await db.query("INSERT INTO credit_stripe_customers(user_id,stripe_customer_id) VALUES($1,'cus_a'),($2,'cus_b')",[A,B]);
  const migration=read('20261227041000_credit_saved_method_bank_name_encryption.sql');await pg.exec(migration);await pg.exec(migration);
  await db.query("SELECT setval(pg_get_serial_sequence('credit_saved_payment_methods','id'),9007199254741000)");
  const calls=[];
  function fixture(user,pmId,{name='Fixture Bank',type='us_bank_account',mandate='mand_1',status='succeeded',intentUser=user,intentCustomer=user===A?'cus_a':'cus_b'}={}){
   const provider={
    customers:{create:async()=>{throw Error('Unexpected customer creation');}},
    setupIntents:{retrieve:async id=>{calls.push(['retrieveIntent',id]);return {id,customer:intentCustomer,status,payment_method:pmId,mandate,metadata:{oxsteed_user_id:intentUser}};}},
    paymentMethods:{retrieve:async id=>{calls.push(['retrieveMethod',id]);return {id:pmId,type,
      [type]:type==='card'?{brand:'visa',last4:'4242',exp_month:1,exp_year:2030}:{last4:'1234',bank_name:name}};},
      detach:async id=>{calls.push(['detachMock',id]);return {};}}
   };
   return {getStripe:()=>provider};
  }
  const legacy=mode(false,false);
  const first=await legacy.service.confirmSetupIntent(A,'seti_a',fixture(A,'pm_original',{name:'  Fixture BANK  '}));
  assert(BigInt(first.id)>9007199254740991n);assert.equal(first.bankName,'  Fixture BANK  ');
  const card=await legacy.service.confirmSetupIntent(B,'seti_b',fixture(B,'pm_card',{type:'card',mandate:null}));
  assert.equal(card.bankName,null);assert.equal(card.brand,'visa');
  await db.query("INSERT INTO credit_saved_payment_methods(user_id,stripe_customer_id,stripe_payment_method_id,method_type,bank_name,removed_at) VALUES($1,'cus_a','pm_removed','us_bank_account','',NOW())",[A]);
  const maintenance=require('../security/creditSavedMethodBankMaintenance');
  const dedicated={query:db.query};
  const before=(await db.query('SELECT id::text AS id,bank_name,removed_at,stripe_mandate_id FROM credit_saved_payment_methods ORDER BY id')).rows;
  assert.equal((await maintenance.maintain(dedicated,{mode:'dry-run'})).before,3);
  assert.equal((await maintenance.maintain(dedicated,{mode:'apply',batchSize:1,maxBatches:10,env})).converted,3);
  let proof=await maintenance.verify(db,{env});assert.equal(proof.zeroSavedMethodBankCoverageDebt,true);assert.equal(proof.retainedRemoved,1);assert.equal(proof.authenticatedNulls,1);
  assert.deepEqual((await db.query('SELECT id::text AS id,bank_name,removed_at,stripe_mandate_id FROM credit_saved_payment_methods ORDER BY id')).rows,before);
  const stage=mode(true,false);
  // Prior unclassified legacy row during dual-write rollout: restore only
  // the original persisted display and add coverage; no provider name change.
  await db.query("INSERT INTO credit_saved_payment_methods(user_id,stripe_customer_id,stripe_payment_method_id,method_type,bank_name,removed_at) VALUES($1,'cus_a','pm_legacyrestore','us_bank_account','Original retained',NOW())",[A]);
  const legacyRestored=await stage.service.confirmSetupIntent(A,'seti_legacyrestore',fixture(A,'pm_legacyrestore',{name:'Different provider'}));
  assert.equal(legacyRestored.bankName,'Original retained');
  assert.equal((await db.query('SELECT bank_name_encrypted FROM credit_saved_method_bank_private WHERE method_id=$1',[legacyRestored.id])).rows.length,1);
  failSidecar=true;
  await assert.rejects(stage.service.confirmSetupIntent(A,'seti_fail',fixture(A,'pm_fail')));
  failSidecar=false;
  assert.equal((await db.query("SELECT id FROM credit_saved_payment_methods WHERE stripe_payment_method_id='pm_fail'")).rows.length,0);
  const staged=await stage.service.confirmSetupIntent(A,'seti_new',fixture(A,'pm_new',{name:'Stage Bank'}));
  const strict=mode(true,true);
  const beforeCalls=calls.length,keyringValue=process.env.OXSTEED_DEK_KEYRING;
  delete process.env.OXSTEED_DEK_KEYRING;
  try{await assert.rejects(strict.service.confirmSetupIntent(A,'seti_preflight',fixture(A,'pm_preflight')));}
  finally{process.env.OXSTEED_DEK_KEYRING=keyringValue;}
  assert.equal(calls.length,beforeCalls);
  db.calls.length=0;
  const list=await strict.service.listMethods(A);
  assert.equal(list.length,3);assert(list.some(r=>r.id===first.id&&r.bankName==='  Fixture BANK  '));assert(list.some(r=>r.id===staged.id&&r.bankName==='Stage Bank'));
  assert(!JSON.stringify(list).includes('encrypted'));assert(!JSON.stringify(list).includes('pm_original'));
  assert(!/m\.bank_name\b/.test(db.calls[0][0]));assert.deepEqual(db.calls[0][1],[A]);
  const bList=await strict.service.listMethods(B);assert.equal(bList.length,1);assert.equal(bList[0].id,card.id);
  const oldCipher=(await db.query('SELECT bank_name_encrypted FROM credit_saved_method_bank_private WHERE method_id=$1',[first.id])).rows[0].bank_name_encrypted;
  await strict.service.removeMethod(A,first.id,fixture(A,'pm_original'));
  await assert.rejects(strict.service.resolveForCharge(db,A,first.id),e=>e.code==='credit_saved_method_not_found');
  const restored=await strict.service.confirmSetupIntent(A,'seti_restore',fixture(A,'pm_original',{name:'Changed provider display',mandate:'mand_2'}));
  assert.equal(restored.id,first.id);assert.equal(restored.bankName,'  Fixture BANK  ');
  assert.equal((await db.query('SELECT bank_name_encrypted FROM credit_saved_method_bank_private WHERE method_id=$1',[first.id])).rows[0].bank_name_encrypted,oldCipher);
  const charge=await strict.service.resolveForCharge(db,A,first.id);
  assert.equal(charge.stripe_mandate_id,'mand_2');assert.equal(charge.stripe_payment_method_id,'pm_original');assert(!Object.hasOwn(charge,'bank_name'));
  await assert.rejects(strict.service.resolveForCharge(db,B,first.id),e=>e.code==='credit_saved_method_not_found');
  // Own provider intent but collision with another owner's persisted PM:
  // existing cross-owner 404 and immutable original method preserved.
  await assert.rejects(strict.service.confirmSetupIntent(B,'seti_foreign',fixture(B,'pm_original',{mandate:'mand_foreign'})),e=>e.code==='credit_setup_not_found');
  assert.equal((await strict.service.resolveForCharge(db,A,first.id)).stripe_mandate_id,'mand_2');
  await assert.rejects(strict.service.confirmSetupIntent(A,'seti_mismatch',fixture(A,'pm_original',{intentUser:B})),e=>e.code==='credit_setup_not_found');
  // Corrupt private display cannot affect operational charge/remove;
  // authorized display/restore fail closed, no new action or mandate.
  await db.query("UPDATE credit_saved_method_bank_private SET bank_name_encrypted='bad' WHERE method_id=$1",[first.id]);
  await assert.rejects(strict.service.listMethods(A));
  assert.equal((await strict.service.resolveForCharge(db,A,first.id)).stripe_payment_method_id,'pm_original');
  await strict.service.removeMethod(A,first.id,fixture(A,'pm_original'));
  await assert.rejects(strict.service.confirmSetupIntent(A,'seti_corrupt',fixture(A,'pm_original',{mandate:'mand_bad'})));
  const still=(await db.query('SELECT removed_at,stripe_mandate_id FROM credit_saved_payment_methods WHERE id=$1',[first.id])).rows[0];assert(still.removed_at);assert.equal(still.stripe_mandate_id,'mand_2');
  assert.equal((await maintenance.verify(db,{env})).invalid,1);
  // Synthetic fixture owner discards derived corrupt copy only; normal
  // maintenance refuses to overwrite corrupted data.
  await db.query('DELETE FROM credit_saved_method_bank_private WHERE method_id=$1',[first.id]);
  await assert.rejects(strict.service.confirmSetupIntent(A,'seti_missing',fixture(A,'pm_original',{mandate:'mand_missing'})));
  assert.equal((await db.query('SELECT stripe_mandate_id FROM credit_saved_payment_methods WHERE id=$1',[first.id])).rows[0].stripe_mandate_id,'mand_2');
  await maintenance.maintain(dedicated,{mode:'apply',env});
  // External old source edit invalidates derived copy; exact CAS race
  // refuses stale backfill.
  await db.query("UPDATE credit_saved_payment_methods SET bank_name='Changed' WHERE id=$1",[staged.id]);
  assert.equal((await maintenance.verify(db,{env})).missing,1);
  let raced=false;
  const racing={query:async(sql,p)=>{
    if(!raced&&sql.startsWith('INSERT INTO public.credit_saved_method_bank_private')){
      raced=true;await db.query("UPDATE credit_saved_payment_methods SET bank_name='Current' WHERE id=$1",[staged.id]);
    }
    return db.query(sql,p);
  }};
  assert.equal((await maintenance.maintain(racing,{mode:'apply',env})).concurrent,1);
  assert.equal((await maintenance.maintain(dedicated,{mode:'apply',env})).converted,1);
  assert.equal((await strict.service.listMethods(A))[0].bankName,'Current');
  assert.equal((await maintenance.verify(db,{env,batchSize:1,maxBatches:1})).complete,false);
  // Prove existing schema mismatch without widening it: actual CHECK rejects
  // non-ACH bank types expected by current mock-based code (separate issue).
  await assert.rejects(strict.service.confirmSetupIntent(A,'seti_sepa',fixture(A,'pm_sepa',{type:'sepa_debit'})),e=>e.code==='23514');
  assert.equal((await db.query("SELECT id FROM credit_saved_payment_methods WHERE stripe_payment_method_id='pm_sepa'")).rows.length,0);
  const unchanged=(await db.query('SELECT id::text AS id,bank_name,removed_at,stripe_mandate_id,stripe_payment_method_id FROM credit_saved_payment_methods ORDER BY id')).rows;
  const next={OXSTEED_KEK:env.OXSTEED_KEK};
  next.OXSTEED_DEK_KEYRING=JSON.stringify([...generateExplicitKeyring({newKekHex:next.OXSTEED_KEK,version:'next'}),...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))]);
  assert.equal((await maintenance.maintain(dedicated,{mode:'rotate',env:next})).converted,unchanged.length);
  proof=await maintenance.verify(db,{env:next});assert.equal(proof.zeroSavedMethodBankCoverageDebt,true);assert.equal(proof.zeroRetiredSavedMethodBankCiphertexts,true);
  assert.deepEqual((await db.query('SELECT id::text AS id,bank_name,removed_at,stripe_mandate_id,stripe_payment_method_id FROM credit_saved_payment_methods ORDER BY id')).rows,unchanged);
  await db.query('DELETE FROM users WHERE id=$1',[B]);
  assert.equal((await db.query('SELECT method_id FROM credit_saved_method_bank_private WHERE method_id=$1',[card.id])).rows.length,0);
  console.log('PASS actual saved method DDL/new migration twice, mocked real service legacy/staged/strict, exact BIGINT+owner, null/empty/removed, same-owner restore original display and mandate, foreign/crypto failure, operational charge/remove unchanged, CAS/rotation/FK; separately proven existing SEPA DB CHECK rejects');
 }finally{await pg.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
