'use strict';
const {context,transaction,one,sites,check,shape,uuid,digest} = require('./core');
const {merchant,operator} = require('./production');
const {order,sale} = require('./commerce');

const handlers = new Map();
for (const [role,commands] of Object.entries({
  merchant, operator:{...operator,reserve:sale,pick:sale,pack:sale,stage:sale,ship:sale,cancel:sale,acceptReturn:sale},
  shopper:{order,pay:sale,ticket:sale,withdraw:sale,dispute:sale},
  clerk:{shelve:sale,collect:sale,returnPackage:sale}
})) {
  for(const [name,run] of Object.entries(commands)) handlers.set(name,{role,run});
}
function roleFor(kind) {
  check(handlers.has(kind),'command',400);
  return handlers.get(kind).role;
}

async function execute(pool,actor,site,command) {
  shape(command,['kind','requestId','input']);
  const {kind,input}=command,requestId=uuid(command.requestId);
  const role=roleFor(kind);
  check(input && typeof input==='object' && !Array.isArray(input),'input',400);
  // A low-entropy pickup PIN must never be stored as a fast hash.
  // An identical request ID cannot reissue a secret or change a prior decision.
  const fingerprint=digest(JSON.stringify([kind,{...input,pin:undefined}]));
  return transaction(pool,async db=>{
    const ctx=await context(db,actor,site);
    await ctx.access(role);
    const previous=(await db.query(`SELECT actor_id,custody_id,fingerprint,reference_id,outcome
      FROM hub_commands WHERE request_id=$1`,[requestId])).rows[0];
    if(previous) {
      check(previous.actor_id===ctx.user && previous.custody_id===ctx.site &&
        Buffer.from(previous.fingerprint).equals(fingerprint),'conflict');
      return {id:previous.reference_id,state:previous.outcome,replayed:true};
    }
    const [id,state,privateFields]=await handlers.get(kind).run({...ctx,requestId,kind,fingerprint},input);
    await db.query(`INSERT INTO hub_commands(request_id,custody_id,actor_id,kind,fingerprint,reference_id,outcome)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[requestId,ctx.site,ctx.user,kind,fingerprint,id,state]);
    return {id,state,replayed:false,...privateFields};
  });
}

// Cash flow and inventory costing are different measures. Expense rentals
// when confirmed, capitalize labor/materials on successful output and
// recognize a proportional share only on collection (integer HTG centimes).
async function statement(ctx) {
  const {db,site,user}=ctx;
  const rows=await one(db,`WITH produced AS (
    SELECT b.plan_id,b.materials_minor+b.labor_minor AS cost,p.output_units,
      coalesce((SELECT sum(o.units) FROM hub_orders o JOIN hub_listings l ON l.offer_id=o.offer_id
        WHERE l.plan_id=b.plan_id AND o.collected_by IS NOT NULL AND o.state<>'returned'),0) sold
    FROM hub_batches b JOIN wms_assembly_plans p ON p.id=b.plan_id
    JOIN wms_assembly_outputs a ON a.plan_id=b.plan_id WHERE b.custody_id=$1 AND p.actor_id=$2
  ), money AS (
    SELECT coalesce(sum(CASE kind WHEN 'earning' THEN amount_minor WHEN 'reversal' THEN -amount_minor ELSE 0 END),0) earned,
      coalesce(sum(CASE kind WHEN 'rental' THEN amount_minor WHEN 'rental_refund' THEN -amount_minor ELSE 0 END),0) rental
    FROM hub_transfers WHERE custody_id=$1 AND (from_user=$2 OR to_user=$2)
  ), orders AS (
    SELECT coalesce(sum(gross_minor) FILTER(WHERE collected_by IS NOT NULL AND state<>'returned'),0) gross,
      coalesce(sum(gross_minor) FILTER(WHERE state IN ('returned','refunded')),0) refunded,
      coalesce(sum(gross_minor) FILTER(WHERE state IN ('funded','picking','picked','packed','staged','shipped','ready')
        OR state='return_pending' AND collected_by IS NULL),0) held
    FROM hub_orders WHERE custody_id=$1 AND merchant_id=$2
  ), costs AS (
    SELECT coalesce(sum(cost),0) total,coalesce(sum(floor(cost::numeric*sold/output_units)),0) recognized FROM produced
  ) SELECT gross::text,earned::text,held::text,refunded::text,(gross-earned)::text AS fees,rental::text,
      total::text AS production,recognized::text AS cost,(total-recognized)::text AS unsold,
      (earned-rental-recognized)::text AS margin FROM money,orders,costs`,[site,user]);
  return rows;
}

async function workspace(pool,actor,site) {
  return transaction(pool,async db=>{
    const ctx=await context(db,actor,site);
    const {s,user}=ctx;
    const rows=async(sql,args=[site])=>(await db.query(sql,args)).rows;
    const data={merchant:s.merchant,operator:s.operator,clerk:s.clerk,shopper:s.shopper,currency:'HTG',
      stations:await rows(`SELECT st.id,st.name,EXISTS(SELECT FROM hub_clerks k WHERE k.station_id=st.id
        AND k.user_id=$2 AND k.active) AS staffed FROM hub_stations st WHERE st.custody_id=$1 AND st.active ORDER BY name`,[site,user]),
      listings:await rows('SELECT offer_id,name,unit_minor::text,available::text,lot FROM hub_catalog WHERE custody_id=$1 ORDER BY name LIMIT 100'),
      orders:await rows(`SELECT o.id,o.state,o.units,o.gross_minor::text,o.station_id,st.name AS station,p.name,
        o.expires_at,o.cancel_requested,o.assisted,o.buyer_id=$2 AS mine,
        (SELECT json_agg(json_build_object('state',e.outcome,'at',e.created_at) ORDER BY e.created_at)
           FROM hub_commands e WHERE e.custody_id=o.custody_id AND e.reference_id=o.id
             AND e.kind<>'ticket' AND e.outcome<>'invalid_ticket') AS history,
        CASE WHEN $3 OR k.active THEN o.package_code END AS package_code,
        CASE WHEN k.active THEN o.shelf END AS shelf,coalesce(k.active,false) AS counter,
        CASE WHEN $3 THEN n.id END AS task_id,CASE WHEN $3 THEN n.path END AS path,
        CASE WHEN $3 THEN n.units::text END AS pick_units,CASE WHEN $3 THEN n.lot END AS lot
        FROM hub_orders o JOIN hub_stations st ON st.id=o.station_id
        JOIN wms_commerce_offers f ON f.id=o.offer_id JOIN business_products p ON p.id=f.business_product_id
        LEFT JOIN hub_clerks k ON k.station_id=o.station_id AND k.user_id=$2 AND k.active AND st.active
        LEFT JOIN wms_next_pick n ON n.order_id=o.hold_id
        WHERE o.custody_id=$1 AND (o.buyer_id=$2 OR o.merchant_id=$2 OR $3 OR k.active)
        ORDER BY o.requested_at DESC LIMIT 100`,[site,user,s.operator])};
    if(s.shopper) {
      data.balance=(await one(db,'SELECT balance_minor::text FROM hub_balances WHERE custody_id=$1 AND user_id=$2',[site,user])).balance_minor;
      data.ledger=await rows(`SELECT reference_id,kind,created_at,
        (CASE WHEN from_user=$2 THEN -amount_minor ELSE amount_minor END)::text AS amount
        FROM hub_transfers WHERE custody_id=$1 AND (from_user=$2 OR to_user=$2) ORDER BY created_at DESC LIMIT 100`,[site,user]);
    }
    if(s.merchant || s.operator) {
      if(s.merchant) await ctx.access('merchant');
      if(s.operator) await ctx.access('operator');
      // Only show controls backed by current grants. Each command also
      // locks and rechecks its own authority at submission time.
      data.grants=await one(db,`SELECT
        coalesce(m.can_draft_bom,false) AS recipe,coalesce(m.can_plan_batch,false) AS plan,
        coalesce(b.can_bind,false) AS publish,coalesce(a.can_approve_bom,false) AS approve,
        coalesce(a.can_issue_batch,false) AS issue,coalesce(a.can_record_output,false) AS output,
        coalesce(a.can_review_quality AND w.can_review,false) AS review,
        coalesce(a.can_release_output AND w.can_review,false) AS quality_release,
        coalesce(h.can_prepare AND d.can_plan,false) AS reserve,coalesce(d.can_plan,false) AS cancel,
        coalesce(d.can_pick,false) AS pick,coalesce(d.can_ship,false) AS ship,
        coalesce(c.can_confirm,false) AS confirm,coalesce(c.can_occupy,false) AS occupy,
        coalesce(c.can_expire,false) AS expire,coalesce(c.can_release,false) AS release
        FROM (SELECT $1::uuid AS custody_id,$2::uuid AS user_id) u
        LEFT JOIN wms_assignments w USING(custody_id,user_id)
        LEFT JOIN wms_capacity_operator_grants c USING(custody_id,user_id)
        LEFT JOIN wms_commerce_grants b USING(custody_id,user_id)
        LEFT JOIN wms_dispatch_grants d USING(custody_id,user_id)
        LEFT JOIN wms_commerce_hold_grants h USING(custody_id,user_id)
        LEFT JOIN wms_assembly_grants m ON (m.custody_id,m.user_id,m.actor_mode)=(u.custody_id,u.user_id,'merchant')
        LEFT JOIN wms_assembly_grants a ON (a.custody_id,a.user_id,a.actor_mode)=(u.custody_id,u.user_id,'operator')`,[site,user]);
      data.rentals=await rows(`SELECT id,status,starts_at,ends_at,expires_at,units,resource_kind,price_minor::text
         FROM wms_capacity_reservations WHERE custody_id=$1 ORDER BY created_at DESC LIMIT 100`);
      data.items=await rows('SELECT id,barcode,base_uom,track_lot FROM wms_custody_items WHERE custody_id=$1 ORDER BY barcode LIMIT 200');
      data.stock=await rows(`SELECT l.line_id,l.sku_id,l.lot,l.on_hand::text,l.available::text,l.bucket,
         CASE WHEN $2 THEN (SELECT code FROM wms_lpns WHERE id=l.lpn_id) END AS lpn, CASE WHEN $2 THEN l.lpn_id END AS lpn_id,CASE WHEN $2 THEN l.bin_id END AS bin_id,
         CASE WHEN $2 THEN l.position_event END AS position_event
         FROM wms_line_balances l WHERE l.custody_id=$1 ORDER BY l.line_id LIMIT 200`,[site,s.operator]);
      data.recipes=await rows(`SELECT d.id,d.output_sku_id,d.output_units_per_batch::text,a.version,
          (SELECT max(v.version) FROM wms_assembly_bom_approvals v JOIN wms_assembly_bom_drafts prev
            ON prev.id=v.draft_id WHERE prev.custody_id=d.custody_id AND prev.output_sku_id=d.output_sku_id) AS latest,
          (SELECT json_agg(check_code ORDER BY check_code) FROM wms_assembly_bom_checks WHERE draft_id=d.id) AS checks,
          (SELECT json_agg(json_build_object('sku',component_sku_id,'units',units_per_batch::text))
             FROM wms_assembly_bom_components WHERE draft_id=d.id) AS components
        FROM wms_assembly_bom_drafts d LEFT JOIN wms_assembly_bom_approvals a ON a.draft_id=d.id
        WHERE d.custody_id=$1 ORDER BY d.id LIMIT 100`);
      data.batches=await rows(`SELECT p.id,p.bom_draft_id,p.output_units::text,
        CASE WHEN $2 THEN out.operation_id END AS position_event,
        CASE WHEN r.plan_id IS NOT NULL THEN 'released' WHEN q.passed THEN 'passed' WHEN NOT q.passed THEN 'failed'
        WHEN out.plan_id IS NOT NULL THEN 'quarantine' WHEN i.plan_id IS NOT NULL THEN 'issued' ELSE 'planned' END AS state,
        (SELECT coalesce(max(f.revision),0) FROM wms_commerce_offers f
          JOIN business_product_variants v ON v.product_id=f.business_product_id
          JOIN wms_custody_items ci ON ci.variant_id=v.id WHERE ci.id=d.output_sku_id) AS revision
        FROM hub_batches b JOIN wms_assembly_plans p ON p.id=b.plan_id
        JOIN wms_assembly_bom_drafts d ON d.id=p.bom_draft_id
        LEFT JOIN wms_assembly_issues i ON i.plan_id=p.id LEFT JOIN wms_assembly_outputs out ON out.plan_id=p.id
        LEFT JOIN wms_assembly_quality_seals q ON q.plan_id=p.id LEFT JOIN wms_assembly_quality_releases r ON r.plan_id=p.id
        WHERE b.custody_id=$1 ORDER BY p.planned_at DESC LIMIT 100`,[site,s.operator]);
      data.inbound=await rows(`SELECT a.id,a.code,w.id AS window_id,ar.appointment_id,inv.grant_id,
          d.appointment_id AS booked_id,d.event_id,d.starts_at,
          (SELECT l.receipt_id FROM wms_lpns l JOIN wms_movements m ON m.id=l.receipt_id
            WHERE l.asn_id=a.id ORDER BY m.seq DESC LIMIT 1) AS last_receipt
        FROM wms_asns a LEFT JOIN wms_inbound_windows w ON w.asn_id=a.id
        LEFT JOIN dock_invitations inv ON inv.window_id=w.id LEFT JOIN dock_active d ON d.window_id=w.id LEFT JOIN dock_arrivals ar ON ar.appointment_id=d.appointment_id
        WHERE a.custody_id=$1 AND NOT EXISTS(SELECT FROM wms_reconciliations r WHERE r.asn_id=a.id)
        ORDER BY a.code LIMIT 100`);
    }
    if(s.operator) {
      data.carriers=await rows("SELECT id,carrier_name FROM dock_scopes WHERE custody_id=$1 AND mode='carrier' ORDER BY carrier_name LIMIT 100");
      data.gate=(await rows("SELECT s.id FROM dock_scopes s JOIN dock_gate_grants g ON g.grant_id=s.id AND g.active WHERE s.custody_id=$1 AND s.user_id=$2 AND s.mode='operator'",[site,user]))[0]?.id;
      data.bins=await rows(`SELECT id,bucket,code,concat_ws('|',zone_code,aisle,rack,level_code,code) AS path
        FROM wms_bins WHERE custody_id=$1 ORDER BY code LIMIT 200`);
      data.policy=(await one(db,'SELECT max(version)::text AS version FROM wms_policies WHERE custody_id=$1',[site])).version;
    }
    if(s.merchant) {
      data.report=await statement(ctx);
      data.reconciliation=await one(db,`SELECT count(*)::int AS total,
          count(*) FILTER(WHERE result<>'matched')::int AS issues
        FROM hub_reconciliation WHERE custody_id=$1`,[site]);
      if(data.reconciliation.issues) {
        data.reconciliation.errors=await rows(`SELECT reference_id,kind,result FROM hub_reconciliation
          WHERE custody_id=$1 AND result<>'matched' ORDER BY reference_id,kind LIMIT 100`);
      }
      data.jobs=await rows("SELECT id,title FROM jobs WHERE client_id=$1 AND status='in_progress' AND assigned_helper_id IS NOT NULL ORDER BY id LIMIT 100",[user]);
      data.rates=await rows(`SELECT r.id,r.kind,t.draft_id,t.unit_minor::text,t.period_seconds,t.valid_from::text,t.valid_until::text
        FROM wms_capacity_resources r JOIN wms_capacity_entitlements e ON e.resource_id=r.id
        JOIN wms_approved_capacity_rates t ON t.resource_id=r.id AND t.custody_id=e.custody_id
        JOIN wms_rate_drafts d ON d.id=t.draft_id AND d.on_hand_lpn_day=0 AND d.receive_lpn=0 AND d.putaway_lpn=0
          AND d.pick_unit=0 AND d.pack_order=0 AND d.ship_order=0
        WHERE e.custody_id=$1 AND r.active AND e.active AND e.can_reserve AND t.currency='HTG'
          AND t.valid_until>=current_date ORDER BY r.kind,t.valid_from LIMIT 100`);
    }
    return data;
  });
}
module.exports={sites,workspace,execute,roleFor};
