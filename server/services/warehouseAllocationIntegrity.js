'use strict';

// The legacy aggregate receipt is a procurement record, not a WMS SKU/lot
// ledger. Never infer a procurement allocation from an arbitrary warehouse
// count or let a supplied participant select somebody else's funding.
const AppError=require('../utils/appError');
const MAX_INT=2147483647;
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const methods=new Set(['warehouse_pickup','ship_to_buyer','freight_forward','distributor_handoff']);
function positive(value,field){
 const n=typeof value==='string'&&/^[0-9]+$/.test(value)?Number(value):value;
 if(!Number.isInteger(n)||n<=0||n>MAX_INT)throw new AppError(field+' must be a positive integer',400,'validation_failed');
 return n;
}
const optionalId=(value,field)=>value==null?null:positive(value,field);
function identity(value){
 if(value==null)return null;
 if(typeof value!=='string'||!UUID.test(value))throw new AppError('buyer_user_id must be a UUID',400,'validation_failed');
 return value.toLowerCase();
}
function normalizeAllocation(data){
 if(!data||typeof data!=='object'||Array.isArray(data))throw new AppError('Allocation required',400,'validation_failed');
 const releaseMethod=data.release_method??'warehouse_pickup';
 if(!methods.has(releaseMethod)||data.notes!=null&&typeof data.notes!=='string')throw new AppError('Invalid allocation method or notes',400,'validation_failed');
 return {
  inventory_receipt_id:positive(data.inventory_receipt_id,'inventory_receipt_id'),
  allocated_qty:positive(data.allocated_qty,'allocated_qty'),
  pooled_order_id:optionalId(data.pooled_order_id,'pooled_order_id'),
  participant_id:optionalId(data.participant_id,'participant_id'),
  buyer_user_id:identity(data.buyer_user_id),buyer_business_id:optionalId(data.buyer_business_id,'buyer_business_id'),
  release_method:releaseMethod,notes:data.notes??null,
 };
}
function failure(code,message){return {code,message};}
const unavailable=()=>failure('allocation_stock_unavailable','Accepted receipt or procurement demand does not have enough uncommitted stock. Review historical allocations before proceeding.');
const badScope=()=>failure('allocation_procurement_scope','Allocation must match the receipt’s actual procurement order, participant and buyer. Use the canonical warehouse custody path for other inventory.');
const unready=()=>failure('allocation_receipt_unready','A reconciled inventory receipt with recorded receiving evidence and an active warehouse is required.');
const unreleased=()=>failure('allocation_already_released','Prior release evidence exists. Resolve the discrepancy without automatically releasing inventory again.');
const validInt=n=>Number.isInteger(n)&&n>=0&&n<=MAX_INT;
const suppliedMatches=(a,b,strict)=>strict?a===b:a==null||a===b;

async function lockReceipt(db,id,advisory=false){
 const {rows}=await db.query(`SELECT ir.*,w.is_active AS warehouse_active FROM inventory_receipts ir
   JOIN warehouses w ON w.id=ir.warehouse_id WHERE ir.id=$1${advisory?'':' FOR UPDATE OF ir FOR SHARE OF w'}`,[id]);
 return rows[0]||null;
}
function acceptedUnits(receipt){
 if(!receipt||receipt.status!=='reconciled'||receipt.warehouse_active!==true||
   !receipt.received_by||receipt.received_at==null||receipt.reconciled_at==null||
   !Number.isFinite(new Date(receipt.received_at).getTime())||!Number.isFinite(new Date(receipt.reconciled_at).getTime())||
   new Date(receipt.reconciled_at)<new Date(receipt.received_at))return null;
 const {received_qty:received,damaged_qty:damaged,shortage_qty:shortage}=receipt;
 if(!validInt(received)||!validInt(damaged)||!validInt(shortage)||damaged>received)return null;
 // A shortage was never received; subtracting it again would double-count.
 return received-damaged;
}

