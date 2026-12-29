'use strict';
// Real disposable native PostgreSQL. Never read an existing DB URL or key.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {Pool}=require('pg');
const id=crypto.randomUUID;
const inject=(file,exports)=>{const filename=require.resolve(file);require.cache[filename]={id:filename,filename,loaded:true,exports};};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('clinic facility, staff lock order and audited minimal disclosure',async t=>{
  const root=fs.mkdtempSync('/tmp/clinic-auth-'),data=path.join(root,'data');
  const env={...process.env};
  for(const k of ['PGHOST','PGHOSTADDR','PGPORT','PGUSER','PGDATABASE','PGOPTIONS','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGPASSWORD','DATABASE_URL'])delete env[k];
  const run=(name,args)=>execFileSync(name,args,{env,stdio:['ignore','pipe','pipe']});
  const pool=new Pool({host:root,port:5432,user:'synthetic',database:'postgres',max:8});
  let started=false;
  t.after(async()=>{try{await pool.end();}finally{
    if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
    fs.rmSync(root,{recursive:true,force:true});
  }});
  run('initdb',['--no-sync','-E','UTF8','--locale=C','-D',data,'-A','trust','-U','synthetic']);
  run('pg_ctl',['-D',data,'-o',`-k ${root} -c listen_addresses='' -c shared_buffers=16MB -c jit=off`,'-l',path.join(root,'pg.log'),'-w','start']);started=true;
  process.env.NODE_ENV='test';
  process.env.OXSTEED_KEK=crypto.randomBytes(32).toString('hex');
  process.env.OXSTEED_BLIND_INDEX_KEY=crypto.randomBytes(32).toString('hex');
  delete process.env.OXSTEED_DEK_KEYRING;delete process.env.ENCRYPTION_KEY;
  inject('../db',pool);inject('../utils/logger',new Proxy({},{get:()=>()=>{}}));
  const svc=require('../services/clinicService'),reminders=require('../services/clinicReminderService'),lab=require('../services/clinicLabService');
  const q=async(sql,params)=>(await pool.query(sql,params)).rows;
  await q('CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text)');
  for(const f of fs.readdirSync(path.join(__dirname,'../migrations')).filter(n=>/^20261229.*_clinic_.*\.sql$/.test(n)&&!n.startsWith('20261229124600_')&&!n.startsWith('20261229124800_')).sort()){
    await q(fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8'));
  }
  const [clinic,other,owner,clinical,front,cashier,bench,foreign]=Array.from({length:8},id);
  for(const user of [owner,clinical,front,cashier,bench,foreign])await q("INSERT INTO users VALUES($1,'Synthetic','Staff')",[user]);
  await q("INSERT INTO clinics(id,owner_user_id,name,timezone) VALUES($1,$2,'Fixture A','UTC'),($3,$4,'Fixture B','UTC')",[clinic,owner,other,foreign]);
  for(const [user,role] of [[owner,'owner'],[clinical,'clinician'],[front,'receptionist'],[cashier,'cashier'],[bench,'lab']])
    await q('INSERT INTO clinic_staff(clinic_id,user_id,role) VALUES($1,$2,$3)',[clinic,user,role]);
  await q("INSERT INTO clinic_staff(clinic_id,user_id,role) VALUES($1,$2,'owner')",[other,foreign]);
  const day=(await q('SELECT CURRENT_DATE::text AS day'))[0].day;
  const patient=await svc.registerPatient(clinic,front,{firstName:'Fixture',lastName:'Patient',phone:'3444 0808',address:'Synthetic address'});
  const second=await svc.registerPatient(clinic,front,{firstName:'Fixture',lastName:'Second',phone:'3444 0809'});
  const visit=await svc.checkInVisit(clinic,front,{patientId:patient.id});
  const visit2=await svc.checkInVisit(clinic,front,{patientId:second.id});
  const appt=await svc.bookAppointment(clinic,front,{patientId:patient.id,date:day,reason:'Synthetic sensitive reason'});
  const reminder=await reminders.createReminder(clinic,clinical,{patientId:patient.id,dueDate:day,message:'Synthetic follow-up'});
  const testItem=await lab.createLabTest(clinic,bench,{name:'Synthetic assay'});
  const order=await lab.orderLab(clinic,clinical,visit.id,{labTestId:testItem.id});
  const order2=await lab.orderLab(clinic,clinical,visit2.id,{labTestId:testItem.id});
  await t.test('demographics guard refuses legacy plaintext intact and enforces encrypted-only tuple',async()=>{
    const guard=fs.readFileSync(path.join(__dirname,'../migrations/20261229124800_clinic_demographics_encryption_guard.sql'),'utf8');
    // Deliberate synthetic pre-guard legacy values, never actual PHI.
    await q("UPDATE clinic_patients SET sex='female',date_of_birth='2000-01-01',age_years=25,blood_type='O+' WHERE id=$1",[second.id]);
    const before=(await q('SELECT sex,date_of_birth,age_years,blood_type FROM clinic_patients WHERE id=$1',[second.id]))[0];
    await assert.rejects(q(guard),{code:'P0001'});
    assert.deepEqual((await q('SELECT sex,date_of_birth,age_years,blood_type FROM clinic_patients WHERE id=$1',[second.id]))[0],before);
    await q("UPDATE clinic_patients SET sex='unknown',date_of_birth=NULL,age_years=NULL,blood_type=NULL WHERE id=$1",[second.id]);
    await q(guard);
    const updated=await svc.updatePatient(clinic,clinical,second.id,{sex:'female',dateOfBirth:'2000-01-01',ageYears:25,bloodType:'O+'});
    assert.equal(updated.bloodType,'O+');assert.equal(updated.dateOfBirth,'2000-01-01');
    assert.deepEqual((await q('SELECT sex,date_of_birth,age_years,blood_type FROM clinic_patients WHERE id=$1',[second.id]))[0],{sex:'unknown',date_of_birth:null,age_years:null,blood_type:null});
    for(const sql of ["sex='female'","date_of_birth='2000-01-01'","age_years=25","blood_type='O+'"])
      await assert.rejects(q(`UPDATE clinic_patients SET ${sql} WHERE id=$1`,[second.id]),{code:'23514'});
    const frontRead=await svc.getPatient(clinic,front,second.id);
    assert.equal(frontRead.ageYears,25);assert.equal(frontRead.sex,'female');assert.ok(!('bloodType' in frontRead));
    const minimal=await svc.findPatientByCode(clinic,cashier,second.patientCode);
    for(const key of ['dateOfBirth','ageYears','sex','bloodType'])assert.ok(!(key in minimal),key);
  });
  await t.test('additive encrypted-vitals guard refuses historical values and old writes without erasing evidence',async()=>{
    const guard=fs.readFileSync(path.join(__dirname,'../migrations/20261229124600_clinic_vitals_encryption_guard.sql'),'utf8');
    // Deliberate synthetic legacy row only. Never applied to an actual chart.
    await q("UPDATE clinic_visits SET vitals='{\"pulseBpm\":88}'::jsonb WHERE id=$1",[visit.id]);
    await assert.rejects(q(guard),{code:'P0001'});
    assert.deepEqual((await q('SELECT vitals FROM clinic_visits WHERE id=$1',[visit.id]))[0].vitals,{pulseBpm:88});
    // Reset the deliberately inserted fixture, not a data migration.
    await q("UPDATE clinic_visits SET vitals='{}'::jsonb WHERE id=$1",[visit.id]);
    await q(guard);
    await assert.rejects(q("UPDATE clinic_visits SET vitals='{\"pulseBpm\":88}'::jsonb WHERE id=$1",[visit.id]),{code:'23514'});
    const encrypted=await svc.recordEncounter(clinic,clinical,visit.id,{vitals:{pulseBpm:88}});
    assert.equal(encrypted.vitals.pulseBpm,88);
    assert.deepEqual((await q('SELECT vitals FROM clinic_visits WHERE id=$1',[visit.id]))[0].vitals,{});
  });
  await t.test('minimal operational identity, clinic isolation, receipt of authorized appointment reason only',async()=>{
    const found=await svc.findPatientByCode(clinic,cashier,patient.patientCode);
    assert.equal(found.firstName,'Fixture');assert.equal(found.id,patient.id);
    for(const key of ['phone','address','secondaryPhone','ageYears','sex','notes','allergies','emergencyContactName'])assert.ok(!(key in found),key);
    const match=await svc.findPatientByPhone(clinic,bench,'3444 0808');assert.equal(match[0].id,patient.id);assert.ok(!('phone' in match[0]));
    const desk=await svc.findPatientByCode(clinic,front,patient.patientCode);
    assert.equal(desk.phone,'+50934440808');assert.ok(!('address' in desk));
    const roster=await svc.listPatients(clinic,front);assert.ok(roster.some(p=>p.id===patient.id));assert.ok(roster.every(p=>!('address' in p)));
    const chart=await svc.getPatient(clinic,front,patient.id);assert.equal(chart.address,'Synthetic address');assert.ok(!('allergies' in chart));
    assert.equal(appt.reason,null);
    assert.equal((await svc.listAppointments(clinic,front,day)).find(r=>r.id===appt.id).reason,null);
    assert.equal((await svc.listAppointments(clinic,clinical,day)).find(r=>r.id===appt.id).reason,'Synthetic sensitive reason');
    await assert.rejects(svc.findPatientByCode(other,front,patient.patientCode),{status:403});
    const actions=(await q('SELECT action FROM clinic_access_log WHERE clinic_id=$1 AND patient_id=$2',[clinic,patient.id])).map(x=>x.action);
    for(const action of ['patient_code_lookup','patient_phone_lookup','patient_roster_read','chart_identity_read','appointment_read','appointment_metadata_read'])assert.ok(actions.includes(action),action);
  });
  await t.test('audit failure denies every disclosure and rolls back lab transition',async()=>{
    await q(`CREATE FUNCTION clinic_auth_fail() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic audit refusal';END$$;
      CREATE TRIGGER clinic_auth_stop BEFORE INSERT ON clinic_access_log FOR EACH ROW EXECUTE FUNCTION clinic_auth_fail()`);
    try{
      for(const fn of [()=>svc.findPatientByCode(clinic,cashier,patient.patientCode),()=>svc.findPatientByPhone(clinic,front,'3444 0808'),
        ()=>svc.listPatients(clinic,front),()=>svc.listAppointments(clinic,clinical,day),()=>svc.listAppointments(clinic,front,day),
        ()=>reminders.listDueReminders(clinic,front),()=>lab.listLabWorklist(clinic,bench),()=>lab.collectSample(clinic,bench,order.id)])
        await assert.rejects(fn(),{status:503});
      assert.equal((await q('SELECT status FROM clinic_lab_orders WHERE id=$1',[order.id]))[0].status,'ordered');
    }finally{await q('DROP TRIGGER clinic_auth_stop ON clinic_access_log; DROP FUNCTION clinic_auth_fail()');}
  });
  await t.test('inactive/deleted facility denies core, reminder and lab reads or writes',async()=>{
    for(const change of ['is_active=FALSE','deleted_at=NOW()']){
      await q(`UPDATE clinics SET ${change} WHERE id=$1`,[clinic]);
      for(const fn of [()=>svc.getPatient(clinic,front,patient.id),()=>svc.listQueue(clinic,front),()=>svc.findPatientByCode(clinic,cashier,patient.patientCode),
        ()=>svc.bookAppointment(clinic,front,{patientId:patient.id,date:day}),()=>reminders.listDueReminders(clinic,front),
        ()=>reminders.markReminderSent(clinic,front,reminder.id,{channel:'phone_call'}),()=>lab.listLabWorklist(clinic,bench),
        ()=>lab.collectSample(clinic,bench,order.id)])
        await assert.rejects(fn(),{status:403});
      await q('UPDATE clinics SET is_active=TRUE,deleted_at=NULL WHERE id=$1',[clinic]);
    }
    assert.equal((await q('SELECT status FROM clinic_reminders WHERE id=$1',[reminder.id]))[0].status,'scheduled');
    assert.equal((await q('SELECT status FROM clinic_lab_orders WHERE id=$1',[order.id]))[0].status,'ordered');
  });
  await t.test('suspension or staff revocation between preflight and write fails closed under row locks',async()=>{
    // The earlier encrypted-vitals proof already wrote an authenticated
    // encounter. A denied write must preserve that exact ciphertext, not
    // require the previously populated encounter to be NULL.
    const before=(await q('SELECT encounter_encrypted,vitals FROM clinic_visits WHERE id=$1',[visit.id]))[0];
    assert.ok(before.encounter_encrypted);assert.deepEqual(before.vitals,{});
    const lock=await pool.connect();
    try{
      await lock.query('BEGIN');
      await lock.query('SELECT id FROM clinics WHERE id=$1 FOR UPDATE',[clinic]);
      const pending=assert.rejects(lab.collectSample(clinic,bench,order.id),{status:403});
      await delay(40);
      await lock.query('UPDATE clinics SET is_active=FALSE WHERE id=$1',[clinic]);await lock.query('COMMIT');await pending;
      await q('UPDATE clinics SET is_active=TRUE WHERE id=$1',[clinic]);
      await lock.query('BEGIN');
      await lock.query('SELECT * FROM clinic_staff WHERE clinic_id=$1 AND user_id=$2 FOR UPDATE',[clinic,clinical]);
      const writing=assert.rejects(svc.recordEncounter(clinic,clinical,visit.id,{diagnosis:'Synthetic denied'}),{status:403});
      await delay(40);
      await lock.query('UPDATE clinic_staff SET is_active=FALSE WHERE clinic_id=$1 AND user_id=$2',[clinic,clinical]);
      await lock.query('COMMIT');await writing;
      await q('UPDATE clinic_staff SET is_active=TRUE WHERE clinic_id=$1 AND user_id=$2',[clinic,clinical]);
    }finally{await lock.query('ROLLBACK');lock.release();}
    assert.deepEqual((await q('SELECT encounter_encrypted,vitals FROM clinic_visits WHERE id=$1',[visit.id]))[0],before);
    assert.equal((await q('SELECT status FROM clinic_lab_orders WHERE id=$1',[order.id]))[0].status,'ordered');
  });
  await t.test('concurrent distinct lab collection advances clinic sequence without shared-lock upgrade race',async()=>{
    const collected=await Promise.all([lab.collectSample(clinic,bench,order.id),lab.collectSample(clinic,bench,order2.id)]);
    assert.ok(collected.every(x=>x.status==='sample_collected'));
    assert.notEqual(collected[0].sampleCode,collected[1].sampleCode);
  });
});
