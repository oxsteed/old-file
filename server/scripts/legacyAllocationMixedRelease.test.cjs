'use strict';
// Owner-operated local compatibility proof: reads exact frozen Git blobs,
// invokes both versions of real service/state/guard code, and demonstrates
// why the mixed deployment needs an external maintenance/drain fence. Not CI
// on a shallow checkout, not an app runtime, not a production operation.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const Module=require('node:module');
const path=require('node:path');
const fs=require('node:fs');
const {Pool}=require('pg');
const socket=process.env.LEGACY_MIXED_TEST_SOCKET;
assert.equal(process.env.NODE_ENV,'test');
assert.match(socket||'',/^\/tmp\/oxsteed-legacy-mixed\.[a-zA-Z0-9]+$/);
const pool=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:6});
const repo=path.join(__dirname,'../..');
const oldSha='a103f802b0a4d5c0ab8567be2d4df570ab9e2a02';
const newSha='126b0c8a059b52196bec23582c89ce864b33c7ce';
const files=new Set(['warehouseService','logisticsStateMachine','logisticsTransitionGuards','warehouseAllocationIntegrity']);
function source(sha,name){
 assert.match(sha,/^[0-9a-f]{40}$/);assert.ok(files.has(name));
 const r=spawnSync('git',['-C',repo,'show',`${sha}:server/services/${name}.js`],{encoding:'utf8'});
 assert.equal(r.status,0,`exact ${name} Git blob absent; use full authorized source checkout`);return r.stdout;
}
const audits=[];
function frozenServices(sha,db=pool){
 const loaded=new Map();
 const frozen=name=>{
  if(loaded.has(name))return loaded.get(name).exports;
  const filename=path.join(repo,'server/services',`${name}.js`);
  const m=new Module(filename,module);m.filename=filename;m.paths=Module._nodeModulePaths(path.dirname(filename));
  loaded.set(name,m);const normal=m.require.bind(m);
  m.require=request=>{
   if(request==='../db')return db;
   if(request==='./logisticsAuditService')return {logLogisticsAction(...args){audits.push({sha,args});}};
   if(request.startsWith('./')&&files.has(request.slice(2)))return frozen(request.slice(2));
   return normal(request);
  };
  m._compile(source(sha,name),filename);return m.exports;
 };
 return frozen('warehouseService');
}
const staff=randomUUID(),otherStaff=randomUUID(),buyerA=randomUUID(),buyerB=randomUUID();
const q=(text,params)=>pool.query(text,params);
const migration=fs.readFileSync(require.resolve('../migrations/247_oxsteed_logistics.sql'),'utf8');
const ddl=name=>migration.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+' \\([\\s\\S]*?\\n\\);'))[0];
const pooled=(receipt,qty,participant=1)=>({inventory_receipt_id:receipt,allocated_qty:qty,pooled_order_id:11,
 participant_id:participant,buyer_user_id:participant===1?buyerA:buyerB,buyer_business_id:participant});
