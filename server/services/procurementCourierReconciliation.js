'use strict';

const AppError=require('../utils/appError');
const {guardReleaseAllocation}=require('./logisticsTransitionGuards');
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const id=v=>typeof v==='string'||typeof v==='number'?/^[1-9]\d{0,9}$/.test(String(v))&&Number(v)<=2147483647:false;
const enabled=(env=process.env)=>env.DELIVERY_PROCUREMENT_RECONCILIATION_ENABLED==='true'&&env.WMS_RUNTIME_ENABLED==='true'&&env.DELIVERY_PROCUREMENT_SOURCE_ENABLED==='true'&&env.DELIVERY_SOURCE_BINDINGS_ENABLED==='true';
const missing=()=>new AppError('Procurement courier reconciliation not found',404,'procurement_reconciliation_not_found');
const unavailable=()=>new AppError('Procurement courier reconciliation requires verified warehouse and courier evidence',409,'procurement_reconciliation_unavailable');
const invalid=()=>new AppError('Confirm the exact procurement warehouse package and evidence',400,'procurement_reconciliation_invalid');
const eq=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
function gate(deliveryId,actor){if(!enabled()||!id(deliveryId)||!uuid(actor))throw missing();}
async function one(db,sql,args){return (await db.query(sql,args)).rows[0];}
async function source(db,deliveryId,actor,lock=false){
 if(lock){
  const prior=await source(db,deliveryId,actor);
  // Explicit job-first ordering, then allocation and delivery. Reauthorize
  // after all locks; a stale pre-lock record never grants permission.
  await db.query('SELECT id FROM delivery_jobs WHERE id=$1 FOR UPDATE',[prior.job_id]);
  await db.query('SELECT id FROM inventory_allocations WHERE id=$1 FOR UPDATE',[prior.allocation_id]);
  await db.query('SELECT id FROM delivery_orders WHERE id=$1 FOR UPDATE',[prior.id]);
  const current=await source(db,deliveryId,actor);
  if(!eq(prior.job_id,current.job_id)||!eq(prior.allocation_id,current.allocation_id))throw unavailable();
  return current;
 }
 // The authoritative warehouse scope and a real current actor, not an
 // ID supplied by a browser or a global warehouse permission alone.
 const r=await one(db,`SELECT d.id,d.allocation_id,d.status AS delivery_state,a.status AS allocation_state,
  a.allocated_qty,ir.warehouse_id,p.buyer_business_id,p.buyer_user_id,j.id AS job_id,
  j.status AS job_state,j.picked_up_at,j.proof_verified_at,j.delivered_at,
  coalesce(j.helper_user_id,j.internal_driver_user_id) AS driver_id,u.role AS actor_role,
  b.wms_order_id,b.receipt_line_id,b.custody_id,b.prepared_by,b.prepared_at,b.reviewed_by,b.reviewed_at,
  b.ship_command_id,b.pin_proof_id
  FROM delivery_orders d JOIN inventory_allocations a ON a.id=d.allocation_id
  JOIN inventory_receipts ir ON ir.id=a.inventory_receipt_id JOIN purchase_orders p ON p.id=ir.purchase_order_id
  JOIN delivery_source_bindings binding ON binding.source_type='procurement_delivery_order' AND binding.leg='dispatch' AND binding.source_id=d.id
  JOIN delivery_jobs j ON j.id=binding.delivery_job_id AND j.customer_user_id=p.buyer_user_id
  JOIN users u ON u.id=$2 AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
  LEFT JOIN procurement_courier_reconciliations b ON b.delivery_job_id=j.id
  WHERE d.id=$1 AND p.buyer_business_id IS NOT NULL AND
  (u.role='super_admin' OR EXISTS(SELECT 1 FROM wms_custodies c
   JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id AND cl.active AND cl.owner_kind='merchant'
   JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
   JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
   JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='US'
   JOIN wms_dispatch_grants g ON g.custody_id=c.id AND g.user_id=u.id AND g.can_ship
   JOIN wms_assignments wa ON wa.custody_id=g.custody_id AND wa.user_id=g.user_id
   WHERE c.active AND c.warehouse_id=ir.warehouse_id AND cl.business_id=p.buyer_business_id
     AND upper(trim(u.country))='US' AND (b.custody_id IS NULL OR b.custody_id=c.id)))
  `,[deliveryId,actor]);
 if(!r)throw missing();return r;
}
const candidatesSql=`SELECT o.id AS "wmsOrderId",o.custody_id AS "custodyId",r.id AS "receiptLineId",
   o.code::text AS "orderCode",o.package_code::text AS "packageCode",l.units::text AS quantity
 FROM wms_out_status o JOIN wms_custodies c ON c.id=o.custody_id AND c.active
 JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id AND cl.active AND cl.owner_kind='merchant'
 JOIN wms_tenants tnt ON tnt.id=c.tenant_id AND tnt.active
 JOIN businesses op ON op.id=tnt.operator_business_id AND op.is_active AND op.deleted_at IS NULL
 JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='US'
 JOIN wms_dispatch_grants g ON g.custody_id=c.id AND g.user_id=$1 AND g.can_ship
 JOIN wms_assignments wa ON wa.custody_id=g.custody_id AND wa.user_id=g.user_id
 JOIN users u ON u.id=g.user_id AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) AND upper(trim(u.country))='US'
 JOIN wms_out_lines l ON l.order_id=o.id AND l.custody_id=o.custody_id
 JOIN wms_pick_tasks pt ON pt.order_id=o.id AND pt.order_line=l.id AND pt.custody_id=o.custody_id
 JOIN wms_receipt_lines r ON r.id=pt.receipt_line AND r.custody_id=pt.custody_id AND r.lpn_id=pt.lpn_id
 JOIN wms_movements res ON res.id=pt.id AND res.kind='reserve' AND res.custody_id=pt.custody_id
 WHERE o.state='staged' AND o.line_count=1 AND o.package_code IS NOT NULL
  AND c.warehouse_id=$2 AND cl.business_id=$3 AND r.book_delta=$4 AND l.units=$4 AND res.reserve_delta=$4
  AND l.sku_id=r.sku_id AND (l.lot IS NULL OR l.lot IS NOT DISTINCT FROM r.lot) AND l.serial IS NOT DISTINCT FROM r.serial
  AND (SELECT count(*) FROM wms_out_lines x WHERE x.order_id=o.id)=1
  AND (SELECT count(*) FROM wms_pick_tasks x WHERE x.order_id=o.id)=1
  AND (SELECT count(*) FROM wms_receipt_lines x WHERE x.operation_id=r.operation_id)=1
  AND NOT EXISTS(SELECT 1 FROM procurement_courier_reconciliations x WHERE x.wms_order_id=o.id OR x.receipt_line_id=r.id)`;
