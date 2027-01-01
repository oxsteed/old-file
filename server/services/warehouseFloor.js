'use strict';

const { fail } = require('./warehouseCustodyInput');

// These assignment flags only narrow warehouse.manage. No command grants one.
function requireFloorAccess(scope,op) {
  if (op.kind==='policy' && !scope.can_configure) fail('permission',403);
  if (op.kind==='adjust' && !op.countId && !scope.can_adjust) fail('permission',403);
  if ((['reconcile','release','cancel_count'].includes(op.kind) || (op.kind==='adjust' && op.countId)
    || (op.kind==='asn' && op.lines.some(l=>l.extra!=='0'))) && !scope.can_review) fail('permission',403);
}

async function publish(db,scope,op,id) {
  // Re-read after the custody lock. A concurrent version may have committed.
  const prior=await db.query(`SELECT version,strategy FROM wms_policies
    WHERE custody_id=$1 ORDER BY version DESC LIMIT 1`,[scope.id]);
  const current=prior.rows[0];
  if (current?.version!==op.version || op.version>=2147483647) fail('policy',409);
  if (op.coldChain && !scope.is_cold_storage) fail('temperature',409);
  await db.query(`INSERT INTO wms_policies
    (custody_id,version,strategy,cold_chain,fast_pick,operation_id,directed,stock_zone,require_lot,minimum_days,min_c,max_c)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
  [scope.id,op.version+1,current.strategy,op.coldChain,op.fastPick,id,op.directed,op.stockZone,
    op.requireLot,op.minimumDays,op.minC,op.maxC]);
}

async function notice(db,scope,op,id) {
  await db.query('INSERT INTO wms_asns(id,custody_id,code) VALUES ($1,$2,$3)',[id,scope.id,op.code]);
  for (const l of op.lines) {
    const added=await db.query(`INSERT INTO wms_asn_lines(asn_id,custody_id,sku_id,expected,extra,lot,expires_on)
      SELECT $1,$2,s.id,$4,$5,$6::text::wms_code,$7::date FROM wms_custody_items s
      JOIN wms_policies p ON p.custody_id=s.custody_id AND p.version=$8
      WHERE s.id=$3 AND s.custody_id=$2 AND ($6::text IS NULL OR s.track_lot)
        AND ($7::date IS NULL OR s.track_expiry)
        AND (NOT p.require_lot OR s.track_lot) AND (p.minimum_days IS NULL OR s.track_expiry)`,
    [id,scope.id,l.skuId,l.expected,l.extra,l.lot,l.expiry,scope.policy_version]);
    if (!added.rowCount) fail('combination',409);
  }
}

const asnSummary=`SELECT a.id,a.code,x.outcome,last_scan.id AS last_receipt,
  CASE WHEN bool_or(s.received<s.expected) AND bool_or(s.received>s.expected) THEN 'mixed'
       WHEN bool_or(s.received<s.expected) THEN 'short'
       WHEN bool_or(s.received>s.expected) THEN 'over' ELSE 'exact' END AS variance,
  json_agg(json_build_object('sku_id',s.sku_id,'expected',s.expected::text,'extra',s.extra::text,
    'received',s.received::text,'lot',s.lot,'expiry',s.expires_on::text) ORDER BY s.sku_id) AS lines
  FROM wms_asns a JOIN wms_asn_status s ON s.asn_id=a.id
  LEFT JOIN wms_reconciliations x ON x.asn_id=a.id
  LEFT JOIN LATERAL (SELECT m.id FROM wms_lpns l JOIN wms_movements m ON m.id=l.receipt_id
    WHERE l.asn_id=a.id ORDER BY m.seq DESC LIMIT 1) last_scan ON true
  WHERE a.custody_id=$1 GROUP BY a.id,x.outcome,last_scan.id`;

async function reconcile(db,scope,op,id) {
  const {rows}=await db.query(`SELECT * FROM (${asnSummary}) a WHERE id=$2`,[scope.id,op.asnId]);
  const a=rows[0];
  if (!a || a.outcome || a.last_receipt!==op.lastReceipt || a.variance!==op.outcome) fail('changed',409);
  if (op.outcome!=='exact') {
    const own=await db.query(`SELECT 1 FROM wms_lpns l JOIN wms_operations o ON o.id=l.receipt_id
      WHERE l.custody_id=$1 AND l.asn_id=$2 AND o.actor_id=$3`,[scope.id,op.asnId,scope.user_id]);
    if (own.rowCount) fail('review',409);
  }
  await db.query('INSERT INTO wms_reconciliations(id,custody_id,asn_id,outcome) VALUES ($1,$2,$3,$4)',
    [id,scope.id,op.asnId,op.outcome]);
}

async function startCount(db,scope,op,id) {
  const result=await db.query(`INSERT INTO wms_counts(id,custody_id,lpn_id,line_id,position_event,expected)
    SELECT $1,b.custody_id,b.lpn_id,b.line_id,b.position_event,b.on_hand FROM wms_line_balances b
    WHERE b.custody_id=$2 AND b.line_id=$3 AND b.position_event=$4
      AND NOT EXISTS (SELECT 1 FROM wms_count_status c WHERE c.lpn_id=b.lpn_id AND c.status IN ('counting','variance'))
      AND NOT EXISTS (SELECT 1 FROM wms_line_balances r WHERE r.lpn_id=b.lpn_id AND r.reserved>0)`,
  [id,scope.id,op.lineId,op.positionEvent]);
  if (!result.rowCount) fail('frozen',409);
}

async function recordCount(db,scope,op,id) {
  const {rows}=await db.query(`SELECT c.*,l.serial,b.bin_id FROM wms_count_status c
    JOIN wms_receipt_lines l ON l.id=c.line_id JOIN wms_line_balances b ON b.line_id=c.line_id
    WHERE c.custody_id=$1 AND c.id=$2 AND b.position_event=c.position_event AND b.on_hand=c.expected
      AND c.status IN ('counting','variance')`,[scope.id,op.countId]);
  const count=rows[0];
  if (!count) fail('changed',409);
  if (op.kind==='observe') {
    if (count.status!=='counting') fail('changed',409);
    if (count.serial && BigInt(op.observed)>1n) fail('tracking');
    return db.query('INSERT INTO wms_observations(id,custody_id,count_id,observed) VALUES ($1,$2,$3,$4)',
      [id,scope.id,op.countId,op.observed]);
  }
  if (count.observation_id!==op.observationId || count.observer_id===scope.user_id) fail('review',409);
  if (op.kind==='cancel_count') {
    return db.query('INSERT INTO wms_count_cancellations(id,custody_id,count_id,reason) VALUES ($1,$2,$3,$4)',
      [id,scope.id,op.countId,op.reason]);
  }
  if (count.status!=='variance') fail('changed',409);
  const delta=String(BigInt(count.observed)-BigInt(count.expected));
  return correct(db,scope,id,count.line_id,count.position_event,delta,op.reason,op.countId);
}

async function correct(db,scope,id,line,event,delta,reason,countId=null) {
  const result=await db.query(`INSERT INTO wms_movements
    (id,custody_id,lpn_id,kind,source_bin,destination_bin,reason,adjustment_line,adjustment_delta,count_id)
    SELECT $1,$2,lpn_id,'adjust',bin_id,bin_id,$5,line_id,$6,$7 FROM wms_line_balances
    WHERE custody_id=$2 AND line_id=$3 AND position_event=$4`,
  [id,scope.id,line,event,reason,delta,countId]);
  if (!result.rowCount) fail('changed',409);
}

async function applyFloor(db,scope,op,id) {
  switch(op.kind) {
    case 'policy': return publish(db,scope,op,id);
    case 'asn': return notice(db,scope,op,id);
    case 'reconcile': return reconcile(db,scope,op,id);
    case 'count': return startCount(db,scope,op,id);
    case 'observe':
    case 'cancel_count':
    case 'adjust':
      return op.countId ? recordCount(db,scope,op,id) :
        correct(db,scope,id,op.lineId,op.positionEvent,op.delta,op.reason);
    default: fail();
  }
}

async function floorSnapshot(rows) {
  const asns=await rows(asnSummary+' ORDER BY a.code');
  const policies=await rows(`SELECT version,cold_chain,fast_pick,directed,stock_zone,require_lot,
    minimum_days,min_c::text,max_c::text FROM wms_policies WHERE custody_id=$1 ORDER BY version DESC`);
  const counts=await rows(`SELECT c.id,c.lpn_id,c.line_id,c.status,c.observation_id,c.observer_id,
    CASE WHEN c.observation_id IS NOT NULL THEN c.expected::text END expected,c.observed::text,
    c.review_id,review.actor_id reviewer,can.reason FROM wms_count_status c
    JOIN wms_operations o ON o.id=c.id LEFT JOIN wms_operations review ON review.id=c.review_id
    LEFT JOIN wms_count_cancellations can ON can.count_id=c.id WHERE c.custody_id=$1 ORDER BY o.created_at DESC`);
  return {asns,policies,counts};
}

// Compute destination candidates only for the selected, current container.
// The command transaction still revalidates every constraint under its lock.
async function floorRoute(db,scopeId,lpnId,positionEvent) {
  const {rows}=await db.query(`SELECT l.custody_id,l.id AS lpn_id,pos.position_event,l.asn_id,p.directed,p.min_c::text,p.max_c::text,
    (l.asn_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wms_reconciliations r WHERE r.asn_id=l.asn_id)) asn_pending,
    ARRAY(SELECT bin_id FROM wms_destinations(l.custody_id,l.id,'stock',p.directed)) stock,
    ARRAY(SELECT bin_id FROM wms_destinations(l.custody_id,l.id,'quarantine',false)) quarantine,
    ARRAY(SELECT bin_id FROM wms_destinations(l.custody_id,l.id,'receiving',false)) receiving,
    ARRAY(SELECT dest.bin_id FROM wms_destinations(l.custody_id,l.id,b.bucket,false) dest WHERE dest.bin_id<>b.id) transfers
    FROM wms_lpns l JOIN wms_policies p ON p.custody_id=l.custody_id AND p.version=l.policy_version
    JOIN wms_lpn_positions pos ON pos.lpn_id=l.id JOIN wms_bins b ON b.id=pos.bin_id
    WHERE l.custody_id=$1 AND l.id=$2 AND pos.position_event=$3`,[scopeId,lpnId,positionEvent]);
  const route=rows[0];
  if (!route) fail('changed',409);
  // Paths are read in this same repeatable-read transaction, so a bin
  // created after the workspace snapshot can still be displayed safely.
  const ids=[...new Set([...route.stock,...route.quarantine,...route.receiving,...route.transfers])];
  route.bins=(await db.query(`SELECT id,zone_code,aisle,rack,level_code,code FROM wms_bins
    WHERE custody_id=$1 AND id=ANY($2::uuid[])`,[scopeId,ids])).rows;
  if (route.bins.length!==ids.length) fail('changed',409);
  return route;
}
module.exports={requireFloorAccess,applyFloor,floorSnapshot,floorRoute,asnSummary};
