'use strict';

const outbound = require('./warehouseOutbound');
const { createHash } = require('crypto');
const { requireFloorAccess, applyFloor, floorSnapshot, floorRoute } = require('./warehouseFloor');
const { withTransaction } = require('../utils/transaction');
const { fail, uuid, normalize, baseUnits } = require('./warehouseCustodyInput');

// An operator must hold warehouse.manage AND a live assignment to the exact
// tenant, client and physical warehouse. Even admin reads are assignment-bound.
const scopes = `SELECT c.id,c.tenant_id,c.client_id,cl.owner_kind,cl.business_id,c.warehouse_id,
    w.code AS warehouse_code,w.name AS warehouse_name,w.country,b.business_name,
    op.business_name AS operator_name,a.user_id,a.can_adjust,a.can_review,a.can_configure,w.is_cold_storage,
    (SELECT max(version) FROM wms_policies WHERE custody_id=c.id) AS policy_version
  FROM wms_assignments a
  JOIN wms_custodies c ON c.id=a.custody_id AND c.active
  JOIN wms_clients cl ON cl.id=c.client_id AND cl.active
  JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
  JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
  JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
  JOIN users u ON u.id=a.user_id AND u.is_active AND u.deleted_at IS NULL
  LEFT JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
  WHERE a.user_id=$1 AND w.country::text=$2 AND upper(trim(u.country))=$2
    AND (cl.owner_kind='oxsteed' OR b.id IS NOT NULL)`;

async function authorize(db, actor, id, writing) {
  if(writing){
    // The same live scope and upstream authorization rows are locked by the
    // schema owner's narrowly scoped routine, not by granting UPDATE to
    // the warehouse command role on sensitive upstream records.
    const locked=await db.query('SELECT wms_lock_scope($1,$2,$3) AS allowed',[actor.userId,actor.country,id]);
    if(locked.rows[0]?.allowed!==true)fail('scope',404);
  }
  // In READ COMMITTED this fresh read follows the custody lock, so policy
  // version/assignment reflect any preceding committed command.
  const result = await db.query(`${scopes} AND c.id=$3`, [actor.userId,actor.country,id]);
  const scope = result.rows[0];
  if (!scope) fail('scope',404);
  return scope;
}

async function authorizeVariant(db, scope, variantId) {
  const result=await db.query('SELECT wms_lock_variant($1,$2) AS allowed',[scope.business_id,variantId]);
  if(result.rows[0]?.allowed!==true)fail('combination',409);
  return variantId;
}

