'use strict';
const {decrypt}=require('../utils/encryption');
const {AppError}=require('../middleware/errorHandler');
const LIMIT=100000;
function cap(rows){if(rows.length>LIMIT)throw new AppError('Marketplace export requires a larger delivery workflow',409,'ccpa_export_limit');return rows;}
async function exportData(conn,userId){
 const bought=cap((await conn.query(`SELECT s.id,s.order_id,s.suborder_id,s.method,s.carrier,s.tracking_encrypted,s.pickup_location_encrypted,s.created_at,s.received_at
 FROM marketplace_shipments s JOIN marketplace_orders o ON o.id=s.order_id WHERE o.customer_id=$1
 ORDER BY s.created_at,s.id LIMIT ${LIMIT+1}`,[userId])).rows);
 // Buyer tracking only. Never export usable pickup credentials, hash,
 // request keys, or other person's account IDs.
 const marketplace_shipments=bought.map(({tracking_encrypted,pickup_location_encrypted,...row})=>({...row,pickup_location:pickup_location_encrypted?JSON.parse(decrypt(pickup_location_encrypted,{purpose:'address',table:'marketplace_shipments',column:'pickup_location_encrypted',rowId:row.id})):null,tracking_number:tracking_encrypted?decrypt(tracking_encrypted,{purpose:'tokens',table:'marketplace_shipments',column:'tracking_encrypted',rowId:row.id}):null}));
 const marketplace_shipment_items=cap((await conn.query(`SELECT l.shipment_id,l.order_item_id,l.quantity FROM marketplace_shipment_lines l
 JOIN marketplace_shipments s ON s.id=l.shipment_id JOIN marketplace_orders o ON o.id=s.order_id WHERE o.customer_id=$1 ORDER BY l.shipment_id,l.order_item_id LIMIT ${LIMIT+1}`,[userId])).rows);
 const marketplace_fulfillment_activity=cap((await conn.query(`SELECT id AS shipment_id,order_id,suborder_id,created_at,received_at,created_by=$1 AS recorded_parcel,received_by=$1 AS verified_receipt
 FROM marketplace_shipments WHERE created_by=$1 OR received_by=$1 ORDER BY created_at,id LIMIT ${LIMIT+1}`,[userId])).rows);
 const marketplace_acceptances=cap((await conn.query(`SELECT id AS suborder_id,order_id,accepted_at FROM marketplace_suborders WHERE accepted_by=$1 ORDER BY accepted_at,id LIMIT ${LIMIT+1}`,[userId])).rows);
 return {marketplace_shipments,marketplace_shipment_items,marketplace_fulfillment_activity,marketplace_acceptances};
}
async function erase(conn,userId){
 // Financial and physical proof timestamps remain in pseudonymous
 // commerce records. Delete buyer's usable codes and private tracking
 // on terminal orders only; active orders require review before erasure.
 const {rowCount}=await conn.query(`UPDATE marketplace_shipments s SET pickup_code_encrypted=NULL,tracking_encrypted=NULL,pickup_location_encrypted=NULL
 FROM marketplace_orders o WHERE o.id=s.order_id AND o.customer_id=$1 AND o.status IN ('completed','cancelled','refunded')
 AND (s.tracking_encrypted IS NOT NULL OR s.pickup_code_encrypted IS NOT NULL OR s.pickup_location_encrypted IS NOT NULL)
 AND s.received_at IS NOT NULL`,[userId]);
 return {marketplace_shipment_private_fields:rowCount};
}
module.exports={exportData,erase};
