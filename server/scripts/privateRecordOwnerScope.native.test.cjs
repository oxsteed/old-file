'use strict';
// Exact staged DDL; minimal disposable native PG16 schema, no real record,
// provider or credentials. Only fixture-scoped gates are substituted.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto');
const bin=process.env.PRIVATE_RECORD_SCOPE_NATIVE_PG_BIN;
const keyring=require('../utils/encryptionKeyring');
const literal=require('../security/privateRecordActivation');
const gate=Object.fromEntries(Object.entries(literal).map(([k,v])=>[k,{...v}]));
const file=require.resolve('../security/privateRecordActivation');
require.cache[file]={id:file,filename:file,loaded:true,exports:gate};
const records=require('../security/privateRecords');
const denied={code:'PRIVATE_RECORD_UNAVAILABLE'};
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const names=['clinic','filing','payout'];
test('all actual gates OFF and proof refuses before connecting',async()=>{
 for(const n of names)a.deepEqual(literal[n],{dualWrite:false,strictRead:false,ownerMaintenance:false});
 let calls=0;const pool={connect(){calls++;throw Error('unexpected');}};
 for(const n of names)await a.rejects(records.verifyAll(pool,n),denied);
 a.equal(calls,0);
});
test('native exact scoped catalog and one snapshot: bounded, restricted, fail-closed, no IDs or values', {skip:!bin,timeout:120000},async()=>{
 const {Pool}=require(process.env.PRIVATE_RECORD_SCOPE_NATIVE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'private-record-scope-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,admin,runner;
 const prior=Object.fromEntries(['OXSTEED_KEK','OXSTEED_DEK_KEYRING','ENCRYPTION_KEY'].map(k=>[k,process.env[k]]));
 try{
   process.env.OXSTEED_KEK='a1'.repeat(32);delete process.env.ENCRYPTION_KEY;
   process.env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'fixture'}));
   for(const n of names)Object.assign(gate[n],{dualWrite:true,strictRead:true,ownerMaintenance:true});
   a(path.isAbsolute(bin));run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
   run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=8`,'-w','start']);started=true;
   admin=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:2});
   await admin.query(`CREATE ROLE fixture_private LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT;
    CREATE TABLE clinic_patients(id uuid PRIMARY KEY,clinic_id uuid NOT NULL,deleted_at timestamptz,merged_into_patient_id uuid);
    CREATE TABLE clinic_invoices(id uuid PRIMARY KEY,clinic_id uuid NOT NULL,patient_id uuid NOT NULL REFERENCES clinic_patients(id),status text NOT NULL,deleted_at timestamptz);
    CREATE TABLE clinic_invoice_lines(id uuid PRIMARY KEY,clinic_id uuid NOT NULL,invoice_id uuid NOT NULL,line_type text NOT NULL,dispense_id uuid,medication_id uuid,lab_order_id uuid,description text NOT NULL);
    CREATE TABLE w9_records(id serial PRIMARY KEY,user_id uuid,year_applicable integer NOT NULL,signed_at timestamptz NOT NULL,legal_name varchar(255) NOT NULL,business_name varchar(255),tax_classification varchar(50) NOT NULL,ssn_last4 varchar(4));
    CREATE TABLE payout_methods(id uuid PRIMARY KEY,helper_id uuid NOT NULL,method_type varchar(50) NOT NULL,account_holder_name varchar(255),account_last_four varchar(4),paypal_email varchar(255));
    CREATE TABLE unrelated_sensitive(id integer PRIMARY KEY,value text);`);
   await admin.query(fs.readFileSync(path.resolve(__dirname,'../staging/clinic-w9-payout-private/20270101113500_clinic_w9_payout_private.sql'),'utf8'));
   await admin.query(`GRANT SELECT ON clinic_patients,clinic_invoices,clinic_invoice_lines,w9_records,payout_methods,clinic_invoice_line_private,w9_filing_private,payout_method_owner_private TO fixture_private;`);
   runner=new Pool({host:socket,port,user:'fixture_private',database:'postgres',max:1});
   await admin.query('INSERT INTO clinic_patients(id,clinic_id) VALUES($1,$2)',[id(101),owner]);
   await admin.query("INSERT INTO clinic_invoices(id,clinic_id,patient_id,status) VALUES($1,$2,$3,'draft')",[id(100),owner,id(101)]);
   for(let n=1;n<=2;n++){
     await admin.query("INSERT INTO clinic_invoice_lines VALUES($1,$2,$3,'consultation',NULL,NULL,NULL,$4)",[id(n),owner,id(100),'synthetic clinic']);
     await admin.query("INSERT INTO w9_records(user_id,year_applicable,signed_at,legal_name,business_name,tax_classification,ssn_last4) VALUES($1,2026,now(),'synthetic tax',NULL,'individual','0017')",[owner]);
     await admin.query("INSERT INTO payout_methods VALUES($1,$2,'paypal','synthetic name','0017','synthetic@example.invalid')",[id(n),owner]);
   }
   await a.rejects(records.verifyAll(admin,'filing'),denied);
   await a.rejects(runner.query('SELECT * FROM unrelated_sensitive'),{code:'42501'});
   for(const n of names){
     let proof=await records.verifyAll(runner,n,{maxRows:1,batchSize:1});
     a.deepEqual(proof,{checked:1,current:0,retired:0,missing:1,invalid:0,complete:false,ready:false});
     a.equal((await records.maintain(admin,n,{mode:'apply'})).changed,2);
     proof=await records.verifyAll(runner,n,{batchSize:1});
     a.deepEqual(proof,{checked:2,current:2,retired:0,missing:0,invalid:0,complete:true,ready:true});
     a(!JSON.stringify(proof).includes('synthetic'));
   }
   // Clinic retained-custody closure applies to the whole-scope proof, not
   // just paged owner writes or the runtime billed-line reader.
   await admin.query('UPDATE clinic_patients SET deleted_at=now() WHERE id=$1',[id(101)]);
   await a.rejects(records.verifyAll(runner,'clinic'),denied);
   await admin.query('UPDATE clinic_patients SET deleted_at=NULL WHERE id=$1',[id(101)]);
   a.equal((await records.verifyAll(runner,'clinic')).ready,true);
   // Exact owner mismatch and cross-row ciphertext never count ready; corrupt
   // companion is not overwritten by missing-only repair.
   await admin.query('UPDATE payout_methods SET helper_id=$1 WHERE id=$2',[other,id(2)]);
   a.equal((await records.verifyAll(runner,'payout')).invalid,1);
   await a.rejects(records.maintain(admin,'payout',{mode:'apply'}),denied);
   await admin.query('UPDATE payout_methods SET helper_id=$1 WHERE id=$2',[owner,id(2)]);
   // PUBLIC column grant is rejected even when relation ACL is intact.
   await admin.query('GRANT SELECT(legal_name_encrypted) ON w9_filing_private TO PUBLIC');
   await a.rejects(records.verifyAll(runner,'filing'),denied);await a.rejects(records.maintain(admin,'filing'),denied);
   await admin.query('REVOKE SELECT(legal_name_encrypted) ON w9_filing_private FROM PUBLIC');
   // Wrong schema: inherited child can introduce a missed row, and missing
   // validated cascade FK allows orphans; both refuse before proof/repair.
   await admin.query('CREATE TABLE bad_inherit() INHERITS(payout_method_owner_private)');
   await a.rejects(records.verifyAll(runner,'payout'),denied);
   await admin.query('DROP TABLE bad_inherit');
   await admin.query('ALTER TABLE w9_filing_private DROP CONSTRAINT w9_filing_private_record_id_fkey');
   await a.rejects(records.verifyAll(runner,'filing'),denied);
   await admin.query('ALTER TABLE w9_filing_private ADD FOREIGN KEY(record_id) REFERENCES w9_records(id) ON DELETE CASCADE');
   await admin.query('ALTER TABLE w9_records ENABLE ROW LEVEL SECURITY; CREATE POLICY deny_w9 ON w9_records FOR SELECT TO fixture_private USING(false)');
   await a.rejects(records.verifyAll(runner,'filing'),denied);
   await admin.query('ALTER TABLE w9_records DISABLE ROW LEVEL SECURITY');
   const c=await admin.connect();
   try{
     await c.query("SET session_replication_role='replica'");
     await a.rejects(records.maintain({connect:async()=>({query:c.query.bind(c),release(){}})},'filing'),denied);
     await c.query("SET session_replication_role='origin'");
   }finally{c.release();}
   a.equal((await records.verifyAll(runner,'filing')).ready,true);
 }finally{
   if(runner)await runner.end();if(admin)await admin.end();
   if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}
   fs.rmSync(root,{recursive:true,force:true});
   for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
   for(const n of names)Object.assign(gate[n],literal[n]);
 }
});