async function candidates(db,row,actor){
 if(row.wms_order_id||!['posted','assigned'].includes(row.job_state)||row.picked_up_at||row.proof_verified_at||
  row.delivery_state!=='pending'||row.allocation_state!=='ready'||eq(row.buyer_user_id,actor)||eq(row.driver_id,actor))return [];
 return (await db.query(candidatesSql+' ORDER BY o.id LIMIT 30',[actor,row.warehouse_id,row.buyer_business_id,row.allocated_qty])).rows;
}
function projection(r,extra={}){
 return {deliveryId:String(r.id),jobId:String(r.job_id),quantity:String(r.allocated_qty),deliveryState:r.delivery_state,
  allocationState:r.allocation_state,state:r.reviewed_at?'reconciled':r.wms_order_id?'mapped':'unmapped',
  preparedAt:r.prepared_at??null,reviewedAt:r.reviewed_at??null,...extra};
}
async function read(db,{deliveryId,actor}){
 gate(deliveryId,actor);const row=await source(db,deliveryId,actor);
 const options=await candidates(db,row,actor);
 let mapped=null,canReview=false;
 if(row.wms_order_id){
  const evidence=await one(db,`SELECT o.code::text "orderCode",o.package_code::text "packageCode",o.state AS "wmsState",
    EXISTS(SELECT 1 FROM delivery_proofs p JOIN delivery_jobs j ON j.id=p.delivery_job_id
      WHERE j.id=$3 AND j.status='delivered' AND j.picked_up_at IS NOT NULL
      AND p.proof_type='pin' AND p.verification_status='verified' AND p.verified_at=j.proof_verified_at
      AND p.verified_by_user_id=j.proof_verified_by_user_id AND p.verified_by_user_id=coalesce(j.helper_user_id,j.internal_driver_user_id)) AS "pinVerified"
    FROM wms_out_status o WHERE o.id=$1 AND o.custody_id=$2`,[row.wms_order_id,row.custody_id,row.job_id]);
  if(evidence)mapped={...evidence,wmsOrderId:row.wms_order_id,custodyId:row.custody_id,receiptLineId:row.receipt_line_id};
  canReview=!row.reviewed_at&&row.actor_role==='super_admin'&&!eq(actor,row.prepared_by)&&!eq(actor,row.buyer_user_id)&&
    !eq(actor,row.driver_id)&&mapped?.wmsState==='shipped'&&mapped.pinVerified===true;
 }
 return projection(row,{options,mapped,canReview:!!canReview});
}
async function transaction(db,fn){
 const client=await db.connect();
 try{await client.query('BEGIN');await client.query("SET LOCAL lock_timeout='3s'");const result=await fn(client);await client.query('COMMIT');return result;}
 catch(error){await client.query('ROLLBACK').catch(()=>{});if(['23514','23505','55P03','40P01'].includes(error.code))throw unavailable();throw error;}
 finally{client.release();}
}
async function prepare(db,{deliveryId,actor,custodyId,wmsOrderId,receiptLineId,packageCode,confirmed}){
 gate(deliveryId,actor);
 if(confirmed!==true||!uuid(custodyId)||!uuid(wmsOrderId)||!uuid(receiptLineId)||typeof packageCode!=='string'||!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(packageCode))throw invalid();
 await transaction(db,async client=>{
  const row=await source(client,deliveryId,actor,true);
  if(row.wms_order_id){
   if(!eq(row.wms_order_id,wmsOrderId)||!eq(row.receipt_line_id,receiptLineId)||!eq(row.custody_id,custodyId)||!eq(row.prepared_by,actor))throw unavailable();
   const staged=await one(client,'SELECT package_code::text AS package FROM wms_out_status WHERE id=$1 AND custody_id=$2',[wmsOrderId,custodyId]);
   if(staged?.package!==packageCode)throw unavailable();
   return;
  }
  if(await guardReleaseAllocation(client,{id:row.allocation_id}))throw unavailable();
  const exactJob=await one(client,'SELECT * FROM delivery_jobs WHERE id=$1',[row.job_id]);
  await require('./deliverySourceBinding').assertDispatchSource(client,exactJob);
  const locked=await one(client,'SELECT wms_lock_scope($1,$2,$3) AS allowed',[actor,'US',custodyId]);
  if(!locked?.allowed)throw missing();
  const candidate=await one(client,candidatesSql+' AND o.id=$5 AND o.custody_id=$6 AND r.id=$7 AND o.package_code::text=$8',
    [actor,row.warehouse_id,row.buyer_business_id,row.allocated_qty,wmsOrderId,custodyId,receiptLineId,packageCode]);
  if(!candidate)throw unavailable();
  await client.query(`INSERT INTO procurement_courier_reconciliations(delivery_job_id,delivery_order_id,allocation_id,custody_id,wms_order_id,receipt_line_id,prepared_by)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,[row.job_id,row.id,row.allocation_id,custodyId,wmsOrderId,receiptLineId,actor]);
 });
 return read(db,{deliveryId,actor});
}
async function review(db,{deliveryId,actor,wmsOrderId,receiptLineId,confirmed}){
 gate(deliveryId,actor);
 if(confirmed!==true||!uuid(wmsOrderId)||!uuid(receiptLineId))throw invalid();
 await transaction(db,async client=>{
  const row=await source(client,deliveryId,actor,true);
  if(row.actor_role!=='super_admin')throw missing();
  if(!eq(row.wms_order_id,wmsOrderId)||!eq(row.receipt_line_id,receiptLineId))throw unavailable();
  if(row.reviewed_at)return;
  if(await guardReleaseAllocation(client,{id:row.allocation_id}))throw unavailable();
  const exactJob=await one(client,'SELECT * FROM delivery_jobs WHERE id=$1',[row.job_id]);
  await require('./deliverySourceBinding').assertDispatchSource(client,exactJob);
  const result=await client.query('UPDATE procurement_courier_reconciliations SET reviewed_by=$1 WHERE delivery_job_id=$2 AND reviewed_at IS NULL RETURNING delivery_job_id',[actor,row.job_id]);
  if(result.rowCount!==1)throw unavailable();
 });
 return read(db,{deliveryId,actor});
}
// Pickup, not claim or recovery. A new enabled reconciliation workflow
// never assumes the courier PIN can substitute for warehouse release.
async function assertPickup(db,job,env=process.env){
 if(env.DELIVERY_PROCUREMENT_RECONCILIATION_ENABLED!=='true')return;
 const binding=await one(db,"SELECT source_type FROM delivery_source_bindings WHERE delivery_job_id=$1",[job.id]);
 if(binding?.source_type!=='procurement_delivery_order')return;
 if(!enabled(env)||job.helper_user_id&&job.internal_driver_user_id)throw unavailable();
 const evidence=await one(db,`SELECT r.custody_id FROM procurement_courier_reconciliations r
   WHERE r.delivery_job_id=$1 AND r.reviewed_at IS NULL`,[job.id]);
 if(!evidence)throw unavailable();
 await db.query('SELECT id FROM wms_custodies WHERE id=$1 FOR UPDATE',[evidence.custody_id]);
 const shipment=await one(db,`SELECT op.id FROM procurement_courier_reconciliations r
   JOIN inventory_allocations a ON a.id=r.allocation_id
   JOIN inventory_receipts ir ON ir.id=a.inventory_receipt_id AND ir.purchase_order_id=r.purchase_order_id AND ir.reconciled_at=r.receipt_reconciled_at
   JOIN wms_out_steps s ON s.order_id=r.wms_order_id AND s.custody_id=r.custody_id AND s.phase='shipped'
   JOIN wms_operations op ON op.id=s.command_id AND op.custody_id=s.custody_id AND op.kind='out_ship'
   JOIN wms_pick_tasks t ON t.order_id=s.order_id AND t.custody_id=s.custody_id AND t.receipt_line=r.receipt_line_id
   JOIN wms_movements m ON m.command_id=op.id AND m.task_id=t.id AND m.dispatch_line=t.receipt_line
      AND m.custody_id=t.custody_id AND m.kind='ship' AND m.ship_units=a.allocated_qty
   WHERE r.delivery_job_id=$1 AND r.reviewed_at IS NULL AND op.created_at>=r.prepared_at AND op.created_at<=clock_timestamp()
     AND r.prepared_by IS DISTINCT FROM $3 AND op.actor_id<>$2 AND op.actor_id IS DISTINCT FROM $3`,[job.id,job.customer_user_id,job.helper_user_id||job.internal_driver_user_id]);
 if(!shipment)throw unavailable();
}
module.exports={enabled,read,prepare,review,assertPickup};
