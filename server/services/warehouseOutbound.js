'use strict';

const {randomUUID}=require('node:crypto');
const {fail}=require('./warehouseCustodyInput');
const {commands,limits,normalize,search}=require('./warehouseOutboundInput');

async function access(db,scope,kind){
  const params=[scope.id,scope.user_id];
  if(kind){
    const locked=await db.query('SELECT wms_lock_dispatch($1,$2) allowed',params);
    if(!locked.rows[0]?.allowed)fail('permission',403);
  }
  const result=await db.query(`SELECT can_plan,can_pick,can_ship FROM wms_dispatch_grants
    WHERE custody_id=$1 AND user_id=$2`,params);
  const grants=result.rows[0];
  if(!grants||!Object.values(grants).some(Boolean)||(kind&&!grants[commands.get(kind)]))fail('permission',403);
  return grants;
}

async function importOrders(db,scope,op,commandId,lockVariant){
  const policy=(await db.query('SELECT strategy FROM wms_policies WHERE custody_id=$1 AND version=$2',
    [scope.id,scope.policy_version])).rows[0];
  if(!policy)fail('policy',409);
  const orders=new Map();
  for(const row of op.lines){
    const item=(await db.query('SELECT * FROM wms_custody_items WHERE custody_id=$1 AND barcode=$2',
      [scope.id,row.barcode])).rows[0];
    if(!item)fail('manifest',409);
    if(item.variant_id)await lockVariant(db,scope,item.variant_id);
    if((row.lot&&!item.track_lot)||(policy.strategy==='exact_lot'&&!row.lot)
      ||item.track_serial!==Boolean(row.serial))fail('tracking');
    if(!orders.has(row.order)){
      const created=await db.query(`INSERT INTO wms_out_orders(custody_id,import_id,code,policy_version,line_count)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`,[scope.id,commandId,row.order,scope.policy_version,
        op.lines.filter(l=>l.order===row.order).length]);
      orders.set(row.order,created.rows[0].id);
    }
    await db.query(`INSERT INTO wms_out_lines(custody_id,order_id,sku_id,units,lot,serial)
      VALUES ($1,$2,$3,$4,$5,$6)`,[scope.id,orders.get(row.order),item.id,row.units,row.lot,row.serial]);
  }
}

