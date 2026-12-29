'use strict';
// Owner-run disposable native PostgreSQL only; never uses DATABASE_URL or
// external database. No actual patient, provider or payment operation.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {Pool}=require('pg');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'clinic-billing-synthetic-'));
const pgdir=path.join(dir,'pg'),sock=path.join(dir,'sock'),port=54329;
let pool,billing,pharmacy,started=false;
const run=(name,args)=>execFileSync(name,args,{stdio:'pipe'});
before(async()=>{
 fs.mkdirSync(sock,{mode:0o700});
 run('initdb',['-D',pgdir,'-A','trust','--no-locale','-U','synthetic_owner']);
 try{run('pg_ctl',['-D',pgdir,'-l',path.join(dir,'pg.log'),'-o',`-h '' -k ${sock} -p ${port} -c fsync=off -c max_connections=20 -c shared_buffers=16MB -c jit=off`,'-w','start']);started=true;}catch(e){throw new Error(fs.readFileSync(path.join(dir,'pg.log'),'utf8'));}
 pool=new Pool({host:sock,port,user:'synthetic_owner',database:'postgres',max:10,connectionTimeoutMillis:3000,statement_timeout:5000});
 await pool.query('CREATE TABLE users(id UUID PRIMARY KEY DEFAULT gen_random_uuid())');
 const migrationDir=path.resolve(__dirname,'../migrations');
 for(const file of fs.readdirSync(migrationDir).filter(n=>/^20261229\d+_clinic.*\.sql$/.test(n)&&n<'20261229124500').sort())await pool.query(fs.readFileSync(path.join(migrationDir,file),'utf8'));
 // Inject exact isolated Pool before loading actual source. No app db adapter
 // or process-environment database URL is evaluated.
 const dbPath=require.resolve('../db');
 require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:pool};
 process.env.ENCRYPTION_KEY=crypto.randomBytes(32).toString('hex');
 process.env.OXSTEED_KEK='';process.env.OXSTEED_DEK_KEYRING='';process.env.OXSTEED_BLIND_INDEX_KEY='';process.env.OXSTEED_TIN_HMAC_KEY='';
 billing=require('../services/clinicBillingService');pharmacy=require('../services/clinicPharmacyService');
});
after(async()=>{if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',pgdir,'-m','immediate','-w','stop']);}catch{}fs.rmSync(dir,{recursive:true,force:true});});
const q=async(sql,params)=> (await pool.query(sql,params)).rows;
async function fixture(){
 const owner=(await q('INSERT INTO users DEFAULT VALUES RETURNING id'))[0].id;
 const cid=(await q("INSERT INTO clinics(owner_user_id,name) VALUES($1,'Synthetic clinic') RETURNING id",[owner]))[0].id;
 await q("INSERT INTO clinic_staff(clinic_id,user_id,role) VALUES($1,$2,'owner')",[cid,owner]);
 const pid=(await q("INSERT INTO clinic_patients(clinic_id,patient_code,identity_encrypted) VALUES($1,'P1','synthetic-not-read') RETURNING id",[cid]))[0].id;
 const visit=(await q("INSERT INTO clinic_visits(clinic_id,patient_id,visit_date) VALUES($1,$2,CURRENT_DATE) RETURNING id",[cid,pid]))[0].id;
 const med=await pharmacy.createMedication(cid,owner,{name:'Synthetic tablet'});
 await pharmacy.setMedicationPrice(cid,owner,med.id,{salePrice:5,saleCurrency:'HTG'});
 const lot=await pharmacy.receiveStock(cid,owner,med.id,{quantity:20});
 const rx=await pharmacy.prescribe(cid,owner,visit,{medicationId:med.id,quantity:10});
 return {owner,cid,pid,visit,med,lot,rx};
}
async function issued(x,amount=20,currency='HTG'){
 const i=await billing.createInvoice(x.cid,x.owner,{patientId:x.pid,currency});
 await billing.addLine(x.cid,x.owner,i.id,{lineType:'consultation',description:'Synthetic',unitAmount:amount});
 return billing.issueInvoice(x.cid,x.owner,i.id);
}
const err=status=>({status});
test('reference-only Credit refuses, same reference across tenants cannot settle, cash concurrency never exceeds balance',async()=>{
 const a=await fixture(),b=await fixture(),ia=await issued(a),ib=await issued(b);
 for(const [x,i] of [[a,ia],[b,ib]])await assert.rejects(billing.recordPayment(x.cid,x.owner,i.id,{tender:'oxsteed_credit',amount:20,reference:'same-synthetic'}),err(409));
 assert.equal((await q('SELECT count(*)::int n FROM clinic_payments WHERE invoice_id IN ($1,$2)',[ia.id,ib.id]))[0].n,0);
 const outcomes=await Promise.allSettled([1,2].map(()=>billing.recordPayment(a.cid,a.owner,ia.id,{tender:'cash_htg',amount:15})));
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await billing.getInvoice(a.cid,a.owner,ia.id)).amountPaid,15);
 assert.equal((await billing.getBillingSettings(a.cid,a.owner)).creditSettlementAvailable,false);
});
test('historical manual Credit never shows settled invoice or totals; explicit void correction restores cash-only status',async()=>{
 const a=await fixture(),i=await issued(a);
 const p=(await q("INSERT INTO clinic_payments(clinic_id,invoice_id,tender,tender_amount,tender_currency,rate_used,invoice_amount,reference) VALUES($1,$2,'oxsteed_credit',1,'USD',20,20,'manual') RETURNING id",[a.cid,i.id]))[0];
 await q("UPDATE clinic_invoices SET amount_paid=20,status='paid' WHERE id=$1",[i.id]);
 const before=await billing.getInvoice(a.cid,a.owner,i.id);
 assert.equal(before.status,'requires_reconciliation');assert.equal(before.recordedStatus,'paid');assert.equal(before.amountPaid,null);assert.equal(before.balance,null);
 assert.equal(before.payments[0].settlementMethod,'manual_unverified');
 const list=await billing.listInvoices(a.cid,a.owner);assert.equal(list[0].status,'requires_reconciliation');
 const rec=await billing.reconciliation(a.cid,a.owner);
 assert.equal(rec.tenders[0].invoiceTotal,null);assert.equal(rec.tenders[0].recordedInvoiceTotal,20);assert.equal(rec.tenders[0].invoiceCurrency,'HTG');
 assert.equal(rec.invoices[0].paid,null);assert.equal(rec.outstanding.length,0);
 await assert.rejects(billing.recordPayment(a.cid,a.owner,i.id,{tender:'cash_htg',amount:10}),err(409));
 const voided=await billing.voidPayment(a.cid,a.owner,p.id,{reason:'Synthetic record correction'});
 assert.equal(voided.invoice.status,'issued');assert.equal(voided.invoice.amountPaid,0);
});
test('billing and pharmacy void race: either billed completed stock or unbilled void, never billed+void',async()=>{
 for(let i=0;i<5;i++){
  const x=await fixture(),d=await pharmacy.dispense(x.cid,x.owner,{prescriptionId:x.rx.id,quantity:2});
  const results=await Promise.allSettled([
   billing.createInvoice(x.cid,x.owner,{patientId:x.pid,visitId:x.visit}),
   pharmacy.voidDispense(x.cid,x.owner,d.dispense.id,{reason:'Synthetic return'})
  ]);
  assert.equal(results[0].status,'fulfilled');
  const rows=await q("SELECT d.status,l.id AS line_id FROM clinic_dispenses d LEFT JOIN clinic_invoice_lines l ON l.dispense_id=d.id WHERE d.id=$1",[d.dispense.id]);
  assert.equal(rows[0].status==='voided'&&rows[0].line_id!==null,false);
  assert.equal((await q('SELECT quantity_on_hand FROM clinic_stock_lots WHERE id=$1',[x.lot.id]))[0].quantity_on_hand,rows[0].status==='voided'?20:18);
 }
});
test('cancelled prescription remains cancelled when stock returned; duplicate dispense and void bounded under lock',async()=>{
 const x=await fixture();
 const outcomes=await Promise.allSettled([1,2].map(()=>pharmacy.dispense(x.cid,x.owner,{prescriptionId:x.rx.id,quantity:6})));
 assert.equal(outcomes.filter(y=>y.status==='fulfilled').length,1);
 const d=outcomes.find(y=>y.status==='fulfilled').value.dispense;
 await pharmacy.cancelPrescription(x.cid,x.owner,x.rx.id);
 const voids=await Promise.allSettled([1,2].map(()=>pharmacy.voidDispense(x.cid,x.owner,d.id,{reason:'Synthetic return'})));
 assert.equal(voids.filter(y=>y.status==='fulfilled').length,1);
 const rx=(await q('SELECT status,quantity_dispensed FROM clinic_prescriptions WHERE id=$1',[x.rx.id]))[0];
 assert.equal(rx.status,'cancelled');assert.equal(rx.quantity_dispensed,0);
 assert.equal((await q('SELECT quantity_on_hand FROM clinic_stock_lots WHERE id=$1',[x.lot.id]))[0].quantity_on_hand,20);
 await assert.rejects(pharmacy.dispense(x.cid,x.owner,{prescriptionId:x.rx.id,quantity:1}),err(409));
});
test('patient tombstone locks before payment or dispense, then refuses after committed deletion',async()=>{
 const x=await fixture(),i=await issued(x),locker=await pool.connect();
 await locker.query('BEGIN');await locker.query('UPDATE clinic_patients SET deleted_at=NOW() WHERE id=$1',[x.pid]);
 let done=false;
 const pay=billing.recordPayment(x.cid,x.owner,i.id,{tender:'cash_htg',amount:5}).then(()=>null,e=>(done=true,e));
 const disp=pharmacy.dispense(x.cid,x.owner,{prescriptionId:x.rx.id,quantity:1}).then(()=>null,e=>e);
 await new Promise(r=>setTimeout(r,80));assert.equal(done,false);
 await locker.query('COMMIT');locker.release();
 assert.equal((await pay).status,404);assert.equal((await disp).status,404);
 assert.equal((await q('SELECT count(*)::int n FROM clinic_payments WHERE invoice_id=$1',[i.id]))[0].n,0);
});

