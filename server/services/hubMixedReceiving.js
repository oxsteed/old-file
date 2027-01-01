'use strict';

// W03: deliberately staged and hard off. New groups require reviewed schema,
// restricted-role provisioning, no overlapping metering and physical pilot.
const {randomUUID,createHash}=require('node:crypto');
const AppError=require('../utils/appError');
const {uuid,shape,code,units,normalize}=require('./warehouseCustodyInput');
const MIXED_RECEIPTS_ACTIVE=false;
const refuse=(code='mixed_receipt',status=409)=>{throw new AppError('Mixed pallet receiving refused',status,'hub_'+code);};
const check=(ok,c,s)=>{if(!ok)refuse(c,s);};
const has=(obj,k)=>Object.hasOwn(obj,k);
function childRequest(parent,label){
 const h=createHash('sha256').update(uuid(parent)+':'+label).digest('hex').slice(0,32);
 return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}

function normalizeMixed(v){
 shape(v,['appointmentId','palletId','mixedReceipt']);
 const r=v.mixedReceipt,keys=['palletCode','goodLpn','damagedLpn','goodReference','damagedReference','receivingBinId','quarantineBinId','policyVersion','line','attested'];
 if(r&&has(r,'temperatureC'))keys.push('temperatureC');
 shape(r,keys);check(r.attested===true,'mixed_attestation',400);
 const l=r.line;
 shape(l,['skuId','uom','lot','expiry','received','good','damaged']);
 const received=units(l.received),good=units(l.good),damaged=units(l.damaged);
 check(BigInt(good)>0n&&BigInt(damaged)>0n&&BigInt(good)+BigInt(damaged)===BigInt(received),'mixed_quantity',400);
 const common={kind:'receive',container:'carton',toBin:uuid(r.receivingBinId),policyVersion:r.policyVersion,
  ...(has(r,'temperatureC')?{temperatureC:r.temperatureC}:{})};
 const line={skuId:uuid(l.skuId),uom:l.uom,lot:l.lot,serial:null,expiry:l.expiry};
 // Reuse canonical WMS input/profile rules for both distinct dispositions.
 const goodInput=normalize({...common,requestId:randomUUID(),reference:r.goodReference,lpn:r.goodLpn,lines:[{...line,quantity:good}]});
 const damagedInput=normalize({...common,requestId:randomUUID(),reference:r.damagedReference,lpn:r.damagedLpn,lines:[{...line,quantity:damaged}]});
 const parent=code(r.palletCode),q=uuid(r.quarantineBinId);
 check(new Set([parent,goodInput.lpn,damagedInput.lpn]).size===3&&goodInput.reference!==damagedInput.reference&&q!==goodInput.toBin,'mixed_labels',400);
 // floor.post accepts external wire strings, not the normalized numeric
 // policyVersion. Pin child request IDs; parent idempotency is Hub-owned.
 const wire=(input,quantity)=>({...common,requestId:input.requestId,reference:input.reference,lpn:input.lpn,lines:[{...input.lines[0],quantity}]});
 return {appointmentId:uuid(v.appointmentId),palletId:uuid(v.palletId),parent,receiving:goodInput.toBin,quarantine:q,
  skuId:goodInput.lines[0].skuId,uom:goodInput.lines[0].uom,lot:goodInput.lines[0].lot,expiry:goodInput.lines[0].expiry,
  received,good,damaged,goodInput:wire(goodInput,good),damagedInput:wire(damagedInput,damaged),
  ...(has(r,'temperatureC')?{temperatureC:r.temperatureC}:{})};
}