// A single API command may post several canonical movement events. Every
// child has its own event ID but shares the parent's actor and transaction.
async function move(db,scope,commandId,task,kind,temperatureC,lane=null){
  const eventId=kind==='reserve'?task.id:randomUUID();
  const hold=kind==='reserve'||kind==='unreserve';
  const delta=kind==='reserve'?task.units:kind==='unreserve'?'-'+task.units:'0';
  await db.query(`INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind)
    SELECT $1,custody_id,actor_id,gen_random_uuid(),fingerprint,$2 FROM wms_operations
    WHERE id=$3 AND custody_id=$4 AND actor_id=$5`,[eventId,kind,commandId,scope.id,scope.user_id]);
  await db.query(`INSERT INTO wms_movements
    (id,custody_id,lpn_id,source_bin,destination_bin,kind,reason,line_id,reserve_delta,reservation_id,
     task_id,command_id,dispatch_line,ship_units,temperature_c)
    VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
  [eventId,scope.id,task.lpn_id,task.bin_id,lane||task.bin_id,kind,hold?task.receipt_line:null,
    delta,kind==='unreserve'?task.id:null,task.id,commandId,task.receipt_line,kind==='ship'?task.units:null,temperatureC]);
}

async function step(db,scope,commandId,orderId,phase,fields={}){
  await db.query(`INSERT INTO wms_out_steps(order_id,custody_id,command_id,phase,package_code,stage_bin,reason)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`,
  [orderId,scope.id,commandId,phase,fields.packageCode,fields.lane,fields.reason]);
}

async function allocate(db,scope,op,commandId,lockVariant){
  const orders=(await db.query(`SELECT id,state FROM wms_out_status
    WHERE custody_id=$1 AND code::text=ANY($2::text[]) ORDER BY code`,[scope.id,op.orders])).rows;
  if(orders.length!==op.orders.length||orders.some(o=>o.state!=='new'))fail('changed',409);
  await db.query('INSERT INTO wms_waves(id,custody_id,code) VALUES ($1,$2,$3)',[commandId,scope.id,op.wave]);
  for(const order of orders)await step(db,scope,commandId,order.id,'allocated');
  // Constrained demand is assigned before flexible demand across the entire
  // wave. The next line sees all earlier reservations in the same transaction.
  const demand=(await db.query(`SELECT d.*,p.strategy,o.policy_version,s.variant_id FROM wms_out_lines d
    JOIN wms_out_orders o ON o.id=d.order_id JOIN wms_custody_items s ON s.id=d.sku_id
    JOIN wms_policies p ON p.custody_id=o.custody_id AND p.version=o.policy_version
    WHERE d.custody_id=$1 AND d.order_id=ANY($2::uuid[])
    ORDER BY (d.serial IS NOT NULL) DESC,(d.lot IS NOT NULL) DESC,o.code,d.id`,
  [scope.id,orders.map(o=>o.id)])).rows;
  if(!demand.length||demand.length>limits.tasks)fail('manifest',409);
  let remainingTasks=limits.tasks;
  for(const line of demand){
    if(line.variant_id)await lockVariant(db,scope,line.variant_id);
    let need=BigInt(line.units);
    const candidates=await db.query(`SELECT line_id,lpn_id,bin_id,available::text AS free
      FROM wms_dispatch_candidates WHERE custody_id=$1 AND sku_id=$2 AND available>0 AND dispatch_policy=$7
        AND ($3::text IS NULL OR lot::text=$3) AND ($4::text IS NULL OR serial::text=$4)
      ORDER BY CASE WHEN $5::text='FEFO' THEN expires_on END ASC NULLS LAST,
        CASE WHEN $5='LIFO' THEN received_seq END DESC, received_seq,line_id
      LIMIT $6`,[scope.id,line.sku_id,line.lot,line.serial,line.strategy,remainingTasks,line.policy_version]);
    for(const candidate of candidates.rows){
      const amount=BigInt(candidate.free)<need?BigInt(candidate.free):need;
      const task={id:randomUUID(),lpn_id:candidate.lpn_id,receipt_line:candidate.line_id,
        bin_id:candidate.bin_id,units:String(amount)};
      await db.query(`INSERT INTO wms_pick_tasks(id,custody_id,wave_id,order_id,order_line,receipt_line,lpn_id,bin_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [task.id,scope.id,commandId,line.order_id,line.id,task.receipt_line,task.lpn_id,task.bin_id]);
      await move(db,scope,commandId,task,'reserve');
      remainingTasks--;
      need-=amount;
      if(need===0n)break;
    }
    if(need>0n)fail(remainingTasks?'unavailable':'manifest',409);
  }
}

async function pick(db,scope,op,commandId,lockVariant){
  const task=(await db.query(`SELECT n.*,s.variant_id FROM wms_next_pick n
    JOIN wms_waves w ON w.id=n.wave_id JOIN wms_out_lines l ON l.id=n.order_line
    JOIN wms_custody_items s ON s.id=l.sku_id
    WHERE n.custody_id=$1 AND w.code=$2 AND n.id=$3`,[scope.id,op.wave,op.taskId])).rows[0];
  if(!task)fail('changed',409);
  if(task.order_code!==op.order||task.path!==op.bin||task.lpn!==op.lpn||task.barcode!==op.barcode
    ||task.lot!==op.lot||task.serial!==op.serial||task.units!==op.units)fail('scan',409);
  if(task.variant_id)await lockVariant(db,scope,task.variant_id);
  await move(db,scope,commandId,task,'pick',op.temperatureC);
}