test('exact amount/quantity precision, matching currency and reconciliation grouping',async()=>{
 const x=await fixture(),i=await billing.createInvoice(x.cid,x.owner,{patientId:x.pid});
 await assert.rejects(billing.addLine(x.cid,x.owner,i.id,{lineType:'consultation',description:'Synthetic',quantity:1.005,unitAmount:100}),err(400));
 await assert.rejects(billing.addLine(x.cid,x.owner,i.id,{lineType:'consultation',description:'Synthetic',quantity:1,unitAmount:null}),err(400));
 const line=await billing.addLine(x.cid,x.owner,i.id,{lineType:'consultation',description:'Synthetic',quantity:'1.01',unitAmount:'100.01'});
 assert.equal(line.line.lineTotal,101.01);
 await assert.rejects(billing.setDiscount(x.cid,x.owner,i.id,{percent:5.005,reason:'Synthetic'}),err(400));
 const issuedInvoice=await billing.issueInvoice(x.cid,x.owner,i.id);
 await assert.rejects(billing.recordPayment(x.cid,x.owner,issuedInvoice.id,{tender:'cash_usd',amount:5}),err(400));
 await assert.rejects(billing.recordPayment(x.cid,x.owner,issuedInvoice.id,{tender:'cash_htg',amount:'1.005'}),err(400));
 await billing.recordPayment(x.cid,x.owner,issuedInvoice.id,{tender:'cash_htg',amount:'1.01'});
 const rec=await billing.reconciliation(x.cid,x.owner);
 assert.equal(rec.tenders[0].invoiceCurrency,'HTG');assert.equal(rec.tenders[0].invoiceTotal,1.01);
});

