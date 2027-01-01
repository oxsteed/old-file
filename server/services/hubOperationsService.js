'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {withTransaction}=require('../utils/transaction');
const AppError=require('../utils/appError');
const {uuid,shape}=require('./warehouseCustodyInput');
const {reserveCapacity,transitionReservation}=require('../staging/wms/capacityReservationRepository');
const {readApprovedCapacityTerms}=require('../staging/wms/capacityRateTerms');
const {prepareAssemblyPlan}=require('../staging/wms/assemblyPlanRepository');
const {issueAssemblyPlan}=require('../staging/wms/assemblyIssueRepository');
const {recordAssemblyOutput}=require('../staging/wms/assemblyOutputRepository');
const {reviewAssemblyOutput,releaseAssemblyOutput}=require('../staging/wms/assemblyQualityRepository');
const floor=require('./warehouseCustodyService');
const {receivingGrant,assertStockRelease}=require('./hubReceiving');
const {MIXED_RECEIPTS_ACTIVE,receiveMixedIfActive}=require('./hubMixedReceiving');
const portal=require('./warehouseClient');
function check(ok,code='changed',status=409){if(!ok)throw new AppError('Hub operations refused',status,'hub_'+code);}
function amount(x,zero=false){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,11})$/.test(x)&&(zero||x!=='0'),'amount',400);return x;}
async function one(db,sql,args,code='changed',status=409){const {rows}=await db.query(sql,args);check(rows.length===1,code,status);return rows[0];}
const commandRoles={rent:'merchant',cancelRental:'merchant',window:'merchant',recipe:'merchant',plan:'merchant',confirm:'operator',occupy:'operator',release:'operator',expire:'operator',operatorCancel:'operator',invite:'operator',asn:'operator',receive:'operator',putaway:'operator',reconcile:'operator',approve:'operator',issue:'operator',output:'operator',review:'operator',qualityRelease:'operator',qualityDisposition:'operator'};
function roleFor(kind){check(Object.hasOwn(commandRoles,kind),'command',400);return commandRoles[kind];}
function nested(db){let borrowed=false;return {async connect(){check(!borrowed,'transaction');borrowed=true;return {query(sql,args){if(sql==='BEGIN'||sql==='BEGIN ISOLATION LEVEL READ COMMITTED')return db.query('SAVEPOINT hub_ops_inner');if(sql==='COMMIT')return db.query('RELEASE SAVEPOINT hub_ops_inner');if(sql==='ROLLBACK')return db.query('ROLLBACK TO SAVEPOINT hub_ops_inner');if(sql==='SET TRANSACTION ISOLATION LEVEL READ COMMITTED')return Promise.resolve();check(!/^\s*(BEGIN|END|START TRANSACTION|SET TRANSACTION|COMMIT|ABORT)/i.test(sql),'transaction');return db.query(sql,args);},release(){borrowed=false;}};}};}
async function context(db,actor,site,mode){
 const user=uuid(actor.userId);uuid(site);check(actor.country==='HT','scope',404);
 const {ok}=await one(db,'SELECT hub_ops_lock_site($1,$2,$3) ok',[site,user,mode]);check(ok,'scope',404);
 const s=await one(db,'SELECT id,tenant_id,client_id,warehouse_id,owner_id,country,business_name,warehouse_name FROM wms_merchant_scopes WHERE id=$1 AND country=\'HT\'',[site],'scope',404);
 return {db,site,s,user,mode,pool:nested(db),actor:{userId:user,country:'HT'},scope:{tenantId:s.tenant_id,clientId:s.client_id,warehouseId:s.warehouse_id,custodyId:site,actorId:user,country:'HT'}};
}
async function sites(pool,actor,mode){check(actor.country==='HT','scope',404);const user=uuid(actor.userId);
 const {rows}=await pool.query(`SELECT m.id,m.business_name,m.warehouse_name FROM wms_merchant_scopes m JOIN hub_ops_sites h ON h.custody_id=m.id AND h.enabled
 WHERE m.country='HT' AND ${mode==='merchant'?'m.owner_id=$1 AND EXISTS(SELECT 1 FROM wms_portal_scopes p WHERE p.id=m.id AND p.owner_id=$1 AND p.can_request)':'EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=m.id AND a.user_id=$1)'} ORDER BY m.id`,[user]);
 return {sites:rows};}