const direct=(receipt,qty)=>({inventory_receipt_id:receipt,allocated_qty:qty,buyer_user_id:buyerA,buyer_business_id:1});
const result=p=>p.then(value=>({value}),error=>({error}));
async function waitForBlocked(prefix){
 for(let i=0;i<100;i++){
  const r=await q(`SELECT pid FROM pg_stat_activity WHERE datname=current_database()
    AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE $1`,[prefix+'%']);
  if(r.rows.length===1)return r.rows[0].pid;
  await new Promise(r=>setTimeout(r,8));
 }
 assert.fail('expected real PostgreSQL lock wait did not occur');
}
async function receipt(id,reference,poId,poolId,qty){
 await q(`INSERT INTO inventory_receipts(id,reference,purchase_order_id,pooled_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES($1,$2,$3,$4,1,'reconciled',$5,$5,0,0,$6,now()-interval '2 minutes',now()-interval '1 minute')`,[id,reference,poId,poolId,qty,staff]);
}
before(async()=>{
 await q(`CREATE TYPE inventory_receipt_status AS ENUM('expected','receiving','reconciled','discrepancy','closed');
 CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id int PRIMARY KEY);
 CREATE TABLE warehouses(id int PRIMARY KEY,is_active boolean NOT NULL DEFAULT true);
 CREATE TABLE pooled_orders(id int PRIMARY KEY,status text);
 CREATE TABLE pooled_order_participants(id int PRIMARY KEY,pooled_order_id int,user_id uuid,business_id int,committed_qty int,status text);
 CREATE TABLE shipment_records(id int PRIMARY KEY,purchase_order_id int,pooled_order_id int);
 CREATE TABLE purchase_orders(id int PRIMARY KEY,pooled_order_id int,buyer_user_id uuid,buyer_business_id int,qty_ordered int,status text);
 CREATE TABLE logistics_payment_attempts(id int,subject_type text,purchase_order_id int,participant_id int);
 CREATE TABLE logistics_buyer_quotes(subject_type text,purchase_order_id int,participant_id int,status text,version int,deposit_cents int,final_cents int);
 CREATE TABLE logistics_verified_funding(subject_type text,subject_id int,installment text,net_paid_cents int);`+ddl('inventory_receipts')+ddl('inventory_allocations'));
 await q('INSERT INTO users VALUES($1),($2),($3),($4)',[staff,otherStaff,buyerA,buyerB]);
 await q("INSERT INTO businesses VALUES(1),(2);INSERT INTO warehouses VALUES(1,true);INSERT INTO pooled_orders VALUES(11,'receiving')");
 await q("INSERT INTO pooled_order_participants VALUES(1,11,$1,1,10,'locked'),(2,11,$2,2,10,'locked')",[buyerA,buyerB]);
 await q("INSERT INTO purchase_orders VALUES(43,NULL,$1,1,10,'warehoused'),(44,NULL,$1,1,10,'warehoused'),(45,NULL,$1,1,10,'warehoused')",[buyerA]);
 for(const poId of [43,44,45]){
  await q("INSERT INTO logistics_buyer_quotes VALUES('purchase_order',$1,NULL,'accepted',1,30,70)",[poId]);
  await q("INSERT INTO logistics_verified_funding VALUES('purchase_order',$1,'deposit',30),('purchase_order',$1,'final',70)",[poId]);
 }
 await receipt(1,'MIXED',null,11,10);
 await receipt(2,'REPLAY',43,null,10);
 await receipt(3,'FENCED-INSERT',44,null,10);
 await receipt(4,'FENCED-RELEASE',45,null,10);
});
after(()=>pool.end());

test('exact old writer waits behind new receipt lock then blindly overallocates after lock release',async()=>{
 let opened,resume;const reached=new Promise(r=>{opened=r;}),wait=new Promise(r=>{resume=r;});
 const db={query:(...args)=>pool.query(...args),connect:async()=>{
  const c=await pool.connect();return {query:async(sql,args)=>{
   if(sql.startsWith('INSERT INTO inventory_allocations')){opened();await wait;}
   return c.query(sql,args);
  },release:()=>c.release()};
 }};
 const modern=frozenServices(newSha,db),legacy=frozenServices(oldSha);
 const modernResult=result(modern.createAllocation(pooled(1,6,1),staff));let oldResult;
 try{
  await Promise.race([reached,modernResult.then(r=>assert.fail(r.error?.message||'new writer failed to hold before insert'))]);
  oldResult=result(legacy.createAllocation(pooled(1,6,2),otherStaff));
  assert.ok(await waitForBlocked('INSERT INTO inventory_allocations'));
 }finally{resume();}
 const [a,b]=await Promise.all([modernResult,oldResult]);
 assert.ok(a.value&&b.value);assert.equal((await q('SELECT sum(allocated_qty)::int n FROM inventory_allocations WHERE inventory_receipt_id=1')).rows[0].n,12);
});

