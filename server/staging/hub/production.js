'use strict';

const {randomUUID} = require('node:crypto');
const {check,one,amount,uuid,shape,code,transfer} = require('./core');
const {reserveCapacity,transitionReservation} = require('../wms/capacityReservationRepository');
const {readApprovedCapacityTerms} = require('../wms/capacityRateTerms');
const {prepareAssemblyPlan} = require('../wms/assemblyPlanRepository');
const {issueAssemblyPlan} = require('../wms/assemblyIssueRepository');
const {recordAssemblyOutput} = require('../wms/assemblyOutputRepository');
const {reviewAssemblyOutput,releaseAssemblyOutput} = require('../wms/assemblyQualityRepository');
const {bindCommerceProduct} = require('../wms/commerceBindingRepository');
const {draftCommerceOffer} = require('../wms/commerceOfferRepository');
const floor = require('../../services/warehouseCustodyService');
const portal = require('../../services/warehouseClient');

function scope(ctx) {
  return {tenantId:ctx.s.tenant_id,clientId:ctx.s.client_id,warehouseId:ctx.s.warehouse_id,
    custodyId:ctx.site,actorId:ctx.user,country:'HT'};
}

async function rent(ctx,v) {
  const {db,site,pool,requestId}=ctx;
  shape(v,['resourceId','startsAt','endsAt','units','acceptedMinor','rateDraftId']);
  const resource=await one(db,`SELECT r.kind FROM wms_capacity_resources r JOIN wms_capacity_entitlements e
    ON r.id=e.resource_id WHERE r.id=$1 AND r.active AND e.custody_id=$2 AND e.active AND e.can_reserve
    AND $3::timestamptz BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()+interval '1 year'`,
  [uuid(v.resourceId),site,v.startsAt]);
  const terms={...scope(ctx),resourceId:v.resourceId,resourceKind:resource.kind,currency:'HTG',
    startsAt:v.startsAt,endsAt:v.endsAt,units:amount(v.units)};
  const quote=await readApprovedCapacityTerms(db,terms);
  check(v.acceptedMinor===quote.priceMinor && v.rateDraftId===quote.rateDraftId,'quote');
  // Only all-inclusive rentals are supported in this trial. Do not run
  // a second storage meter or silently omit handling fees from the report.
  await one(db,`SELECT id FROM wms_rate_drafts WHERE id=$1 AND on_hand_lpn_day=0
    AND receive_lpn=0 AND putaway_lpn=0 AND pick_unit=0 AND pack_order=0 AND ship_order=0`,[quote.rateDraftId],'pricing');
  const reservation=await reserveCapacity(pool,{...terms,...quote,reservationId:randomUUID(),idempotencyKey:requestId});
  return [reservation.id,reservation.status];
}

async function rental(ctx,v) {
  shape(v,['reservationId']);
  const {db,site,kind,pool}=ctx;
  const r=await one(db,`SELECT *,starts_at<=clock_timestamp() AND clock_timestamp()<ends_at AS current_slot
    FROM wms_capacity_reservations WHERE custody_id=$1 AND id=$2 FOR UPDATE`,[site,uuid(v.reservationId)]);
  check(r.actor_id===ctx.s.owner && r.currency==='HTG');
  const action=kind==='cancelRental'?'cancel':kind;
  if(action==='occupy') check(r.current_slot,'slot');
  if(action==='confirm') check(r.status==='held');
  if(action==='release') {
    check(r.status==='occupied');
    const unfinished=await db.query(`SELECT 1 FROM wms_assembly_plans p WHERE p.workstation_reservation_id=$1
      AND EXISTS(SELECT FROM wms_assembly_issues i WHERE i.plan_id=p.id)
      AND NOT EXISTS(SELECT FROM wms_assembly_outputs o WHERE o.plan_id=p.id)
      UNION ALL SELECT 1 FROM hub_intakes h JOIN wms_line_balances l ON l.lpn_id=h.lpn_id
        WHERE h.pallet_id=$1 AND l.on_hand>0`,[r.id]);
    check(!unfinished.rows.length,'occupied');
  }
  const result=await transitionReservation(pool,{...scope(ctx),reservationId:r.id,resourceId:r.resource_id,
    actorMode:action==='cancel'?'merchant':'operator',action,reason:action==='cancel'?'customer_request':null});
  check(!result.replayed);
  if(action==='confirm') await transfer(ctx,r.id,'rental',r.actor_id,null,r.price_minor);
  if(action==='cancel' && r.status==='confirmed') await transfer(ctx,r.id,'rental_refund',null,r.actor_id,r.price_minor);
  return [r.id,result.status];
}

