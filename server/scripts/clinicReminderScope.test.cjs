'use strict';
// Native disposable PostgreSQL only. Always create a fresh socket-only
// cluster; never accept an existing DATABASE_URL, key or server.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {Pool}=require('pg');
const id=crypto.randomUUID;
const env={...process.env};
for(const key of ['PGHOST','PGHOSTADDR','PGPORT','PGUSER','PGDATABASE','PGOPTIONS','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGPASSWORD','DATABASE_URL']) delete env[key];
const injected=(file,exports)=>{const filename=require.resolve(file);require.cache[filename]={id:filename,filename,loaded:true,exports};};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('actual clinic reminder service on isolated native PostgreSQL',async t=>{
  const root=fs.mkdtempSync(path.join('/tmp','clinic-reminder-'));
  const data=path.join(root,'data');
  const run=(name,args)=>execFileSync(name,args,{env,stdio:['ignore','pipe','pipe']});
  let started=false;
  const pool=new Pool({host:root,port:5432,user:'synthetic',database:'postgres',max:10});
  t.after(async()=>{
    try{await pool.end();}finally{
      if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
      fs.rmSync(root,{recursive:true,force:true});
    }
  });
  run('initdb',['--no-sync','-E','UTF8','--locale=C','-D',data,'-A','trust','-U','synthetic']);
  try {run('pg_ctl',['-D',data,'-o',`-k ${root} -c listen_addresses='' -c shared_buffers=16MB -c jit=off`,'-l',path.join(root,'pg.log'),'-w','start']);
  started=true;}catch(e){throw new Error(fs.readFileSync(path.join(root,'pg.log'),'utf8'));}
  // Synthetic only. Actual encryption helper and AAD are exercised; no
  // production keyring, data, DB config or external provider is loaded.
  process.env.NODE_ENV='test';
  process.env.OXSTEED_KEK=crypto.randomBytes(32).toString('hex');
  delete process.env.OXSTEED_DEK_KEYRING;delete process.env.ENCRYPTION_KEY;
  injected('../db',pool);injected('../utils/logger',new Proxy({},{get:()=>()=>{}}));
  const svc=require('../services/clinicReminderService');
  const {encJson}=require('../services/clinicService')._shared;
  const q=async(sql,params)=>(await pool.query(sql,params)).rows;
  await q('CREATE TABLE users(id uuid PRIMARY KEY)');
  for(const file of ['20261229050000_clinic_core.sql','20261229085000_clinic_appointments.sql',
    '20261229100000_clinic_reminders.sql','20261229103000_clinic_access_log.sql','20261229123000_clinic_patient_merge.sql',
    '20261229124001_clinic_reminder_scope.sql']){
    await q(fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8'));
  }
  const [clinic,otherClinic,owner,clinician,front,cashier,pharmacist,lab,nurse,admin,otherOwner,outsider]=Array.from({length:12},id);
  for(const user of [owner,clinician,front,cashier,pharmacist,lab,nurse,admin,otherOwner,outsider])await q('INSERT INTO users VALUES($1)',[user]);
  await q("INSERT INTO clinics(id,owner_user_id,name,timezone) VALUES($1,$2,'Synthetic A','UTC'),($3,$4,'Synthetic B','UTC')",
    [clinic,owner,otherClinic,otherOwner]);
  for(const [user,role] of [[owner,'owner'],[clinician,'clinician'],[front,'receptionist'],[cashier,'cashier'],
    [pharmacist,'pharmacist'],[lab,'lab'],[nurse,'nurse'],[admin,'admin']])
    await q('INSERT INTO clinic_staff(clinic_id,user_id,role) VALUES($1,$2,$3)',[clinic,user,role]);
  await q("INSERT INTO clinic_staff(clinic_id,user_id,role) VALUES($1,$2,'owner')",[otherClinic,otherOwner]);
  const mkPatient=async(c,code)=>{
    const p=id(),identity=encJson({firstName:'Fixture',lastName:code,phone:'+50900000000'},'contact','clinic_patients','identity_encrypted',p);
    await q('INSERT INTO clinic_patients(id,clinic_id,patient_code,identity_encrypted) VALUES($1,$2,$3,$4)',[p,c,code,identity]);return p;
  };
  const a=await mkPatient(clinic,'A'),b=await mkPatient(clinic,'B'),c=await mkPatient(otherClinic,'C'),d=await mkPatient(clinic,'D');
  const mkLinks=async(c,p,user)=>{
    const v=id(),appt=id();
    await q('INSERT INTO clinic_visits(id,clinic_id,patient_id,visit_date) VALUES($1,$2,$3,CURRENT_DATE)',[v,c,p]);
    await q('INSERT INTO clinic_appointments(id,clinic_id,patient_id,appointment_date,created_by_user_id) VALUES($1,$2,$3,CURRENT_DATE,$4)',[appt,c,p,user]);
    return {visitId:v,appointmentId:appt};
  };
  const av=await mkLinks(clinic,a,owner),bv=await mkLinks(clinic,b,owner),cv=await mkLinks(otherClinic,c,otherOwner);
  const date=(await q('SELECT CURRENT_DATE::text AS d'))[0].d;
  const create=(p,user=clinician,extra={})=>svc.createReminder(clinic,user,{patientId:p,dueDate:date,kind:'follow_up',...extra});
  const audit=async()=>+(await q('SELECT count(*) AS n FROM clinic_access_log'))[0].n;
  let original;
  await t.test('strict role and scoped identity/clinical projections with actual encryption and audit',async()=>{
    original=await create(a,clinician,{...av,message:'Synthetic follow-up note'});
    assert.equal(original.message,null);assert.equal(original.phone,null);
    const stored=(await q('SELECT message_encrypted FROM clinic_reminders WHERE id=$1',[original.id]))[0].message_encrypted;
    assert.match(stored,/^v2\./);assert.ok(!stored.includes('Synthetic follow-up note'));
    for(const user of [cashier,pharmacist,lab,outsider,otherOwner]){
      await assert.rejects(svc.listDueReminders(clinic,user),{status:403});
      await assert.rejects(svc.listPatientReminders(clinic,user,a),{status:403});
      await assert.rejects(svc.markReminderSent(clinic,user,original.id,{channel:'whatsapp'}),{status:403});
    }
    assert.equal(await audit(),0);
    const due=await svc.listDueReminders(clinic,front);
    assert.equal(due[0].phone,'+50900000000');assert.equal(due[0].message,null);
    assert.equal((await svc.listPatientReminders(clinic,front,a))[0].phone,null);
    assert.equal((await svc.listPatientReminders(clinic,front,a))[0].message,null);
    for(const role of [owner,admin,nurse,clinician]){
      const chart=await svc.listPatientReminders(clinic,role,a);
      assert.equal(chart[0].message,'Synthetic follow-up note');assert.equal(chart[0].phone,null);
    }
    assert.deepEqual((await q('SELECT distinct action FROM clinic_access_log ORDER BY action')).map(r=>r.action),
      ['reminder_chart_clinical','reminder_chart_metadata','reminder_due_contact']);
    await assert.rejects(create(a,front,{message:'Synthetic denied text'}),{status:403});
    const r=await create(a,front);assert.equal(r.message,null);
    await q('UPDATE clinic_staff SET is_active=false WHERE clinic_id=$1 AND user_id=$2',[clinic,front]);
    await assert.rejects(svc.listDueReminders(clinic,front),{status:403});
    await q('UPDATE clinic_staff SET is_active=true WHERE clinic_id=$1 AND user_id=$2',[clinic,front]);
  });
  await t.test('audit error blocks disclosure; no contact or clinical ciphertext for unauthorized projections',async()=>{
    const before=await audit();
    await q(`CREATE FUNCTION audit_refuse() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic no audit';END$$;
      CREATE TRIGGER audit_stop BEFORE INSERT ON clinic_access_log FOR EACH ROW EXECUTE FUNCTION audit_refuse()`);
    try{
      await assert.rejects(svc.listDueReminders(clinic,clinician));
      await assert.rejects(svc.listPatientReminders(clinic,front,a));
      assert.equal(await audit(),before);
    }finally{await q('DROP TRIGGER audit_stop ON clinic_access_log; DROP FUNCTION audit_refuse()');}
    // Corrupt clinical ciphertext: reception never decrypts it, while the
    // audited clinical view fails closed and rolls back its audit.
    const bad=await create(a,clinician,{message:'another synthetic note'});
    await q("UPDATE clinic_reminders SET message_encrypted='invalid' WHERE id=$1",[bad.id]);
    assert.equal((await svc.listDueReminders(clinic,front)).find(r=>r.id===bad.id).message,null);
    const logged=await audit();
    await assert.rejects(svc.listDueReminders(clinic,clinician));
    assert.equal(await audit(),logged);
    await svc.cancelReminder(clinic,clinician,bad.id);
  });
  await t.test('service and validated deferred composite keys reject same-clinic wrong patient and cross-clinic links',async()=>{
    for(const extra of [{visitId:bv.visitId},{appointmentId:bv.appointmentId},{visitId:cv.visitId},{appointmentId:cv.appointmentId}])
      await assert.rejects(create(a,clinician,extra),{status:404});
    await assert.rejects(create(c),{status:404});
    const insert=(target,p,v,appt)=>q('INSERT INTO clinic_reminders(clinic_id,patient_id,visit_id,appointment_id,due_date) VALUES($1,$2,$3,$4,CURRENT_DATE)',[target,p,v,appt]);
    for(const args of [[clinic,c,null,null],[clinic,a,bv.visitId,null],[clinic,a,null,cv.appointmentId]])
      await assert.rejects(insert(...args),{code:'23503'});
    const keys=await q("SELECT conname,convalidated,condeferrable,condeferred FROM pg_constraint WHERE conname LIKE 'clinic_reminders_%_scope_fk'");
    assert.equal(keys.length,3);assert.ok(keys.every(k=>k.convalidated&&k.condeferrable&&k.condeferred));
    // Soft-deleted linked encounters cannot be newly attached.
    await q('UPDATE clinic_visits SET deleted_at=NOW() WHERE id=$1',[bv.visitId]);
    await assert.rejects(create(b,clinician,{visitId:bv.visitId}),{status:404});
    await q('UPDATE clinic_visits SET deleted_at=NULL WHERE id=$1',[bv.visitId]);
  });
  await t.test('patient tombstone/merge fences reads and delivery; stale in-flight create rolls back',async()=>{
    const waiting=await create(d);
    const lock=await pool.connect();
    try{
      await lock.query('BEGIN');
      await lock.query('SELECT id FROM clinic_patients WHERE id=$1 FOR UPDATE',[d]);
      const raced=create(d);const caught=assert.rejects(raced,{status:404});
      await delay(40);await lock.query('UPDATE clinic_patients SET deleted_at=NOW() WHERE id=$1',[d]);
      await lock.query('COMMIT');await caught;
    }finally{await lock.query('ROLLBACK');lock.release();}
    assert.equal((await svc.listDueReminders(clinic,front)).some(r=>r.id===waiting.id),false);
    assert.deepEqual(await svc.listPatientReminders(clinic,clinician,d),[]);
    await assert.rejects(svc.markReminderSent(clinic,front,waiting.id,{channel:'whatsapp'}),{status:404});
    // Deliberate atomic same-clinic merge moves all links under deferred FKs.
    const merge=await pool.connect();
    try{
      await merge.query('BEGIN');
      await merge.query('SELECT id FROM clinic_patients WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',[a,b]);
      for(const table of ['clinic_visits','clinic_appointments','clinic_reminders'])
        await merge.query(`UPDATE ${table} SET patient_id=$1 WHERE clinic_id=$2 AND patient_id=$3`,[b,clinic,a]);
      await merge.query('UPDATE clinic_patients SET deleted_at=NOW(),merged_into_patient_id=$1 WHERE id=$2',[b,a]);
      await merge.query('COMMIT');
    }finally{await merge.query('ROLLBACK');merge.release();}
    assert.deepEqual(await svc.listPatientReminders(clinic,front,a),[]);
    const target=await svc.listPatientReminders(clinic,front,b);assert.ok(target.some(r=>r.id===original.id));
    assert.equal(target.find(r=>r.id===original.id).patientId,b);
    assert.equal(target.find(r=>r.id===original.id).message,null);
    await assert.rejects(create(a),{status:404});
  });
  await t.test('concurrent read and manual delivery wait for exact patient; merge invalidates source disclosure',async()=>{
    const source=await mkPatient(clinic,'MERGE-SOURCE'), target=await mkPatient(clinic,'MERGE-TARGET');
    const sourceLinks=await mkLinks(clinic,source,owner);
    const staged=await create(source,clinician,{...sourceLinks,message:'Synthetic source only'});
    const merge=await pool.connect();
    try{
      await merge.query('BEGIN');
      await merge.query('SELECT id FROM clinic_patients WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',[source,target]);
      // The read can see a snapshot predating the merge, but its row
      // share lock must re-check after the tombstone becomes visible.
      const read=svc.listPatientReminders(clinic,clinician,source);
      const send=svc.markReminderSent(clinic,front,staged.id,{channel:'whatsapp'});
      const refused=assert.rejects(send,{status:404});
      await delay(60);
      for(const table of ['clinic_visits','clinic_appointments','clinic_reminders'])
        await merge.query(`UPDATE ${table} SET patient_id=$1 WHERE clinic_id=$2 AND patient_id=$3`,[target,clinic,source]);
      await merge.query('UPDATE clinic_patients SET deleted_at=NOW(),merged_into_patient_id=$1 WHERE id=$2',[target,source]);
      await merge.query('COMMIT');
      assert.deepEqual(await read,[]);await refused;
      assert.equal((await q('SELECT count(*)::int AS n FROM clinic_access_log WHERE patient_id=$1',[source]))[0].n,0);
      const reloaded=await svc.listPatientReminders(clinic,clinician,target);
      assert.equal(reloaded[0].status,'scheduled');assert.equal(reloaded[0].message,'Synthetic source only');
    }finally{await merge.query('ROLLBACK');merge.release();}
  });
  await t.test('concurrent mark sent yields one manual attestation and no new disclosure',async()=>{
    const results=await Promise.allSettled([svc.markReminderSent(clinic,front,original.id,{channel:'whatsapp'}),
      svc.markReminderSent(clinic,front,original.id,{channel:'phone_call'})]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(results.filter(r=>r.status==='rejected')[0].reason.status,409);
    const result=results.find(r=>r.status==='fulfilled').value;
    assert.equal(result.status,'sent');assert.equal(result.phone,null);assert.equal(result.message,null);
    const [row]=await q('SELECT sent_at,sent_by_user_id,channel FROM clinic_reminders WHERE id=$1',[original.id]);
    assert.equal(row.sent_by_user_id,front);assert.ok(row.sent_at);assert.equal(row.channel,result.channel);
  });
});
