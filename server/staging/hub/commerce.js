'use strict';

const {randomUUID,timingSafeEqual,scrypt} = require('node:crypto');
const derive = require('node:util').promisify(scrypt);
async function pickupProof(token,pin) {
  check(typeof pin==='string' && /^\d{6}$/.test(pin),'pin',400);
  return derive(pin,uuid(token),32);
}
const {check,one,amount,uuid,shape,code,transfer} = require('./core');
const {prepareCommerceOrderHold} = require('../wms/commerceOrderHoldRepository');
const outbound = require('../../services/warehouseOutbound');

async function clerk(ctx,station) {
  await one(ctx.db,`SELECT k.user_id FROM hub_clerks k JOIN hub_stations st ON st.id=k.station_id
      WHERE k.user_id=$1 AND k.station_id=$2 AND st.custody_id=$3 AND st.active AND k.active
     `,[ctx.user,station,ctx.site],'scope',404);
}
async function station(ctx,id) {
  return one(ctx.db,`SELECT * FROM hub_stations WHERE id=$1 AND custody_id=$2 AND active`,
    [uuid(id),ctx.site],'station');
}

async function order(ctx,v) {
  shape(v,['offerId','units','stationId','acceptedMinor','assisted']);
  const {site,s,db,user}=ctx;
  check(typeof v.assisted==='boolean' && user!==s.owner,'scope',403);
  if(v.assisted) await clerk(ctx,uuid(v.stationId));
  await station(ctx,v.stationId);
  const offer=await one(db,'SELECT * FROM hub_catalog WHERE custody_id=$1 AND offer_id=$2',[site,uuid(v.offerId)],'offer');
  const units=BigInt(amount(v.units));
  check(units<=2147483647n && units<=BigInt(offer.available),'inventory');
  check(BigInt(amount(v.acceptedMinor))===BigInt(offer.unit_minor)*units,'quote');
  const row=await one(db,`INSERT INTO hub_orders(custody_id,buyer_id,merchant_id,offer_id,station_id,
    units,unit_minor,fee_bps,state,expires_at,assisted)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,'requested',clock_timestamp()+interval '24 hours',$9) RETURNING id`,
    [site,user,s.owner,offer.offer_id,v.stationId,v.units,offer.unit_minor,offer.fee_bps,v.assisted]);
  return [row.id,'requested'];
}

async function reserve(ctx,o) {
  const {db,site,actor,pool,requestId}=ctx;
  check(o.state==='requested'&&!o.expired && o.merchant_id===ctx.s.owner,'expired');
  await station(ctx,o.station_id);
  const item=await one(db,`SELECT * FROM hub_catalog WHERE custody_id=$1 AND offer_id=$2 AND available>=$3`,
    [site,o.offer_id,o.units],'inventory');
  const hold=await prepareCommerceOrderHold(pool,actor,{custodyId:site,requestId,productId:item.business_product_id,
    variantId:item.variant_id,offerId:item.offer_id,units:String(o.units),lot:item.lot,serial:null});
  check(hold.currency==='HTG'&&hold.decimals===2&&hold.unitMinor===String(o.unit_minor)&&hold.state==='allocated','quote');
  // Reconcile every allocation against the lot AND producing plan. Another
  // batch with an identical lot label is not interchangeable.
  await one(db,`SELECT t.order_id FROM wms_pick_tasks t JOIN wms_movements m ON m.id=t.id
      JOIN wms_receipt_lines l ON l.id=t.receipt_line
      WHERE t.order_id=$1 AND t.custody_id=$2 GROUP BY t.order_id
      HAVING bool_and(l.assembly_plan_id IS NOT DISTINCT FROM $3 AND l.lot IS NOT DISTINCT FROM $4)
        AND sum(m.reserve_delta)=$5`,[hold.orderId,site,item.plan_id,item.lot,o.units],'lot');
  await db.query(`UPDATE hub_orders SET hold_id=$2,state='reserved',expires_at=clock_timestamp()+interval '30 minutes'
    WHERE id=$1`,[o.id,hold.orderId]);
  return [o.id,'reserved'];
}

async function ticket(ctx,o,pin) {
  const token=randomUUID();
  await ctx.db.query('UPDATE hub_orders SET ticket_hash=$2,attempts=0 WHERE id=$1',[o.id,await pickupProof(token,pin)]);
  // Never put this bearer token in a URL, audit entry, log, or list response.
  return [o.id,o.state,{ticket:token}];
}
async function pay(ctx,o,v) {
  shape(v,['orderId','acceptedMinor','currency','pin']);
  check(o.state==='reserved'&&!o.expired&&!o.cancel_requested,'expired');
  check(v.currency==='HTG' && amount(v.acceptedMinor)===String(o.gross_minor),'quote');
  await station(ctx,o.station_id);
  await one(ctx.db,`SELECT h.order_id FROM wms_commerce_order_holds h
    JOIN wms_out_status os ON os.id=h.order_id AND os.state='allocated'
    JOIN hub_catalog c ON c.offer_id=h.offer_id AND c.sku_id=h.sku_id AND c.variant_id=h.variant_id
    WHERE h.order_id=$1 AND h.custody_id=$2 AND h.offer_id=$3 AND h.units=$4 AND c.unit_minor=$5`,
  [o.hold_id,ctx.site,o.offer_id,o.units,o.unit_minor],'inventory');
  await transfer(ctx,o.id,'capture',o.buyer_id,null,o.gross_minor);
  await ctx.db.query("UPDATE hub_orders SET state='funded',expires_at=NULL WHERE id=$1",[o.id]);
  return ticket(ctx,{...o,state:'funded'},v.pin);
}