test('corrupted cross-tenant invoice/dispense children fail closed without foreign identifiers',async()=>{
 const x=await fixture(),y=await fixture(),i=await issued(x);
 await q("INSERT INTO clinic_payments(clinic_id,invoice_id,tender,tender_amount,tender_currency,invoice_amount) VALUES($1,$2,'cash_htg',1,'HTG',1)",[y.cid,i.id]);
 await assert.rejects(billing.getInvoice(x.cid,x.owner,i.id),err(409));
 await assert.rejects(billing.recordPayment(x.cid,x.owner,i.id,{tender:'cash_htg',amount:2}),err(409));
 await assert.rejects(billing.reconciliation(x.cid,x.owner),err(409));
 const d=await pharmacy.dispense(x.cid,x.owner,{prescriptionId:x.rx.id,quantity:2});
 const j=await issued(y);
 await q("INSERT INTO clinic_invoice_lines(clinic_id,invoice_id,line_type,description,quantity,unit_amount,line_total,dispense_id) VALUES($1,$2,'medication','Synthetic',2,1,2,$3)",[y.cid,j.id,d.dispense.id]);
 let error;try{await pharmacy.voidDispense(x.cid,x.owner,d.dispense.id,{reason:'Synthetic'});}catch(e){error=e;}
 assert.equal(error.status,409);assert.equal(error.message.includes(j.invoiceNumber),false);
 assert.equal((await q('SELECT quantity_on_hand FROM clinic_stock_lots WHERE id=$1',[x.lot.id]))[0].quantity_on_hand,18);
 // Remove deliberately corrupt synthetic rows before separate migration proof.
 await q('DELETE FROM clinic_payments WHERE invoice_id=$1 AND clinic_id=$2',[i.id,y.cid]);
 await q('DELETE FROM clinic_invoice_lines WHERE dispense_id=$1',[d.dispense.id]);
});

