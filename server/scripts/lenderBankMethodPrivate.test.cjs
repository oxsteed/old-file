'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const activation=require('../security/lenderBankMethodActivation');
const {updateLinkedBank,runOwnerMaintenance,testOnly:s}=require('../security/lenderBankMethodPrivate');
const {presentLenderProfile}=require('../services/lender/profilePresentation');
const keyring=require('../utils/encryptionKeyring');
const A='00000000-0000-4000-8000-000000000111',B='00000000-0000-4000-8000-000000000222';
const ENV={OXSTEED_KEK:'81'.repeat(32),ENCRYPTION_KEY:'82'.repeat(32)};
ENV.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:ENV.OXSTEED_KEK,oldEncryptionKeyHex:ENV.ENCRYPTION_KEY}));
const input={userId:A,expectedCustomerId:'cus_SYNTHETIC_A',accountId:'fca_SYNTHETIC_A',paymentMethodId:'pm_SYNTHETIC_A',lastFour:'1234'};
const old={user_id:A,stripe_customer_id:input.expectedCustomerId,stripe_fc_account_id:null,stripe_bank_payment_method_id:null};
const row={...old,stripe_fc_account_id:input.accountId,stripe_bank_payment_method_id:input.paymentMethodId,status:'active',bank_account_last_four:'1234'};
function poolFixture({before=old,shadow=[],returned=row,failAt=null}={}){
 const calls=[];let released,stored;
 const client={query:async(sql,params=[])=>{
  calls.push({sql,params});
  if(sql===failAt)throw Error('synthetic DB failure with private data - must not escape');
  if(sql===s.LOCK_PARENT)return {rows:before?[before]:[]};
  if(sql===s.LOCK_SHADOW)return {rows:shadow};
  if(sql===s.STAGED_UPDATE_LINK)return {rows:returned?[returned]:[]};
  if(sql===s.UPSERT_SHADOW){stored=params[1];return {rows:[{user_id:params[0],payment_method_encrypted:stored}]};}
  return {rows:[]};
 },release:e=>{released=e||true;}};
 return {calls,client,pool:{connect:async()=>client},get released(){return released;},get stored(){return stored;}};
}
test('hard-OFF production path preserves original SQL/parameter order with no key/connection/owner action',async()=>{
 assert.deepEqual(activation,{dualWrite:false,ownerProof:false,ownerApply:false,strictRead:false,writerCoverageComplete:false});
 assert(Object.isFrozen(activation));assert.throws(()=>runOwnerMaintenance(),/protection unavailable/);
 let calls=0;const pool={connect:()=>{throw Error('must not connect')},query:async(sql,params)=>{
  calls++;assert.equal(sql,s.UPDATE_LINK);assert.deepEqual(params,[A,input.accountId,input.paymentMethodId,input.lastFour]);return {rows:[row]};
 }};
 assert.deepEqual(await updateLinkedBank(pool,input),row);assert.equal(calls,1);
});
test('explicit wrapped nonbootstrap payout key and exact user/provider tuple authenticate; malformed, transplanted and stale values refuse',()=>{
 const keys=s.prepareKeys(ENV),cipher=s.encode(row,keys);
 assert.match(cipher,/^v2\.payout-/);assert(!cipher.includes(input.paymentMethodId));
 assert.deepEqual(s.authenticate(row,cipher,keys),{matches:true,current:true});
 assert.deepEqual(s.authenticate({...row,stripe_fc_account_id:'fca_OTHER'},cipher,keys),{matches:false,current:true});
 assert.throws(()=>s.authenticate({...row,user_id:B},cipher,keys),/protection unavailable/);
 const parts=cipher.split('.');parts[4]=Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url');
 assert.throws(()=>s.authenticate(row,parts.join('.'),keys),/protection unavailable/);
 assert.throws(()=>s.prepareKeys({OXSTEED_KEK:ENV.OXSTEED_KEK}),/protection unavailable/);
 assert.throws(()=>s.encode({...row,stripe_bank_payment_method_id:'not-a-method'},keys),/protection unavailable/);
});
test('staged writer locks exact owner and sidecar, preserves source update and verifies one committed shadow',async()=>{
 const f=poolFixture();assert.deepEqual(await s.stageUpdate(f.pool,input,ENV),row);
 assert.deepEqual(f.calls.map(c=>c.sql),['BEGIN',"SET LOCAL statement_timeout = '5s'","SET LOCAL lock_timeout = '3s'",s.LOCK_PARENT,s.LOCK_SHADOW,s.STAGED_UPDATE_LINK,s.UPSERT_SHADOW,'COMMIT']);
 assert.deepEqual(f.calls[3].params,[A]);assert.deepEqual(f.calls[5].params,[A,input.accountId,input.paymentMethodId,input.lastFour]);
 assert.deepEqual(s.authenticate(row,f.stored,s.prepareKeys(ENV)),{matches:true,current:true});assert.equal(f.released,true);
});
test('stale customer, missing owner, malformed prior source or mismatched existing ciphertext stop before canonical update',async()=>{
 const keys=s.prepareKeys(ENV),wrong=s.encode({...row,user_id:B},keys);
 for(const options of [{before:{...old,stripe_customer_id:'cus_OTHER'}},{before:null},
  {before:{...old,stripe_bank_payment_method_id:'pm_OLD'}},{before:row,shadow:[{user_id:A,payment_method_encrypted:wrong}]}]){
  const f=poolFixture(options);await assert.rejects(s.stageUpdate(f.pool,input,ENV),/protection unavailable/);
  assert(!f.calls.some(c=>c.sql===s.STAGED_UPDATE_LINK));assert.equal(f.calls.at(-1).sql,'ROLLBACK');
 }
});
test('wrong RETURNING scope or shadow failure rolls back; unknown COMMIT never replays or claims rollback',async()=>{
 for(const options of [{returned:{...row,user_id:B}},{failAt:s.UPSERT_SHADOW}]){
  const f=poolFixture(options);await assert.rejects(s.stageUpdate(f.pool,input,ENV),/protection unavailable/);
  assert.equal(f.calls.at(-1).sql,'ROLLBACK');assert(!f.calls.some(c=>c.sql==='COMMIT'));
 }
 const f=poolFixture({failAt:'COMMIT'});
 await assert.rejects(s.stageUpdate(f.pool,input,ENV),{code:'LENDER_BANK_METHOD_COMMIT_UNKNOWN'});
 assert.equal(f.calls.at(-1).sql,'COMMIT');assert(!f.calls.some(c=>c.sql==='ROLLBACK'));assert.equal(f.released.code,'LENDER_BANK_METHOD_COMMIT_UNKNOWN');
});
test('public profile projection removes only provider payment method storage while retaining established fields',()=>{
 const profile={...row,payment_method_encrypted:'synthetic-envelope'};
 const presented=presentLenderProfile(profile);
 assert.equal(presented.status,'active');assert.equal(presented.bank_account_last_four,'1234');
 assert.equal(presented.stripe_fc_account_id,row.stripe_fc_account_id);
 assert(!Object.hasOwn(presented,'stripe_bank_payment_method_id'));assert(!Object.hasOwn(presented,'payment_method_encrypted'));
 assert.equal(profile.stripe_bank_payment_method_id,input.paymentMethodId);
});
test('actual controller bank completion, fallback link and agreement response boundaries redact raw payment-method ID without invoking provider',async()=>{
 const file=path.join(__dirname,'../controllers/lenderController.js');
 const module={exports:{}},profile={...row,payment_method_encrypted:'synthetic-envelope'};
 const requireFixture=name=>{
  if(name.endsWith('profilePresentation'))return {presentLenderProfile};
  if(name.endsWith('bankLinkService'))return {completeFinancialConnectionsLink:async()=>profile};
  if(name.endsWith('inviteService'))return {linkBankAccount:async()=>profile};
  if(name.endsWith('/agreement'))return {signAgreement:async()=>({profile,replayed:true})};
  return {};
 };
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,exports:module.exports,require:requireFixture,process:{env:{}}},{filename:file});
 const req={user:{id:A},body:{sessionId:'fcsess_SYNTHETIC',lastFour:'1234'},get:()=>null,ip:null};
 for(const route of ['completeBankLinkSession','linkBank','signAgreement']){
  let out;await module.exports[route](req,{json:v=>{out=v;}},e=>{throw e;});
  assert.equal(out.profile.bank_account_last_four,'1234');assert.equal(out.profile.status,'active');
  assert(!Object.hasOwn(out.profile,'stripe_bank_payment_method_id'));assert(!Object.hasOwn(out.profile,'payment_method_encrypted'));
  if(route==='signAgreement')assert.equal(out.replayed,true);
 }
});
test('registry pins reviewed debt, verified DOB correction and additive sidecar ciphertext; migration has scoped private invalidation',()=>{
 const registry=require('../security/dataClassificationRegistry.json');
 assert.equal(registry.debtBaseline.length,5600); // exact 5599 prior debt + private verified DOB correction
 assert.deepEqual(registry.tables['public.identity_verifications'].verified_dob.slice(0,2),['S3','plaintext-debt']);
 assert(registry.debtBaseline.includes('public.identity_verifications.verified_dob'));
 assert(!registry.debtBaseline.includes('public.oxsteed_credit_cards.pin_salt'));
 assert.equal(registry.tables['public.lender_profiles'].stripe_bank_payment_method_id[1],'plaintext-debt');
 const sidecar=registry.tables['public.lender_bank_method_private'];
 assert.equal(sidecar.payment_method_encrypted[1],'encrypted');assert.equal(sidecar.user_id[1],'plaintext-justified');
 const sql=fs.readFileSync(path.join(__dirname,'../migrations/20261231003840_lender_bank_method_private.sql'),'utf8');
 assert.match(sql,/REFERENCES public\.lender_profiles\(user_id\) ON DELETE CASCADE/);
 assert.match(sql,/SECURITY DEFINER\s+SET search_path = pg_catalog, pg_temp/);
 assert.match(sql,/REVOKE ALL ON FUNCTION public\.invalidate_lender_bank_method_private\(\) FROM PUBLIC/);
 assert.match(sql,/BEFORE UPDATE OF user_id,stripe_customer_id,stripe_fc_account_id,stripe_bank_payment_method_id/);
});