async function createProfile(db,scope,op) {
  const house = scope.owner_kind==='oxsteed';
  if (house ? (!op.sku || op.variantId) : (!op.variantId || op.sku)) fail('combination',409);
  // The previous catalog SKU is arbitrary legacy plaintext debt. Keep a
  // stable WMS-only code derived from the authorized variant ID instead.
  const sku = house ? op.sku : 'V-'+(await authorizeVariant(db,scope,op.variantId)).toUpperCase();
  const profile = {
    tenant_id:scope.tenant_id, client_id:scope.client_id, sku, barcode:op.barcode, variant_id:op.variantId,
    length_mm:op.lengthMm, width_mm:op.widthMm, height_mm:op.heightMm, weight_g:op.weightG,
    base_uom:op.baseUom, track_lot:op.trackLot, track_serial:op.trackSerial, track_expiry:op.trackExpiry,
  };
  const units = [{code:op.baseUom,numerator:1,denominator:1},...op.conversions];
  const created = await db.query(`INSERT INTO wms_items
    (tenant_id,client_id,sku,barcode,variant_id,length_mm,width_mm,height_mm,weight_g,base_uom,track_lot,track_serial,track_expiry)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    ON CONFLICT (tenant_id,client_id,sku) DO NOTHING RETURNING id`,Object.values(profile));
  let itemId = created.rows[0]?.id;
  if (itemId) {
    for (const u of units) {
      await db.query(`INSERT INTO wms_uoms(tenant_id,client_id,item_id,code,numerator,denominator)
        VALUES ($1,$2,$3,$4,$5,$6)`,[scope.tenant_id,scope.client_id,itemId,u.code,u.numerator,u.denominator]);
    }
  } else {
    // Concurrent registrations at two sites converge on the same master.
    // Never let a second warehouse silently weaken tracking or alter pack size.
    const existing = await db.query(`SELECT * FROM wms_items
      WHERE tenant_id=$1 AND client_id=$2 AND sku=$3`,[scope.tenant_id,scope.client_id,sku]);
    const item = existing.rows[0];
    if (!item || Object.keys(profile).some(k=>profile[k]!==item[k])) fail('combination',409);
    itemId = item.id;
    const stored = await db.query('SELECT code,numerator,denominator FROM wms_uoms WHERE item_id=$1',[itemId]);
    if (stored.rowCount!==units.length || units.some(u=>!stored.rows.some(v=>
      v.code===u.code && v.numerator===u.numerator && v.denominator===u.denominator))) fail('combination',409);
  }
  await db.query(`INSERT INTO wms_skus(custody_id,tenant_id,client_id,warehouse_id,item_id)
    VALUES ($1,$2,$3,$4,$5)`,[scope.id,scope.tenant_id,scope.client_id,scope.warehouse_id,itemId]);
}

async function receive(db,scope,op,operationId) {
  if (scope.policy_version!==op.policyVersion) fail('policy',409);
  const { rows } = await db.query(`INSERT INTO wms_lpns(custody_id,policy_version,receipt_id,code,container,asn_id)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,[scope.id,op.policyVersion,operationId,op.lpn,op.container,op.asnId]);
  const lpnId = rows[0].id;
  for (const line of op.lines) {
    const result = await db.query(`SELECT s.*,u.numerator,u.denominator FROM wms_custody_items s
      JOIN wms_uoms u ON u.item_id=s.item_id
      WHERE s.custody_id=$1 AND s.id=$2 AND u.code=$3`,[scope.id,line.skuId,line.uom]);
    const profile = result.rows[0];
    if (!profile || (scope.business_id!=null && 'V-'+(await authorizeVariant(db,scope,profile.variant_id)).toUpperCase()!==profile.sku)) {
      fail('combination',409);
    }
    const units = baseUnits(line,profile);
    await db.query(`INSERT INTO wms_receipt_lines
      (custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,sku_id,uom,entered_quantity,book_delta,lot,serial,expires_on)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [scope.id,scope.tenant_id,scope.client_id,scope.warehouse_id,lpnId,operationId,
      line.skuId,line.uom,line.quantity,units,line.lot,line.serial,line.expiry]);
  }
  return lpnId;
}