async function availability(pool,actor,site,v){shape(v,['resourceId','startsAt','endsAt','units']);
 return withTransaction(pool,async db=>{
  const ctx=await context(db,actor,site,'merchant');
  const res=await capacity(ctx,v);
  const {rows:[r]}=await db.query(`WITH holds AS (SELECT greatest(starts_at,$2::timestamptz) a,least(ends_at,$3::timestamptz) b,units
     FROM wms_capacity_reservations WHERE resource_id=$1 AND starts_at<$3 AND ends_at>$2
      AND (status IN('confirmed','occupied') OR status='held' AND expires_at>clock_timestamp())),
   events AS(SELECT a t,units delta FROM holds UNION ALL SELECT b,-units FROM holds),
   grouped AS(SELECT t,sum(delta) delta FROM events GROUP BY t),
   peak AS(SELECT coalesce(max(n),0) n FROM(SELECT sum(delta) OVER(ORDER BY t) n FROM grouped)x)
   SELECT greatest($4::bigint-peak.n,0)::text AS available FROM peak`,[v.resourceId,v.startsAt,v.endsAt,res.resource.total_units]);
  return {...res.quote,availableUnits:r.available,requestedAvailable:BigInt(v.units)<=BigInt(r.available)};
 },'hub_capacity_availability');}
async function capacity(ctx,v){const {db,site,scope}=ctx;
 const resource=await one(db,`SELECT r.kind,r.total_units FROM wms_capacity_resources r JOIN wms_capacity_entitlements e ON e.resource_id=r.id
 WHERE r.id=$1 AND r.active AND e.custody_id=$2 AND e.active AND e.can_reserve AND $3::timestamptz BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()+interval '1 year'`,[uuid(v.resourceId),site,v.startsAt]);
 const terms={...scope,resourceId:v.resourceId,resourceKind:resource.kind,currency:'HTG',startsAt:v.startsAt,endsAt:v.endsAt,units:amount(v.units)};
 const quote=await readApprovedCapacityTerms(db,terms);
 // All-inclusive cards retain the original zero-meter contract. A
 // metered rate must be separately reviewed and explicitly accepted by
 // this merchant; nonzero daily storage can never overlap paid pallet rent.
 const {inclusive}=await one(db,`SELECT on_hand_lpn_day=0 AND receive_lpn=0 AND putaway_lpn=0 AND pick_unit=0 AND pack_order=0 AND ship_order=0 AS inclusive FROM wms_rate_drafts WHERE id=$1`,[quote.rateDraftId],'pricing');
 let meterPolicy=null;
 if(!inclusive){meterPolicy=(await one(db,'SELECT hub_meter_capacity_policy($1,$2,$3,$4) AS policy',[site,quote.rateDraftId,ctx.user,v.startsAt],'pricing')).policy;check(meterPolicy,'meter_policy_required');}
 const depositMinor=(await one(db,'SELECT hub_rental_deposit_terms($1,$2,$3,$4) AS amount',[site,quote.rateDraftId,v.resourceId,ctx.user],'pricing')).amount;
 check(typeof depositMinor==='string'&&/^(0|[1-9][0-9]*)$/.test(depositMinor),'deposit_terms');
 check(depositMinor==='0'||process.env.OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED==='true','deposit_pending');
 return {resource,terms,quote:{...quote,metered:!inclusive,meterPolicy,depositMinor,depositRequired:depositMinor!=='0'}};
}
async function rent(ctx,v){const keys=['resourceId','startsAt','endsAt','units','acceptedMinor','rateDraftId'];if(Object.hasOwn(v,'meterPolicyDigest'))keys.push('meterPolicyDigest');if(Object.hasOwn(v,'acceptedDepositMinor'))keys.push('acceptedDepositMinor');shape(v,keys);const {terms,quote}=await capacity(ctx,v);
 check(v.acceptedMinor===quote.priceMinor&&v.rateDraftId===quote.rateDraftId&&
   (quote.metered?v.meterPolicyDigest===quote.meterPolicy.digest:!Object.hasOwn(v,'meterPolicyDigest'))&&
   (quote.depositRequired?v.acceptedDepositMinor===quote.depositMinor:!Object.hasOwn(v,'acceptedDepositMinor')),'quote');
 const r=await reserveCapacity(ctx.pool,{...terms,...quote,reservationId:randomUUID(),idempotencyKey:ctx.requestId});
 return [r.id,r.status];}