test('validated deferred composite FK migration refuses wrong scope and permits exact atomic patient merge sequence',async()=>{
 const x=await fixture(),y=await fixture(),i=await issued(x),d=await pharmacy.dispense(x.cid,x.owner,{prescriptionId:x.rx.id,quantity:2});
 // Parent indexes from separately assigned reminder migration; exact name/
 // key shape. If already present, IF NOT EXISTS preserves the real version.
 await q('CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_patients_key ON clinic_patients(clinic_id,id)');
 await q('CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_visits_key ON clinic_visits(clinic_id,patient_id,id)');
 await q('CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_lab_orders_key ON clinic_lab_orders(clinic_id,id)');
 const migration=fs.readFileSync(path.resolve(__dirname,'../migrations/20261229124500_clinic_billing_pharmacy_scope.sql'),'utf8');
 // Validated FK rejects a pre-existing mismatched row without repairing it.
 const bad=(await q("INSERT INTO clinic_payments(clinic_id,invoice_id,tender,tender_amount,tender_currency,invoice_amount) VALUES($1,$2,'cash_htg',1,'HTG',1) RETURNING id",[y.cid,i.id]))[0].id;
 await assert.rejects(q(migration),{code:'23503'});
 assert.equal((await q('SELECT count(*)::int n FROM clinic_payments WHERE id=$1',[bad]))[0].n,1);
 await q('DELETE FROM clinic_payments WHERE id=$1',[bad]);await q(migration);
 const names=[...migration.matchAll(/ADD CONSTRAINT (clinic_\w+_scope_fk)/g)].map(m=>m[1]);
 assert.equal(names.length,16);
 const constraints=await q("SELECT convalidated,condeferrable,condeferred FROM pg_constraint WHERE conname=ANY($1)",[names]);
 assert.equal(constraints.length,names.length);assert.equal(constraints.every(r=>r.convalidated&&r.condeferrable&&r.condeferred),true);
 await assert.rejects(q("INSERT INTO clinic_payments(clinic_id,invoice_id,tender,tender_amount,tender_currency,invoice_amount) VALUES($1,$2,'cash_htg',1,'HTG',1)",[y.cid,i.id]),{code:'23503'});
 await assert.rejects(q("INSERT INTO clinic_dispenses(clinic_id,prescription_id,patient_id,quantity) VALUES($1,$2,$3,1)",[x.cid,y.rx.id,x.pid]),{code:'23503'});
 const merged=(await q("INSERT INTO clinic_patients(clinic_id,patient_code,identity_encrypted) VALUES($1,'P2','synthetic-not-read') RETURNING id",[x.cid]))[0].id;
 const c=await pool.connect();try{
  await c.query('BEGIN');
  // Temporary mismatches are intentional while related children move.
  await c.query('UPDATE clinic_visits SET patient_id=$1 WHERE id=$2',[merged,x.visit]);
  await c.query('UPDATE clinic_prescriptions SET patient_id=$1 WHERE id=$2',[merged,x.rx.id]);
  await c.query('UPDATE clinic_dispenses SET patient_id=$1 WHERE id=$2',[merged,d.dispense.id]);
  await c.query('UPDATE clinic_invoices SET patient_id=$1 WHERE id=$2',[merged,i.id]);
  await c.query('UPDATE clinic_patients SET deleted_at=NOW() WHERE id=$1',[x.pid]);
  await c.query('COMMIT');
 }finally{c.release();}
 assert.equal((await q('SELECT patient_id FROM clinic_dispenses WHERE id=$1',[d.dispense.id]))[0].patient_id,merged);
});
