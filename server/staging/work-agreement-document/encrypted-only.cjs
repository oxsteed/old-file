'use strict';
const crypto=require('node:crypto'),ring=require('../../utils/encryptionKeyring'),conditional=require('./conditional-shadow-storage.cjs');
const gates=Object.freeze({write:false,read:false,retire:false,delete:false});
const fail=()=>Object.assign(Error('Encrypted agreement document unavailable'),{code:'agreement_encrypted_only_unavailable'}),need=x=>{if(!x)throw fail();};
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const keyPattern=/^private\/encrypted-work-agreement-documents\/[a-f0-9]{64}\.enc$/;
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function generation(env){const s=ring.keyringStatus(env);need(s.configured&&s.mode==='explicit-wrapped'&&s.kekSource==='OXSTEED_KEK'&&s.activeKeyIds?.uploads&&!s.activeKeyIds.uploads.includes('bootstrap'));return s.activeKeyIds.uploads;}
function aad(r){need([r.document_id,r.operation_id,r.agreement_id,r.helper_id,r.customer_id,r.uploader_id].every(v=>UUID.test(v||''))&&r.helper_id!==r.customer_id&&[r.helper_id,r.customer_id].includes(r.uploader_id)&&keyPattern.test(r.shadow_key)&&typeof r.file_name==='string'&&r.file_name.length>0&&r.file_name.length<=255&&!/[\x00-\x1f\x7f/\\]/.test(r.file_name)&&Number.isSafeInteger(r.raw_size)&&r.raw_size>0&&r.raw_size<=10485760);
 return {purpose:'uploads',table:'work_agreement_documents',column:'encrypted_only_document_v2',rowId:JSON.stringify([r.document_id,r.operation_id,r.agreement_id,r.helper_id,r.customer_id,r.uploader_id,r.shadow_key,r.file_name,r.raw_size,'application/pdf'])};}
function open(envelope,r,env,expected){need(Buffer.isBuffer(envelope)&&envelope.length===r.envelope_size&&digest(envelope)===r.envelope_sha256&&ring.classifyCiphertext(envelope.toString('ascii')).keyId===expected);
 const encoded=ring.decryptValue(envelope.toString('ascii'),aad(r),env),raw=Buffer.from(encoded,'base64');need(raw.toString('base64')===encoded&&raw.length===r.raw_size&&raw.subarray(0,5).toString()==='%PDF-'&&generation(env)===expected);return raw;}
async function uploadFixture({writer,reader,adapter,documentId,operationId,agreementId,actorId,fileName,input,env}){
 try{
 need(writer!==reader&&Buffer.isBuffer(input)&&input.length>0&&input.length<=10485760&&input.subarray(0,5).toString()==='%PDF-');
 const identity='SELECT pg_backend_pid() pid,current_database() db,(pg_control_system()).system_identifier::text cluster';
 const w=(await writer.query(identity)).rows[0],v=(await reader.query(identity)).rows[0];need(w&&v&&w.pid!==v.pid&&w.db===v.db&&w.cluster===v.cluster);
 const key=generation(env),raw=Buffer.from(input);
 const {rows:[p]}=await writer.query('SELECT work_agreement_encrypted_only.current_parties($1,$2) AS parties',[agreementId,actorId]);need(p?.parties?.agreement_id===agreementId);
 const r={...p.parties,document_id:documentId,operation_id:operationId,uploader_id:actorId,shadow_key:'private/encrypted-work-agreement-documents/'+crypto.randomBytes(32).toString('hex')+'.enc',file_name:fileName,raw_size:raw.length};
 const envelope=Buffer.from(ring.encryptValue(raw.toString('base64'),aad(r),env),'ascii');need(envelope.length<=conditional.testOnly.MAX);
 const sha=digest(envelope),expected={...r,envelope_size:envelope.length,envelope_sha256:sha};
 const same=(actual,state)=>need(actual&&Object.entries({...expected,state}).every(([k,v])=>actual[k]===v));
 const args=[documentId,operationId,agreementId,actorId,r.shadow_key,fileName,raw.length,envelope.length,sha];
 const {rows:[reserved]}=await writer.query('SELECT work_agreement_encrypted_only.reserve($1,$2,$3,$4,$5,$6,$7,$8,$9) AS receipt',args);same(reserved?.receipt,'reserved');
 const {rows:[observed]}=await reader.query('SELECT work_agreement_encrypted_only.read_reserved($1,$2,$3) AS receipt',[documentId,operationId,actorId]);same(observed?.receipt,'reserved');
 need((await adapter.putObjectIfAbsent(r.shadow_key,envelope,{contentType:'application/octet-stream'})).stored===true);
 const readback=await adapter.readExact(r.shadow_key,{size:envelope.length,sha256:sha});need(open(readback,expected,env,key).equals(raw));
 const {rows:[committed]}=await writer.query('SELECT work_agreement_encrypted_only.commit($1,$2,$3,$4) AS receipt',[documentId,operationId,actorId,sha]);same(committed?.receipt,'committed');
 const {rows:[verified]}=await reader.query('SELECT work_agreement_encrypted_only.read_receipt($1,$2,$3) AS receipt',[documentId,agreementId,actorId]);same(verified?.receipt,'committed');
 need(generation(env)===key);return {documentId,verified:true,activationReady:false};
 }catch{throw fail();}
}
async function readFixture({reader,adapter,documentId,agreementId,actorId,env}){
 try{
 const active=generation(env),params=[documentId,agreementId,actorId];
 const load=async()=>{const {rows:[r]}=await reader.query('SELECT work_agreement_encrypted_only.read_receipt($1,$2,$3) AS receipt',params);need(r?.receipt?.document_id===documentId&&r.receipt.agreement_id===agreementId&&r.receipt.state==='committed');return r.receipt;};
 const before=await load();const envelope=await adapter.readExact(before.shadow_key,{size:before.envelope_size,sha256:before.envelope_sha256});
 const bytes=open(envelope,before,env,active);need(JSON.stringify(await load())===JSON.stringify(before)&&generation(env)===active);return bytes;
 }catch{throw fail();}
}
const off=async()=>{throw fail()};
module.exports=Object.freeze({gates,upload:off,read:off,delete:off,...(process.env.NODE_ENV==='test'?{testOnly:{uploadFixture,readFixture}}:{})});
