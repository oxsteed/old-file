'use strict';
const { test,before,after }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const socket=process.env.LEGACY_ALLOCATION_TEST_SOCKET;
assert.equal(process.env.NODE_ENV,'test');
assert.match(socket||'',/^\/tmp\/oxsteed-legacy-allocation\.[a-zA-Z0-9]+$/);
const pool=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:5});
const staff=randomUUID(),otherStaff=randomUUID(),buyerA=randomUUID(),buyerB=randomUUID();
function inject(name,exports){
 const resolved=require.resolve(name);
 require.cache[resolved]={id:resolved,filename:resolved,loaded:true,exports};
}
inject('../db',pool);
const audits=[];
inject('../services/logisticsAuditService',{logLogisticsAction(...args){audits.push(args);}});
const controller=require('../controllers/logisticsWarehouseController');
const service=require('../services/warehouseService');
const migration=fs.readFileSync(require.resolve('../migrations/247_oxsteed_logistics.sql'),'utf8');
const ddl=name=>migration.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+' \\([\\s\\S]*?\\n\\);'))[0];
async function submit(body,userId=staff){
 let result;
 const res={status(code){assert.equal(code,201);return this;},json(data){result=data.data;}};
 await controller.createAllocation({user:{id:userId},body},res,e=>{throw e;});
 return result;
}
const query=(text,params)=>pool.query(text,params);
const direct=(receipt,qty)=>({inventory_receipt_id:receipt,allocated_qty:qty,buyer_user_id:buyerA,buyer_business_id:1});
const pooled=(receipt,qty,participant=1)=>({inventory_receipt_id:receipt,allocated_qty:qty,pooled_order_id:11,
 participant_id:participant,buyer_user_id:participant===1?buyerA:buyerB,buyer_business_id:participant});

before(async()=>{
 // Exact legacy receipt/allocation tables from migration 247. Minimal parent
 // and funding tables are synthetic fixtures; authorization is exercised at
 // the controller/service boundary, not actual account authentication.
 await query(`
 CREATE TYPE inventory_receipt_status AS ENUM('expected','receiving','reconciled','discrepancy','closed');
 CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id int PRIMARY KEY);
 CREATE TABLE warehouses(id int PRIMARY KEY,is_active boolean NOT NULL DEFAULT true);
 CREATE TABLE pooled_orders(id int PRIMARY KEY,status text);
 CREATE TABLE pooled_order_participants(id int PRIMARY KEY,pooled_order_id int,user_id uuid,business_id int,committed_qty int,status text);
 CREATE TABLE shipment_records(id int PRIMARY KEY,purchase_order_id int,pooled_order_id int);
 CREATE TABLE purchase_orders(id int PRIMARY KEY,pooled_order_id int,buyer_user_id uuid,buyer_business_id int,qty_ordered int,status text);
 CREATE TABLE logistics_payment_attempts(id int,subject_type text,purchase_order_id int,participant_id int);
 CREATE TABLE logistics_buyer_quotes(subject_type text,purchase_order_id int,participant_id int,status text,version int,deposit_cents int,final_cents int);
 CREATE TABLE logistics_verified_funding(subject_type text,subject_id int,installment text,net_paid_cents int);
 `+ddl('inventory_receipts')+ddl('inventory_allocations'));
 await query('INSERT INTO users VALUES($1),($2),($3),($4)',[staff,otherStaff,buyerA,buyerB]);
 await query("INSERT INTO businesses VALUES(1),(2);INSERT INTO warehouses VALUES(1,true),(2,false);INSERT INTO pooled_orders VALUES(11,'receiving'),(12,'receiving')");
 await query("INSERT INTO pooled_order_participants VALUES(1,11,$1,1,10,'locked'),(2,11,$2,2,10,'locked'),(3,12,$1,1,10,'locked')",[buyerA,buyerB]);
 await query("INSERT INTO purchase_orders VALUES(42,NULL,$1,1,3,'warehoused'),(43,NULL,$1,1,10,'warehoused'),(44,NULL,$1,1,20,'warehoused'),(45,NULL,$1,1,20,'warehoused')",[buyerA]);
 await query("INSERT INTO logistics_buyer_quotes VALUES('purchase_order',42,NULL,'accepted',1,30,70),('purchase_order',43,NULL,'accepted',1,30,70),('purchase_order',44,NULL,'accepted',1,30,70),('pooled_participant',NULL,1,'accepted',1,30,70)");
 await query("INSERT INTO logistics_verified_funding VALUES('purchase_order',42,'deposit',30),('purchase_order',42,'final',70),('purchase_order',43,'deposit',30),('purchase_order',43,'final',70),('purchase_order',44,'deposit',30),('purchase_order',44,'final',70),('pooled_participant',1,'deposit',30),('pooled_participant',1,'final',70)");
 await query(`INSERT INTO inventory_receipts(id,reference,purchase_order_id,pooled_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at,storage_location) VALUES
 (1,'POOL',NULL,11,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute','A1'),
 (2,'UNINSPECTED',42,NULL,1,'expected',3,0,0,0,NULL,NULL,NULL,NULL),
 (3,'STORAGE',NULL,NULL,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute','A1'),
 (4,'DIRECT',43,NULL,1,'reconciled',10,8,2,2,$1,now()-interval '2 minutes',now()-interval '1 minute','A2'),
 (5,'DIRECT2',43,NULL,1,'reconciled',5,5,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute','A2'),
 (6,'BAD-HISTORY',44,NULL,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute','A3'),
 (7,'INACTIVE',45,NULL,2,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute','A4')`,[staff]);
 // Historical rows intentionally bypass new service validation. A funded
 // but uninspected pending allocation must not become a physical release.
 await query("INSERT INTO inventory_allocations(inventory_receipt_id,buyer_user_id,buyer_business_id,allocated_qty) VALUES(2,$1,1,1),(6,$1,1,-1)",[buyerA]);
});
after(()=>pool.end());

