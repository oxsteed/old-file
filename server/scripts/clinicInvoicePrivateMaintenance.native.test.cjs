'use strict';
const { test,before,after }=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const { Pool }=require('pg');
const keyring=require('../utils/encryptionKeyring');
const literal=require('../security/privateRecordActivation');
const uid=()=>crypto.randomUUID();
const key=()=>crypto.randomBytes(32).toString('hex');
const name='clinic_private_scope_'+crypto.randomBytes(8).toString('hex');
const deny={code:'PRIVATE_RECORD_UNAVAILABLE'};
let admin,db,created=false,records;
const q=(sql,args)=>db.query(sql,args);
let fixture;
before(async()=>{
  assert.equal(process.env.NODE_ENV,'test');
  for(const k of ['DATABASE_URL','MIGRATION_DATABASE_URL','OXSTEED_KEK','OXSTEED_DEK_KEYRING','ENCRYPTION_KEY','JWT_SECRET'])
    assert.equal(Boolean(process.env[k]),false);
  for(const dir of [process.cwd(),path.resolve(__dirname,'..'),path.resolve(__dirname,'../..')])
    assert(!fs.existsSync(path.join(dir,'.env')),'Refusing runtime configuration');
  const u=new URL(process.env.PRIVATE_RECORD_TEST_DATABASE_URL);
  assert(['postgresql:','postgres:'].includes(u.protocol)&&u.hostname==='127.0.0.1'&&
    u.pathname==='/credit_statement_test'&&!u.hash&&['','?sslmode=disable'].includes(u.search));
  delete process.env.PRIVATE_RECORD_TEST_DATABASE_URL;
  u.pathname='/postgres';admin=new Pool({connectionString:u.href,max:1,connectionTimeoutMillis:5000});
  await admin.query(`CREATE DATABASE ${name} TEMPLATE template0`);created=true;
  u.pathname='/'+name;db=new Pool({connectionString:u.href,max:3,statement_timeout:8000});
  // Reduced synthetic schema with exact relevant billing custody shape and
  // actual staged sidecars. Full mounted lifecycle remains in privateRecords.native.
  await q(`CREATE TABLE public.clinic_patients(id uuid PRIMARY KEY,clinic_id uuid NOT NULL,
       deleted_at timestamptz,merged_into_patient_id uuid);
     CREATE TABLE public.clinic_invoices(id uuid PRIMARY KEY,clinic_id uuid NOT NULL,
       patient_id uuid NOT NULL REFERENCES public.clinic_patients(id),status text NOT NULL,
       deleted_at timestamptz);
     CREATE TABLE public.clinic_invoice_lines(id uuid PRIMARY KEY,clinic_id uuid NOT NULL,
       invoice_id uuid NOT NULL REFERENCES public.clinic_invoices(id) ON DELETE CASCADE,
       line_type text NOT NULL,description text NOT NULL,dispense_id uuid,
       medication_id uuid,lab_order_id uuid);
     CREATE TABLE public.w9_records(id integer PRIMARY KEY);
     CREATE TABLE public.payout_methods(id uuid PRIMARY KEY)`);
  await q(fs.readFileSync(path.resolve(__dirname,'../staging/clinic-w9-payout-private/20270101113200_clinic_w9_payout_private.sql'),'utf8'));
  const kek=key();process.env.OXSTEED_KEK=kek;
  process.env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'fixture1'}));
  const gatePath=require.resolve('../security/privateRecordActivation');
  assert.deepEqual(literal.clinic,{dualWrite:false,strictRead:false,ownerMaintenance:false});
  await assert.rejects(require('../security/privateRecords').maintain(db,'clinic'),deny);
  require.cache[gatePath]={id:gatePath,filename:gatePath,loaded:true,exports:{
    ...literal,clinic:{dualWrite:true,strictRead:true,ownerMaintenance:true},
  }};
  delete require.cache[require.resolve('../security/privateRecords')];
  records=require('../security/privateRecords');
});
after(async()=>{
  await db?.end();
  try{if(created)await admin.query(`DROP DATABASE ${name}`);}
  finally{await admin?.end();}
});
async function setup(){
  const clinic=uid(),otherClinic=uid(),patient=uid(),target=uid(),invoice=uid(),line=uid();
  await q('INSERT INTO clinic_patients(id,clinic_id) VALUES($1,$3),($2,$3)',[patient,target,clinic]);
  await q("INSERT INTO clinic_invoices(id,clinic_id,patient_id,status) VALUES($1,$2,$3,'draft')",[invoice,clinic,patient]);
  await q("INSERT INTO clinic_invoice_lines(id,clinic_id,invoice_id,line_type,description) VALUES($1,$2,$3,'consultation','Synthetic description')",[line,clinic,invoice]);
  return {clinic,otherClinic,patient,target,invoice,line};
}
async function reset(){
  await q('TRUNCATE clinic_invoice_line_private,clinic_invoice_lines,clinic_invoices,clinic_patients');
  fixture=await setup();
}
const count=async()=>Number((await q('SELECT count(*) AS n FROM clinic_invoice_line_private')).rows[0].n);
test('retained parent and same-clinic patient permit authenticated apply/verify, idempotent replay, reassigned retained merge target and cascade',async()=>{
  await reset();
  assert.equal((await records.maintain(db,'clinic')).missing,1);
  assert.equal((await records.maintain(db,'clinic',{mode:'apply'})).changed,1);
  assert.equal((await records.maintain(db,'clinic',{mode:'apply'})).changed,0);
  assert.equal((await records.maintain(db,'clinic')).current,1);
  await q('UPDATE clinic_invoices SET patient_id=$1 WHERE id=$2',[fixture.target,fixture.invoice]);
  await q('UPDATE clinic_patients SET merged_into_patient_id=$1 WHERE id=$2',[fixture.target,fixture.patient]);
  assert.equal((await records.maintain(db,'clinic')).current,1);
  await q('DELETE FROM clinic_invoice_lines WHERE id=$1',[fixture.line]);
  assert.equal(await count(),0);
});
test('deleted, voided, merged and cross-scope custody anomalies fail every maintenance mode without silently creating a new copy',async()=>{
  const mutations=[
    f=>q('UPDATE clinic_invoices SET deleted_at=now() WHERE id=$1',[f.invoice]),
    f=>q("UPDATE clinic_invoices SET status='voided' WHERE id=$1",[f.invoice]),
    f=>q('UPDATE clinic_patients SET deleted_at=now() WHERE id=$1',[f.patient]),
    f=>q('UPDATE clinic_patients SET merged_into_patient_id=$1 WHERE id=$2',[f.target,f.patient]),
    f=>q('UPDATE clinic_invoice_lines SET clinic_id=$1 WHERE id=$2',[f.otherClinic,f.line]),
    f=>q('UPDATE clinic_patients SET clinic_id=$1 WHERE id=$2',[f.otherClinic,f.patient]),
  ];
  for(const mutate of mutations){
    await reset();await mutate(fixture);
    for(const mode of ['verify','apply','rotate']) await assert.rejects(records.maintain(db,'clinic',{mode}),deny);
    assert.equal(await count(),0);
  }
});
test('a concurrent parent change between snapshot and parent lock refuses the full write page, no new copy',async()=>{
  await reset();
  // Actual competing connection commits a deletion after the snapshot has
  // selected lines but before the owner page attempts its patient lock.
  let intervened=false;
  const pool={connect:async()=>{
    const c=await db.connect();
    return {release:()=>c.release(),query:async(sql,args)=>{
      if(!intervened&&/FROM public\.clinic_patients/.test(sql)&&/FOR SHARE/.test(sql)){
        intervened=true;await q('UPDATE clinic_patients SET deleted_at=now() WHERE id=$1',[fixture.patient]);
      }
      return c.query(sql,args);
    }};
  }};
  await assert.rejects(records.maintain(pool,'clinic',{mode:'apply'}),deny);
  assert(intervened);assert.equal(await count(),0);
  await assert.rejects(records.maintain(db,'clinic'),deny);
});
