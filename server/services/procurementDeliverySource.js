'use strict';
const AppError=require('../utils/appError');
const {guardReleaseAllocation}=require('./logisticsTransitionGuards');
const unavailable=()=>new AppError('Procurement courier source is unavailable',409,'delivery_source_ineligible');
const absent=()=>new AppError('Source not found',404,'delivery_source_not_found');
const enabled=()=>process.env.DELIVERY_PROCUREMENT_SOURCE_ENABLED==='true'&&process.env.DELIVERY_SOURCE_BINDINGS_ENABLED==='true';
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const phone=x=>{const p=String(x??'').replace(/\D/g,'');return p.length===11&&p.startsWith('1')?p.slice(1):p.length===10?p:'';};
const safeName=x=>typeof x==='string'&&x.trim()&&x.length<=160&&!/[\x00-\x1f\x7f]/.test(x);
const clean=x=>String(x??'').trim().replace(/\s+/g,' ').toLowerCase();
// Legacy address fields have no separate region/postcode; accept only a strict
// unambiguous canonical US address with a matching independently stored city.
function address(value,city,country){
 if(country!=='US'||typeof value!=='string'||typeof city!=='string')return null;
 const m=/^([^,\r\n]{3,200}),\s*([^,\r\n]{2,100}),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(value.trim());
 if(!m||clean(m[2])!==clean(city)||!/^\d+\s/.test(m[1]))return null;
 if(!new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' ')).has(m[3]))return null;
 return {address:m[1].trim(),city:m[2].trim(),state:m[3],postalCode:m[4],country:'US'};
}
async function loadSource(db,source,actor,{lock=false,read=false}={}){
 if(BigInt(source.id)>2147483647n)throw absent();
 // Allocation first: canonical release takes the same lock. Do not allow a
 // second delivery-order ID to reserve the same physical allocation.
 const {rows:[pre]}=await db.query('SELECT allocation_id FROM delivery_orders WHERE id=$1',[source.id]);
 if(!pre?.allocation_id)throw absent();
 if(lock)await db.query('SELECT id FROM inventory_allocations WHERE id=$1 FOR UPDATE',[pre.allocation_id]);
 const {rows:[r]}=await db.query(`SELECT d.id,d.allocation_id,d.shipment_id,d.recipient_user_id,d.recipient_business_id,d.delivery_address,d.delivery_city,d.delivery_country,d.recipient_name,d.recipient_phone,d.status,d.method,d.assigned_to,d.carrier,d.tracking_number,d.delivered_at,
 a.buyer_user_id,a.buyer_business_id,a.allocated_qty,a.status AS allocation_status,a.release_method,a.released_at,a.released_by,a.pooled_order_id AS allocation_pool,a.participant_id,
 ir.id AS receipt_id,ir.purchase_order_id,ir.pooled_order_id AS receipt_pool,ir.shipment_id AS receipt_shipment,ir.received_qty,ir.damaged_qty,ir.shortage_qty,ir.reconciled_at,
 w.id AS warehouse_id,w.address AS warehouse_address,w.city AS warehouse_city,w.country AS warehouse_country,w.is_active AS warehouse_active,w.contact_name AS warehouse_contact,w.contact_phone AS warehouse_phone,
 p.buyer_user_id AS po_buyer,p.buyer_business_id AS po_business,p.pooled_order_id AS po_pool,p.qty_ordered,p.currency,p.destination_country,p.destination_address,p.status AS po_status,
 b.user_id AS current_owner,b.is_active AS business_active,b.deleted_at AS business_deleted
 FROM delivery_orders d JOIN inventory_allocations a ON a.id=d.allocation_id
 JOIN inventory_receipts ir ON ir.id=a.inventory_receipt_id JOIN warehouses w ON w.id=ir.warehouse_id
 JOIN purchase_orders p ON p.id=ir.purchase_order_id LEFT JOIN businesses b ON b.id=p.buyer_business_id
 WHERE d.id=$1 AND d.allocation_id=$2${lock?' FOR UPDATE OF d,a,ir,p FOR SHARE OF w':''}`,[source.id,pre.allocation_id]);
 if(!r||!same(r.recipient_user_id,actor)||!same(r.buyer_user_id,actor)||!same(r.po_buyer,actor)||
   (r.po_business!=null&&(!same(r.current_owner,actor)||r.business_active!==true||r.business_deleted)))throw absent();
 if(read)return {participant:true,canShip:true};
 if(lock&&r.po_business!=null){const {rows:[owner]}=await db.query('SELECT user_id,is_active,deleted_at FROM businesses WHERE id=$1 FOR SHARE',[r.po_business]);if(!owner||!same(owner.user_id,actor)||owner.is_active!==true||owner.deleted_at)throw absent();}
 if(!enabled()||r.status!=='pending'||r.method!=='ship_to_buyer'||r.assigned_to||r.carrier||r.tracking_number||r.delivered_at||
   r.allocation_status!=='ready'||r.release_method!=='ship_to_buyer'||r.released_at||r.released_by||r.allocation_pool||r.receipt_pool||r.po_pool||r.participant_id||
   (r.recipient_business_id!=null&&!same(r.recipient_business_id,r.po_business))||String(r.buyer_business_id??'')!==String(r.po_business??'')||
   r.currency!=='USD'||r.destination_country!=='US'||r.warehouse_active!==true||!['warehoused','allocated'].includes(r.po_status)||
   !Number.isInteger(r.allocated_qty)||r.allocated_qty<=0||r.allocated_qty!==r.qty_ordered||r.received_qty-r.damaged_qty!==r.allocated_qty||r.shortage_qty!==0||
   String(r.shipment_id??'')!==String(r.receipt_shipment??''))throw unavailable();
 const origin=address(r.warehouse_address,r.warehouse_city,r.warehouse_country);
 const destination=address(r.delivery_address,r.delivery_city,r.delivery_country);
 const expected=address(r.destination_address,r.delivery_city,r.destination_country);
 if(!origin||!destination||!expected||JSON.stringify(destination)!==JSON.stringify(expected)||JSON.stringify(origin)===JSON.stringify(destination)||!safeName(r.warehouse_contact)||!safeName(r.recipient_name)||!phone(r.warehouse_phone)||!phone(r.recipient_phone))throw unavailable();
 // Guard proves exact reconciled stock, actor/quantity scope and accepted
 // canonical final and deposit funding. No goods payment funds carrier.
 if(await guardReleaseAllocation(db,{id:r.allocation_id,advisory:!lock}))throw unavailable();
 const {rows:[duplicate]}=await db.query(`SELECT 1 FROM delivery_orders WHERE allocation_id=$1 AND id<>$2 AND status IS DISTINCT FROM 'cancelled' LIMIT 1`,[r.allocation_id,source.id]);
 if(duplicate)throw unavailable();
 return {origin,destination,procurementContacts:{originContact:{name:r.warehouse_contact,phone:r.warehouse_phone},destinationContact:{name:r.recipient_name,phone:r.recipient_phone}},procurementRevision:[String(r.purchase_order_id),String(r.allocation_id),String(r.receipt_id),String(r.warehouse_id),r.allocated_qty,String(r.reconciled_at)]};
}
function assertOperational(context,operational){
 const proof=operational?.proofPreference??operational?.proof_preference;
 if(proof!=='pin'||!context.procurementRevision||!context.procurementContacts||
 clean(operational.originContact?.name??operational.origin_contact_name)!==clean(context.procurementContacts.originContact.name)||
 clean(operational.destinationContact?.name??operational.destination_contact_name)!==clean(context.procurementContacts.destinationContact.name)||
 phone(operational.originContact?.phone??operational.origin_contact_phone)!==phone(context.procurementContacts.originContact.phone)||
 phone(operational.destinationContact?.phone??operational.destination_contact_phone)!==phone(context.procurementContacts.destinationContact.phone))throw unavailable();
}
// Never assert warehouse custody or completion from courier status alone.
// Called only after canonical proof and delivery timestamp are committed in
// the same transaction; route records the private reconciliation activity.
async function completeProcurementSource(db,job,actor){
 const {rows:[r]}=await db.query(`SELECT x.source_id FROM delivery_source_bindings x JOIN delivery_jobs j ON j.id=x.delivery_job_id
 WHERE x.source_type='procurement_delivery_order' AND x.leg='dispatch' AND j.id=$1
 AND j.status='delivered' AND j.picked_up_at IS NOT NULL AND j.proof_verified_at IS NOT NULL AND j.delivered_at IS NOT NULL
 AND j.proof_preference='pin' AND j.proof_verified_by_user_id=$2 AND (j.helper_user_id=$2 OR j.internal_driver_user_id=$2)
 AND EXISTS(SELECT 1 FROM delivery_proofs p WHERE p.delivery_job_id=j.id AND p.proof_type='pin'
 AND p.verification_status='verified' AND p.verified_at IS NOT NULL AND p.verified_by_user_id=$2)
 AND NOT EXISTS(SELECT 1 FROM delivery_activity a WHERE a.delivery_job_id=j.id AND a.event_type='delivery_source_reconciliation_required')`,[job.id,actor]);
 return r?{reconciliationRequired:true}:null;
}
module.exports={enabled,address,loadSource,assertOperational,completeProcurementSource};
