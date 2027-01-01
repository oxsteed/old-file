'use strict';
const {withTransaction}=require('../utils/transaction');
const {uuid,shape,units,fail}=require('../services/warehouseCustodyInput');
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

async function sites(pool,actor){
  const user=uuid(actor);
  const {rows}=await pool.query(`SELECT m.id,m.country,m.business_name,m.warehouse_name,m.warehouse_code,g.can_draft,g.can_approve,
    h.enabled AS operations_enabled FROM wms_rate_reviewers g
    JOIN users u ON u.id=g.user_id AND u.is_active AND u.deleted_at IS NULL AND u.role='super_admin' AND u.totp_enabled
    JOIN wms_merchant_scopes m ON m.id=g.custody_id
    JOIN hub_ops_sites h ON h.custody_id=m.id
    WHERE g.user_id=$1 AND (g.can_draft OR g.can_approve) AND m.country='HT'
    ORDER BY m.warehouse_code,m.id LIMIT 101`,[user]);
  return {records:rows.slice(0,100),limited:rows.length>100};
}
const capacitySelect=`SELECT resource_id,unit_minor::text AS unit_minor,period_seconds
  FROM wms_capacity_rate_terms WHERE custody_id=$1 AND draft_id=$2 ORDER BY resource_id`;
function terms(body){
  if(!Object.hasOwn(body||{},'capacityTerms'))return {v:input.draft(body),capacity:[]};
  const {capacityTerms,...rates}=body;const v=input.draft(rates);
  if(!Array.isArray(capacityTerms)||capacityTerms.length>100||
    (v.country==='HT'&&v.currency!=='HTG'))fail('capacity_terms');
  const seen=new Set();
  const capacity=capacityTerms.map(term=>{
    shape(term,['resourceId','unitMinor','periodSeconds']);
    const resource_id=uuid(term.resourceId),unit_minor=units(term.unitMinor);
    if(seen.has(resource_id)||!Number.isInteger(term.periodSeconds)||term.periodSeconds<60||term.periodSeconds>2678400)fail('capacity_terms');
    seen.add(resource_id);return {resource_id,unit_minor,period_seconds:term.periodSeconds};
  }).sort((a,b)=>a.resource_id.localeCompare(b.resource_id));
  return {v,capacity};
}
function sameCapacity(a,b){return a.length===b.length&&a.every((x,i)=>x.resource_id===b[i].resource_id&&x.unit_minor===b[i].unit_minor&&x.period_seconds===b[i].period_seconds);}
function list(pool,actor,scope){
  return review(pool,actor,scope,'review',async(db,user,site)=>{
    const {rows}=await db.query(`SELECT ${columns},c.version,c.approved_by,c.approved_at,
      c.pricing_rule_id,c.pricing_rule_version,c.registry_version,
      coalesce((SELECT jsonb_agg(jsonb_build_object('resource_id',t.resource_id,'unit_minor',t.unit_minor::text,'period_seconds',t.period_seconds) ORDER BY t.resource_id)
      FROM wms_capacity_rate_terms t WHERE t.custody_id=d.custody_id AND t.draft_id=d.id),'[]'::jsonb) AS capacity_terms FROM wms_rate_drafts d
      LEFT JOIN wms_rate_cards c ON c.draft_id=d.id AND c.custody_id=d.custody_id
      WHERE d.custody_id=$1 ORDER BY d.created_at DESC,d.id LIMIT 101`,[site]);
    const {rows:resources}=await db.query(`SELECT r.id,r.kind FROM wms_capacity_entitlements e
      JOIN wms_capacity_resources r ON r.id=e.resource_id AND r.tenant_id=e.tenant_id AND r.warehouse_id=e.warehouse_id
      WHERE e.custody_id=$1 AND e.active AND e.can_reserve AND r.active ORDER BY r.kind,r.id LIMIT 101`,[site]);
    return {records:rows.slice(0,100),limited:rows.length>100,resources:resources.slice(0,100),resourcesLimited:resources.length>100};
  });
}
function draft(pool,actor,scope,body){
  const {v,capacity}=terms(body);
  return review(pool,actor,scope,'draft',async(db,user,site,country)=>{
    if(country!==v.country)fail('scope',404);
    const existing=(await db.query(`SELECT ${columns} FROM wms_rate_drafts d
      WHERE custody_id=$1 AND request_id=$2`,[site,v.requestId])).rows[0];
    if(existing){
      if(existing.created_by!==user||existing.country!==country||existing.currency!==v.currency||
        existing.valid_from!==v.validFrom||existing.valid_until!==v.validUntil||
        input.meters.some(key=>existing[key]!==v.rates[key])||!sameCapacity((await db.query(capacitySelect,[site,existing.id])).rows,capacity))fail('conflict',409);
      return {id:existing.id,replay:true};
    }
    const result=await db.query(`INSERT INTO wms_rate_drafts
      (custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,
       receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [site,v.requestId,user,country,v.currency,v.decimals,v.validFrom,v.validUntil,...input.meters.map(key=>v.rates[key])]);
    const draftId=result.rows[0].id;
    for(const term of capacity)await db.query(`INSERT INTO wms_capacity_rate_terms
      (draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,$5,$6)`,
      [draftId,site,term.resource_id,user,term.unit_minor,term.period_seconds]);
    return {id:draftId,replay:false};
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
module.exports={sites,list,draft,approve,approvedAnchor};