const allowed={pick:['funded','picking'],pack:['picked'],stage:['packed'],ship:['staged'],cancel:['reserved','funded']};
async function dispatch(ctx,o,v) {
  const {db,site,s,kind,user,requestId,fingerprint}=ctx;
  if(kind==='cancel'&&o.state==='requested') {
    await outbound.access(db,{...s,user_id:user},'out_cancel');
    await db.query("UPDATE hub_orders SET state='cancelled' WHERE id=$1",[o.id]);
    return [o.id,'cancelled'];
  }
  check(allowed[kind].includes(o.state) && (kind==='cancel'||!o.cancel_requested));
  const w=await one(db,'SELECT id,code,wave_code FROM wms_out_status WHERE id=$1 AND custody_id=$2',[o.hold_id,site]);
  const base={kind:'out_'+kind,requestId,order:w.code};
  let raw;
  if(kind==='pick') {
    shape(v,['orderId','taskId','bin','lpn','barcode','units','lot','serial']);
    raw={...base,wave:w.wave_code,taskId:v.taskId,bin:v.bin,lpn:v.lpn,barcode:v.barcode,units:v.units,lot:v.lot,serial:v.serial};
  } else if(kind==='cancel') {
    raw={...base,orderId:w.id,reason:'withdrawn'};
  } else {
    shape(v,kind==='pack'?['orderId','packageCode']:['orderId','packageCode','lane']);
    raw={...base,orderId:w.id,packageCode:v.packageCode,...(kind==='pack'?{}:{lane:v.lane})};
  }
  const op=outbound.normalize(raw);
  const origin={...s,user_id:user};
  await outbound.access(db,origin,op.kind);
  if(kind!=='cancel') {
    await station(ctx,o.station_id);
    check(s.owner===o.merchant_id);
    await one(db,`SELECT p.id FROM hub_listings l JOIN business_products p ON p.id=$2
      JOIN wms_commerce_offers f ON f.business_product_id=p.id AND f.id=l.offer_id
      WHERE l.offer_id=$1 AND p.is_active AND p.deleted_at IS NULL AND p.business_id=$3`,
      [o.offer_id,o.business_product_id,s.business_id]);
  }
  const command=randomUUID();
  await db.query(`INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind)
    VALUES($1,$2,$3,$4,$5,$6)`,[command,site,user,requestId,fingerprint,op.kind]);
  await db.query('INSERT INTO hub_dispatch(command_id,custody_id,order_id,actor_id,kind) VALUES($1,$2,$3,$4,$5)',
    [command,site,o.id,user,kind]);
  await outbound.apply(db,origin,op,command,async(client,scope,variant)=>{
    check((await one(client,'SELECT wms_lock_variant($1,$2) ok',[scope.business_id,variant])).ok);
  });
  const out=await one(db,'SELECT state,package_code FROM wms_out_status WHERE id=$1',[w.id]);
  let state=out.state;
  if(kind==='cancel' && o.state==='funded') {
    await transfer(ctx,o.id,'refund',null,o.buyer_id,o.gross_minor);
    state='refunded';
  }
  await db.query(`UPDATE hub_orders SET state=$2,package_code=$3,expires_at=NULL,
    ticket_hash=CASE WHEN $4 THEN NULL ELSE ticket_hash END WHERE id=$1`,[o.id,state,out.package_code,kind==='cancel']);
  return [o.id,state];
}

async function receivePackage(ctx,o,v) {
  shape(v,['orderId','packageCode','shelf']);
  const st=await station(ctx,o.station_id);
  check(o.state==='shipped' && o.package_code===code(v.packageCode),'package');
  const shelf=code(v.shelf);
  const {n}=await one(ctx.db,"SELECT count(*)::int n FROM hub_orders WHERE station_id=$1 AND state='ready'",[st.id]);
  check(n<st.capacity,'capacity');
  await one(ctx.db,`SELECT s.order_id FROM wms_out_steps s JOIN hub_dispatch d ON d.command_id=s.command_id
      JOIN wms_out_status os ON os.id=s.order_id AND os.state='shipped' AND os.package_code=$3
      WHERE s.order_id=$1 AND d.order_id=$2 AND s.phase='shipped' AND d.kind='ship'`,[o.hold_id,o.id,o.package_code]);
  await ctx.db.query(`UPDATE hub_orders SET state='ready',shelf=$2,received_by=$3,
       expires_at=clock_timestamp()+interval '7 days' WHERE id=$1`,[o.id,shelf,ctx.user]);
  return [o.id,'ready'];
}

