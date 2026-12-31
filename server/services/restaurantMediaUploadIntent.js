'use strict';
// Reserve unique staging keys durably before writing. The cleanup worker and
// uploader lock the same queue rows. An uncertain COMMIT never permits direct
// deletion; the queue rechecks committed source/federated references.
const crypto=require('crypto');
const pool=require('../db');
const storage=require('../utils/storage');
const AppError=require('../utils/appError');
const REASON='restaurant-media-upload-staged';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function intent(req,restaurantId,kind,bytes,caption,dishIds){
  const supplied=req.body?.uploadOperationId;
  if(typeof supplied!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(supplied))
    throw new AppError('Invalid upload operation ID',400,'media_upload_operation_invalid');
  const operationId=hash(JSON.stringify([String(restaurantId),String(req.user.id),supplied]));
  return {operationId,fingerprint:hash(JSON.stringify([operationId,kind,hash(bytes),caption||null,[...dishIds].map(String).sort()]))};
}
async function reserve(folder,name,bytes){
  const key=storage.scopePracticeObjectKey(storage.generateKey(folder,name,bytes));
  await pool.query(`INSERT INTO storage_deletion_queue(storage_key,reason,not_before)
    VALUES($1,$2,NOW()+INTERVAL '24 hours')`,[key,REASON]);
  return key;
}
async function lookup(client,restaurantId,userId,operation){
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['restaurant-media:'+operation.operationId]);
  const {rows:[prior]}=await client.query('SELECT * FROM restaurant_media WHERE restaurant_id=$1 AND user_id=$2 AND upload_operation_digest=$3 FOR UPDATE',[restaurantId,userId,operation.operationId]);
  if(prior&&(prior.upload_payload_digest!==operation.fingerprint||prior.status!=='visible'))throw new AppError('Upload operation is no longer available or has different content',409,'media_upload_operation_conflict');
  return prior;
}
async function put(client,key,bytes,mime,name){
  const {rows}=await client.query(`SELECT id FROM storage_deletion_queue WHERE storage_key=$1 AND reason=$2
    AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,[key,REASON]);
  if(!rows.length)throw new AppError('Upload staging expired',503,'media_storage_unavailable');
  const stored=await storage.uploadFile(key,bytes,mime,{originalName:name});
  if(stored!==key)throw new AppError('Media storage unavailable',503,'media_storage_unavailable');
  return key;
}
module.exports={intent,reserve,lookup,put};