async function apply(db, scope, op, operationId) {
  const move = (lpn,from,to,reason,line=null,delta='0',reservation=null) => db.query(`
    INSERT INTO wms_movements(id,kind,custody_id,lpn_id,source_bin,destination_bin,reason,line_id,reserve_delta,reservation_id,temperature_c)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
  [operationId,op.kind,scope.id,lpn,from,to,reason,line,delta,reservation,op.temperatureC]);
  switch (op.kind) {
    case 'zone':
      return db.query('INSERT INTO wms_zones(custody_id,code) VALUES ($1,$2)',[scope.id,op.code]);
    case 'bin': {
      const result = await db.query(`INSERT INTO wms_bins
        (warehouse_id,custody_id,zone_id,zone_code,aisle,rack,level_code,code,bucket,cold_chain,fast_pick,min_c,max_c)
        SELECT $1,$2,z.id,z.code,$4,$5,$6,$7,$8,$9,$10,$11,$12 FROM wms_zones z WHERE z.id=$3 AND z.custody_id=$2`,
      [scope.warehouse_id,scope.id,op.zoneId,op.aisle,op.rack,op.level,op.code,op.bucket,op.coldChain,op.fastPick,op.minC,op.maxC]);
      if (!result.rowCount) fail('combination',409);
      return;
    }
    case 'sku': return createProfile(db,scope,op);
    case 'receive':
      return move(await receive(db,scope,op,operationId),null,op.toBin,'inbound');
    case 'inspect':
    case 'hold':
    case 'release':
    case 'putaway':
    case 'transfer': {
      const position = await db.query(`SELECT 1 FROM wms_lpn_positions
        WHERE custody_id=$1 AND lpn_id=$2 AND bin_id=$3 AND position_event=$4`,
      [scope.id,op.lpnId,op.fromBin,op.positionEvent]);
      if (!position.rowCount) fail('changed',409);
      return move(op.lpnId,op.fromBin,op.toBin,op.reason);
    }
    case 'reserve': {
      const { rows } = await db.query(`SELECT lpn_id,bin_id FROM wms_line_balances
        WHERE custody_id=$1 AND line_id=$2 AND position_event=$3`,[scope.id,op.lineId,op.positionEvent]);
      if (!rows[0]) fail('changed',409);
      return move(rows[0].lpn_id,rows[0].bin_id,rows[0].bin_id,op.kind,op.lineId,op.units);
    }
    case 'unreserve': {
      const { rows } = await db.query(`SELECT lpn_id,destination_bin,line_id,-reserve_delta AS delta
        FROM wms_movements WHERE custody_id=$1 AND id=$2 AND kind='reserve'`,[scope.id,op.reservationId]);
      const r = rows[0];
      if (!r) fail('combination',409);
      return move(r.lpn_id,r.destination_bin,r.destination_bin,op.kind,r.line_id,r.delta,op.reservationId);
    }
    default: return applyFloor(db,scope,op,operationId);
  }
}

async function execute(pool, actor, id, input, internal) {
  const scopeId = uuid(id);
  const dispatch = outbound.commands.has(input?.kind);
  const op = dispatch ? outbound.normalize(input) : normalize(input,internal);
  const fingerprint = createHash('sha256').update(JSON.stringify(op)).digest();
  try {
    return await withTransaction(pool, async db => {
      await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      const scope = await authorize(db,actor,scopeId,true);
      if(dispatch)await outbound.access(db,scope,op.kind);
      else requireFloorAccess(scope,op);
      // Serialize requests per custody before looking up a replay or reading
      // available stock. A concurrent caller sees the previous commit.
      const prior = await db.query(`SELECT id,actor_id,fingerprint FROM wms_operations
        WHERE custody_id=$1 AND request_id=$2`, [scope.id,op.requestId]);
      const row = prior.rows[0];
      if (row) {
        if (row.actor_id !== actor.userId || !row.fingerprint.equals(fingerprint)) fail('conflict',409);
        return { operationId: row.id, replay: true };
      }
      const { rows } = await db.query(`INSERT INTO wms_operations
        (custody_id,actor_id,request_id,fingerprint,kind,receipt_ref)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [scope.id,actor.userId,op.requestId,fingerprint,op.kind,op.reference ?? null]);
      if(dispatch)await outbound.apply(db,scope,op,rows[0].id,authorizeVariant);
      else await apply(db,scope,op,rows[0].id);
      return { operationId: rows[0].id, replay: false };
    }, 'warehouse_custody');
  } catch (err) {
    if (['wms_tracking','wms_asn','wms_review','wms_frozen','wms_temperature','wms_destination'].includes(err.constraint))
      fail(err.constraint.slice(4),409);
    if (err.constraint === 'wms_stale_policy') fail('policy',409);
    if (err.constraint === 'wms_expired') fail('expired',409);
    if (err.constraint === 'wms_available') fail('unavailable',409);
    if (err.code === '23505') fail('duplicate',409);
    if (['23514','23503'].includes(err.code)) fail('combination',409);
    throw err;
  }
}

