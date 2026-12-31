'use strict';
// No payment here. Amounts come only from the existing posted HTG journal.
const {AppError}=require('../middleware/errorHandler');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function requireThat(ok,reason='unavailable',status=409){if(!ok)throw new AppError('Hub material source unavailable',status,'hub_material_'+reason);}
function uuid(value){requireThat(typeof value==='string'&&UUID.test(value),'input',400);return value.toLowerCase();}
function money(value){requireThat(typeof value==='string'&&/^[1-9][0-9]{0,18}$/.test(value),'amount',400);return value;}
function shape(body,keys){requireThat(body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).sort().join(',')===keys.slice().sort().join(','),'input',400);}
async function one(db,sql,args){const {rows}=await db.query(sql,args);return rows.length===1?rows[0]:null;}
async function scope(db,custodyId,actorUserId,mode){
  requireThat(['merchant','operator'].includes(mode),'scope',403);
  const row=await one(db,'SELECT hub_ops_lock_site($1,$2,$3) AS ok',[uuid(custodyId),uuid(actorUserId),mode]);
  requireThat(row?.ok===true,'scope',403);
  const owner=await one(db,"SELECT owner_id FROM wms_merchant_scopes WHERE id=$1 AND country='HT'",[custodyId]);
  requireThat(owner&&(mode!=='merchant'||owner.owner_id===actorUserId),'scope',403);return owner.owner_id;
}
async function proof(db,orderId,payer){
  return one(db,'SELECT purchase_id,quantity::text,material_minor::text,lot,package_code,seller_user_id FROM hub_material_purchase($1,$2)',[orderId,payer]);
}
function sourceView(row,mode='merchant'){
  return {orderId:row.order_id,custodyId:row.custody_id,asnId:row.asn_id,skuId:row.sku_id,
    quantity:String(row.quantity),currency:'HTG',lineId:row.line_id||null,lpnId:row.lpn_id||null,
    confirmedAt:row.confirmed_at||null,createdAt:row.created_at,
    ...(mode==='merchant'?{purchaseId:row.purchase_id,materialMinor:String(row.material_minor)}:{})};
}
async function sourceList(db,{custodyId,actorUserId,mode}){
  assertHubOperationsEnabled();
  const owner=await scope(db,custodyId,actorUserId,mode);
  const {rows}=await db.query("SELECT s.*,a.line_id,a.lpn_id,a.confirmed_at FROM hub_material_sources s LEFT JOIN hub_material_allocations a ON a.order_id=s.order_id AND a.custody_id=s.custody_id WHERE s.custody_id=$1 AND s.payer_user_id=$2 ORDER BY s.created_at DESC,s.order_id LIMIT 100",[custodyId,owner]);
  const sources=[];
  for(const row of rows){const p=await proof(db,row.order_id,row.payer_user_id);
    const verified=!!p&&p.purchase_id===row.purchase_id&&p.quantity===String(row.quantity)&&p.material_minor===String(row.material_minor);
    let eligibleReceipt=null;
    if(verified&&!row.line_id&&mode==='operator'){
      eligibleReceipt=await one(db,"SELECT r.id AS line_id,l.code AS lpn_code,r.lot::text,r.book_delta::text AS quantity FROM wms_receipt_lines r JOIN wms_lpns l ON l.id=r.lpn_id AND l.custody_id=r.custody_id AND l.receipt_id=r.operation_id JOIN hub_ops_intakes i ON i.lpn_id=l.id AND i.custody_id=l.custody_id JOIN wms_reconciliations q ON q.asn_id=l.asn_id AND q.custody_id=l.custody_id AND q.outcome='exact' JOIN wms_operations op ON op.id=r.operation_id AND op.custody_id=r.custody_id AND op.kind='receive' AND op.created_at>=$6::timestamptz JOIN wms_movements m ON m.id=op.id AND m.lpn_id=l.id AND m.custody_id=r.custody_id AND m.kind='receive' WHERE l.asn_id=$1 AND r.custody_id=$2 AND r.sku_id=$3 AND r.book_delta=$4 AND r.lot=$5 AND (SELECT count(*) FROM wms_lpns x JOIN wms_receipt_lines y ON y.lpn_id=x.id AND y.custody_id=x.custody_id WHERE x.asn_id=l.asn_id)=1",[row.asn_id,custodyId,row.sku_id,row.quantity,p.lot,row.created_at]);
    }
    sources.push({...sourceView(row,mode),state:!verified?'source_unverified':row.line_id?'allocated':'awaiting_receipt',lot:p?.lot||null,...(mode==='operator'?{eligibleReceipt}: {})});
  }
  return {sources};
}
async function eligibleOrders(db,{custodyId,actorUserId}){
  assertHubOperationsEnabled();
  const payer=await scope(db,custodyId,actorUserId,'merchant');
  const {rows}=await db.query("SELECT o.id,o.marketplace_product_id,o.seller_business_id,p.name AS product_name,b.business_name AS supplier_name FROM hub_marketplace_orders o JOIN marketplace_products p ON p.id=o.marketplace_product_id JOIN businesses b ON b.id=o.seller_business_id WHERE o.buyer_user_id=$1 AND o.currency_code='HTG' AND o.state='collected' AND o.return_shipment_id IS NULL AND NOT EXISTS(SELECT 1 FROM hub_material_sources s WHERE s.order_id=o.id) ORDER BY o.updated_at DESC,o.id LIMIT 100",[payer]);
  const orders=[];
  for(const r of rows){
    const p=await proof(db,r.id,payer);if(!p)continue;
    const {rows:asns}=await db.query("SELECT a.asn_id,a.sku_id,n.code,i.barcode FROM wms_asn_lines a JOIN wms_asns n ON n.id=a.asn_id AND n.custody_id=a.custody_id JOIN wms_custody_items i ON i.id=a.sku_id AND i.custody_id=a.custody_id WHERE a.custody_id=$1 AND a.expected=$2 AND a.extra=0 AND a.lot=$3 AND i.base_uom='EA' AND i.track_lot AND NOT i.track_serial AND (SELECT count(*) FROM wms_asn_lines x WHERE x.asn_id=a.asn_id)=1 AND NOT EXISTS(SELECT 1 FROM wms_lpns l WHERE l.asn_id=a.asn_id) AND NOT EXISTS(SELECT 1 FROM wms_reconciliations q WHERE q.asn_id=a.asn_id) AND NOT EXISTS(SELECT 1 FROM hub_material_sources s WHERE s.asn_id=a.asn_id) ORDER BY n.code,n.id LIMIT 100",[custodyId,p.quantity,p.lot]);
    orders.push({orderId:r.id,productId:r.marketplace_product_id,supplierBusinessId:r.seller_business_id,productName:r.product_name,supplierName:r.supplier_name,quantity:p.quantity,lot:p.lot,materialMinor:p.material_minor,currency:'HTG',eligibleAsns:asns});
  }
  return {orders};
}
async function bindSource(db,{custodyId,actorUserId,body}){
  assertHubOperationsEnabled();
  shape(body,['orderId','asnId','skuId','acceptedMinor','confirmed']);
  requireThat(body.confirmed===true,'terms',400);const orderId=uuid(body.orderId),asnId=uuid(body.asnId),skuId=uuid(body.skuId),accepted=money(body.acceptedMinor);
  const owner=await scope(db,custodyId,actorUserId,'merchant');
  const p=await proof(db,orderId,owner);requireThat(p&&p.material_minor===accepted,'purchase');
  const prior=await one(db,'SELECT * FROM hub_material_sources WHERE order_id=$1',[orderId]);
  if(prior){requireThat(prior.custody_id===custodyId&&prior.payer_user_id===owner&&prior.purchase_id===p.purchase_id&&
    prior.asn_id===asnId&&prior.sku_id===skuId&&String(prior.material_minor)===accepted,'changed');
    return {...sourceView(prior),replayed:true};}
  const row=await one(db,"INSERT INTO hub_material_sources(order_id,purchase_id,custody_id,asn_id,sku_id,payer_user_id,quantity,material_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",[orderId,p.purchase_id,custodyId,asnId,skuId,owner,p.quantity,p.material_minor]);
  requireThat(row,'purchase');return {...sourceView(row),replayed:false};
}
async function allocateReceipt(db,{custodyId,actorUserId,body}){
  assertHubOperationsEnabled();
  shape(body,['orderId','lineId','packageCode','confirmed']);
  requireThat(body.confirmed===true&&typeof body.packageCode==='string'&&body.packageCode.length>=1&&body.packageCode.length<=160,'terms',400);
  const orderId=uuid(body.orderId),lineId=uuid(body.lineId);
  const owner=await scope(db,custodyId,actorUserId,'operator');
  const src=await one(db,'SELECT * FROM hub_material_sources WHERE order_id=$1 AND custody_id=$2 AND payer_user_id=$3 FOR SHARE',[orderId,custodyId,owner]);
  requireThat(src&&owner!==actorUserId,'scope',404);
  const p=await proof(db,orderId,owner);
  requireThat(p&&p.purchase_id===src.purchase_id&&p.quantity===String(src.quantity)&&p.material_minor===String(src.material_minor)&&
    p.seller_user_id!==actorUserId&&p.package_code===body.packageCode,'package');
  const old=await one(db,'SELECT * FROM hub_material_allocations WHERE order_id=$1',[orderId]);
  if(old){requireThat(old.line_id===lineId&&old.operator_user_id===actorUserId,'changed');return {...sourceView({...src,...old},'operator'),replayed:true};}
  const line=await one(db,'SELECT id,lpn_id FROM wms_receipt_lines WHERE id=$1 AND custody_id=$2',[lineId,custodyId]);
  requireThat(line,'receipt',404);
  const row=await one(db,"INSERT INTO hub_material_allocations(order_id,custody_id,line_id,lpn_id,operator_user_id) VALUES($1,$2,$3,$4,$5) RETURNING *",[orderId,custodyId,lineId,line.lpn_id,actorUserId]);
  requireThat(row,'receipt');return {...sourceView({...src,...row},'operator'),replayed:false};
}
// Actual sealed consumption, not planned quantities, and only the merchant.
async function batchMaterialCost(db,{custodyId,planId,merchantUserId}){
  assertHubOperationsEnabled();
  const owner=await scope(db,custodyId,merchantUserId,'merchant');
  const sealed=await one(db,"SELECT p.id FROM wms_assembly_plans p JOIN wms_assembly_issue_seals i ON i.plan_id=p.id AND i.custody_id=p.custody_id WHERE p.id=$1 AND p.custody_id=$2",[uuid(planId),custodyId]);
  if(!sealed)return {complete:false,materialMinor:null,blockers:['issue_not_sealed']};
  const {rows}=await db.query(
    "SELECT i.line_id,i.units::text,l.book_delta::text,m.seq::text,m.assembly_units::text, "+
    "a.order_id,s.purchase_id,s.payer_user_id,s.quantity::text,s.material_minor::text, "+
    "coalesce((SELECT sum(x.assembly_units) FROM wms_movements x WHERE x.kind='assembly_issue' AND x.custody_id=i.custody_id AND x.assembly_line_id=i.line_id AND x.seq<m.seq),0)::text AS prior_units, "+
    "coalesce((SELECT sum(x.assembly_units) FROM wms_movements x WHERE x.kind='assembly_issue' AND x.custody_id=i.custody_id AND x.assembly_line_id=i.line_id),0)::text AS total_issued, "+
    "EXISTS(SELECT 1 FROM wms_inventory_ledger x WHERE x.custody_id=i.custody_id AND x.line_id=i.line_id AND x.kind IN ('adjust','ship') AND x.book_delta<>0) AS has_other_disposition "+
    "FROM wms_assembly_plan_inputs i JOIN wms_receipt_lines l ON l.id=i.line_id AND l.lpn_id=i.lpn_id AND l.custody_id=i.custody_id "+
    "LEFT JOIN wms_movements m ON m.assembly_plan_id=i.plan_id AND m.assembly_line_id=i.line_id AND m.custody_id=i.custody_id AND m.kind='assembly_issue' "+
    "LEFT JOIN hub_material_allocations a ON a.line_id=i.line_id AND a.custody_id=i.custody_id "+
    "LEFT JOIN hub_material_sources s ON s.order_id=a.order_id AND s.custody_id=a.custody_id WHERE i.plan_id=$1 AND i.custody_id=$2 ORDER BY i.line_id",[planId,custodyId]);
  const blockers=new Set();let total=0n;
  if(!rows.length)blockers.add('no_material_issues');
  for(const row of rows){
    if(!row.seq||row.units!==row.assembly_units){blockers.add('unverified_material_issue');continue;}
    if(!row.order_id||!row.purchase_id||row.payer_user_id!==owner){blockers.add('unfunded_receipt');continue;}
    if(row.has_other_disposition){blockers.add('mixed_material_disposition');continue;}
    const p=await proof(db,row.order_id,owner);
    if(!p||p.purchase_id!==row.purchase_id||p.material_minor!==row.material_minor||p.quantity!==row.quantity){
      blockers.add('source_unverified');continue;
    }
    const q=BigInt(row.quantity),cost=BigInt(row.material_minor),before=BigInt(row.prior_units),used=BigInt(row.units);
    if(q<=0n||cost<=0n||row.quantity!==row.book_delta||before<0n||used<=0n||before+used>q||BigInt(row.total_issued)>q){
      blockers.add('material_quantity_mismatch');continue;
    }
    // Exact cumulative flooring by immutable movement sequence. If
    // the entire receipt is issued, allocations sum to the exact price.
    total+=cost*(before+used)/q-cost*before/q;
  }
  return blockers.size?{complete:false,materialMinor:null,blockers:[...blockers].sort()}:{complete:true,materialMinor:total.toString(),blockers:[]};
}
module.exports={sourceList,eligibleOrders,bindSource,allocateReceipt,batchMaterialCost};
