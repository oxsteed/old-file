'use strict';
// STAGED ONLY: the normal outbound service is untouched. This single-order
// reservation adapter is extracted from its canonical allocation logic solely
// to rehearse QA-qualified stock. Reconcile into the canonical implementation
// (without two independent allocation engines) before any future activation.
const {randomUUID}=require('node:crypto');
const {fail}=require('../../services/warehouseCustodyInput');
const {limits}=require('../../services/warehouseOutboundInput');

async function reserve(db,scope,commandId,task){
  const inserted=await db.query(`INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind)
    SELECT $1,custody_id,actor_id,gen_random_uuid(),fingerprint,'reserve' FROM wms_operations
    WHERE id=$2 AND custody_id=$3 AND actor_id=$4`,[task.id,commandId,scope.id,scope.user_id]);
  if(inserted.rowCount!==1)fail('manifest',409);
  await db.query(`INSERT INTO wms_movements
    (id,custody_id,lpn_id,source_bin,destination_bin,kind,reason,line_id,reserve_delta,reservation_id,
     task_id,command_id,dispatch_line,ship_units,temperature_c)
    VALUES ($1,$2,$3,$4,$4,'reserve','reserve',$5,$6,NULL,$1,$7,$5,NULL,NULL)`,
  [task.id,scope.id,task.lpn_id,task.bin_id,task.receipt_line,task.units,commandId]);
}

async function step(db,scope,commandId,orderId,phase,fields={}){
  await db.query(`INSERT INTO wms_out_steps(order_id,custody_id,command_id,phase,package_code,stage_bin,reason)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`,
  [orderId,scope.id,commandId,phase,fields.packageCode,fields.lane,fields.reason]);
}

async function allocateCommerceHold(db,scope,op,commandId,lockVariant){
  if(op.orders?.length!==1)fail('manifest',409);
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
      FROM wms_commerce_qa_stock WHERE custody_id=$1 AND sku_id=$2 AND available>0 AND dispatch_policy=$7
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
      await reserve(db,scope,commandId,task);
      remainingTasks--;
      need-=amount;
      if(need===0n)break;
    }
    if(need>0n)fail(remainingTasks?'unavailable':'manifest',409);
  }
}

module.exports={allocateCommerceHold};