test('actual bank-link service passes previously authorized customer and exact provider IDs into stage seam; wrong customer refuses before payment-list/update',async()=>{
 const file=path.join(__dirname,'../services/lender/bankLinkService.js');
 const AppError=require('../utils/appError');
 for(const badOwner of [false,true]){
  const module={exports:{}},calls=[];
  const stripe={
   financialConnections:{sessions:{retrieve:async(sid,options)=>{calls.push('retrieve');assert.equal(sid,'fcsess_FIXTURE');assert.deepEqual(Array.from(options.expand),['accounts']);return {account_holder:{customer:badOwner?'cus_FOREIGN':input.expectedCustomerId},accounts:{data:[{id:input.accountId}]}};}}},
   paymentMethods:{list:async(options)=>{calls.push('list');assert.equal(options.customer,input.expectedCustomerId);assert.equal(options.type,'us_bank_account');return {data:[{id:input.paymentMethodId,us_bank_account:{last4:input.lastFour}}]};}},
  };
  const pool={query:async(sql,params)=>{
   assert.equal(params[0],A);
   if(sql.includes('SELECT stripe_customer_id'))return {rows:[{stripe_customer_id:input.expectedCustomerId}]};
   if(sql.includes('FROM users'))return {rows:[{email:'fixture@example.invalid'}]};
   if(sql.includes('FROM connect_accounts'))return {rows:[{stripe_account_id:'acct_FIXTURE'}]};
   throw Error('unexpected SQL fixture');
  }};
  const requireFixture=name=>{
   if(name.endsWith('/userContactRead'))return {userContactRead:{project:()=> 'email',hydrate:r=>r,encrypted:false}};
   if(name==='../..'+'/db')return pool;
   if(name.endsWith('/appError'))return AppError;
   if(name.endsWith('/stripeClient.js'))return {getStripeClient:()=>stripe};
   if(name==='./audit')return {recordLenderAudit:async()=>{calls.push('audit');}};
   if(name.endsWith('lenderBankMethodPrivate'))return {updateLinkedBank:async(p,fields)=>{calls.push('update');assert.equal(p,pool);assert.equal(JSON.stringify(fields),JSON.stringify(input));return row;}};
   throw Error('unexpected require '+name);
  };
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,exports:module.exports,require:requireFixture,process:{env:{STRIPE_SECRET_KEY:'synthetic-fixture-not-a-provider-key'}}},{filename:file});
  if(badOwner){
   await assert.rejects(module.exports.completeFinancialConnectionsLink({userId:A,sessionId:'fcsess_FIXTURE'}),/Bank link session not found/);
   assert.deepEqual(calls,['retrieve']);
  }else{
   assert.equal(await module.exports.completeFinancialConnectionsLink({userId:A,sessionId:'fcsess_FIXTURE'}),row);
   assert.deepEqual(calls,['retrieve','list','update','audit']);
  }
 }
});