test('exact old same-state release replay overwrites new release actor and timestamp',async()=>{
 const modern=frozenServices(newSha),legacy=frozenServices(oldSha);
 const row=await modern.createAllocation(direct(2,1),staff);
 const first=await modern.releaseAllocation(row.id,staff);
 await new Promise(r=>setTimeout(r,12));
 const overwritten=await legacy.releaseAllocation(row.id,otherStaff);
 assert.equal(first.released_by,staff);assert.equal(overwritten.released_by,otherStaff);
 assert.ok(overwritten.released_at>first.released_at);
});

test('transactional SHARE-table fence blocks both exact writers, and canceled/drained requests cannot commit later',async()=>{
 const modern=frozenServices(newSha),legacy=frozenServices(oldSha);
 const first=await modern.createAllocation(direct(4,1),staff);
 const release=await modern.releaseAllocation(first.id,staff);
 const pending=(await q("INSERT INTO inventory_allocations(inventory_receipt_id,buyer_user_id,buyer_business_id,allocated_qty) VALUES(4,$1,1,1) RETURNING id",[buyerA])).rows[0].id;
 const inFlight=await pool.connect(),fence=await pool.connect();
 try{
  // Do not enter maintenance while an earlier uncommitted mutation owns the
  // table write lock. No force/kill on production is authorized by this test.
  await inFlight.query('BEGIN');await inFlight.query("UPDATE inventory_allocations SET notes=notes WHERE id=$1",[first.id]);
  await fence.query('BEGIN');await assert.rejects(fence.query('LOCK TABLE inventory_allocations IN SHARE MODE NOWAIT'),{code:'55P03'});
  await fence.query('ROLLBACK');await inFlight.query('ROLLBACK');
  await fence.query('BEGIN');await fence.query('LOCK TABLE inventory_allocations IN SHARE MODE NOWAIT');
  // Actual SQL writes from BOTH versions queue. Treat a queue as unsafe until
  // the old process has disconnected/drained; cancel each synthetic request
  // and verify no write survived before the maintenance lock is released.
  for(const [invoke,prefix] of [
   [()=>legacy.createAllocation(direct(3,6),otherStaff),'INSERT INTO inventory_allocations'],
   [()=>modern.createAllocation(direct(3,6),staff),'INSERT INTO inventory_allocations'],
   [()=>legacy.releaseAllocation(first.id,otherStaff),'UPDATE inventory_allocations'],
   [()=>modern.releaseAllocation(pending,staff),'UPDATE inventory_allocations'],
  ]){
   const attempt=result(invoke());const pid=await waitForBlocked(prefix);
   assert.equal((await q('SELECT pg_cancel_backend($1) ok',[pid])).rows[0].ok,true);
   assert.equal((await attempt).error?.code,'57014');
  }
  assert.equal((await q('SELECT count(*)::int n FROM inventory_allocations WHERE inventory_receipt_id=3')).rows[0].n,0);
  const original=(await q('SELECT released_by,released_at,status FROM inventory_allocations WHERE id=$1',[first.id])).rows[0];
  assert.equal(original.released_by,release.released_by);assert.equal(original.released_at.toISOString(),release.released_at.toISOString());
  assert.deepEqual((await q('SELECT status,released_by,released_at FROM inventory_allocations WHERE id=$1',[pending])).rows[0],{status:'pending',released_by:null,released_at:null});
  // At this point the test has drained the outstanding old requests and does
  // not issue any more; actual deployment must prove all old writers stopped.
  await fence.query('COMMIT');
 }finally{await fence.query('ROLLBACK').catch(()=>{});await inFlight.query('ROLLBACK').catch(()=>{});fence.release();inFlight.release();}
 const created=await modern.createAllocation(direct(3,6),staff);
 assert.equal(created.allocated_qty,6);assert.equal((await q('SELECT sum(allocated_qty)::int n FROM inventory_allocations WHERE inventory_receipt_id=3')).rows[0].n,6);
 const replay=await modern.releaseAllocation(first.id,otherStaff);assert.equal(replay.released_by,staff);assert.equal(replay.released_at.toISOString(),release.released_at.toISOString());
});