async function inbound(ctx,v) {
  const {site,actor,pool,db,requestId,kind}=ctx;
  if(kind==='invite') {
    shape(v,['windowId','grantId']);
    const invite=await one(db,`INSERT INTO dock_invitations(window_id,grant_id,active)
      SELECT w.id,g.id,true FROM wms_inbound_windows w JOIN dock_scopes g ON g.custody_id=w.custody_id
      JOIN dock_scopes a ON a.custody_id=g.custody_id AND a.mode='operator' AND a.user_id=$1
      WHERE w.id=$2 AND w.custody_id=$3 AND g.id=$4 AND g.mode='carrier' RETURNING window_id`,
      [ctx.user,uuid(v.windowId),site,uuid(v.grantId)],'scope',404);
    return [invite.window_id,'invited'];
  }
  if(kind==='window') {
    shape(v,['asnId','startsAt','endsAt']);
    const {id}=await portal.requestWindow(pool,actor,site,{...v,requestId});
    return [id,'requested'];
  }
  if(kind==='receive') {
    shape(v,['appointmentId','palletId','receipt']);
    const grant=await one(db,`SELECT w.asn_id,r.units FROM dock_arrivals a
      JOIN dock_active d ON d.appointment_id=a.appointment_id AND d.event_id=a.placement_id
      JOIN wms_inbound_windows w ON w.id=d.window_id AND w.custody_id=a.custody_id
      JOIN wms_capacity_reservations r ON r.custody_id=a.custody_id
      WHERE a.custody_id=$1 AND a.appointment_id=$2 AND r.id=$3 AND r.resource_kind='pallet'
        AND r.status='occupied' AND r.actor_id=$4 AND clock_timestamp()<r.ends_at
        AND (SELECT count(*) FROM hub_intakes WHERE pallet_id=r.id)<r.units FOR UPDATE OF r`,
      [site,uuid(v.appointmentId),uuid(v.palletId),ctx.s.owner],'arrival');
    const result=await floor.post(pool,actor,site,{...v.receipt,kind,container:'pallet',asnId:grant.asn_id,requestId});
    const lpn=await one(db,'SELECT id FROM wms_lpns WHERE receipt_id=$1 AND custody_id=$2',[result.operationId,site]);
    await db.query('INSERT INTO hub_intakes(custody_id,lpn_id,pallet_id,appointment_id) VALUES($1,$2,$3,$4)',
      [site,lpn.id,v.palletId,v.appointmentId]);
    return [lpn.id,'received'];
  }
  const result=await floor.post(pool,actor,site,{...v,kind,requestId});
  return [result.operationId,kind];
}

async function recipe(ctx,v) {
  const {site,user,db}=ctx;
  if(ctx.kind==='approve') {
    shape(v,['draftId','version']);
    await db.query(`INSERT INTO wms_assembly_bom_approvals(draft_id,custody_id,approved_by,version)
      VALUES($1,$2,$3,$4)`,[uuid(v.draftId),site,user,amount(v.version)]);
    return [v.draftId,'approved'];
  }
  shape(v,['outputSkuId','outputUnits','components','checks']);
  check(Array.isArray(v.components)&&v.components.length>0&&v.components.length<=50&&
    Array.isArray(v.checks)&&v.checks.length>0&&v.checks.length<=50,'recipe',400);
  const draft=randomUUID();
  await db.query(`INSERT INTO wms_assembly_bom_drafts(id,custody_id,output_sku_id,output_units_per_batch,authored_by,actor_mode,country)
    VALUES($1,$2,$3,$4,$5,'merchant','HT')`,[draft,site,uuid(v.outputSkuId),amount(v.outputUnits),user]);
  for (const item of v.components) {
    shape(item,['skuId','units']);
    await db.query('INSERT INTO wms_assembly_bom_components(draft_id,custody_id,component_sku_id,units_per_batch) VALUES($1,$2,$3,$4)',
      [draft,site,uuid(item.skuId),amount(item.units)]);
  }
  for (const key of v.checks) {
    check(typeof key==='string' && /^[a-z][a-z0-9_]{0,47}$/.test(key),'check',400);
    await db.query('INSERT INTO wms_assembly_bom_checks(draft_id,custody_id,check_code) VALUES($1,$2,$3)',[draft,site,key]);
  }
  return [draft,'draft'];
}