const pathSQL="concat_ws('|',b.zone_code,b.aisle,b.rack,b.level_code,b.code)";
async function finish(db,scope,op,commandId,lockVariant){
  const order=(await db.query('SELECT * FROM wms_out_status WHERE custody_id=$1 AND code=$2',
    [scope.id,op.order])).rows[0];
  if(!order)fail('changed',409);
  const cancel=op.kind==='out_cancel';
  const action=op.kind.slice(4);
  const phase={cancel:'cancelled',pack:'packed',stage:'staged',ship:'shipped'}[action];
  const required={cancel:['new','allocated'],pack:['picked'],stage:['packed'],ship:['staged']};
  if(!required[action].includes(order.state))fail('changed',409);
  if(op.orderId!==order.id||(!cancel&&action!=='pack'&&op.packageCode!==order.package_code))fail('scan',409);
  let lane=null;
  if(op.lane){
    lane=(await db.query(`SELECT b.id FROM wms_bins b WHERE b.custody_id=$1 AND b.bucket='staging'
      AND ${pathSQL}=$2`,[scope.id,op.lane])).rows[0]?.id;
    if(!lane||(action==='ship'&&order.stage_bin!==lane))fail('scan',409);
  }
  const tasks=(await db.query(`SELECT t.*,m.reserve_delta AS units,s.variant_id FROM wms_pick_tasks t
    JOIN wms_movements m ON m.id=t.id JOIN wms_out_lines l ON l.id=t.order_line
    JOIN wms_custody_items s ON s.id=l.sku_id
    WHERE t.custody_id=$1 AND t.order_id=$2 ORDER BY t.id`,[scope.id,order.id])).rows;
  if(!tasks.length&&order.state!=='new')fail('changed',409);
  await step(db,scope,commandId,order.id,phase,{packageCode:action==='pack'?op.packageCode:null,
    lane:action==='stage'?lane:null,reason:op.reason});
  for(const task of tasks){
    if(!cancel&&task.variant_id)await lockVariant(db,scope,task.variant_id);
    if(cancel||action==='ship')await move(db,scope,commandId,task,'unreserve');
    if(!cancel)await move(db,scope,commandId,task,action,op.temperatureC,lane);
  }
}

async function apply(db,scope,op,id,lockVariant){
  if(op.kind==='out_import')return importOrders(db,scope,op,id,lockVariant);
  if(op.kind==='out_wave')return allocate(db,scope,op,id,lockVariant);
  if(op.kind==='out_pick')return pick(db,scope,op,id,lockVariant);
  return finish(db,scope,op,id,lockVariant);
}

async function board(db,scope,input){
  const {order,after}=search(input);
  const permissions=await access(db,scope);
  const rows=(await db.query(`SELECT o.id,o.code,o.state,o.wave_code,o.package_code,o.wave_id,
    CASE WHEN b.id IS NOT NULL THEN ${pathSQL} END AS lane,p.strategy
    FROM wms_out_status o JOIN wms_policies p ON p.custody_id=o.custody_id AND p.version=o.policy_version
    LEFT JOIN wms_bins b ON b.id=o.stage_bin
    WHERE o.custody_id=$1 AND ($2::text IS NULL OR o.code::text=$2)
      AND ($3::text IS NULL OR o.code::text COLLATE "C">$3)
    ORDER BY o.code::text COLLATE "C" LIMIT 26`,[scope.id,order,after])).rows;
  const orders=rows.slice(0,25);
  const result={custody_id:scope.id,permissions,orders,after,next:rows.length>25?orders.at(-1).code:null};
  if(order&&orders.length){
    const selected=orders[0];
    result.lines=(await db.query(`SELECT d.units::text,d.lot,d.serial,s.barcode,s.base_uom
      FROM wms_out_lines d JOIN wms_custody_items s ON s.id=d.sku_id
      WHERE d.custody_id=$1 AND d.order_id=$2 ORDER BY s.barcode,d.lot,d.serial`,[scope.id,selected.id])).rows;
    result.contents=(await db.query(`SELECT l.code AS lpn,s.barcode,s.base_uom,r.lot,r.serial,r.expires_on::text,
      m.reserve_delta::text AS units,p.min_c::text,p.max_c::text,
      EXISTS(SELECT 1 FROM wms_movements k WHERE k.task_id=t.id AND k.kind='pick') AS picked
      FROM wms_pick_tasks t JOIN wms_movements m ON m.id=t.id
      JOIN wms_receipt_lines r ON r.id=t.receipt_line JOIN wms_custody_items s ON s.id=r.sku_id
      JOIN wms_lpns l ON l.id=t.lpn_id JOIN wms_policies p ON p.custody_id=l.custody_id AND p.version=l.policy_version
      WHERE t.custody_id=$1 AND t.order_id=$2 ORDER BY l.code,s.barcode,r.lot,r.serial`,[scope.id,selected.id])).rows;
    if(permissions.can_pick&&['allocated','picking'].includes(selected.state)){
      result.task=(await db.query(`SELECT id,order_code,path,lpn,barcode,units::text,base_uom,lot,serial,
        expires_on::text,min_c::text,max_c::text FROM wms_next_pick WHERE custody_id=$1 AND wave_id=$2`,
      [scope.id,selected.wave_id])).rows[0]||null;
    }
  }
  return result;
}
module.exports={commands,normalize,access,apply,board};