async function list(pool, actor) {
  return (await pool.query(scopes+' ORDER BY w.code,cl.owner_kind,b.business_name,c.id', [actor.userId,actor.country])).rows;
}

// The custody overview is bounded regardless of inventory cardinality.
async function snapshot(pool, actor, id) {
  return withTransaction(pool, async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope = await authorize(db, actor, uuid(id), false);
    const { rows: [totals] } = await db.query(`SELECT
      (SELECT count(*)::text FROM wms_custody_items WHERE custody_id=$1) AS items,
      (SELECT count(*)::text FROM wms_line_balances WHERE custody_id=$1) AS lines,
      (SELECT count(DISTINCT lpn_id)::text FROM wms_line_balances WHERE custody_id=$1) AS containers,
      (SELECT count(*)::text FROM wms_bins WHERE custody_id=$1) AS bins,
      (SELECT count(*)::text FROM wms_zones WHERE custody_id=$1) AS zones`, [scope.id]);
    return { scope, totals };
  }, 'warehouse_overview');
}

async function configurationSnapshot(pool, actor, id) {
  return withTransaction(pool, async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope = await authorize(db,actor,uuid(id),false);
    const rows = async (sql, key=scope.id) => (await db.query(sql,[key])).rows;
    const zones = await rows('SELECT id,code FROM wms_zones WHERE custody_id=$1 ORDER BY code');
    const bins = await rows(`SELECT id,zone_id,zone_code,aisle,rack,level_code,code,bucket,cold_chain,fast_pick,min_c::text,max_c::text
      FROM wms_bins WHERE custody_id=$1 ORDER BY zone_code,aisle,rack,level_code,code`);
    const variants = scope.business_id == null ? [] : await rows(`SELECT v.id,v.variant_name,p.name
      FROM business_product_variants v JOIN business_products p ON p.id=v.product_id
      WHERE p.business_id=$1 AND p.is_active AND p.deleted_at IS NULL ORDER BY p.name,v.variant_name,v.id`,scope.business_id);
    const skus = await rows(`SELECT s.*, (SELECT json_agg(json_build_object(
      'code',u.code,'numerator',u.numerator,'denominator',u.denominator) ORDER BY u.code)
      FROM wms_uoms u WHERE u.item_id=s.item_id) AS uoms
      FROM wms_custody_items s WHERE s.custody_id=$1 ORDER BY sku`);
    // Labels are read from the same scoped active catalog projection, never
    // stored in WMS nor copied from legacy SKU. Historic inactive items keep
    // their durable warehouse code and barcode.
    const variantLabels = new Map(variants.map(v=>[v.id,[v.name,v.variant_name].filter(Boolean).join(' · ')]));
    for (const item of skus) item.display_label = variantLabels.get(item.variant_id) || item.sku;
    const balances = await rows(`SELECT b.line_id,b.lpn_id,l.code AS lpn,l.container,l.policy_version,
      b.bin_id,b.position_event,b.sku_id,b.lot,b.serial,b.expires_on::text,b.bucket,
      b.on_hand::text,b.reserved::text,b.available::text
      FROM wms_line_balances b JOIN wms_lpns l ON l.id=b.lpn_id
      WHERE b.custody_id=$1 ORDER BY l.code,b.sku_id,b.line_id`);
    const movements = await rows(`SELECT m.id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
      m.reserve_delta::text,m.adjustment_line,m.adjustment_delta::text,m.count_id,m.temperature_c::text,o.created_at,o.receipt_ref,o.actor_id,l.code AS lpn
      FROM wms_movements m JOIN wms_operations o ON o.id=m.id JOIN wms_lpns l ON l.id=m.lpn_id
      WHERE m.custody_id=$1 ORDER BY m.seq DESC LIMIT 50`);
    return { scope,zones,bins,variants,skus,balances,movements,...await floorSnapshot(rows) };
  },'warehouse_snapshot');
}

