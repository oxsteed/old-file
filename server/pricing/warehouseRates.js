'use strict';
const {withTransaction}=require('../utils/transaction');
const {uuid,shape,fail}=require('../services/warehouseCustodyInput');
const input=require('../services/warehouseClientInput');
const {rowToRule}=require('./pricingService');
const registry=require('./pricingRegistry');

// The caller is the existing super-admin pricing router. Inside each
// transaction narrow the actor to an explicit merchant custody grant.
function review(pool,actor,scope,action,fn){
  const user=uuid(actor),site=uuid(scope);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    const lock=await db.query('SELECT wms_lock_rate_review($1,$2,$3) country',[site,user,action]);
    const country=lock.rows[0]?.country;
    if(!country)fail('permission',403);
    return fn(db,user,site,country);
  },'warehouse_rate_'+action);
}
const columns=`d.id,d.country,d.currency,d.decimals,d.valid_from::text,d.valid_until::text,d.created_by,d.created_at,
  d.receive_lpn::text,d.putaway_lpn::text,d.pick_unit::text,d.pack_order::text,d.ship_order::text,d.on_hand_lpn_day::text`;

function list(pool,actor,scope){
  return review(pool,actor,scope,'review',async(db,user,site)=>{
    const {rows}=await db.query(`SELECT ${columns},c.version,c.approved_by,c.approved_at,
      c.pricing_rule_id,c.pricing_rule_version,c.registry_version FROM wms_rate_drafts d
      LEFT JOIN wms_rate_cards c ON c.draft_id=d.id AND c.custody_id=d.custody_id
      WHERE d.custody_id=$1 ORDER BY d.created_at DESC,d.id LIMIT 101`,[site]);
    return {records:rows.slice(0,100),limited:rows.length>100};
  });
}
function draft(pool,actor,scope,body){
  const v=input.draft(body);
  return review(pool,actor,scope,'draft',async(db,user,site,country)=>{
    if(country!==v.country)fail('scope',404);
    const existing=(await db.query(`SELECT ${columns} FROM wms_rate_drafts d
      WHERE custody_id=$1 AND request_id=$2`,[site,v.requestId])).rows[0];
    if(existing){
      if(existing.created_by!==user||existing.country!==country||existing.currency!==v.currency||
        existing.valid_from!==v.validFrom||existing.valid_until!==v.validUntil||
        input.meters.some(key=>existing[key]!==v.rates[key]))fail('conflict',409);
      return {id:existing.id,replay:true};
    }
    const result=await db.query(`INSERT INTO wms_rate_drafts
      (custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,
       receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [site,v.requestId,user,country,v.currency,v.decimals,v.validFrom,v.validUntil,...input.meters.map(key=>v.rates[key])]);
    return {id:result.rows[0].id,replay:false};
  });
}
function approvedAnchor(rows,terms){
  // Never fall back to the seeded public markup for an absent pricing row.
  const anchor=registry.findRule(rows.map(rowToRule),{channel:'logistics',country:terms.country,
    currency:terms.currency,at:terms.valid_from+'T00:00:00.000Z'});
  if(!anchor?.id||!anchor.version)fail('policy',409);
  return anchor;
}
function approve(pool,actor,scope,body,draftId){
  shape(body,['requestId']);
  const requestId=uuid(body.requestId),id=uuid(draftId);
  return review(pool,actor,scope,'approve',async(db,user,site,country)=>{
    const terms=(await db.query(`SELECT ${columns} FROM wms_rate_drafts d WHERE custody_id=$1 AND id=$2`,[site,id])).rows[0];
    if(!terms||terms.country!==country)fail('scope',404);
    if(terms.created_by===user)fail('permission',403);
    const prior=(await db.query(`SELECT draft_id,version,approved_by,approval_id FROM wms_rate_cards
      WHERE custody_id=$1 AND (draft_id=$2 OR approval_id=$3)`,[site,id,requestId])).rows[0];
    if(prior){
      if(prior.draft_id!==id||prior.approval_id!==requestId||prior.approved_by!==user)fail('conflict',409);
      return {id,version:prior.version,replay:true};
    }
    if(terms.decimals!==input.denomination(terms.currency))fail('currency',409);
    const rules=await db.query(`SELECT id,version,country,currency,status,channel,effective_from,effective_to
      FROM pricing_rules WHERE channel='logistics' AND status IN ('active','superseded')
        AND (country IS NULL OR country=$1) AND (currency IS NULL OR currency=$2) ORDER BY id DESC`,
    [country,terms.currency]);
    const anchor=approvedAnchor(rules.rows,terms);
    const card=await db.query(`INSERT INTO wms_rate_cards
      (draft_id,custody_id,approved_by,approval_id,pricing_rule_id,pricing_rule_version,registry_version,version)
      SELECT $1,$2,$3,$4,$5,$6,$7,coalesce(max(version),0)+1 FROM wms_rate_cards WHERE custody_id=$2
      RETURNING version`,[id,site,user,requestId,anchor.id,anchor.version,registry.REGISTRY_VERSION]);
    return {id,version:card.rows[0].version,replay:false};
  });
}
module.exports={list,draft,approve,approvedAnchor};
