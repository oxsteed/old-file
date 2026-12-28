'use strict';
const fs=require('node:fs'),path=require('node:path');
const proof=require('../security/workAgreementSignatureCoverage');
const {verifyCoverage,inspect,keys}=proof.testOnly;
const {encryptSignature}=require('../security/phase2IdentityFields');
const keyring=require('../utils/encryptionKeyring');
const kek='71'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'workfixture'}))};
const uid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const aid=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const vid=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const coid=n=>'50000000-0000-4000-8000-'+String(n).padStart(12,'0');
const value='A'.repeat(120),other='B'.repeat(120),ts='2026-12-20T12:00:00.123456+00:00';
const sig={id:sid(1),agreement_id:aid(1),version_id:vid(1),version_agreement_id:aid(1),helper_id:uid(1),customer_id:uid(2),signer_id:uid(1),signer_role:'helper',signed_at:ts,signature_data:null};
const co={id:coid(1),agreement_id:aid(1),version_id:vid(1),version_agreement_id:aid(1),helper_id:uid(1),customer_id:uid(2),proposed_by:uid(1),decided_by:null,decided_at:null,status:'proposed',created_at:ts,proposer_signature_data:null,proposer_signature_data_encrypted:null,decider_signature_data:null,decider_signature_data_encrypted:null};
const load=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
const modulePath=process.env.WORK_AGREEMENT_PROOF_PGLITE_MODULE;
test('source gates hard off; no connection or active migration',async()=>{
 expect([proof.OWNER_PROOF_ACTIVE,proof.READ_MIGRATION_ACTIVE,proof.MUTATION_ACTIVE]).toEqual([false,false,false]);
 const pool={connect:jest.fn()};await expect(proof.runOwnerWorkAgreementSignatureCoverage({pool})).rejects.toThrow('source-disabled');expect(pool.connect).not.toHaveBeenCalled();
});
test('exact original binding and role; legacy same-signer transplant cannot be proven as row-specific',()=>{
 const k=keys(env),cipher=encryptSignature('agreement',sig.signer_id,value,env);
 expect(inspect({...sig,signature_data_encrypted:cipher},'agreement',k)).toMatchObject({activeGeneration:1,legacyNull:1,manualReview:0});
 expect(inspect({...sig,id:sid(2),version_id:vid(2),signature_data_encrypted:cipher},'agreement',k)).toMatchObject({activeGeneration:1});
 expect(inspect({...sig,signer_id:uid(2),signer_role:'customer',signature_data_encrypted:cipher},'agreement',k)).toMatchObject({authenticationFailed:1,manualReview:1});
 expect(inspect({...sig,signer_role:'customer',signature_data_encrypted:cipher},'agreement',k)).toMatchObject({invalidMetadata:1,manualReview:1});
 expect(inspect({...sig,signature_data:other,signature_data_encrypted:cipher},'agreement',k)).toMatchObject({legacyMismatch:1,manualReview:1});
 expect(inspect({...sig,signature_data:value,signature_data_encrypted:null},'agreement',k)).toMatchObject({legacyPresent:1,missingCipher:1});
 expect(inspect({...sig,signature_data_encrypted:null},'agreement',k)).toMatchObject({missingBoth:1,manualReview:1});
 expect(inspect({...sig,signature_data_encrypted:cipher,signature_data_oversized:true},'agreement',k)).toMatchObject({oversized:1});
});
test('proposed decider absence is valid; decided counterparty needs exact existing evidence',()=>{
 const k=keys(env),cipher=encryptSignature('decider',aid(1),value,env);
 expect(inspect(co,'decider',k)).toMatchObject({optionalAbsent:1,manualReview:0});
 expect(inspect({...co,decider_signature_data_encrypted:cipher},'decider',k)).toMatchObject({unexpectedEvidence:1,manualReview:1});
 expect(inspect({...co,status:'rejected',decided_by:uid(2),decided_at:ts,decider_signature_data_encrypted:cipher},'decider',k)).toMatchObject({activeGeneration:1,required:1});
 expect(inspect({...co,status:'approved',decided_by:uid(1),decided_at:ts,decider_signature_data_encrypted:cipher},'decider',k)).toMatchObject({invalidMetadata:1,manualReview:1});
 expect(inspect({...co,status:'approved',decided_by:uid(2),decided_at:ts},'decider',k)).toMatchObject({missingBoth:1,manualReview:1});
 expect(inspect({...co,proposer_signature_data_encrypted:cipher},'proposer',k)).toMatchObject({authenticationFailed:1,manualReview:1});
});
(modulePath?test:test.skip)('actual canonical schema proof counts every role, optional decision, and quarantined legacy shape in one read-only snapshot',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 const db={query:async(sql,p)=>{const r=await pg.query(sql,p);return {...r,rowCount:r.affectedRows??r.rows.length};}};
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE jobs(id uuid PRIMARY KEY);CREATE TABLE delivery_vehicles(id bigint,plate text);CREATE TABLE w9_records(id bigint,signature_data text NOT NULL);CREATE TABLE verify_identities(id uuid,birth_year smallint);');
  await pg.exec(load('697_work_agreement_records_room.sql'));await pg.exec(load('698_change_order_signatures.sql'));await pg.exec(load('20261222201146_encryption_remainder_identity_fields.sql'));
  for(let n=1;n<=3;n++)await db.query('INSERT INTO users VALUES($1)',[uid(n)]);
  for(let n=1;n<=2;n++){
   await db.query('INSERT INTO jobs VALUES($1)',[aid(n)]);
   await db.query('INSERT INTO work_agreements(id,job_id,helper_id,customer_id) VALUES($1,$1,$2,$3)',[aid(n),uid(1),uid(2)]);
   await db.query("INSERT INTO work_agreement_versions(id,agreement_id,version_number,content) VALUES($1,$2,1,'{}')",[vid(n),aid(n)]);
  }
  await db.query("INSERT INTO work_agreement_versions(id,agreement_id,version_number,content) VALUES($1,$2,2,'{}')",[vid(3),aid(1)]);
  const valid=encryptSignature('agreement',uid(1),value,env);
  const newEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...keyring.generateExplicitKeyring({newKekHex:kek,version:'worknext'}),...JSON.parse(env.OXSTEED_DEK_KEYRING).map(x=>({...x,status:'retired'}))])};
  const now=encryptSignature('agreement',uid(2),value,newEnv);
  for(const x of [
   [sid(1),aid(1),vid(1),uid(1),'helper',null,valid],
   [sid(2),aid(1),vid(1),uid(2),'customer',null,now],
   [sid(3),aid(1),vid(3),uid(1),'helper',other,valid],
   [sid(4),aid(2),vid(2),uid(3),'helper',null,valid],
   [sid(5),aid(1),vid(2),uid(2),'customer',null,now]
  ])await db.query('INSERT INTO work_agreement_signatures(id,agreement_id,version_id,signer_id,signer_role,signature_data,signature_data_encrypted,signed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...x,ts]);
  const prop=encryptSignature('proposer',aid(1),value,newEnv),dec=encryptSignature('decider',aid(1),other,newEnv);
  for(const x of [
   [coid(1),'proposed',null,null,prop,null],
   [coid(2),'approved',uid(2),ts,prop,dec],
   [coid(3),'rejected',uid(2),ts,prop,null],
   [coid(4),'proposed',null,null,prop,dec]
  ])await db.query("INSERT INTO work_agreement_change_orders(id,agreement_id,version_id,description,status,proposed_by,decided_by,decided_at,proposer_signature_data_encrypted,decider_signature_data_encrypted) VALUES($1,$2,$3,'synthetic change fixture',$4,$5,$6,$7,$8,$9)",[x[0],aid(1),vid(1),x[1],uid(1),x[2],x[3],x[4],x[5]]);
  const before=(await db.query('SELECT id,signature_data,signature_data_encrypted,signed_at::text FROM work_agreement_signatures ORDER BY id')).rows;
  const r=await verifyCoverage(db,{env:newEnv,limits:{batchSize:2,maxRowsPerTable:20}});
  expect(r).toMatchObject({complete:true,signaturesChecked:5,changeOrdersChecked:4,currentCiphertextCoverage:false,rowBindingProven:false,activationApproved:false,sameBindingTransplantDetectable:false});
  expect(r.agreement).toMatchObject({retiredGeneration:1,activeGeneration:1,legacyMismatch:1,invalidMetadata:2});
  expect(r.proposer).toMatchObject({activeGeneration:4});
  expect(r.decider).toMatchObject({optionalAbsent:1,activeGeneration:1,missingBoth:1,unexpectedEvidence:1});
  expect(JSON.stringify(r)).not.toContain(value);expect(JSON.stringify(r)).not.toContain(uid(1));
  expect((await db.query('SELECT id,signature_data,signature_data_encrypted,signed_at::text FROM work_agreement_signatures ORDER BY id')).rows).toEqual(before);
  const partial=await verifyCoverage(db,{env:newEnv,limits:{batchSize:1,maxRowsPerTable:1}});expect(partial.complete).toBe(false);
  let attempted=false;
  const wrapped={query:async(sql,params)=>{
   if(sql.includes('FROM public.work_agreement_signatures')&&!attempted){attempted=true;await expect(db.query('UPDATE work_agreement_signatures SET signed_at=now() WHERE id=$1',[sid(1)])).rejects.toThrow();}
   return db.query(sql,params);
  }};
  // Mutation inside READ ONLY aborts the transaction: proof must fail, not claim success.
  await expect(verifyCoverage(wrapped,{env:newEnv})).rejects.toThrow('proof unavailable');expect(attempted).toBe(true);
 }finally{await pg.close();}
},30000);