async function helper(ctx,job) {
  const {worker}=await one(ctx.db,'SELECT hub_assigned_helper($1,$2) worker',[uuid(job),ctx.s.owner]);
  check(worker,'assignment');
  return worker;
}

async function plan(ctx,v) {
  const {site,db,pool,actor,requestId}=ctx;
  shape(v,['bomDraftId','workstationReservationId','batchCount','inputs','materialsMinor','laborMinor','jobId']);
  const worker=v.jobId===null?null:await helper(ctx,v.jobId);
  check((worker===null)===(amount(v.laborMinor,true)==='0'),'assignment');
  const proposal=await prepareAssemblyPlan(pool,actor,{requestId,custodyId:site,bomDraftId:v.bomDraftId,
    workstationReservationId:v.workstationReservationId,batchCount:v.batchCount,inputs:v.inputs});
  await db.query(`INSERT INTO hub_batches(custody_id,plan_id,job_id,helper_id,materials_minor,labor_minor)
    VALUES($1,$2,$3,$4,$5,$6)`,[site,proposal.planId,v.jobId,worker,amount(v.materialsMinor,true),v.laborMinor]);
  return [proposal.planId,'planned'];
}

async function make(ctx,v) {
  const {site,db,pool,actor,kind}=ctx;
  const batch=await one(db,'SELECT * FROM hub_batches WHERE custody_id=$1 AND plan_id=$2',[site,uuid(v.planId)]);
  const args={...v,custodyId:site};
  if (kind==='issue'||kind==='output') {
    if(batch.job_id) check(await helper(ctx,batch.job_id)===batch.helper_id,'assignment');
    if(kind==='issue') {
      await issueAssemblyPlan(pool,actor,args);
      return [v.planId,'issued'];
    }
    const made=await recordAssemblyOutput(pool,actor,args);
    check(!made.replayed);
    if(batch.helper_id) await transfer(ctx,batch.plan_id,'labor',ctx.s.owner,batch.helper_id,batch.labor_minor);
    return [v.planId,'quarantine'];
  }
  if(kind==='review') {
    const result=await reviewAssemblyOutput(pool,actor,args);
    return [v.planId,result.passed?'passed':'failed'];
  }
  await releaseAssemblyOutput(pool,actor,args);
  return [v.planId,'released'];
}

async function publish(ctx,v) {
  shape(v,['planId','expectedRevision','unitMinor']);
  const {site,actor,db,pool,requestId}=ctx;
  const item=await one(db,`SELECT v.product_id,i.variant_id,r.sku_id,r.lot
    FROM hub_batches b JOIN wms_assembly_quality_releases q ON q.plan_id=b.plan_id
    JOIN wms_receipt_lines r ON r.lpn_id=q.lpn_id JOIN wms_custody_items i ON i.id=r.sku_id
    JOIN business_product_variants v ON v.id=i.variant_id
    WHERE b.custody_id=$1 AND b.plan_id=$2 AND NOT i.track_serial
      AND NOT EXISTS(SELECT 1 FROM wms_receipt_lines x WHERE x.sku_id=r.sku_id
        AND x.custody_id=b.custody_id AND x.lot=r.lot AND x.lpn_id<>r.lpn_id)`,[site,uuid(v.planId)],'lot');
  await bindCommerceProduct(pool,actor,{custodyId:site,productId:item.product_id,variantId:item.variant_id});
  const offer=await draftCommerceOffer(pool,actor,{productId:item.product_id,requestId,
    expectedRevision:v.expectedRevision,currency:'HTG',unitMinor:amount(v.unitMinor)});
  await db.query(`INSERT INTO hub_listings(offer_id,custody_id,plan_id,lot,sku_id) VALUES($1,$2,$3,$4,$5)`,
    [offer.offerId,site,v.planId,code(item.lot),item.sku_id]);
  return [offer.offerId,'published'];
}

const merchant={rent,cancelRental:rental,window:inbound,recipe,plan,publish};
const operator={confirm:rental,occupy:rental,release:rental,expire:rental,invite:inbound,asn:inbound,receive:inbound,
  putaway:inbound,reconcile:inbound,approve:recipe,issue:make,output:make,review:make,qualityRelease:make};
module.exports={merchant,operator};