// Existing custody and rental locks are already held by the Hub caller.
// Both child receipts, explicit inspection, damaged quarantine and immutable
// group are one outer transaction; inner floor commands use savepoints.
async function receiveMixed(ctx,v,{receivingGrant,floor}){
 const x=normalizeMixed(v),{db,site,actor,pool,requestId}=ctx;
 const {rows:[profile]}=await db.query(`SELECT base_uom,track_serial
   FROM wms_custody_items WHERE custody_id=$1 AND id=$2`,[site,x.skuId]);
 check(profile&&profile.base_uom===x.uom&&profile.track_serial===false,'mixed_profile');
 // One SKU, lot, expiry and base-unit quantity only. Serial-tracked goods,
 // split pack conversion, prior receipt and metered pallets require another
 // independently verified workflow rather than guessing allocation/billing.
 const {rows:[eligible]}=await db.query(`SELECT 1 FROM wms_capacity_reservations r
    JOIN wms_rate_drafts d ON d.id=r.rate_draft_id WHERE r.id=$1 AND r.custody_id=$2
    AND d.on_hand_lpn_day=0 AND d.receive_lpn=0 AND d.putaway_lpn=0 AND d.pick_unit=0 AND d.pack_order=0 AND d.ship_order=0`,[x.palletId,site]);
 check(eligible,'mixed_metered');
 const {rows:[allowed]}=await db.query('SELECT hub_ops_receiving_at_dock($1,$2,$3) allowed',[site,ctx.user,x.appointmentId]);
 check(allowed?.allowed===true,'arrival');
 const grant=await receivingGrant(db,ctx.s,x.appointmentId,x.palletId);
 const {rows:[expectation]}=await db.query(`SELECT expected::text,received::text,sku_id,lot::text,expires_on::text FROM wms_asn_status
   WHERE custody_id=$1 AND asn_id=$2`,[site,grant.asn_id]);
 const count=await db.query('SELECT count(*)::int n FROM wms_asn_status WHERE custody_id=$1 AND asn_id=$2',[site,grant.asn_id]);
 check(count.rows[0]?.n===1&&expectation&&expectation.sku_id===x.skuId&&expectation.received==='0'&&
  expectation.lot===x.lot&&expectation.expires_on===x.expiry&&BigInt(x.received)<=BigInt(expectation.expected),'mixed_expected');
 const child=async input=>{
  const res=await floor.post(pool,actor,site,{...input,asnId:grant.asn_id});
  check(res&&!res.replay,'mixed_child');
  const {rows}=await db.query('SELECT id FROM wms_lpns WHERE receipt_id=$1 AND custody_id=$2',[res.operationId,site]);
  check(rows.length===1,'mixed_child');
  const lpnId=rows[0].id;
  await db.query('INSERT INTO hub_ops_intakes(custody_id,lpn_id,pallet_id,appointment_id) VALUES($1,$2,$3,$4)',[site,lpnId,x.palletId,x.appointmentId]);
  return {lpnId,event:res.operationId};
 };
 const good=await child({...x.goodInput,requestId:childRequest(requestId,'good')}),damaged=await child({...x.damagedInput,requestId:childRequest(requestId,'damaged')});
 await db.query(`INSERT INTO hub_ops_mixed_receipts(id,custody_id,actor_id,pallet_id,appointment_id,asn_id,pallet_code,
  good_lpn_id,damaged_lpn_id,sku_id,uom,lot,expires_on,received,good_units,damaged_units)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
 [requestId,site,ctx.user,x.palletId,x.appointmentId,grant.asn_id,x.parent,good.lpnId,damaged.lpnId,x.skuId,x.uom,x.lot,x.expiry,x.received,x.good,x.damaged]);
 const measurement=has(x,'temperatureC')?{temperatureC:x.temperatureC}:{};
 await floor.post(pool,actor,site,{kind:'inspect',requestId:childRequest(requestId,'inspect'),lpnId:good.lpnId,positionEvent:good.event,
   fromBin:x.receiving,toBin:x.receiving,...measurement});
 await floor.post(pool,actor,site,{kind:'putaway',requestId:childRequest(requestId,'quarantine'),lpnId:damaged.lpnId,positionEvent:damaged.event,
   fromBin:x.receiving,toBin:x.quarantine,reason:'damaged',...measurement});
 return [requestId,'received'];
}
async function receiveMixedIfActive(ctx,input,deps){
 if(!MIXED_RECEIPTS_ACTIVE)refuse('mixed_pending',503);
 return receiveMixed(ctx,input,deps);
}
module.exports={MIXED_RECEIPTS_ACTIVE,receiveMixedIfActive,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({normalizeMixed,receiveMixed})}:{})};