test('PIN salt is exact O1 operational KDF metadata, existing PIN hash and DTO/logger controls remain separate',()=>{
 const registry=require('../security/dataClassificationRegistry.json');
 const cards=registry.tables['public.oxsteed_credit_cards'];
 assert.deepEqual(cards.pin_salt.slice(0,2),['O1','plaintext-justified']);
 assert.match(cards.pin_salt[2],/Non-secret random per-PIN KDF salt/);
 assert.equal(cards.pin_hash[1],'hashed');
 assert(!registry.debtBaseline.includes('public.oxsteed_credit_cards.pin_salt'));
 const service=fs.readFileSync(path.join(__dirname,'../services/oxsteedCreditCardService.js'),'utf8');
 assert.match(service,/const salt = crypto\.randomBytes\(16\)\.toString\('hex'\);\s+const pinHash = await hashCardPinScrypt\(normalizedPin, salt\);/);
 assert.match(service,/const newSalt = crypto\.randomBytes\(16\)\.toString\('hex'\);\s+const upgradedHash = await hashCardPinScrypt\(normalizedPin, newSalt\);/);
 assert.match(service,/sha256Hex\(\x60\$\{card\.pin_salt\}:\$\{normalizedPin\}\x60\) === card\.pin_hash/);
 const dto=service.slice(service.indexOf('function formatCard('),service.indexOf('function assertCardMutable('));
 const format=vm.runInNewContext(dto+'\nformatCard');
 const formatted=JSON.stringify(format({id:'fixture',account_id:1,pin_salt:'SYNTHETIC_SALT_MARKER',pin_hash:'SYNTHETIC_HASH_MARKER'}));
 assert(!formatted.includes('SYNTHETIC_SALT_MARKER'));assert(!formatted.includes('SYNTHETIC_HASH_MARKER'));
 assert.match(formatted,/"hasPin":true/);
 const logger=fs.readFileSync(path.join(__dirname,'../utils/logger.js'),'utf8');
 assert.match(logger,/'pin_hash', 'pin_salt'/);
});
