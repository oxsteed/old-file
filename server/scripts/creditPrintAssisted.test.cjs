'use strict';
// Isolated SQL with actual edition lifecycle and synthetic ledger/identity,
// no provider, network, real portrait, credentials, wallet or real funds.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createRequire}=require('node:module'),root=path.resolve(__dirname,'..');
const load=(name,stubs={})=>{
 const file=path.join(root,name),local=createRequire(file),mod={exports:{}};
 new Function('require','module','exports',fs.readFileSync(file,'utf8'))(name=>Object.hasOwn(stubs,name)?stubs[name]:local(name),mod,mod.exports);
 return mod.exports;
};
class AppError extends Error{constructor(message,status,code){super(message);this.statusCode=status;this.code=code;}}
const uid=n=>'99999999-9999-4999-8999-'+String(n).padStart(12,'0');
const [holder,operator,other,secondOperator,card,station,identity,otherIdentity,oldEdition,newEdition,otherCard,otherEdition,otherStation]=Array.from({length:13},(_,i)=>uid(i+1));
const mig=name=>fs.readFileSync(path.join(root,'migrations',name),'utf8');
test('station invitation review and one-use consent, restricted operator, exact canonical lost reissue/activation',async()=>{
 const p=process.env.CREDIT_PRINT_PGLITE_MODULE;assert.ok(p&&path.isAbsolute(p));
 const {PGlite}=require(p),db=new PGlite();
 const rules=load('services/creditPrint/rules.js',{
  '../../middleware/errorHandler':{AppError},'../verifyCrypto':{signCredential:x=>JSON.stringify(x)}
 });
 const capability={hasCreditWalletCapability:role=>['customer','helper','helper_pro','broker'].includes(role)};
 const registry={resolveAccess:async()=>({allowed:true})};
 const editions=load('services/creditPrint/editions.js',{
  './rules':rules,'../creditWalletCapability':capability,'../access/featureRegistry':registry,
  '../oxsteedCreditService':{assertCreditRailEnabled:async()=>{}},
  '../oxsteedCreditCardService':{hashCardPinScrypt:async()=> 'synthetic-hash'},
  '../../utils/encryption':{encrypt:value=>value,decrypt:value=>value}
 });
 const assisted=load('services/creditPrint/assisted.js',{
  './rules':rules,'./editions':editions,'../creditWalletCapability':capability,'../access/featureRegistry':registry
 });
 const tx=(fn,...args)=>db.transaction(client=>fn(client,...args));
 const errors=(fn,code)=>assert.rejects(fn,{code:'credit_print_'+code});
 const before=process.env.OXSTEED_PRINT_CREDIT_ENABLED;
 const priorKey=process.env.OXSTEED_KEK,priorRing=process.env.OXSTEED_DEK_KEYRING;
 const ring=require('../utils/encryptionKeyring');
 process.env.OXSTEED_KEK=crypto.randomBytes(32).toString('hex');
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'assistfixture'}));
 const start=(purpose='lost_card')=>tx(assisted.start,operator,{stationId:station,purpose});
 const accept=(inv,actor=holder,extra={})=>tx(assisted.claim,actor,{code:inv.code,reviewId:inv.session.id,consent:true,...extra});
 const issue=async(actor,id,cardId,place,agent)=>{const jpeg=await require('sharp')({create:{width:180,height:200,channels:3,background:'#345678'}}).jpeg().toBuffer();
  await tx(editions.request,actor,{id,cardId,stationId:place,photo:'data:image/jpeg;base64,'+jpeg.toString('base64'),consent:true,stationPrint:true});
  await tx(editions.manage,agent,{id,action:'approve',inPerson:true});
  const paper=await tx(editions.manage,agent,{id,action:'print'});
  return tx(editions.manage,actor,{id,action:'activate',received:true,handover:paper.handover,pin:'194682'});
 };
 try{
  await db.exec(`
    CREATE TABLE users(id uuid PRIMARY KEY,role text DEFAULT 'customer',is_active boolean DEFAULT true,
      is_banned boolean,is_suspended boolean,suspended_until timestamptz,is_restricted boolean,deleted_at timestamptz);
    CREATE TABLE user_restrictions(user_id uuid,is_active boolean,expires_at timestamptz,restriction_type text);
    CREATE TABLE credit_stations(id uuid PRIMARY KEY,name text,owner_user_id uuid,status text,training_completed_at timestamptz,identity_verified_at timestamptz);
    CREATE TABLE credit_participants(id uuid PRIMARY KEY);
    CREATE TABLE verify_identities(id uuid PRIMARY KEY,user_id uuid,display_name text,entity_type text,status text,tier int);
    CREATE TABLE oxsteed_credit_accounts(id bigint PRIMARY KEY,customer_id uuid,account_type text,currency_code text,status text);
    CREATE TABLE oxsteed_credit_cards(id uuid PRIMARY KEY,customer_id uuid,account_id bigint,status text,
      credential_hash text,credential_last4 text,expires_at timestamptz,pin_locked_until timestamptz,last_used_at timestamptz);
    INSERT INTO users(id) VALUES ('${holder}'),('${operator}'),('${other}'),('${secondOperator}');
    INSERT INTO credit_stations VALUES ('${station}','Station','${operator}','active',now(),now()),('${otherStation}','Other Station','${secondOperator}','active',now(),now());
    INSERT INTO verify_identities VALUES ('${identity}','${holder}','Synthetic','person','active',1),('${otherIdentity}','${other}','Other','person','active',1);
    INSERT INTO oxsteed_credit_accounts VALUES (12,'${holder}','customer_wallet','HTG','active'),(13,'${other}','customer_wallet','HTG','active');
    INSERT INTO oxsteed_credit_cards VALUES ('${card}','${holder}',12,'active','test','0123',NULL,NULL,NULL),
      ('${otherCard}','${other}',13,'active','test','4567',NULL,NULL,NULL);
  `);
  for(const file of ['20261231184527_credit_print_edition.sql','20261231185641_credit_print_reservations.sql','20261231191000_credit_print_assisted.sql'])await db.exec(mig(file));
  process.env.OXSTEED_PRINT_CREDIT_ENABLED='false';
  assert.equal((await tx(assisted.list,operator)).enabled,false);
  await errors(start,'disabled');
  process.env.OXSTEED_PRINT_CREDIT_ENABLED='true';
  await db.query('UPDATE users SET is_restricted=true WHERE id=$1',[operator]);
  await errors(start,'assisted_station');
  await db.query('UPDATE users SET is_restricted=false WHERE id=$1',[operator]);
  await issue(holder,oldEdition,card,station,operator);
  await issue(other,otherEdition,otherCard,otherStation,secondOperator);
  await errors(()=>tx(assisted.start,other,{stationId:station,purpose:'lost_card'}),'assisted_station');
  const inv=await start();assert.match(inv.code,/^[A-F0-9-]{35}$/);
  const stored=(await db.query('SELECT invitation_hash FROM credit_print_assisted_sessions WHERE id=$1',[inv.session.id])).rows[0];
  assert.equal(Buffer.from(stored.invitation_hash).toString('hex'),crypto.createHash('sha256').update(inv.code.replace(/-/g,'')).digest('hex'));
  assert.equal(JSON.stringify(await tx(assisted.list,operator)).includes(inv.code),false);
  await errors(()=>accept(inv,operator),'assisted_unavailable');
  await errors(()=>accept(inv,holder,{consent:false}),'assisted_consent');
  await errors(()=>accept(inv,holder,{reviewId:uid(99)}),'assisted_review');
  await db.query('UPDATE verify_identities SET tier=0 WHERE id=$1',[identity]);
  await errors(()=>accept(inv),'assisted_identity');
  await db.query('UPDATE verify_identities SET tier=1 WHERE id=$1',[identity]);
  const review=await tx(assisted.review,holder,{code:inv.code});assert.equal(review.review.station,'Station');
  assert.equal((await accept(inv)).session.state,'claimed');
  await errors(()=>accept(inv),'assisted_unavailable');
  const retire=(actor,editionId,confirmLost=true)=>tx(assisted.retireLost,actor,{id:inv.session.id,editionId,confirmLost});
  await errors(()=>retire(operator,oldEdition),'holder');
  await errors(()=>retire(other,oldEdition),'assisted_unavailable');
  await errors(()=>retire(holder,otherEdition),'holder');
  await errors(()=>retire(holder,oldEdition,false),'assisted_consent');
  const out=await retire(holder,oldEdition);assert.equal(out.session.state,'retired');
  const retired=(await db.query('SELECT state,profile_cipher,pin_hash FROM credit_print_editions WHERE id=$1',[oldEdition])).rows[0];
  assert.deepEqual(retired,{state:'retired',profile_cipher:null,pin_hash:null});
  assert.equal((await retire(holder,oldEdition)).session.retiredEditionId,oldEdition);
  await errors(()=>retire(holder,otherEdition),'assisted_changed');
  const operatorView=(await tx(assisted.list,operator)).sessions[0];
  assert.equal(operatorView.retiredEditionId,undefined);assert.equal(operatorView.completedEditionId,undefined);
  assert.equal((await tx(assisted.list,operator)).editions.length,0);
  await errors(()=>tx(assisted.complete,holder,{id:inv.session.id,editionId:oldEdition}),'assisted_activation_required');
  await issue(holder,newEdition,card,station,operator);
  const done=await tx(assisted.complete,holder,{id:inv.session.id,editionId:newEdition});assert.equal(done.session.state,'completed');
  assert.equal((await tx(assisted.complete,holder,{id:inv.session.id,editionId:newEdition})).session.completedEditionId,newEdition);
  await errors(()=>tx(assisted.complete,operator,{id:inv.session.id,editionId:newEdition}),'holder');
  const expired=await start('enrollment');await db.query("UPDATE credit_print_assisted_sessions SET invitation_expires_at=now()-interval '1 sec' WHERE id=$1",[expired.session.id]);
  await errors(()=>accept(expired),'assisted_unavailable');
  const enrol=await start('enrollment');await accept(enrol,other);
  await errors(()=>tx(assisted.complete,other,{id:enrol.session.id,editionId:otherEdition}),'assisted_activation_required');
  await tx(assisted.revoke,other,{id:enrol.session.id});
  assert.equal((await tx(assisted.list,other)).sessions[0].state,'revoked');
  await errors(()=>tx(assisted.complete,other,{id:enrol.session.id,editionId:otherEdition}),'assisted_unavailable');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM credit_print_sales')).rows[0].n,0);
 }finally{
  if(before===undefined)delete process.env.OXSTEED_PRINT_CREDIT_ENABLED;else process.env.OXSTEED_PRINT_CREDIT_ENABLED=before;
  for(const [key,value] of [['OXSTEED_KEK',priorKey],['OXSTEED_DEK_KEYRING',priorRing]])if(value===undefined)delete process.env[key];else process.env[key]=value;
  await db.close();
 }
});