// Lock the payable subject after the receipt. All allocations for a receipt
// serialize even for different participants, and all receipts for one buyer
// commitment also serialize. Re-read totals in later READ COMMITTED queries.
async function resolveSubject(db,receipt,allocation,{strict=false,advisory=false}={}){
 let po=null,group=receipt.pooled_order_id??null;
 if(receipt.purchase_order_id!=null){
   const {rows}=await db.query(`SELECT id,pooled_order_id,buyer_user_id,buyer_business_id,qty_ordered,status
     FROM purchase_orders WHERE id=$1${advisory?'':' FOR UPDATE'}`,[receipt.purchase_order_id]);
   po=rows[0];if(!po||!po.status||po.status==='cancelled'||(group!==null&&po.pooled_order_id!==group))return {blocker:badScope()};
   group=po.pooled_order_id??null;
   // A pooled supplier PO can be complete while member distribution is
   // ongoing; for a direct order its own fulfillment is the terminal scope.
   if(group===null&&['closed','fulfilled'].includes(po.status))return {blocker:badScope()};
 }
 // A shipment link does not turn a storage receipt into a procurement order.
 // If it is present, however, contradictory ownership is not usable evidence.
 if(receipt.shipment_id!=null){
   const {rows:[shipment]}=await db.query(`SELECT purchase_order_id,pooled_order_id FROM shipment_records
     WHERE id=$1${advisory?'':' FOR SHARE'}`,[receipt.shipment_id]);
   if(!shipment||(shipment.purchase_order_id==null&&shipment.pooled_order_id==null)||
      (shipment.purchase_order_id!=null&&shipment.purchase_order_id!==receipt.purchase_order_id)||
      (shipment.pooled_order_id!=null&&shipment.pooled_order_id!==group))return {blocker:badScope()};
 }
 let subject;
 if(group!==null){
   if(allocation.participant_id==null)return {blocker:badScope()};
   const {rows:[campaign]}=await db.query(`SELECT status FROM pooled_orders WHERE id=$1${advisory?'':' FOR SHARE'}`,[group]);
   if(!campaign?.status||['cancelled','refunding','completed'].includes(campaign.status))return {blocker:badScope()};
   const {rows:[participant]}=await db.query(`SELECT id,pooled_order_id,user_id,business_id,committed_qty,status
      FROM pooled_order_participants WHERE id=$1${advisory?'':' FOR UPDATE'}`,[allocation.participant_id]);
   if(!participant||participant.pooled_order_id!==group||!participant.user_id||!participant.status||['invited','refunded','disputed','fulfilled'].includes(participant.status))return {blocker:badScope()};
   subject={type:'pooled_participant',id:participant.id,pooled_order_id:group,participant_id:participant.id,
     buyer_user_id:participant.user_id,buyer_business_id:participant.business_id??null,units:participant.committed_qty};
 }else if(po&&allocation.participant_id==null&&po.buyer_user_id){
   subject={type:'purchase_order',id:po.id,pooled_order_id:null,participant_id:null,buyer_user_id:po.buyer_user_id,
     buyer_business_id:po.buyer_business_id??null,units:po.qty_ordered};
 }else return {blocker:badScope()};
 if(!validInt(subject.units)||subject.units===0||!['pooled_order_id','buyer_user_id','buyer_business_id','participant_id'].every(
    key=>suppliedMatches(allocation[key],subject[key],strict)))return {blocker:badScope()};
 return {subject};
}
async function stockBlocker(db,receipt,subject,extra=0){
 const available=acceptedUnits(receipt);
 if(available===null)return unready();
 const pooled=subject.type==='pooled_participant';
 const joins=`FROM inventory_allocations ia JOIN inventory_receipts ir ON ir.id=ia.inventory_receipt_id
   LEFT JOIN purchase_orders po ON po.id=ir.purchase_order_id
   LEFT JOIN pooled_order_participants pp ON pp.id=ia.participant_id
   LEFT JOIN shipment_records sh ON sh.id=ir.shipment_id`;
 // Old writers could store a contradictory payable subject or buyer. Do not
 // drop these rows with a filtering predicate: first audit their identity.
 // Existing terminal members can own historical deliveries; their present
 // participant status is not an identity test or permission to release again.
 const receiptMatches=pooled?`((ir.purchase_order_id IS NULL AND ir.pooled_order_id=$2::integer)
     OR (po.id IS NOT NULL AND po.pooled_order_id=$2::integer
       AND (ir.pooled_order_id IS NULL OR ir.pooled_order_id=$2::integer)))`
   :`(ir.purchase_order_id=$2::integer AND po.id IS NOT NULL
      AND po.pooled_order_id IS NULL AND ir.pooled_order_id IS NULL)`;
 const shipmentMatches=`(ir.shipment_id IS NULL OR (sh.id IS NOT NULL
      AND (sh.purchase_order_id IS NOT NULL OR sh.pooled_order_id IS NOT NULL)
      AND (sh.purchase_order_id IS NULL OR sh.purchase_order_id IS NOT DISTINCT FROM ir.purchase_order_id)
      AND ${pooled?'(sh.pooled_order_id IS NULL OR sh.pooled_order_id=$2::integer)':'sh.pooled_order_id IS NULL'}))`;
 const buyerMatches=pooled?`(pp.id IS NOT NULL AND pp.pooled_order_id=$2::integer AND pp.user_id IS NOT NULL
     AND ia.pooled_order_id=$2::integer AND ia.buyer_user_id IS NOT DISTINCT FROM pp.user_id
     AND ia.buyer_business_id IS NOT DISTINCT FROM pp.business_id)`
   :`(ia.participant_id IS NULL AND ia.pooled_order_id IS NULL AND po.buyer_user_id IS NOT NULL
     AND ia.buyer_user_id IS NOT DISTINCT FROM po.buyer_user_id
     AND ia.buyer_business_id IS NOT DISTINCT FROM po.buyer_business_id)`;
 const counts=(sumExpr)=>`COALESCE(${sumExpr},0)::text AS used,count(*) FILTER(WHERE ia.allocated_qty<=0
   OR ia.status IS NULL OR ia.status NOT IN ('pending','ready','released','delivered','disputed'))::int AS invalid,
   count(*) FILTER(WHERE (${receiptMatches} AND ${shipmentMatches} AND ${buyerMatches}) IS NOT TRUE)::int AS invalid_scope`;
 const scopedId=pooled?subject.pooled_order_id:subject.id;
 const {rows:[local]}=await db.query(`SELECT ${counts('sum(ia.allocated_qty)')} ${joins}
   WHERE ia.inventory_receipt_id=$1`,[receipt.id,scopedId]);
 // For a direct PO count *every* allocation on all of its receipts, even a
 // malformed old participant link. For a pool, audit all rows attributed to
 // the group, its receipts or any of its participants, including missing or
 // wrong participant links. Only exact allocations to this buyer count toward
 // their demand; ambiguity elsewhere in the group blocks rather than guessing.
 const {rows:[demand]}=pooled
   ?await db.query(`SELECT ${counts('sum(ia.allocated_qty) FILTER(WHERE ia.participant_id=$1::integer)')} ${joins}
     WHERE ia.participant_id=$1 OR ia.pooled_order_id=$2 OR pp.pooled_order_id=$2
        OR ir.pooled_order_id=$2 OR po.pooled_order_id=$2`,[subject.id,scopedId])
   :await db.query(`SELECT ${counts('sum(ia.allocated_qty)')} ${joins}
     WHERE ir.purchase_order_id=$1`,[subject.id,scopedId]);
 // Every allocation counts, including released/delivered/disputed. There is
 // no cancellation/restock ledger in the legacy model; do not invent stock.
 for(const [row,max] of [[local,available],[demand,subject.units]]){
    if(!row||row.invalid_scope!==0)return badScope();
    if(row.invalid!==0||typeof row.used!=='string'||!/^[0-9]+$/.test(row.used)||
       BigInt(row.used)+BigInt(extra)>BigInt(max))return unavailable();
 }
 return null;
}
module.exports={normalizeAllocation,lockReceipt,acceptedUnits,resolveSubject,stockBlocker,unready,unreleased};