const BALANCE_PAGE_SIZE=50;
function balanceQuery(input) {
  if (!input || typeof input!=='object' || Array.isArray(input) ||
    Object.keys(input).length!==2 || !Object.hasOwn(input,'search') || !Object.hasOwn(input,'after') ||
    typeof input.search!=='string' || input.search.length>100 || /[\x00-\x1f\x7f]/.test(input.search) ||
    (input.after!==null && (typeof input.after!=='string' || input.after.length>40 ||
      !/^[A-Z0-9][A-Z0-9._/-]*$/.test(input.after)))) fail();
  return {search:input.search.trim(),after:input.after};
}

// The selection query is intentionally separate from the ledger balance view.
// Only the 50 selected containers' lines need current quantities. Search uses
// literal substrings against authorized metadata; it does not expose a legacy SKU.
const matchedContainers=`
  FROM wms_lpns l
  WHERE l.custody_id=$1
    AND EXISTS (SELECT 1 FROM wms_movements m WHERE m.id=l.receipt_id AND m.custody_id=l.custody_id
      AND m.lpn_id=l.id AND m.kind='receive')
    AND EXISTS (
      SELECT 1 FROM wms_receipt_lines r
      JOIN wms_custody_items s ON s.id=r.sku_id AND s.custody_id=r.custody_id
      LEFT JOIN business_product_variants v ON v.id=s.variant_id
      LEFT JOIN business_products p ON p.id=v.product_id AND p.business_id=$3 AND p.is_active AND p.deleted_at IS NULL
      WHERE r.custody_id=l.custody_id AND r.lpn_id=l.id AND (
        $2='' OR strpos(upper(l.code::text),upper($2))>0 OR strpos(upper(s.sku),upper($2))>0
        OR strpos(upper(s.barcode),upper($2))>0 OR strpos(upper(coalesce(r.lot::text,'')),upper($2))>0
        OR strpos(upper(coalesce(r.serial::text,'')),upper($2))>0
        OR (p.id IS NOT NULL AND strpos(upper(concat_ws(' · ',nullif(p.name,''),nullif(v.variant_name,''))),upper($2))>0)
      )
    )`;

// A single current-position projection serves the balance page and exact
// scanner detail. The immutable stock ledger remains the source of quantities.
async function containerDetails(db,scope,page) {
  const ids=page.map(l=>l.id);
  const lines=ids.length?(await db.query(`SELECT b.line_id,b.lpn_id,l.code AS lpn,l.container,l.policy_version,
      b.bin_id,b.position_event,b.sku_id,b.lot,b.serial,b.expires_on::text,b.bucket,
      b.on_hand::text,b.reserved::text,b.available::text,b.picked::text,b.at_bin::text,
      s.sku,s.barcode,s.base_uom,CASE WHEN p.id IS NOT NULL THEN
        coalesce(nullif(concat_ws(' · ',nullif(p.name,''),nullif(v.variant_name,'')),''),s.sku) ELSE s.sku END AS display_label,
      loc.zone_code,loc.aisle,loc.rack,loc.level_code,loc.code AS bin_code
      FROM wms_line_balances b JOIN wms_lpns l ON l.id=b.lpn_id AND l.custody_id=b.custody_id
      JOIN wms_custody_items s ON s.id=b.sku_id AND s.custody_id=b.custody_id
      JOIN wms_bins loc ON loc.id=b.bin_id AND loc.custody_id=b.custody_id
      LEFT JOIN business_product_variants v ON v.id=s.variant_id
      LEFT JOIN business_products p ON p.id=v.product_id AND p.business_id=$3 AND p.is_active AND p.deleted_at IS NULL
      WHERE b.custody_id=$1 AND b.lpn_id=ANY($2::uuid[])
      ORDER BY l.code::text COLLATE "C",b.sku_id,b.line_id`,[scope.id,ids,scope.business_id])).rows:[];
  // A matching line causes the complete container to be returned, even if
  // its other items do not match. Avoid implying partial contents are all stock.
  const grouped=new Map(page.map(l=>[l.id,{id:l.id,code:l.code,lines:[]}]));
  for(const row of lines){
      const c=grouped.get(row.lpn_id);
      if(!c)fail('changed',409);
      c.container=row.container;c.bucket=row.bucket;c.position_event=row.position_event;c.policy_version=row.policy_version;
      c.bin={id:row.bin_id,zone_code:row.zone_code,aisle:row.aisle,rack:row.rack,level_code:row.level_code,code:row.bin_code};
      c.lines.push({line_id:row.line_id,sku_id:row.sku_id,sku:row.sku,barcode:row.barcode,display_label:row.display_label,
        base_uom:row.base_uom,lot:row.lot,serial:row.serial,expires_on:row.expires_on,
        on_hand:row.on_hand,reserved:row.reserved,available:row.available,picked:row.picked,at_bin:row.at_bin});
  }
  if([...grouped.values()].some(c=>!c.lines.length || c.lines.length>50))fail('changed',409);
  return [...grouped.values()];
}