async function rental(ctx,v){shape(v,['reservationId']);const {db,site,kind,pool,scope,mode}=ctx;
 const {resource_id}=await one(db,'SELECT resource_id FROM wms_capacity_reservations WHERE custody_id=$1 AND id=$2',[site,uuid(v.reservationId)]);
 await one(db,'SELECT id FROM wms_capacity_resources WHERE id=$1 FOR UPDATE',[resource_id]);
 const r=await one(db,`SELECT *,starts_at<=clock_timestamp() AND clock_timestamp()<ends_at AS current_slot
 FROM wms_capacity_reservations WHERE custody_id=$1 AND id=$2 FOR UPDATE`,[site,uuid(v.reservationId)]);
 check(r.actor_id===ctx.s.owner_id&&r.currency==='HTG');
 const action=['cancelRental','operatorCancel'].includes(kind)?'cancel':kind;
 if(action==='occupy')check(r.current_slot,'slot');
 if(['confirm','occupy'].includes(action)){
  const funding=await one(db,`SELECT state FROM hub_ops_rental_funding WHERE reservation_id=$1 AND custody_id=$2 AND payer_user_id=$3 AND amount_minor=$4 AND currency_code='HTG' AND state='paid'`,[r.id,site,r.actor_id,r.price_minor],'funding_required');
  check(funding.state==='paid','funding_required');
 }
 if(action==='release'){
  check(r.status==='occupied');
  const unfinished=await db.query(`SELECT 1 FROM wms_assembly_plans p WHERE p.workstation_reservation_id=$1
    AND EXISTS(SELECT 1 FROM wms_assembly_issues i WHERE i.plan_id=p.id) AND NOT EXISTS(SELECT 1 FROM wms_assembly_outputs o WHERE o.plan_id=p.id)
    UNION ALL SELECT 1 FROM hub_ops_intakes h JOIN wms_line_balances l ON l.lpn_id=h.lpn_id WHERE h.pallet_id=$1 AND l.on_hand>0`,[r.id]);
  check(!unfinished.rows.length,'occupied');
 }
 const result=await transitionReservation(pool,{...scope,reservationId:r.id,resourceId:r.resource_id,actorMode:mode,action,reason:action==='cancel'?(mode==='merchant'?'customer_request':'operator_unavailable'):null});
 return [r.id,result.status];
}
async function inbound(ctx,v){const {site,actor,pool,db,requestId,kind}=ctx;
 if(kind==='invite'){shape(v,['windowId','grantId']);const r=await one(db,`INSERT INTO dock_invitations(window_id,grant_id,active)
 SELECT w.id,g.id,true FROM wms_inbound_windows w JOIN dock_scopes g ON g.custody_id=w.custody_id JOIN dock_scopes a ON a.custody_id=g.custody_id AND a.mode='operator' AND a.user_id=$1 WHERE w.id=$2 AND w.custody_id=$3 AND g.id=$4 AND g.mode='carrier' RETURNING window_id`,[ctx.user,uuid(v.windowId),site,uuid(v.grantId)],'scope',404);return [r.window_id,'invited'];}
 if(kind==='window'){shape(v,['asnId','startsAt','endsAt']);const r=await portal.requestWindow(pool,actor,site,{...v,requestId});return [r.id,'requested'];}
 if(kind==='receive'){
 if(Object.hasOwn(v,'mixedReceipt'))return receiveMixedIfActive(ctx,v,{receivingGrant,floor});
 shape(v,['appointmentId','palletId','receipt']);
 const {allowed}=await one(db,'SELECT hub_ops_receiving_at_dock($1,$2,$3) allowed',[site,ctx.user,uuid(v.appointmentId)]);
 check(allowed,'arrival');
 const grant=await receivingGrant(db,ctx.s,uuid(v.appointmentId),uuid(v.palletId));
 const result=await floor.post(pool,actor,site,{...v.receipt,kind,container:'pallet',asnId:grant.asn_id,requestId});
 const lpn=await one(db,'SELECT id FROM wms_lpns WHERE receipt_id=$1 AND custody_id=$2',[result.operationId,site]);
 await db.query('INSERT INTO hub_ops_intakes(custody_id,lpn_id,pallet_id,appointment_id) VALUES($1,$2,$3,$4)',[site,lpn.id,v.palletId,v.appointmentId]);return [lpn.id,'received'];}
 if(kind==='putaway'&&v.reason==='passed')await assertStockRelease(db,ctx.s,uuid(v.lpnId));
 const result=await floor.post(pool,actor,site,{...v,kind,requestId});return [result.operationId,kind];
}
async function recipe(ctx,v){const {site,user,db}=ctx;
 if(ctx.kind==='approve'){shape(v,['draftId','version']);await db.query('INSERT INTO wms_assembly_bom_approvals(draft_id,custody_id,approved_by,version) VALUES($1,$2,$3,$4)',[uuid(v.draftId),site,user,amount(v.version)]);return [v.draftId,'approved'];}
 shape(v,['outputSkuId','outputUnits','components','checks']);
 check(Array.isArray(v.components)&&v.components.length>0&&v.components.length<=50&&Array.isArray(v.checks)&&v.checks.length>0&&v.checks.length<=50,'recipe',400);
 const draft=randomUUID();await db.query("INSERT INTO wms_assembly_bom_drafts(id,custody_id,output_sku_id,output_units_per_batch,authored_by,actor_mode,country) VALUES($1,$2,$3,$4,$5,'merchant','HT')",[draft,site,uuid(v.outputSkuId),amount(v.outputUnits),user]);
 for(const i of v.components){shape(i,['skuId','units']);await db.query('INSERT INTO wms_assembly_bom_components(draft_id,custody_id,component_sku_id,units_per_batch) VALUES($1,$2,$3,$4)',[draft,site,uuid(i.skuId),amount(i.units)]);}
 for(const k of v.checks){check(['weight','seal','appearance','label','quantity','dimensions','packaging','lot_traceability'].includes(k),'check',400);await db.query('INSERT INTO wms_assembly_bom_checks(draft_id,custody_id,check_code) VALUES($1,$2,$3)',[draft,site,k]);}
 return [draft,'draft'];}
