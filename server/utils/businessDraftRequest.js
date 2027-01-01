'use strict';
const {createHash}=require('node:crypto');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function operation(req,kind,terms){
 const raw=req.get?.('Idempotency-Key')||req.body?.requestId;
 if(raw==null)return null;
 if(typeof raw!=='string'||!UUID.test(raw))throw new AppError('Invalid draft operation ID',400,'draft_request_invalid');
 function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
 }
 return {id:raw.toLowerCase(),digest:createHash('sha256').update(JSON.stringify(canonical([kind,req.user?.id,terms]))).digest()};
}
async function existingDraft(db,table,businessId,op){
 if(!op)return null;
 if(!['business_invoices','business_quotes'].includes(table))throw Error('Invalid draft table');
 await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([table,String(businessId),op.id])]);
 const {rows:[row]}=await db.query('SELECT * FROM '+table+' WHERE business_id=$1 AND create_request_id=$2',[businessId,op.id]);
 if(row&&(!row.create_request_digest||!Buffer.from(row.create_request_digest).equals(op.digest)))throw new AppError('Draft request was already used with different terms',409,'draft_request_conflict');
 return row||null;
}
function omitRequest(row){if(!row)return row;const {create_request_id,create_request_digest,...safe}=row;return safe;}
module.exports={operation,existingDraft,omitRequest};