async function balancePage(pool,actor,id,input) {
  const custodyId=uuid(id), {search,after}=balanceQuery(input);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,custodyId,false);
    const params=[scope.id,search,scope.business_id];
    const total=(await db.query(`SELECT count(*)::text AS total ${matchedContainers}`,params)).rows[0].total;
    const candidates=(await db.query(`SELECT l.id,l.code ${matchedContainers}
      AND ($4::text IS NULL OR l.code::text COLLATE "C">$4::text COLLATE "C")
      ORDER BY l.code::text COLLATE "C" LIMIT ${BALANCE_PAGE_SIZE+1}`,[...params,after])).rows;
    const page=candidates.slice(0,BALANCE_PAGE_SIZE);
    const containers=(await containerDetails(db,scope,page)).map(({position_event,policy_version,...display})=>display);
    return {scope,containers,total,after,
      next_after:candidates.length>BALANCE_PAGE_SIZE?page.at(-1).code:null};
  },'warehouse_balance_page');
}

function directoryInput(input) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==2 ||
      !Object.hasOwn(input,'after') || !Object.hasOwn(input,'bucket') ||
      (input.after!==null && (typeof input.after!=='string' || input.after.length>40 ||
        !/^[A-Z0-9][A-Z0-9._/-]*$/.test(input.after))) ||
      ![null,'receiving'].includes(input.bucket)) fail();
  return input;
}

// Operational selection is intentionally a bounded code-only directory, not
// a snapshot of every container's quantities and historical events.
async function containerDirectory(pool,actor,id,input) {
  const custodyId=uuid(id), {after,bucket}=directoryInput(input);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,custodyId,false);
    const rows=(await db.query(`SELECT l.id,l.code,b.bucket
      FROM wms_lpns l JOIN wms_lpn_positions pos ON pos.custody_id=l.custody_id AND pos.lpn_id=l.id
      JOIN wms_bins b ON b.id=pos.bin_id AND b.custody_id=l.custody_id
      WHERE l.custody_id=$1 AND ($2::text IS NULL OR b.bucket=$2)
        AND ($3::text IS NULL OR l.code::text COLLATE "C">$3::text COLLATE "C")
      ORDER BY l.code::text COLLATE "C" LIMIT ${BALANCE_PAGE_SIZE+1}`,[scope.id,bucket,after])).rows;
    const containers=rows.slice(0,BALANCE_PAGE_SIZE);
    return {scope,containers,after,bucket,next_after:rows.length>BALANCE_PAGE_SIZE?containers.at(-1).code:null};
  },'warehouse_container_directory');
}

