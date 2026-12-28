'use strict';
const {withTransaction}=require('../utils/transaction');
const {uuid,fail}=require('./warehouseCustodyInput');
const input=require('./warehouseClientInput');

const scopes=`SELECT id,business_name,operator_name,warehouse_code,warehouse_name,country,can_request,can_read_charges
  FROM wms_portal_scopes WHERE owner_id=$1 AND country=$2`;
async function list(pool,actor){
  return (await pool.query(scopes+' ORDER BY business_name,warehouse_code,id',[uuid(actor.userId),actor.country])).rows;
}

// Select only client-visible projections. Never reuse the operator snapshot,
// expose staff/locations, or accept client, tenant or business IDs as filters.
const queries={
  inventory:`SELECT b.line_id AS id,l.code AS lpn,s.sku,s.barcode,s.base_uom,b.lot,b.serial,b.expires_on::text,
    b.bucket,b.on_hand::text,b.available::text,b.reserved::text,b.picked::text
    FROM wms_line_balances b JOIN wms_lpns l ON l.id=b.lpn_id AND l.custody_id=b.custody_id
    JOIN wms_custody_items s ON s.id=b.sku_id AND s.custody_id=b.custody_id
    WHERE b.custody_id=$1 AND b.on_hand>0 AND ($2::uuid IS NULL OR b.line_id>$2) ORDER BY b.line_id LIMIT 26`,
  orders:`SELECT o.id,o.code,o.state,lines.items FROM wms_out_status o
    CROSS JOIN LATERAL (SELECT json_agg(json_build_object('barcode',i.barcode,'uom',i.base_uom,
      'units',l.units::text,'lot',l.lot,'serial',l.serial) ORDER BY i.barcode,l.id) AS items
      FROM wms_out_lines l JOIN wms_custody_items i ON i.id=l.sku_id AND i.custody_id=l.custody_id
      WHERE l.custody_id=o.custody_id AND l.order_id=o.id) lines
    WHERE o.custody_id=$1 AND ($2::uuid IS NULL OR o.id>$2) ORDER BY o.id LIMIT 26`,
  inbound:`SELECT a.id,a.code,x.outcome,w.starts_at,w.ends_at,lines.items,
    EXISTS(SELECT 1 FROM wms_lpns l WHERE l.custody_id=a.custody_id AND l.asn_id=a.id) AS started
    FROM wms_asns a LEFT JOIN wms_reconciliations x ON x.asn_id=a.id AND x.custody_id=a.custody_id
    LEFT JOIN wms_inbound_windows w ON w.asn_id=a.id AND w.custody_id=a.custody_id
    CROSS JOIN LATERAL (SELECT json_agg(json_build_object('barcode',i.barcode,'uom',i.base_uom,
      'received',l.received::text,'units',l.expected::text,'lot',l.lot,'expiry',l.expires_on::text)
      ORDER BY i.barcode) AS items FROM wms_asn_status l
      JOIN wms_custody_items i ON i.id=l.sku_id AND i.custody_id=l.custody_id
      WHERE l.custody_id=a.custody_id AND l.asn_id=a.id) lines
    WHERE a.custody_id=$1 AND ($2::uuid IS NULL OR a.id>$2) ORDER BY a.id LIMIT 26`,
  charges:`SELECT id,meter,reference,quantity::text,unit_minor::text,amount_minor::text,
    service_day::text,currency,decimals,version FROM wms_charge_history h
    WHERE custody_id=$1 AND ($2::uuid IS NULL OR h.seq<(
      SELECT seq FROM wms_charge_history WHERE custody_id=$1 AND id=$2)) ORDER BY h.seq DESC LIMIT 26`,
};

async function search(pool,actor,id,body){
  const site=uuid(id),{section,after}=input.page(body);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=(await db.query(scopes+' AND id=$3',[uuid(actor.userId),actor.country,site])).rows[0];
    if(!scope)fail('scope',404);
    if(section==='charges'&&!scope.can_read_charges)fail('permission',403);
    const result=await db.query(queries[section],[site,after]);
    const records=result.rows.slice(0,25);
    const next=result.rows.length>25?records.at(-1).id:null;
    return {scope,section,after,next,records};
  },'warehouse_client_read');
}

async function requestWindow(pool,actor,id,body){
  const site=uuid(id),user=uuid(actor.userId),v=input.windowRequest(body);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    const lock=await db.query('SELECT wms_lock_portal($1,$2,$3) allowed',[site,user,actor.country]);
    if(lock.rows[0]?.allowed!==true)fail('scope',404);
    const existing=(await db.query(`SELECT id,actor_id,asn_id,starts_at,ends_at FROM wms_inbound_windows
      WHERE custody_id=$1 AND request_id=$2`,[site,v.requestId])).rows[0];
    if(existing){
      if(existing.actor_id!==user||existing.asn_id!==v.asnId||
        existing.starts_at.toISOString()!==v.startsAt||existing.ends_at.toISOString()!==v.endsAt)fail('conflict',409);
      return {id:existing.id,replay:true};
    }
    const {rows}=await db.query(`INSERT INTO wms_inbound_windows(custody_id,actor_id,request_id,asn_id,starts_at,ends_at)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,[site,user,v.requestId,v.asnId,v.startsAt,v.endsAt]);
    return {id:rows[0].id,replay:false};
  },'warehouse_client_window');
}

module.exports={list,search,requestWindow};
