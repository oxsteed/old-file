'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Pool}=require('pg');
const socket=fs.realpathSync(process.env.CLINIC_LAB_TEST_SOCKET || '/nonexistent');
assert.match(socket,/^\/(?:private\/)?tmp\/oxsteed-clinic-lab\.[A-Za-z0-9]{8}$/);
const id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const c=id(1),foreign=id(2),owner=id(3),lab=id(4),clinician=id(5),cashier=id(6),p=id(7),p2=id(8),alienPatient=id(9),v=id(10),v2=id(11),alienVisit=id(12),receptionist=id(13);
const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const pool=new Pool({host:socket,database:'clinic_lab_fixture',user:'synthetic',statement_timeout:5000,max:6});
const query=(sql,args)=>pool.query(sql,args);
const one=async(sql,args)=>(await query(sql,args)).rows[0];
const context=(table,column,rowId)=>({purpose:'identity',table,column,rowId});
const clinical=(row,col)=>JSON.parse(enc.decrypt(row[col],context('clinic_lab_orders',col,row.id)));
const amendment=(row,col)=>{
 const decoded=JSON.parse(enc.decrypt(row[col],context('clinic_lab_result_amendments',col,row.id)));
 assert.equal(decoded.labOrderId,row.lab_order_id);assert.equal(decoded.revision,row.revision);
 delete decoded.labOrderId;delete decoded.revision;return decoded;
};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let service,enc;
async function init(){
 const proof=await one("SELECT current_database() AS db,inet_server_addr() AS ip,current_setting('data_directory') AS dir");
 assert.equal(proof.db,'clinic_lab_fixture');assert.equal(proof.ip,null);assert.equal(fs.realpathSync(proof.dir),socket+'/data');
 // Runtime code is actual clinicLabService/clinicService/encryption. Only
 // the shared DB module resolves to this independently fenced socket pool.
 // Synthetic key created in memory. No inherited secret or provider.
 process.env.ENCRYPTION_KEY=crypto.randomBytes(32).toString('hex');
 const dbPath=require.resolve('../db');require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:pool};
 enc=require('../utils/encryption');service=require('../services/clinicLabService');
 await query('CREATE TABLE users(id uuid PRIMARY KEY)');
 await query(migration('20261229050000_clinic_core.sql'));
 await query('CREATE TABLE clinic_invoice_lines(id uuid PRIMARY KEY DEFAULT gen_random_uuid())');
 await query(migration('20261229094000_clinic_lab.sql'));
 await query(migration('20261229120000_clinic_lab_result_amendments.sql'));
 await query(migration('20261229103000_clinic_access_log.sql'));
 await query(migration('20261229123000_clinic_patient_merge.sql'));
 // Exact parent keys are owned by the preceding staged reminder scope
 // migration; only its two relevant parent indexes are needed here.
 await query('CREATE UNIQUE INDEX clinic_scope_patients_key ON clinic_patients(clinic_id,id); CREATE UNIQUE INDEX clinic_scope_visits_key ON clinic_visits(clinic_id,patient_id,id)');
 await query(migration('20261229124002_clinic_lab_scope.sql'));
 await query('INSERT INTO users(id) VALUES($1),($2),($3),($4),($5)',[owner,lab,clinician,cashier,receptionist]);
 await query("INSERT INTO clinics(id,owner_user_id,name) VALUES($1,$3,'Fixture clinic'),($2,$3,'Foreign fixture')",[c,foreign,owner]);
 await query("INSERT INTO clinic_staff(clinic_id,user_id,role) VALUES($1,$3,'owner'),($1,$4,'lab'),($1,$5,'clinician'),($1,$6,'cashier'),($2,$3,'owner'),($1,$7,'receptionist')",[c,foreign,owner,lab,clinician,cashier,receptionist]);
 for(const [patient,clinic] of [[p,c],[p2,c],[alienPatient,foreign]]){
  const cipher=enc.encrypt(JSON.stringify({firstName:'Fixture',lastName:'Patient'}),{purpose:'contact',table:'clinic_patients',column:'identity_encrypted',rowId:patient});
  await query('INSERT INTO clinic_patients(id,clinic_id,patient_code,identity_encrypted) VALUES($1,$2,$3,$4)',[patient,clinic,'P-'+patient.slice(-3),cipher]);
 }
 await query("INSERT INTO clinic_visits(id,clinic_id,patient_id,visit_date) VALUES($1,$2,$3,CURRENT_DATE),($4,$2,$5,CURRENT_DATE),($6,$7,$8,CURRENT_DATE)",[v,c,p,v2,p2,alienVisit,foreign,alienPatient]);
}
test('clinic lab encryption, correction provenance and patient lifecycle on native PostgreSQL',async t=>{
 try {
  await init();
  const catalog=await service.createLabTest(c,lab,{name:'Synthetic lab catalog',price:100,priceCurrency:'HTG'});
  const foreignCatalog=await service.createLabTest(foreign,owner,{name:'Foreign catalog'});
  const ordered=await service.orderLab(c,clinician,v,{labTestId:catalog.id});
  const order=ordered.id;
  const value='Synthetic clinical result text';const notes='Synthetic confidential interpretation';
  const rows=()=>query('SELECT * FROM clinic_lab_result_amendments WHERE lab_order_id=$1 ORDER BY revision',[order]).then(r=>r.rows);
  const raw=()=>one('SELECT * FROM clinic_lab_orders WHERE id=$1',[order]);
  await t.test('result requires exact patient/order state and accepts numeric/coded values without plaintext',async()=>{
   await assert.rejects(service.resultLab(c,lab,order,{resultValue:value,resultFlag:'positive'}),{status:409});
   await service.collectSample(c,lab,order);
   const result=await service.resultLab(c,lab,order,{resultValue:value,resultFlag:'positive',notes});
   assert.equal(result.resultValue,value);assert.equal(result.resultFlag,'positive');assert.equal(result.resultNotes,notes);
   const r=await raw();
   for(const plaintext of [value,'positive',notes])assert.equal(JSON.stringify(r).includes(plaintext),false);
   for(const k of ['result_value','result_flag'])assert.equal(Object.hasOwn(r,k),false);
   assert.deepEqual(clinical(r,'result_value_encrypted'),{value});
   assert.deepEqual(clinical(r,'result_flag_encrypted'),{flag:'positive'});
   assert.deepEqual(clinical(r,'result_notes_encrypted'),{notes});
   await assert.rejects(query("UPDATE clinic_lab_orders SET result_value_encrypted='unsafe plaintext' WHERE id=$1",[order]),{code:'23514'});
   await assert.rejects(query("UPDATE clinic_lab_orders SET result_flag_encrypted=NULL WHERE id=$1",[order]),{code:'23514'});
   await assert.rejects(service.listVisitLabOrders(c,cashier,v),{status:403});
   await assert.rejects(service.listVisitLabOrders(c,receptionist,v),{status:403});
   await assert.rejects(service.listLabWorklist(c,receptionist),{status:403});
   await assert.rejects(service.amendLabResult(foreign,owner,order,{resultValue:'1',resultFlag:'normal',reason:'Not authorized'}),{status:404});
  });
  await t.test('multi-step corrections retain each value, flag, notes and reason with distinct amendment row AAD',async()=>{
   const first=await service.amendLabResult(c,lab,order,{resultValue:0,resultFlag:'low',reason:'Synthetic correction reason one'});
   assert.equal(first.resultValue,'0');assert.equal(first.resultNotes,notes);
   const second=await service.amendLabResult(c,lab,order,{resultValue:'14.6',resultFlag:'normal',reason:'Synthetic correction reason two',notes:null});
   assert.equal(second.resultValue,'14.6');assert.equal(second.resultFlag,'normal');assert.equal(second.resultNotes,null);
   assert.equal(second.amendments.length,2);
   assert.deepEqual(second.amendments.map(a=>[a.previousValue,a.previousFlag,a.previousNotes,a.reason]),[
    [value,'positive',notes,'Synthetic correction reason one'],['0','low',notes,'Synthetic correction reason two']]);
   const history=await rows();assert.deepEqual(history.map(r=>r.revision),[1,2]);
   for(const [i,row] of history.entries()){
    for(const k of ['previous_value','previous_flag','reason'])assert.equal(Object.hasOwn(row,k),false);
    assert.equal(JSON.stringify(row).includes('Synthetic'),false);assert.notEqual(row.previous_notes_encrypted,(await raw()).result_notes_encrypted);
    assert.deepEqual(amendment(row,'previous_value_encrypted'),{value:i===0?value:'0'});
    assert.deepEqual(amendment(row,'previous_flag_encrypted'),{flag:i===0?'positive':'low'});
    assert.deepEqual(amendment(row,'previous_notes_encrypted'),{notes});
    assert.throws(()=>enc.decrypt(row.previous_value_encrypted,context('clinic_lab_orders','result_value_encrypted',order)));
    assert.throws(()=>enc.decrypt(row.previous_notes_encrypted,context('clinic_lab_result_amendments','previous_notes_encrypted',history[1-i].id)));
   }
   const reread=await service.listVisitLabOrders(c,clinician,v);assert.equal(reread.find(r=>r.id===order).amendments.length,2);
  });
  await t.test('ciphertext substituted across columns or amendments fails closed before any correction persists',async()=>{
   const original=await raw();
   await query('UPDATE clinic_lab_orders SET result_value_encrypted=result_flag_encrypted WHERE id=$1',[order]);
   await assert.rejects(service.amendLabResult(c,lab,order,{resultValue:'X',resultFlag:'normal',reason:'Synthetic'}),{status:500,message:'Lab result evidence unavailable'});
   assert.equal((await rows()).length,2);
   await query('UPDATE clinic_lab_orders SET result_value_encrypted=$2 WHERE id=$1',[order,original.result_value_encrypted]);
   const history=await rows();
   await query('UPDATE clinic_lab_result_amendments SET previous_notes_encrypted=$2 WHERE id=$1',[history[1].id,history[0].previous_notes_encrypted]);
   await assert.rejects(service.listVisitLabOrders(c,lab,v),{status:500,message:'Lab result evidence unavailable'});
   // A dishonest old history must abort even a new correct write before
   // commit; same-transaction view authenticates every amendment.
   await assert.rejects(service.amendLabResult(c,lab,order,{resultValue:'Another',resultFlag:'normal',reason:'Synthetic'}),{status:500});
   assert.equal((await rows()).length,2);
   assert.equal((await raw()).result_value_encrypted,original.result_value_encrypted);
   await query('UPDATE clinic_lab_result_amendments SET previous_notes_encrypted=$2 WHERE id=$1',[history[1].id,history[1].previous_notes_encrypted]);
   // Relabeling an amendment under the same row ID must not rewrite chronology.
   await query('UPDATE clinic_lab_result_amendments SET revision=99 WHERE id=$1',[history[1].id]);
   await assert.rejects(service.listVisitLabOrders(c,lab,v),{status:500,message:'Lab result evidence unavailable'});
   await query('UPDATE clinic_lab_result_amendments SET revision=2 WHERE id=$1',[history[1].id]);
  });
  await t.test('foreign patient/visit/test/amendment scope rejected by database; API cannot create cross-clinic order',async()=>{
   await assert.rejects(service.orderLab(c,clinician,v,{labTestId:foreignCatalog.id}),{status:404});
   await assert.rejects(query('INSERT INTO clinic_lab_orders(clinic_id,patient_id,visit_id,lab_test_id) VALUES($1,$2,$3,$4)',[c,p,v,foreignCatalog.id]),{code:'23503'});
   await assert.rejects(query('INSERT INTO clinic_lab_orders(clinic_id,patient_id,visit_id,lab_test_id) VALUES($1,$2,$3,$4)',[c,alienPatient,alienVisit,catalog.id]),{code:'23503'});
   await assert.rejects(query('INSERT INTO clinic_lab_orders(clinic_id,patient_id,visit_id,lab_test_id) VALUES($1,$2,$3,$4)',[c,p2,v,catalog.id]),{code:'23503'});
   const h=(await rows())[0];
   await assert.rejects(query('INSERT INTO clinic_lab_result_amendments(clinic_id,lab_order_id,revision,previous_value_encrypted,previous_flag_encrypted,reason_encrypted,amended_by_user_id) VALUES($1,$2,5,$3,$4,$5,$6)',[foreign,order,h.previous_value_encrypted,h.previous_flag_encrypted,h.reason_encrypted,owner]),{code:'23503'});
  });
  await t.test('concurrent corrections serialize revisions and preserve actual predecessors',async()=>{
   const before=(await rows()).length;
   const x={resultValue:'2.1',resultFlag:'low',reason:'Synthetic concurrent A'},y={resultValue:'3.2',resultFlag:'normal',reason:'Synthetic concurrent B'};
   await Promise.all([service.amendLabResult(c,lab,order,x),service.amendLabResult(c,lab,order,y)]);
   const last=(await rows()).slice(before);assert.deepEqual(last.map(r=>r.revision),[3,4]);
   assert.deepEqual(amendment(last[0],'previous_value_encrypted'),{value:'14.6'});
   const final=clinical(await raw(),'result_value_encrypted').value;
   assert.deepEqual(new Set([amendment(last[1],'previous_value_encrypted').value,final]),new Set([x.resultValue,y.resultValue]));
  });
  await t.test('patient lock fences concurrent soft deletion and result; no clinical writes after deletion',async()=>{
   const o=await service.orderLab(c,clinician,v2,{labTestId:catalog.id});await service.collectSample(c,lab,o.id);
   const writer=await pool.connect();
   let settled=false;let pending;
   try{
    await writer.query('BEGIN');
    await writer.query('SELECT id FROM clinic_patients WHERE id=$1 AND clinic_id=$2 FOR UPDATE',[p2,c]);
    await writer.query('UPDATE clinic_patients SET deleted_at=NOW() WHERE id=$1',[p2]);
    pending=service.resultLab(c,lab,o.id,{resultValue:'Blocked synthetic',resultFlag:'normal'}).then(v=>({v}),e=>({e})).finally(()=>{settled=true;});
    await wait(150);assert.equal(settled,false);
    await writer.query('COMMIT');
    const outcome=await pending;assert.equal(outcome.e?.status,409);
    const r=await one('SELECT * FROM clinic_lab_orders WHERE id=$1',[o.id]);assert.equal(r.status,'sample_collected');assert.equal(r.result_value_encrypted,null);
    await assert.rejects(service.cancelLabOrder(c,lab,o.id),{status:409});
    await assert.rejects(service.orderLab(c,clinician,v2,{labTestId:catalog.id}),{status:409});
   } finally {await writer.query('ROLLBACK');writer.release();if(pending)await pending;}
  });
  await t.test('merge transaction can coherently reassign visit and lab order under deferred FK; no AAD loss',async()=>{
   // The order and amendment UUIDs remain stable. The FK intentionally
   // permits reassigning both rows within one transaction.
   const writer=await pool.connect();
   try{
    await writer.query('BEGIN');
    await writer.query('UPDATE clinic_patients SET deleted_at=NULL WHERE id=$1',[p2]);
    await writer.query('SELECT id FROM clinic_patients WHERE clinic_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[c,[p,p2]]);
    await writer.query('UPDATE clinic_visits SET patient_id=$1 WHERE id=$2',[p2,v]);
    await writer.query('UPDATE clinic_lab_orders SET patient_id=$1 WHERE visit_id=$2',[p2,v]);
    await writer.query('UPDATE clinic_patients SET deleted_at=NOW() WHERE id=$1',[p]);
    await writer.query('COMMIT');
   } finally {await writer.query('ROLLBACK');writer.release();}
   const all=await service.listVisitLabOrders(c,lab,v);
   const o=all.find(x=>x.id===order);assert.equal(o.patientId,p2);assert.equal(o.amendments.length,4);
  });
  await t.test('no plaintext columns, explicit encrypted registry input, generic logger', async()=>{
   const ddl=await query("SELECT table_name,column_name FROM information_schema.columns WHERE table_name IN ('clinic_lab_orders','clinic_lab_result_amendments') AND column_name IN ('result_value','result_flag','previous_value','previous_flag','reason')");
   assert.equal(ddl.rowCount,0);
   const source=fs.readFileSync(path.join(__dirname,'../security/dataClassification.js'),'utf8');
   for(const f of ['result_value_encrypted','result_flag_encrypted','previous_value_encrypted','previous_flag_encrypted','reason_encrypted'])
    assert.match(source,new RegExp("clinic_lab_(?:orders|result_amendments)\\."+f+"': \\['S2', 'encrypted'"));
   const controller=fs.readFileSync(path.join(__dirname,'../controllers/clinicLabController.js'),'utf8');
   assert.doesNotMatch(controller,/logger\.error\([^\n]*err\.message/);
  });
 } finally {delete process.env.ENCRYPTION_KEY;await pool.end();}
});