test('competing six-unit requests for a ten-unit pooled receipt cannot both commit',async()=>{
 const results=await Promise.allSettled([submit(pooled(1,6,1)),submit(pooled(1,6,2),otherStaff)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.find(x=>x.status==='rejected').reason.code,'allocation_stock_unavailable');
 const rows=(await query('SELECT allocated_qty FROM inventory_allocations WHERE inventory_receipt_id=1')).rows;
 assert.deepEqual(rows,[{allocated_qty:6}]);
});

test('negative, zero, fractional, noninteger and unsafe quantities fail at actual API and service entry points',async()=>{
 for(const qty of [-1,'-1',0,'0',1.5,'1.5','1e2',' 1 ',true,[],null,2147483648]){
   await assert.rejects(submit(direct(4,qty)),{statusCode:400,code:'validation_failed'});
   await assert.rejects(service.createAllocation(direct(4,qty),staff),{statusCode:400,code:'validation_failed'});
 }
 assert.equal((await query('SELECT count(*)::int n FROM inventory_allocations WHERE inventory_receipt_id=4')).rows[0].n,0);
});

test('funded but uninspected historical allocation remains pending',async()=>{
 const row=(await query('SELECT id FROM inventory_allocations WHERE inventory_receipt_id=2')).rows[0];
 await assert.rejects(service.releaseAllocation(row.id,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_receipt_unready');
 const saved=(await query('SELECT status,released_at,released_by FROM inventory_allocations WHERE id=$1',[row.id])).rows[0];
 assert.deepEqual(saved,{status:'pending',released_at:null,released_by:null});
});

test('accepted net quantity excludes damaged units, with exact request replay and immutable released evidence',async()=>{
 await assert.rejects(submit(direct(4,7)),{code:'allocation_stock_unavailable'});
 const req=direct(4,'6');
 const [a,b]=await Promise.all([submit(req),submit(req)]);
 assert.equal(a.id,b.id);assert.equal(a.allocated_qty,6);
 await assert.rejects(submit(direct(4,5)),{code:'allocation_conflict'});
 const releaseAuditBefore=audits.filter(x=>x[0]==='inventory_allocation'&&x[2]==='released').length;
 const first=await service.releaseAllocation(a.id,staff);
 await new Promise(r=>setTimeout(r,12));
 const replay=await service.releaseAllocation(a.id,otherStaff);
 assert.equal(first.status,'released');assert.equal(first.released_by,staff);
 assert.equal(replay.released_by,staff);assert.equal(replay.released_at.toISOString(),first.released_at.toISOString());
 assert.equal(audits.filter(x=>x[0]==='inventory_allocation'&&x[2]==='released').length,releaseAuditBefore+1);
});

test('receipt and subject identity are authoritative: storage, inactive warehouse and cross-order funding refused',async()=>{
 await assert.rejects(submit({inventory_receipt_id:3,allocated_qty:1}),{code:'allocation_procurement_scope'});
 await assert.rejects(submit(direct(7,1)),{code:'allocation_receipt_unready'});
 await assert.rejects(submit({...pooled(1,1),participant_id:3}),{code:'allocation_procurement_scope'});
 await assert.rejects(submit({...direct(5,1),buyer_user_id:buyerB}),{code:'allocation_procurement_scope'});
 await assert.rejects(submit({...direct(5,1),participant_id:1,pooled_order_id:11}),{code:'allocation_procurement_scope'});
 await assert.rejects(submit(direct(5,5)),{code:'allocation_stock_unavailable'}); // PO 43 already allocated six of ten
});

test('negative or overallocated historical balances cannot fund another allocation or release',async()=>{
 const historical=(await query('SELECT id FROM inventory_allocations WHERE inventory_receipt_id=6')).rows[0];
 await assert.rejects(submit(direct(6,1)),{code:'allocation_stock_unavailable'});
 await assert.rejects(service.releaseAllocation(historical.id,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_stock_unavailable');
});

test('independent receipts for one procurement order serialize at the shared commitment',async()=>{
 await query("INSERT INTO purchase_orders VALUES(46,NULL,$1,1,10,'warehoused')",[buyerA]);
 await query(`INSERT INTO inventory_receipts(id,reference,purchase_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
  VALUES(8,'SPLIT1',46,1,'reconciled',6,6,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute'),
        (9,'SPLIT2',46,1,'reconciled',6,6,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 const pair=await Promise.allSettled([submit(direct(8,6)),submit(direct(9,6),otherStaff)]);
 assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(pair.find(x=>x.status==='rejected').reason.code,'allocation_stock_unavailable');
 assert.equal((await query('SELECT sum(allocated_qty)::int n FROM inventory_allocations WHERE inventory_receipt_id IN (8,9)')).rows[0].n,6);
 const row=pair.find(x=>x.status==='fulfilled').value;
 // Valid receipt is not itself money authorization: no accepted funding for PO 46.
 await assert.rejects(service.releaseAllocation(row.id,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='final_balance_not_collected');
 await query("UPDATE purchase_orders SET status='cancelled' WHERE id=46");
 await assert.rejects(service.releaseAllocation(row.id,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_procurement_scope');
 assert.equal((await query('SELECT status FROM inventory_allocations WHERE id=$1',[row.id])).rows[0].status,'pending');
});

test('released stock remains committed and a reopened dispute cannot rewrite or release it again',async()=>{
 const {applyTransition}=require('../services/logisticsStateMachine');
 const row=(await query('SELECT * FROM inventory_allocations WHERE inventory_receipt_id=4')).rows[0];
 assert.equal(row.status,'released');
 // A generic state-machine caller may flag a dispute but never mutate
 // original physical evidence, even if it can invoke a transition.
 const forged=await applyTransition(pool,{entityType:'inventory_allocation',id:row.id,to:'disputed',
   actorUserId:otherStaff,set:{released_by:otherStaff}});
 assert.equal(forged.ok,false);assert.equal(forged.blocker.code,'allocation_release_evidence_invalid');
 assert.equal((await applyTransition(pool,{entityType:'inventory_allocation',id:row.id,to:'disputed',actorUserId:staff})).ok,true);
 assert.equal((await applyTransition(pool,{entityType:'inventory_allocation',id:row.id,to:'pending',actorUserId:staff})).ok,true);
 await assert.rejects(service.releaseAllocation(row.id,otherStaff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_already_released');
 const saved=(await query('SELECT status,released_at,released_by FROM inventory_allocations WHERE id=$1',[row.id])).rows[0];
 assert.equal(saved.status,'pending');assert.equal(saved.released_by,row.released_by);assert.equal(saved.released_at.toISOString(),row.released_at.toISOString());
 await assert.rejects(submit(direct(5,5)),{code:'allocation_stock_unavailable'});
});

test('an already overallocated historical receipt and a wrong-buyer funded row cannot release',async()=>{
 await query("INSERT INTO inventory_receipts(id,reference,purchase_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at) VALUES(10,'OVER',44,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute'),(11,'WRONG',42,1,'reconciled',3,3,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')",[staff]);
 const over=(await query('INSERT INTO inventory_allocations(inventory_receipt_id,buyer_user_id,buyer_business_id,allocated_qty) VALUES(10,$1,1,6),(10,$1,1,6) RETURNING id',[buyerA])).rows[0].id;
 const wrong=(await query('INSERT INTO inventory_allocations(inventory_receipt_id,buyer_user_id,buyer_business_id,allocated_qty) VALUES(11,$1,2,1) RETURNING id',[buyerB])).rows[0].id;
 await assert.rejects(service.releaseAllocation(over,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_stock_unavailable');
 await assert.rejects(service.releaseAllocation(wrong,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_procurement_scope');
 assert.equal((await query('SELECT count(*)::int n FROM inventory_allocations WHERE id=ANY($1::int[]) AND status=\'pending\' AND released_at IS NULL',[[over,wrong]])).rows[0].n,2);
});

test('completed pooled supplier PO can still distribute to its active exact participant; terminal member cannot receive a new commitment',async()=>{
 await query("INSERT INTO purchase_orders VALUES(47,11,NULL,NULL,10,'fulfilled')");
 await query("INSERT INTO shipment_records VALUES(1,47,11),(2,NULL,12)");
 await query(`INSERT INTO inventory_receipts(id,reference,shipment_id,purchase_order_id,pooled_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES(12,'POOLED-PO',1,47,11,1,'reconciled',2,2,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute'),
 (13,'BAD-SHIP',2,47,11,1,'reconciled',2,2,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 // Both pooled participants retain at least four units of original demand
 // irrespective of which earlier six-unit race they won.
 const row=await submit(pooled(12,1,1));
 assert.equal(row.pooled_order_id,11);assert.equal(row.participant_id,1);
 await assert.rejects(submit(pooled(13,1,2)),{code:'allocation_procurement_scope'});
 await query("UPDATE pooled_order_participants SET status='fulfilled' WHERE id=1");
 await assert.rejects(service.releaseAllocation(row.id,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_procurement_scope');
 assert.equal((await query('SELECT status FROM inventory_allocations WHERE id=$1',[row.id])).rows[0].status,'pending');
});

test('historical direct-PO allocations with a wrong participant cannot disappear from cross-receipt demand',async()=>{
 await query("INSERT INTO purchase_orders VALUES(50,NULL,$1,1,10,'warehoused')",[buyerA]);
 await query(`INSERT INTO inventory_receipts(id,reference,purchase_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES(14,'HIST-DIRECT',50,1,'reconciled',6,6,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute'),
       (15,'HIST-DIRECT-NEW',50,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 // An old writer retained apparently paid physical release under an unrelated
 // participant on this direct order. Filtering participant_id IS NULL must not
 // make those six units disappear from its original procurement commitment.
 await query(`INSERT INTO inventory_allocations(inventory_receipt_id,pooled_order_id,participant_id,buyer_user_id,buyer_business_id,allocated_qty,status,released_by,released_at)
 VALUES(14,11,1,$1,1,6,'released',$2,now()-interval '1 minute')`,[buyerA,staff]);
 await assert.rejects(submit(direct(15,10)),{code:'allocation_procurement_scope'});
 assert.equal((await query('SELECT sum(allocated_qty)::int n FROM inventory_allocations WHERE inventory_receipt_id IN (14,15)')).rows[0].n,6);
});

test('a funded correct direct allocation cannot release beside malformed local historical buyer evidence',async()=>{
 await query("INSERT INTO purchase_orders VALUES(51,NULL,$1,1,10,'warehoused')",[buyerA]);
 await query("INSERT INTO logistics_buyer_quotes VALUES('purchase_order',51,NULL,'accepted',1,30,70);INSERT INTO logistics_verified_funding VALUES('purchase_order',51,'deposit',30),('purchase_order',51,'final',70)");
 await query(`INSERT INTO inventory_receipts(id,reference,purchase_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES(16,'LOCAL-BAD',51,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 const right=(await query('INSERT INTO inventory_allocations(inventory_receipt_id,buyer_user_id,buyer_business_id,allocated_qty) VALUES(16,$1,1,2) RETURNING id',[buyerA])).rows[0].id;
 await query("INSERT INTO inventory_allocations(inventory_receipt_id,buyer_user_id,buyer_business_id,allocated_qty,status) VALUES(16,$1,2,1,'disputed')",[buyerB]);
 await assert.rejects(service.releaseAllocation(right,staff),e=>e.code==='transition_guard_blocked'&&e.details.blocker.code==='allocation_procurement_scope');
 assert.deepEqual((await query('SELECT status,released_by,released_at FROM inventory_allocations WHERE id=$1',[right])).rows[0],{status:'pending',released_by:null,released_at:null});
});

test('an unattributed historical pooled allocation cannot vanish from pooled demand or permit another buyer release',async()=>{
 await query("INSERT INTO pooled_orders VALUES(51,'receiving')");
 await query("INSERT INTO pooled_order_participants VALUES(51,51,$1,1,10,'locked'),(52,51,$2,2,10,'locked')",[buyerA,buyerB]);
 await query(`INSERT INTO inventory_receipts(id,reference,pooled_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES(17,'HIST-POOL',51,1,'reconciled',6,6,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute'),
       (18,'HIST-POOL-NEW',51,1,'reconciled',12,12,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 await query(`INSERT INTO inventory_allocations(inventory_receipt_id,pooled_order_id,buyer_user_id,buyer_business_id,allocated_qty,status,released_by,released_at)
 VALUES(17,51,$1,1,6,'delivered',$2,now()-interval '1 minute')`,[buyerA,staff]);
 await assert.rejects(submit({inventory_receipt_id:18,allocated_qty:10,pooled_order_id:51,participant_id:51,buyer_user_id:buyerA,buyer_business_id:1}),{code:'allocation_procurement_scope'});
 await assert.rejects(submit({inventory_receipt_id:18,allocated_qty:1,pooled_order_id:51,participant_id:52,buyer_user_id:buyerB,buyer_business_id:2}),{code:'allocation_procurement_scope'});
 assert.equal((await query('SELECT count(*)::int n FROM inventory_allocations WHERE inventory_receipt_id=18')).rows[0].n,0);
});

test('valid pooled histories of another fulfilled participant stay counted locally without blocking exact replay',async()=>{
 await query("INSERT INTO pooled_orders VALUES(52,'receiving')");
 await query("INSERT INTO pooled_order_participants VALUES(53,52,$1,1,10,'locked'),(54,52,$2,2,10,'fulfilled')",[buyerA,buyerB]);
 await query(`INSERT INTO inventory_receipts(id,reference,pooled_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES(19,'POOL-VALID',52,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 await query(`INSERT INTO inventory_allocations(inventory_receipt_id,pooled_order_id,participant_id,buyer_user_id,buyer_business_id,allocated_qty,status,released_by,released_at)
 VALUES(19,52,54,$1,2,6,'delivered',$2,now()-interval '1 minute')`,[buyerB,staff]);
 const req={inventory_receipt_id:19,allocated_qty:4,pooled_order_id:52,participant_id:53,buyer_user_id:buyerA,buyer_business_id:1};
 await assert.rejects(submit({...req,allocated_qty:5}),{code:'allocation_stock_unavailable'});
 const first=await submit(req),replay=await submit(req,otherStaff);
 assert.equal(first.id,replay.id);assert.equal((await query('SELECT sum(allocated_qty)::int n FROM inventory_allocations WHERE inventory_receipt_id=19')).rows[0].n,10);
});

test('pooled history cannot borrow a participant from another campaign or contradict its receipt linkage',async()=>{
 await query("INSERT INTO pooled_orders VALUES(53,'receiving'),(54,'receiving')");
 await query("INSERT INTO pooled_order_participants VALUES(55,53,$1,1,10,'locked'),(56,54,$2,2,10,'locked')",[buyerA,buyerB]);
 await query(`INSERT INTO inventory_receipts(id,reference,pooled_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES(21,'POOL-CROSS-HISTORY',53,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute'),
       (22,'POOL-CROSS-NEW',53,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 await query(`INSERT INTO inventory_allocations(inventory_receipt_id,pooled_order_id,participant_id,buyer_user_id,buyer_business_id,allocated_qty,status)
 VALUES(21,54,56,$1,2,1,'pending')`,[buyerB]);
 const req={inventory_receipt_id:22,allocated_qty:1,pooled_order_id:53,participant_id:55,buyer_user_id:buyerA,buyer_business_id:1};
 await assert.rejects(submit(req),{code:'allocation_procurement_scope'});
 assert.equal((await query('SELECT count(*)::int n FROM inventory_allocations WHERE inventory_receipt_id=22')).rows[0].n,0);
});

test('existing payment-attempt→subject lock inversion aborts release atomically rather than bypass funding',async()=>{
 const {applyTransition}=require('../services/logisticsStateMachine');
 await query("INSERT INTO purchase_orders VALUES(52,NULL,$1,1,10,'warehoused')",[buyerA]);
 await query("INSERT INTO logistics_buyer_quotes VALUES('purchase_order',52,NULL,'accepted',1,30,70);INSERT INTO logistics_verified_funding VALUES('purchase_order',52,'deposit',30),('purchase_order',52,'final',70);INSERT INTO logistics_payment_attempts VALUES(100,'purchase_order',52,NULL)");
 await query(`INSERT INTO inventory_receipts(id,reference,purchase_order_id,warehouse_id,status,expected_qty,received_qty,damaged_qty,shortage_qty,received_by,received_at,reconciled_at)
 VALUES(20,'LOCK-INVERSION',52,1,'reconciled',10,10,0,0,$1,now()-interval '2 minutes',now()-interval '1 minute')`,[staff]);
 const alloc=await submit(direct(20,1));
 const other=await pool.connect();
 const releasePool={connect:async()=>{
   const c=await pool.connect();await c.query("SET deadlock_timeout='350ms'");
   return {query:(...args)=>c.query(...args),release:()=>c.release(true)};
 }};
 let attempted;
 try{
   await other.query('BEGIN');await other.query("SET LOCAL deadlock_timeout='5s'");
   // Mirrors the existing signed settlement writer: lock payment attempt
   // first, then later update the payable subject. No real webhook/provider.
   await other.query('SELECT id FROM logistics_payment_attempts WHERE id=100 FOR UPDATE');
   attempted=applyTransition(releasePool,{entityType:'inventory_allocation',id:alloc.id,to:'released',actorUserId:staff,set:{released_by:staff},nowColumns:['released_at']})
     .then(result=>({result}),error=>({error}));
   let waiting=false;
   for(let i=0;i<25&&!waiting;i++){
     const r=await query(`SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database()
       AND query LIKE 'SELECT id FROM logistics_payment_attempts WHERE subject_type=%' AND wait_event_type='Lock'`);
     waiting=r.rows[0].n===1;if(!waiting)await new Promise(r=>setTimeout(r,8));
   }
   assert.equal(waiting,true,'release must wait for the actual funding attempt lock');
   await other.query('UPDATE purchase_orders SET status=status WHERE id=52');
   const out=await attempted;assert.equal(out.error?.code,'40P01');
   await other.query('ROLLBACK');
 }finally{await other.query('ROLLBACK').catch(()=>{});other.release();await attempted;}
 assert.deepEqual((await query('SELECT status,released_by,released_at FROM inventory_allocations WHERE id=$1',[alloc.id])).rows[0],{status:'pending',released_by:null,released_at:null});
 // Once lock contention clears, retry follows the same funding protocol.
 const released=await service.releaseAllocation(alloc.id,staff);assert.equal(released.status,'released');assert.equal(released.released_by,staff);
});