async function helper(ctx,job){const {worker}=await one(ctx.db,'SELECT hub_ops_job_assignment($1,$2,$3,$4,$5) worker',[ctx.site,uuid(job),ctx.s.owner_id,ctx.user,ctx.mode]);check(worker,'assignment');return worker;}
async function plan(ctx,v){shape(v,['bomDraftId','workstationReservationId','batchCount','inputs','jobId']);
 const worker=v.jobId===null?null:await helper(ctx,v.jobId);
 const p=await prepareAssemblyPlan(ctx.pool,ctx.actor,{requestId:ctx.requestId,custodyId:ctx.site,bomDraftId:v.bomDraftId,workstationReservationId:v.workstationReservationId,batchCount:v.batchCount,inputs:v.inputs});
 await ctx.db.query('INSERT INTO hub_ops_batch_jobs(custody_id,plan_id,job_id,helper_id) VALUES($1,$2,$3,$4)',[ctx.site,p.planId,v.jobId,worker]);return [p.planId,'planned'];}
async function make(ctx,v){const {site,db,pool,actor,kind}=ctx;
 const batch=await one(db,'SELECT * FROM hub_ops_batch_jobs WHERE custody_id=$1 AND plan_id=$2',[site,uuid(v.planId)]);const args={...v,custodyId:site};
 if(['issue','output'].includes(kind)&&batch.job_id)check(await helper(ctx,batch.job_id)===batch.helper_id,'assignment');
 if(kind==='issue'){await issueAssemblyPlan(pool,actor,args);return [v.planId,'issued'];}
 if(kind==='output'){await recordAssemblyOutput(pool,actor,args);return [v.planId,'quarantine'];}
 if(kind==='review'){const r=await reviewAssemblyOutput(pool,actor,args);return [v.planId,r.passed?'passed':'failed'];}
 if(kind==='qualityDisposition'){shape(v,['planId','disposition']);check(['hold','rework_requested','disposal_requested'].includes(v.disposition),'disposition',400);
  const r=await one(db,`SELECT q.plan_id FROM wms_assembly_quality_seals q JOIN wms_assembly_grants g ON g.custody_id=q.custody_id AND g.user_id=$3 AND g.actor_mode='operator' AND g.can_review_quality WHERE q.custody_id=$1 AND q.plan_id=$2 AND NOT q.passed`,[site,v.planId,ctx.user],'quality',403);
  await db.query('INSERT INTO hub_ops_quality_dispositions(custody_id,plan_id,actor_id,disposition) VALUES($1,$2,$3,$4)',[site,r.plan_id,ctx.user,v.disposition]);
  // Disposition requests do not destroy or release physical quarantine stock.
  return [v.planId,v.disposition];}
 await releaseAssemblyOutput(pool,actor,args);return [v.planId,'released'];
}
const handlers={rent,cancelRental:rental,operatorCancel:rental,confirm:rental,occupy:rental,release:rental,expire:rental,window:inbound,invite:inbound,asn:inbound,receive:inbound,putaway:inbound,reconcile:inbound,recipe,approve:recipe,plan,issue:make,output:make,review:make,qualityRelease:make,qualityDisposition:make};
async function execute(pool,actor,site,command){shape(command,['kind','requestId','input']);const mode=roleFor(command.kind),requestId=uuid(command.requestId);check(command.input&&typeof command.input==='object'&&!Array.isArray(command.input),'input',400);
 const fingerprint=createHash('sha256').update(JSON.stringify([command.kind,command.input])).digest();
 return withTransaction(pool,async db=>{const ctx=await context(db,actor,site,mode);
  const {rows:[old]}=await db.query('SELECT actor_id,custody_id,fingerprint,reference_id,outcome FROM hub_ops_commands WHERE request_id=$1',[requestId]);
  if(old){check(old.actor_id===ctx.user&&old.custody_id===site&&Buffer.from(old.fingerprint).equals(fingerprint),'conflict');return {id:old.reference_id,state:old.outcome,replayed:true};}
  const [id,state]=await handlers[command.kind]({...ctx,requestId,kind:command.kind},command.input);
  await db.query('INSERT INTO hub_ops_commands(request_id,custody_id,actor_id,kind,fingerprint,reference_id,outcome) VALUES($1,$2,$3,$4,$5,$6,$7)',[requestId,site,ctx.user,command.kind,fingerprint,id,state]);
  return {id,state,replayed:false};
 },'hub_ops_command');
}
async function workspace(pool,actor,site,mode){return withTransaction(pool,async db=>{
 const ctx=await context(db,actor,site,mode); const rows=async(sql,args=[site])=>(await db.query(sql,args)).rows;
 const result={site:ctx.s,mode,currency:'HTG',
  rentals:await rows(`SELECT r.id,r.resource_id,r.resource_kind,r.units,r.starts_at,r.ends_at,r.expires_at,r.price_minor::text,r.status,f.state AS funding_state FROM wms_capacity_reservations r LEFT JOIN hub_ops_rental_funding f ON f.reservation_id=r.id WHERE r.custody_id=$1 ORDER BY r.created_at DESC LIMIT 100`),
  stock:await rows(`SELECT b.line_id,b.sku_id,b.lot,b.on_hand::text,b.available::text,b.bucket,
    CASE WHEN $2 THEN b.lpn_id END AS lpn_id,CASE WHEN $2 THEN l.code END AS lpn,
    CASE WHEN $2 THEN b.bin_id END AS bin_id,CASE WHEN $2 THEN b.position_event END AS position_event,
    CASE WHEN $2 THEN a.outcome END AS receipt_outcome
    FROM wms_line_balances b JOIN wms_lpns l ON l.custody_id=b.custody_id AND l.id=b.lpn_id
    LEFT JOIN wms_reconciliations a ON a.asn_id=l.asn_id AND a.custody_id=l.custody_id
    WHERE b.custody_id=$1 ORDER BY b.line_id LIMIT 200`,[site,mode==='operator']),
  items:await rows('SELECT id,barcode,base_uom,track_lot,track_serial,track_expiry FROM wms_custody_items WHERE custody_id=$1 ORDER BY barcode LIMIT 200'),
  recipes:await rows(`SELECT d.id,d.output_sku_id,d.output_units_per_batch::text,a.version,(SELECT max(a2.version) FROM wms_assembly_bom_approvals a2 JOIN wms_assembly_bom_drafts d2 ON d2.id=a2.draft_id WHERE d2.custody_id=d.custody_id AND d2.output_sku_id=d.output_sku_id)::integer AS latest,(SELECT json_agg(json_build_object('sku',component_sku_id,'units',units_per_batch::text)) FROM wms_assembly_bom_components WHERE draft_id=d.id) components,(SELECT json_agg(check_code ORDER BY check_code) FROM wms_assembly_bom_checks WHERE draft_id=d.id) checks FROM wms_assembly_bom_drafts d LEFT JOIN wms_assembly_bom_approvals a ON a.draft_id=d.id WHERE d.custody_id=$1 ORDER BY d.created_at DESC LIMIT 100`),
  batches:await rows(`SELECT p.id,p.bom_draft_id,p.output_units::text,b.job_id,CASE WHEN $2 THEN out.operation_id END AS position_event,CASE WHEN r.plan_id IS NOT NULL THEN 'released' WHEN q.passed THEN 'passed' WHEN NOT q.passed THEN 'failed' WHEN out.plan_id IS NOT NULL THEN 'quarantine' WHEN i.plan_id IS NOT NULL THEN 'issued' ELSE 'planned' END AS state FROM hub_ops_batch_jobs b JOIN wms_assembly_plans p ON p.id=b.plan_id LEFT JOIN wms_assembly_issues i ON i.plan_id=p.id LEFT JOIN wms_assembly_outputs out ON out.plan_id=p.id LEFT JOIN wms_assembly_quality_seals q ON q.plan_id=p.id LEFT JOIN wms_assembly_quality_releases r ON r.plan_id=p.id WHERE b.custody_id=$1 ORDER BY p.planned_at DESC LIMIT 100`,[site,mode==='operator']),
  inbound:await rows(`SELECT a.id,a.code,w.id AS window_id,ar.appointment_id,inv.grant_id,d.appointment_id AS booked_id,d.event_id,d.starts_at,(SELECT l.receipt_id FROM wms_lpns l JOIN wms_movements m ON m.id=l.receipt_id WHERE l.asn_id=a.id ORDER BY m.seq DESC LIMIT 1) AS last_receipt FROM wms_asns a LEFT JOIN wms_inbound_windows w ON w.asn_id=a.id LEFT JOIN dock_invitations inv ON inv.window_id=w.id LEFT JOIN dock_active d ON d.window_id=w.id LEFT JOIN dock_arrivals ar ON ar.appointment_id=d.appointment_id WHERE a.custody_id=$1 AND NOT EXISTS(SELECT 1 FROM wms_reconciliations r WHERE r.asn_id=a.id) ORDER BY a.code LIMIT 100`)};
 if(mode==='operator' && result.inbound.length){
  const {asnSummary}=require('./warehouseFloor');
  const summaries=await rows(`SELECT s.*, a.can_review AND (s.variance='exact' OR NOT EXISTS(
    SELECT 1 FROM wms_lpns l JOIN wms_operations op ON op.id=l.receipt_id
    WHERE l.custody_id=$1 AND l.asn_id=s.id AND op.actor_id=$2
  )) AS can_reconcile FROM (${asnSummary}) s JOIN wms_assignments a ON a.custody_id=$1 AND a.user_id=$2
    WHERE s.id=ANY($3::uuid[]) AND s.outcome IS NULL`,[site,ctx.user,result.inbound.map(r=>r.id)]);
  const byId=new Map(summaries.map(s=>[s.id,s]));
  result.inbound=result.inbound.map(r=>({...r,...byId.get(r.id)}));
 }
 if(mode==='operator'&&MIXED_RECEIPTS_ACTIVE)result.mixedReceipts=await rows(`SELECT id,pallet_code,good_lpn_id,damaged_lpn_id,asn_id,sku_id,received::text,good_units::text,damaged_units::text
    FROM hub_ops_mixed_receipts WHERE custody_id=$1 ORDER BY id LIMIT 100`);
 const assembly=(await rows('SELECT * FROM wms_assembly_grants WHERE custody_id=$1 AND user_id=$2 AND actor_mode=$3',[site,ctx.user,mode]))[0]||{};
 const rentGrant=(await rows('SELECT * FROM wms_capacity_operator_grants WHERE custody_id=$1 AND user_id=$2',[site,ctx.user]))[0]||{};
 result.grants=mode==='merchant'?{recipe:assembly.can_draft_bom===true,plan:assembly.can_plan_batch===true}:{
   approve:assembly.can_approve_bom===true,issue:assembly.can_issue_batch===true,output:assembly.can_record_output===true,
   review:assembly.can_review_quality===true,quality_release:assembly.can_release_output===true,qualityDisposition:assembly.can_review_quality===true,
   confirm:rentGrant.can_confirm===true,occupy:rentGrant.can_occupy===true,release:rentGrant.can_release===true,
   expire:rentGrant.can_expire===true,operatorCancel:rentGrant.can_cancel===true};
 if(mode==='merchant'){result.rates=await rows(`SELECT r.id,r.kind,t.draft_id,t.unit_minor::text,t.period_seconds,t.valid_from::text,t.valid_until::text,NOT m.inclusive AS metered,meter.policy AS meter_policy
 FROM wms_capacity_resources r JOIN wms_capacity_entitlements e ON e.resource_id=r.id
 JOIN wms_approved_capacity_rates t ON t.resource_id=r.id AND t.custody_id=e.custody_id JOIN wms_rate_drafts d ON d.id=t.draft_id
 CROSS JOIN LATERAL(SELECT d.on_hand_lpn_day=0 AND d.receive_lpn=0 AND d.putaway_lpn=0 AND d.pick_unit=0 AND d.pack_order=0 AND d.ship_order=0 AS inclusive)m
 CROSS JOIN LATERAL(SELECT CASE WHEN m.inclusive THEN NULL ELSE hub_meter_capacity_policy(e.custody_id,t.draft_id,$2,clock_timestamp()) END AS policy) meter
 WHERE e.custody_id=$1 AND r.active AND e.active AND e.can_reserve AND t.currency='HTG' AND t.valid_until>=current_date
 AND (m.inclusive OR meter.policy IS NOT NULL) ORDER BY r.kind,t.valid_from LIMIT 100`,[site,ctx.user]);result.jobs=await rows('SELECT * FROM hub_ops_jobs($1,$2)',[site,ctx.user]);}
 else{result.bins=await rows('SELECT id,bucket,code FROM wms_bins WHERE custody_id=$1 ORDER BY code LIMIT 200');result.carriers=await rows("SELECT id,carrier_name FROM dock_scopes WHERE custody_id=$1 AND mode='carrier' ORDER BY carrier_name LIMIT 100");result.policy=(await one(db,'SELECT max(version)::text AS version FROM wms_policies WHERE custody_id=$1',[site])).version;}
 return result;
},'hub_ops_workspace');}
module.exports={roleFor,sites,workspace,availability,execute};
