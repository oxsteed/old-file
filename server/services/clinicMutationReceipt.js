'use strict';
const { blindIndex } = require('../utils/blindIndex');
// Caller has verified membership and owns a transaction. The conflict
// lock waits for a concurrent first writer to commit or roll back.
async function beginReceipt(db, clinicId, actorId, kind, operationId, intent, ClinicError) {
  if (operationId == null) return null; // legacy clients
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationId))
    throw new ClinicError(400,'Invalid operationId');
  const hash=blindIndex('clinic-operation','opaque_id',JSON.stringify([clinicId,actorId,kind,operationId,intent]));
  const {rows}=await db.query(`INSERT INTO clinic_mutation_receipts(clinic_id,operation_id,actor_id,kind,request_hash)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING operation_id`,[clinicId,operationId,actorId,kind,hash]);
  if(rows.length) return {operationId,replayed:false};
  const {rows:[prior]}=await db.query('SELECT actor_id,kind,request_hash,result_id FROM clinic_mutation_receipts WHERE clinic_id=$1 AND operation_id=$2 FOR UPDATE',[clinicId,operationId]);
  if(!prior||String(prior.actor_id)!==String(actorId)||prior.kind!==kind||prior.request_hash!==hash||!prior.result_id)
    throw new ClinicError(409,'Operation intent changed; reconcile before retry');
  return {operationId,replayed:true,id:prior.result_id};
}
async function finishReceipt(db,clinicId,receipt,result){
  if(!receipt)return result;
  await db.query('UPDATE clinic_mutation_receipts SET result_id=$3 WHERE clinic_id=$1 AND operation_id=$2',[clinicId,receipt.operationId,result.id]);
  return {...result,operationId:receipt.operationId,replayed:false};
}
module.exports={beginReceipt,finishReceipt};
