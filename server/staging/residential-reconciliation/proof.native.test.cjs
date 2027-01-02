'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomUUID:id}=require('node:crypto'),{execFileSync}=require('node:child_process'),{Client}=require('pg');
test('R02 read-only exact scope reconciliation fixture',async t=>{
 assert.equal(process.env.NODE_ENV,'test');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-r02-'))),dir=path.join(root,'data'),bin=process.env.PG16_BIN_DIR;
 assert.ok(path.isAbsolute(bin));fs.chmodSync(root,0o700);
 const run=(f,args)=>execFileSync(path.join(bin,f),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{HOME:root,PATH:'/usr/bin:/bin',LC_ALL:'C'}});
 let started=false;const clients=[];
 async function connect(user='synthetic',database='residential_reconciliation_fixture'){const c=new Client({host:root,port:55441,database,user,ssl:false,connectionTimeoutMillis:3000});await c.connect();clients.push(c);return c;}
 try{
  run('initdb',['-D',dir,'-U','synthetic','-A','trust','--no-locale','--encoding=UTF8']);run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55441 -c shared_buffers=16MB -c jit=off`,'-w','start']);started=true;
  const base=await connect('synthetic','postgres');await base.query('CREATE DATABASE residential_reconciliation_fixture');const db=await connect();
  const {rows:[identity]}=await db.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");
  assert.ok(identity.version>=160000&&identity.version<170000&&fs.realpathSync(identity.directory)===fs.realpathSync(dir)&&identity.address===null);
  for(const f of ['fixture.sql','proof.sql'])await db.query(fs.readFileSync(path.join(__dirname,f),'utf8'));

  const a=await connect('residential_a'),b=await connect('residential_b');
  const [lease,resident,facility,unit,contract,period,rent,utility,meter]=Array.from({length:9},id);
  await db.query("INSERT INTO r02.scope VALUES($1,$2,'residential_a',$3,$4,$5,'HTG','2040-01-01','2041-01-01',true)",[lease,resident,facility,unit,contract]);
  await db.query("INSERT INTO r02.period VALUES($1,$2,'2040-01-01','2040-02-01','2040-02-05',true)",[period,lease]);
  const charge=(charge,kind,total)=>db.query("INSERT INTO r02.charge_evidence VALUES($1,$2,$3,$4,$5,'HTG',$6,$7,$8,$9)",[charge,period,lease,resident,facility,contract,kind,total,id()]);
  await charge(rent,'rent','9007');await charge(utility,'utility','165');
  await db.query("INSERT INTO r02.meter_evidence VALUES($1,$2,$3,$4,$5,'2040-01-01','2040-02-01',110,125,$6,11,false,true)",[utility,lease,facility,unit,meter,id()]);
  const receipt=(charge,amount,match=true,currency='HTG',who=resident)=>db.query("INSERT INTO r02.observed_receipt VALUES($1,$2,$3,$4,$5,$6,$7,'2040-02-04')",[id(),charge,lease,who,currency,amount,match]);
  await receipt(rent,'3001');await receipt(rent,'1002');
  const reconcile=async (client,date='2040-02-06',p=period,l=lease)=>{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   try{return (await client.query('SELECT r02.reconcile($1,$2,$3) result',[l,p,date])).rows[0].result;}
   finally{await client.query('ROLLBACK');}
  };
  const deny=(p,code='23514')=>assert.rejects(p,{code});
  await deny(b.query('SELECT * FROM r02.observed_receipt'),'42501');
  await deny(a.query('DELETE FROM r02.charge_evidence'),'42501');
  await deny(a.query("SELECT r02.reconcile($1,$2,'2040-02-06')",[lease,period]),'42501');
  await deny(reconcile(b),'42501');await deny(reconcile(a,'2040-02-06',id()),'42501');
  let r=await reconcile(a);assert.equal(r.rentEvidenceMinor,'9007');assert.equal(r.utilityEvidenceMinor,'165');assert.equal(r.matchedReceiptEvidenceMinor,'4003');assert.equal(r.unmatchedEvidenceMinor,'5169');assert.equal(r.pastDueEvidenceMinor,'5169');assert.equal(r.observedLinesConsistent,true);assert.equal(r.periodCompletenessEstablished,false);assert.equal(r.settlementAuthority,false);assert.equal(r.collectionAuthority,false);assert.equal(r.occupancyAuthority,false);
  r=await reconcile(a,'2040-02-05');assert.equal(r.pastDueEvidenceMinor,'0');
  await db.query("UPDATE r02.meter_evidence SET disputed=true WHERE charge_id=$1",[utility]);r=await reconcile(a);assert.equal(r.disputedLines,1);assert.equal(r.utilityEvidenceMinor,'0');assert.equal(r.observedLinesConsistent,false);assert.equal(r.unmatchedEvidenceMinor,'5004');
  await db.query("UPDATE r02.meter_evidence SET disputed=false,end_reading=124 WHERE charge_id=$1",[utility]);r=await reconcile(a);assert.equal(r.unknownLines,1);assert.equal(r.observedLinesConsistent,false);
  await db.query("UPDATE r02.meter_evidence SET end_reading=125 WHERE charge_id=$1",[utility]);
  await receipt(utility,'500',false);r=await reconcile(a);assert.equal(r.unknownLines,1);assert.equal(r.observedLinesConsistent,false);
  await db.query('DELETE FROM r02.observed_receipt WHERE charge_id=$1',[utility]);await receipt(utility,'166');r=await reconcile(a);assert.equal(r.unknownLines,1);
  await db.query('DELETE FROM r02.observed_receipt WHERE charge_id=$1',[utility]);await receipt(utility,'165',true,'USD');r=await reconcile(a);assert.equal(r.unknownLines,1);
  await db.query('DELETE FROM r02.observed_receipt WHERE charge_id=$1',[utility]);await receipt(utility,'165',true,'HTG',id());r=await reconcile(a);assert.equal(r.unknownLines,1);
  await db.query('DELETE FROM r02.observed_receipt WHERE charge_id=$1',[utility]);
  await db.query('UPDATE r02.charge_evidence SET contract=$2 WHERE id=$1',[utility,id()]);await deny(reconcile(a));await db.query('UPDATE r02.charge_evidence SET contract=$2 WHERE id=$1',[utility,contract]);
  await db.query("INSERT INTO r02.period VALUES($1,$2,'2040-01-15','2040-02-15','2040-02-20',true)",[id(),lease]);await deny(reconcile(a));await db.query('DELETE FROM r02.period WHERE id<>$1',[period]);
  const duplicate=id();await charge(duplicate,'rent','9007');r=await reconcile(a);assert.equal(r.unknownLines,2);assert.equal(r.rentEvidenceMinor,'0');assert.equal(r.periodCompletenessEstablished,false);
  await db.query('UPDATE r02.scope SET retained=false WHERE lease_id=$1',[lease]);await deny(reconcile(a),'42501');
 }finally{for(const c of clients.reverse())await c.end().catch(()=>{});if(started)run('pg_ctl',['-D',dir,'-m','immediate','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
