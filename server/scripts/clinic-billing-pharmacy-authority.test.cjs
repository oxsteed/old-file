'use strict';
// Source-only synthetic services; shared clinic membership implementation is
// independently integrated/tested. No database, actual PHI or payment provider.
const {test}=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const cid=crypto.randomUUID(),actor=crypto.randomUUID(),pid=crypto.randomUUID(),id=crypto.randomUUID();
class ClinicError extends Error{constructor(status,msg){super(msg);this.status=status;}}
let mode,queries,checks,audits,released,handler;
const client={async query(sql,params){
 queries.push(sql);if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[]};
 if(mode==='revoked')throw Error('unfenced child query');
 return handler(sql,params);
},release(){released++;}};
const db={connect:async()=>client,query:async()=>{throw Error('unexpected untransactional query');}};
function inject(mod,value){const key=require.resolve(mod);require.cache[key]={id:key,filename:key,loaded:true,exports:value};}
inject('../db',db);
inject('../services/clinicService',{
 ClinicError,CLINICAL_WRITE_ROLES:['owner','clinician'],
 _shared:{
  assertUuid(value){if(!value)throw new ClinicError(400,'Invalid UUID');return value;},assertDateString(){},clinicLocalDate:async()=> '2026-12-29',encJson:()=>null,decJson:()=>({}),
  async writeAccess(tx,c,p,u,r,action){assert.equal(tx,client);assert.equal(c,cid);assert.equal(p,pid);assert.equal(u,actor);audits.push({action});},
  async requireMembership(c,u,r,tx,options){
   assert.equal(c,cid);assert.equal(u,actor);checks.push({transaction:tx===client,options});
   if(tx){assert.equal(queries.at(-1),'BEGIN');if(mode==='revoked')throw new ClinicError(403,'Clinic authority revoked');}
   return {role:'owner'};
  }
 }
});
const billing=require('../services/clinicBillingService'),pharmacy=require('../services/clinicPharmacyService');
function reset(m,h=()=>({rows:[]})){mode=m;queries=[];checks=[];audits=[];released=0;handler=h;}
function noMutationProof(){assert.deepEqual(queries,['BEGIN','ROLLBACK']);assert.equal(checks.length,2);assert.equal(checks[0].transaction,false);assert.equal(checks[1].transaction,true);assert.equal(released,1);}
const billingWrites=[
 ['setCreditRate',()=>billing.setCreditRate(cid,actor,{creditUsdHtgRate:120}),true],
 ['createInvoice',()=>billing.createInvoice(cid,actor,{patientId:pid}),true],
 ['addLine',()=>billing.addLine(cid,actor,id,{lineType:'consultation',description:'Synthetic',unitAmount:1})],
 ['removeLine',()=>billing.removeLine(cid,actor,id,pid)],
 ['setDiscount',()=>billing.setDiscount(cid,actor,id,{percent:5,reason:'Synthetic'})],
 ['issueInvoice',()=>billing.issueInvoice(cid,actor,id)],
 ['recordPayment',()=>billing.recordPayment(cid,actor,id,{operationId:crypto.randomUUID(),tender:'cash_htg',amount:1})],
 ['voidPayment',()=>billing.voidPayment(cid,actor,id,{reason:'Synthetic'})],
 ['voidInvoice',()=>billing.voidInvoice(cid,actor,id,{reason:'Synthetic'})]
];
const pharmacyWrites=[
 ['createMedication',()=>pharmacy.createMedication(cid,actor,{name:'Synthetic medication'})],
 ['receiveStock',()=>pharmacy.receiveStock(cid,actor,id,{quantity:1})],
 ['adjustStock',()=>pharmacy.adjustStock(cid,actor,id,{quantityDelta:1,reason:'Synthetic'})],
 ['prescribe',()=>pharmacy.prescribe(cid,actor,id,{medicationId:pid,quantity:1})],
 ['cancelPrescription',()=>pharmacy.cancelPrescription(cid,actor,id)],
 ['dispense',()=>pharmacy.dispense(cid,actor,{operationId:crypto.randomUUID(),prescriptionId:id,quantity:1})],
 ['voidDispense',()=>pharmacy.voidDispense(cid,actor,id,{reason:'Synthetic'})],
 ['setMedicationPrice',()=>pharmacy.setMedicationPrice(cid,actor,id,{salePrice:1})]
];
test('every billing/pharmacy write reauthorizes inside BEGIN before patient/child and rolls back revoked access',async()=>{
 for(const [name,fn,clinicWrite] of [...billingWrites,...pharmacyWrites]){
  reset('revoked');
  await assert.rejects(fn(),{status:403},name);noMutationProof();
  assert.equal(checks[1].options?.clinicWrite===true,clinicWrite===true,name);
 }
});
test('catalog/config and monetary disclosure reads fail closed if authority revoked after preflight',async()=>{
 for(const fn of [
  ()=>billing.getBillingSettings(cid,actor),()=>billing.getInvoice(cid,actor,id),()=>billing.listInvoices(cid,actor),
  ()=>billing.reconciliation(cid,actor),
  ()=>pharmacy.listMedications(cid,actor),()=>pharmacy.listLots(cid,actor,id),()=>pharmacy.listExpiring(cid,actor),
  ()=>pharmacy.listVisitPrescriptions(cid,actor,id),()=>pharmacy.listPendingPrescriptions(cid,actor)
 ]){
  reset('revoked');await assert.rejects(fn(),{status:403});noMutationProof();
 }
});
const invoice={id,clinic_id:cid,patient_id:pid,patient_code:'Synthetic',currency:'HTG',status:'issued',subtotal:'10',discount_percent:'0',discount_amount:'0',total:'10',amount_paid:'0',has_unverified_credit:false,has_cross_scope:false};
const rx={id,clinic_id:cid,patient_id:pid,quantity_prescribed:2,quantity_dispensed:0,status:'pending'};
function discloseQuery(kind,failAudit=false,change=false){
 let selected=0;
 return (sql,params)=>{
  if(sql.includes('INSERT INTO clinic_access_log')){
   audits.push({action:params.at(-1),params});if(failAudit)throw Error('Synthetic audit failure');
   return {rows:[]};
  }
  if(sql.includes('SELECT id FROM clinic_patients')&&sql.includes('FOR SHARE')){
   assert.deepEqual(params,[cid,[pid]]);return {rows:[{id:pid}]};
  }
  if(sql.includes('FROM clinic_invoice_lines')&&!sql.includes('SELECT i.*'))return {rows:[]};
  if(sql.includes('FROM clinic_payments')&&!sql.includes('SELECT i.*'))return {rows:[]};
  if(sql.includes('SELECT i.*')||sql.includes('SELECT rx.*')){
   selected++;
   return {rows:[{...(kind==='invoice'?invoice:rx),...(change&&selected===2?{patient_id:id}:{})}]};
  }
  throw Error('unexpected synthetic query');
 };
}
test('invoice detail/list and prescription read audit commit before disclosure; failure or scope change returns no data',async()=>{
 for(const [kind,fn] of [
  ['invoice',()=>billing.getInvoice(cid,actor,id)],['invoice',()=>billing.listInvoices(cid,actor)],
  ['rx',()=>pharmacy.listVisitPrescriptions(cid,actor,id)],['rx',()=>pharmacy.listPendingPrescriptions(cid,actor)]
 ]){
  reset('read',discloseQuery(kind));
  const result=await fn();assert.ok(result);assert.equal(audits.length,1);
  assert.ok(queries.findIndex(q=>q.includes('FOR SHARE'))<queries.findIndex(q=>q.includes('INSERT INTO clinic_access_log')));
  assert.equal(queries.at(-1),'COMMIT');assert.equal(released,1);
  reset('read',discloseQuery(kind,true));
  await assert.rejects(fn(),/Synthetic audit failure/);assert.equal(queries.at(-1),'ROLLBACK');
  assert.equal(queries.includes('COMMIT'),false);assert.equal(released,1);
  reset('read',discloseQuery(kind,false,true));
  await assert.rejects(fn(),{status:409});assert.equal(audits.length,0);assert.equal(queries.at(-1),'ROLLBACK');
 }
});
test('Credit remains unavailable before transaction despite authority',async()=>{
 reset('read');await assert.rejects(billing.recordPayment(cid,actor,id,{operationId:crypto.randomUUID(),tender:'oxsteed_credit',amount:1,reference:'manual'}),{status:409});
 assert.deepEqual(queries,[]);
});
test('same payment and dispense operation evidence replays without money or inventory writes; mismatches roll back',async()=>{
 const op=crypto.randomUUID(),record=crypto.randomUUID(),med=crypto.randomUUID(),lot=crypto.randomUUID();
 const pay={id:record,clinic_id:cid,invoice_id:id,operation_id:op,received_by_user_id:actor,
  tender:'cash_htg',tender_amount:'1.00',reference:null,status:'voided'};
 const disp={id:record,clinic_id:cid,prescription_id:id,patient_id:pid,operation_id:op,dispensed_by_user_id:actor,quantity:1,status:'voided'};
 const paymentQuery=(sql)=>{
  if(sql.includes('SELECT patient_id FROM clinic_invoices'))return {rows:[{patient_id:pid}]};
  if(sql.includes('SELECT id FROM clinic_patients'))return {rows:[{id:pid}]};
  if(sql.includes('SELECT i.*'))return {rows:[{...invoice,status:'paid'}]};
  if(sql.includes('FROM clinic_payments WHERE clinic_id=$1 AND operation_id=$2'))return {rows:[pay]};
  if(sql.includes('INSERT INTO clinic_access_log')){audits.push({action:'payment_replay_read'});return {rows:[]};}
  throw Error('unexpected payment replay write: '+sql);
 };
 const dispenseQuery=(sql)=>{
  if(sql.includes('SELECT patient_id FROM clinic_prescriptions'))return {rows:[{patient_id:pid}]};
  if(sql.includes('SELECT id FROM clinic_patients'))return {rows:[{id:pid}]};
  if(sql.includes('SELECT * FROM clinic_prescriptions'))return {rows:[{...rx,medication_id:med,status:'dispensed'}]};
  if(sql.includes('FROM clinic_dispenses WHERE clinic_id=$1 AND operation_id=$2'))return {rows:[disp]};
  if(sql.includes('FROM clinic_dispense_allocations'))return {rows:[{lot_id:lot,quantity:1}]};
  if(sql.includes('SELECT rx.*'))return {rows:[{...rx,medication_id:med,status:'dispensed'}]};
  throw Error('unexpected dispense replay write: '+sql);
 };
 const payInput={operationId:op,tender:'cash_htg',amount:1};
 const dispenseInput={operationId:op,prescriptionId:id,quantity:1};
 for(const [kind,fn,query,input,changed] of [
  ['payment',x=>billing.recordPayment(cid,actor,id,x),paymentQuery,payInput,{...payInput,amount:2}],
  ['dispense',x=>pharmacy.dispense(cid,actor,x),dispenseQuery,dispenseInput,{...dispenseInput,quantity:2}]
 ]){
   reset('read',query);
   const replay=await fn(input);
   assert.equal(replay.replayed,true);assert.equal(replay[kind].id,record);assert.equal(replay[kind].status,'voided');assert.equal(audits.length,1);
   assert.equal(queries.at(-1),'COMMIT');
   reset('read',query);
   await assert.rejects(fn(changed),{status:409});assert.equal(queries.at(-1),'ROLLBACK');assert.equal(audits.length,0);
   reset('read',query);
   const missing={...input};delete missing.operationId;
   await assert.rejects(fn(missing),{status:400});assert.deepEqual(queries,[]);
 }
});
test('operation lookup is caller-scoped and absent evidence stays unknown without mutation',async()=>{
 const op=crypto.randomUUID();
 for(const [kind,fn,table] of [
  ['payment',()=>billing.lookupPaymentOperation(cid,actor,{operationId:op}),'clinic_payments'],
  ['dispense',()=>pharmacy.lookupDispenseOperation(cid,actor,{operationId:op}),'clinic_dispenses']
 ]){
   reset('revoked');await assert.rejects(fn(),{status:403});noMutationProof();
   reset('read',(sql,params)=>{
      assert.ok(sql.includes(table));assert.ok(sql.includes(kind==='payment'?'received_by_user_id=$3':'dispensed_by_user_id=$3'));
      assert.deepEqual(params,[cid,op,actor]);return {rows:[]};
   });
   assert.deepEqual(await fn(),{recorded:false});
   assert.equal(queries.at(-1),'COMMIT');assert.equal(audits.length,0);
 }
});
test('unexpected controller error text suppressed from logs and client response',async()=>{
 const logs=[];inject('../utils/logger',{error:(...a)=>logs.push(a)});
 billing.getInvoice=async()=>{throw Error('synthetic confidential input');};
 pharmacy.dispense=async()=>{throw Error('synthetic confidential input');};
 const b=require('../controllers/clinicBillingController'),p=require('../controllers/clinicPharmacyController');
 for(const [fn,req,title] of [
  [b.getInvoice,{user:{id:actor},params:{clinicId:cid,invoiceId:id}},'Clinic billing request failed'],
  [p.dispense,{user:{id:actor},params:{clinicId:cid},body:{}},'Clinic pharmacy request failed']
 ]){
  let status,body;const res={status(n){status=n;return this;},json(v){body=v;return this;}};
  await fn(req,res);assert.equal(status,500);assert.deepEqual(body,{error:title});assert.deepEqual(logs.at(-1),[title]);
 }
});
