'use strict';
// Detached rehearsal only. No runtime caller, migration or provider entry.
const crypto=require('node:crypto'),ring=require('../../utils/encryptionKeyring');
const gate=Object.freeze({stage:false,strictRead:false,delete:false,retire:false});
const refuse=()=>{throw Error('Work agreement private document unavailable');};
const need=value=>{if(!value)refuse();};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SOURCE=/^private\/work-agreements\/documents\/[a-f0-9]{32}\.pdf$/;
const SHADOW=/^private\/encrypted-work-agreement-documents\/[a-f0-9]{64}\.enc$/;
const MAX=10*1024*1024,MAX_ENVELOPE=4*Math.ceil(4*Math.ceil(MAX/3)/3)+4096;
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function ctx(row,receipt,shadow){
 // Existing source folders lack agreement identity. An independent exact
 // fresh receipt (synthetic here), not a historical storage-key guess,
 // must establish the original upload binding.
 need(row&&receipt&&receipt.syntheticOnly===true&&row.file_url===null&&row.content_type==='application/pdf');
 need([row.id,row.agreement_id,row.uploaded_by,row.helper_id,row.customer_id].every(v=>typeof v==='string'&&UUID.test(v)));
 need(row.helper_id!==row.customer_id&&[row.helper_id,row.customer_id].includes(row.uploaded_by));
 need(SOURCE.test(row.storage_key)&&SHADOW.test(shadow)&&row.id===receipt.documentId&&row.agreement_id===receipt.agreementId
  &&row.uploaded_by===receipt.uploaderId&&row.storage_key===receipt.sourceKey);
 need(typeof row.file_name==='string'&&row.file_name.length>0&&[...row.file_name].length<=255&&!/[\x00-\x1f\x7f]/.test(row.file_name));
 need(Number.isSafeInteger(receipt.size)&&receipt.size>0&&receipt.size<=MAX&&typeof receipt.sha256==='string'&&/^[0-9a-f]{64}$/.test(receipt.sha256));
 return {purpose:'uploads',table:'work_agreement_documents',column:'encrypted_document_object_v2',
  rowId:JSON.stringify([row.id,row.agreement_id,row.uploaded_by,row.helper_id,row.customer_id,row.storage_key,row.content_type,row.file_name,receipt.size,receipt.sha256,shadow])};
}
function keys(env){
 const k=ring.loadKeyring(env),active=k.activeByPurpose.get('uploads');
 need(k.mode==='explicit-wrapped'&&k.kekSource==='OXSTEED_KEK'&&active&&active.keyId!==ring.bootstrapKeyId('uploads'));
 return {k,active};
}
function check(bytes,receipt){need(Buffer.isBuffer(bytes)&&bytes.length===receipt.size&&digest(bytes)===receipt.sha256);}
function seal(raw,row,receipt,shadow,env){
 try{const {k,active}=keys(env),context=ctx(row,receipt,shadow);check(raw,receipt);
  const value=ring._internals.encryptWithKeyring(k,raw.toString('base64'),context);
  need(ring.classifyCiphertext(value).keyId===active.keyId);
  const result=Buffer.from(value,'ascii');need(result.length<=MAX_ENVELOPE);return result;
 }catch{refuse();}
}
function open(raw,row,receipt,shadow,actor,env){
 try{
  need(actor&&actor.is_active===true&&actor.deleted_at===null&&[row.helper_id,row.customer_id].includes(actor.id));
  const {k}=keys(env),context=ctx(row,receipt,shadow);
  need(Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=MAX_ENVELOPE);
  const value=raw.toString('ascii');need(Buffer.from(value,'ascii').equals(raw));
  const part=ring.classifyCiphertext(value);need(part.format==='v2'&&part.wellFormed&&k.keys.get(part.keyId)?.purpose==='uploads'&&part.keyId!==ring.bootstrapKeyId('uploads'));
  const encoded=ring._internals.decryptWithKeyring(k,value,context,env),bytes=Buffer.from(encoded,'base64');
  need(bytes.toString('base64')===encoded);check(bytes,receipt);return bytes;
 }catch{refuse();}
}
module.exports=Object.freeze({gate,stage:refuse,strictRead:refuse,delete:refuse,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({ctx,seal,open,digest})}:{})});