function proceeds(o) {
  const gross=BigInt(o.gross_minor);
  return gross-(gross*BigInt(o.fee_bps)/10000n);
}
async function collect(ctx,o,v) {
  shape(v,['orderId','packageCode','ticket','pin']);
  check(o.state==='ready'&&!o.expired&&o.attempts<5&&o.ticket_hash&&o.package_code===code(v.packageCode),'pickup');
  check(ctx.user!==o.buyer_id && ctx.user!==o.merchant_id && ctx.s.owner===o.merchant_id,'scope',403);
  if(!timingSafeEqual(o.ticket_hash,await pickupProof(v.ticket,v.pin))) {
    // Commit failed attempts in the same serialized order history.
    await ctx.db.query('UPDATE hub_orders SET attempts=attempts+1 WHERE id=$1',[o.id]);
    return [o.id,'invalid_ticket'];
  }
  await one(ctx.db,`SELECT id FROM hub_transfers WHERE custody_id=$1 AND reference_id=$2 AND kind='capture'
    AND amount_minor=$3 AND from_user=$4 AND to_user IS NULL`,[ctx.site,o.id,o.gross_minor,o.buyer_id]);
  await transfer(ctx,o.id,'earning',null,o.merchant_id,proceeds(o));
  await ctx.db.query(`UPDATE hub_orders SET state='collected',collected_by=$2,ticket_hash=NULL,shelf=NULL,expires_at=NULL
    WHERE id=$1`,[o.id,ctx.user]);
  return [o.id,'collected'];
}

async function sale(ctx,v) {
  const {db,user,site,kind}=ctx;
  const o=await one(db,`SELECT o.*,v.business_product_id,o.expires_at<=clock_timestamp() AS expired
    FROM hub_orders o JOIN wms_commerce_offers v ON v.id=o.offer_id
    WHERE o.id=$1 AND o.custody_id=$2 FOR UPDATE OF o`,[uuid(v.orderId),site],'scope',404);
  if(['pay','ticket','withdraw','dispute'].includes(kind)) {
    check(o.buyer_id===user,'scope',404);
    if(o.assisted) await clerk(ctx,o.station_id);
  }
  if(['shelve','collect','returnPackage'].includes(kind)) await clerk(ctx,o.station_id);
  if(!['pay','ticket','pick','pack','stage','ship','shelve','collect','returnPackage','acceptReturn'].includes(kind)) shape(v,['orderId']);
  if (kind==='withdraw') {
    check(['requested','reserved','funded'].includes(o.state));
    const state=o.state==='requested'?'cancelled':o.state;
    await db.query('UPDATE hub_orders SET state=$2,cancel_requested=true WHERE id=$1',[o.id,state]);
    return [o.id,'withdrawn'];
  }
  if(kind==='reserve') return reserve(ctx,o);
  if(kind==='pay') return pay(ctx,o,v);
  if(kind==='ticket') {
    check(['funded','picking','picked','packed','staged','shipped','ready'].includes(o.state)&&!o.expired);
    shape(v,['orderId','pin']);
    return ticket(ctx,o,v.pin);
  }
  if(Object.hasOwn(allowed,kind)) return dispatch(ctx,o,v);
  if(kind==='shelve') return receivePackage(ctx,o,v);
  if(kind==='collect') return collect(ctx,o,v);
  if(kind==='dispute') {
    check(o.state==='collected');
    await db.query("UPDATE hub_orders SET state='disputed' WHERE id=$1",[o.id]);
    return [o.id,'disputed'];
  }
  if(kind==='returnPackage') {
    shape(v,['orderId','packageCode']);
    check((o.state==='ready'&&o.expired || o.state==='disputed') && o.package_code===code(v.packageCode));
    // A return leaves the counter for the Hub. Its former shelf may
    // already belong to another order, and must never be reclaimed.
    await db.query("UPDATE hub_orders SET state='return_pending',ticket_hash=NULL,shelf=NULL,expires_at=NULL WHERE id=$1",[o.id]);
    return [o.id,'return_pending'];
  }
  if(kind==='acceptReturn') {
    shape(v,['orderId','packageCode']);
    check(o.state==='return_pending'&&user!==o.buyer_id&&user!==o.merchant_id);
    check(o.package_code===code(v.packageCode),'package');
    await outbound.access(db,{...ctx.s,user_id:user},'out_ship');
    await one(db,`SELECT 1 FROM hub_commands WHERE custody_id=$1 AND reference_id=$2
      AND kind='returnPackage' AND actor_id<>$3`,[site,o.id,user],'scope',403);
    // Returned goods remain outside available stock until a separate
    // authorized receiving and quality inspection. Never invent a restock.
    if(o.collected_by) await transfer(ctx,o.id,'reversal',o.merchant_id,null,proceeds(o));
    await transfer(ctx,o.id,'refund',null,o.buyer_id,o.gross_minor);
    await db.query("UPDATE hub_orders SET state='returned' WHERE id=$1",[o.id]);
    return [o.id,'returned'];
  }
  check(false,'command',400);
}
module.exports={order,sale};