function scanInput(input) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==2 ||
      !Object.hasOwn(input,'code') || !Object.hasOwn(input,'bucket') ||
      typeof input.code!=='string' || input.code.length>80 || ![null,'receiving'].includes(input.bucket))fail();
  const code=input.code.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(code))fail();
  return {code:code.toUpperCase(),bucket:input.bucket};
}

// A keyboard wedge or typed code can resolve a container outside any visible
// page. Only full exact code within the actor's authorized custody is accepted.
// Position, quantities, count hold and destination options share one snapshot.
async function scanContainer(pool,actor,id,input) {
  const custodyId=uuid(id), {code,bucket}=scanInput(input);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,custodyId,false);
    const selected=(await db.query(`SELECT l.id,l.code
      FROM wms_lpns l JOIN wms_lpn_positions pos ON pos.custody_id=l.custody_id AND pos.lpn_id=l.id
      JOIN wms_bins b ON b.id=pos.bin_id AND b.custody_id=l.custody_id
      WHERE l.custody_id=$1 AND l.code=$2 AND ($3::text IS NULL OR b.bucket=$3)`,[scope.id,code,bucket])).rows[0];
    if(!selected)fail('scope',404);
    const [container]=await containerDetails(db,scope,[selected]);
    container.frozen=(await db.query(`SELECT EXISTS(SELECT 1 FROM wms_count_status
      WHERE custody_id=$1 AND lpn_id=$2 AND status IN ('counting','variance')) AS frozen`,[scope.id,container.id])).rows[0].frozen;
    const route=await floorRoute(db,scope.id,container.id,container.position_event);
    return {scope,container,route};
  },'warehouse_exact_container');
}

// Receiving setup needs only the current policy, receiving bins and open
// notices. The catalog is paged separately; no current stock or audit rows.
async function receivingSetup(pool,actor,id) {
  const custodyId=uuid(id);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,custodyId,false);
    const bins=(await db.query(`SELECT id,zone_id,zone_code,aisle,rack,level_code,code,bucket,cold_chain,fast_pick,min_c::text,max_c::text
      FROM wms_bins WHERE custody_id=$1 AND bucket='receiving' ORDER BY zone_code,aisle,rack,level_code,code`,[scope.id])).rows;
    const asns=(await db.query(`SELECT a.id,a.code FROM wms_asns a WHERE a.custody_id=$1
      AND NOT EXISTS (SELECT 1 FROM wms_reconciliations x WHERE x.asn_id=a.id) ORDER BY a.code`,[scope.id])).rows;
    const policies=(await db.query(`SELECT version,cold_chain,fast_pick,directed,stock_zone,require_lot,
      minimum_days,min_c::text,max_c::text FROM wms_policies WHERE custody_id=$1 AND version=$2`,[scope.id,scope.policy_version])).rows;
    return {scope,bins,asns,policies};
  },'warehouse_receiving_setup');
}

const receiptItemSource=`
  FROM wms_custody_items s LEFT JOIN business_product_variants v ON v.id=s.variant_id
  LEFT JOIN business_products p ON p.id=v.product_id AND p.business_id=$2 AND p.is_active AND p.deleted_at IS NULL
  WHERE s.custody_id=$1 AND (($2::int IS NULL AND s.variant_id IS NULL) OR p.id IS NOT NULL)`;
const receiptItemLabel=`CASE WHEN p.id IS NOT NULL THEN
  coalesce(nullif(concat_ws(' · ',nullif(p.name,''),nullif(v.variant_name,'')),''),s.sku) ELSE s.sku END AS display_label`;

function receiptItemDirectoryInput(input) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==2 ||
      !Object.hasOwn(input,'search') || !Object.hasOwn(input,'after') ||
      typeof input.search!=='string' || input.search.length>100 || /[\x00-\x1f\x7f]/.test(input.search) ||
      (input.after!==null && (typeof input.after!=='string' || !/^[A-Z0-9][A-Z0-9._/-]{0,99}$/.test(input.after)))) fail();
  return {search:input.search.trim(),after:input.after};
}
async function receiptItemDirectory(pool,actor,id,input) {
  const custodyId=uuid(id),{search,after}=receiptItemDirectoryInput(input);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,custodyId,false);
    const rows=(await db.query(`SELECT s.id,s.sku,s.barcode,${receiptItemLabel} ${receiptItemSource}
      AND ($3='' OR strpos(upper(s.sku),upper($3))>0 OR strpos(upper(s.barcode),upper($3))>0
        OR (p.id IS NOT NULL AND strpos(upper(concat_ws(' · ',nullif(p.name,''),nullif(v.variant_name,''))),upper($3))>0))
      AND ($4::text IS NULL OR s.sku::text COLLATE "C">$4::text COLLATE "C")
      ORDER BY s.sku::text COLLATE "C" LIMIT ${BALANCE_PAGE_SIZE+1}`,
      [scope.id,scope.business_id,search,after])).rows;
    const items=rows.slice(0,BALANCE_PAGE_SIZE);
    return {scope,items,after,next_after:rows.length>BALANCE_PAGE_SIZE?items.at(-1).sku:null};
  },'warehouse_receipt_item_directory');
}
async function scanReceiptItem(pool,actor,id,input) {
  const custodyId=uuid(id);
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==1 ||
      !Object.hasOwn(input,'barcode') || typeof input.barcode!=='string' || input.barcode.length>120) fail();
  const code=input.barcode.trim();
  if(!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(code))fail();
  const barcode=code.toUpperCase();
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,custodyId,false);
    const item=(await db.query(`SELECT s.id,s.sku,s.barcode,s.base_uom,s.track_lot,s.track_serial,s.track_expiry,
      ${receiptItemLabel},(SELECT json_agg(json_build_object('code',u.code,'numerator',u.numerator,'denominator',u.denominator)
      ORDER BY u.code) FROM wms_uoms u WHERE u.item_id=s.item_id) AS uoms ${receiptItemSource}
      AND s.barcode=$3`,[scope.id,scope.business_id,barcode])).rows[0];
    if(!item)fail('scope',404);
    if(!Array.isArray(item.uoms)||!item.uoms.some(u=>u.code===item.base_uom))fail('combination',409);
    return {scope,item};
  },'warehouse_exact_receipt_item');
}

async function destinations(pool,actor,id,lpnId,positionEvent) {
  const custodyId=uuid(id), containerId=uuid(lpnId), eventId=uuid(positionEvent);
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,custodyId,false);
    return floorRoute(db,scope.id,containerId,eventId);
  },'warehouse_destinations');
}

async function inboundWindows(pool,actor,id){
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,uuid(id),false);
    const windows=await db.query(`SELECT w.asn_id,w.starts_at,w.ends_at
      FROM wms_inbound_windows w WHERE custody_id=$1 AND NOT EXISTS
        (SELECT 1 FROM wms_reconciliations r WHERE r.custody_id=w.custody_id AND r.asn_id=w.asn_id)
      ORDER BY w.starts_at,w.asn_id`,[scope.id]);
    return {custody_id:scope.id,windows:windows.rows};
  },'warehouse_inbound_windows');
}

async function outboundBoard(pool,actor,id,input){
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope=await authorize(db,actor,uuid(id),false);
    return outbound.board(db,scope,input);
  },'warehouse_outbound_read');
}

module.exports = {
  inboundWindows, outboundBoard, list, snapshot, configurationSnapshot, destinations, balancePage, containerDirectory, scanContainer, receivingSetup, receiptItemDirectory, scanReceiptItem,
  post: (pool,actor,id,input) => execute(pool,actor,id,input,false),
  // Internal substrate only. Never pass arbitrary HTTP commands to this function.
  internalMovement: (pool,actor,id,input) => execute(pool,actor,id,input,true),
};
