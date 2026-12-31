'use strict';
// Hard-off staged fixture. No actual provider or database import.
const crypto=require('node:crypto');
const gate=Object.freeze({reserve:false,upload:false,commit:false,delete:false,retire:false});
const failure=()=>Object.assign(Error('Work agreement reservation proof unavailable'),{code:'work_agreement_reservation_unavailable'});
const refuse=()=>{throw failure();},need=x=>{if(!x)throw failure();};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const digest=b=>crypto.createHash('sha256').update(b).digest('hex'),MAX=10*1024*1024;
async function bounded(provider,key,size,ms){
 need(typeof provider?.getObjectStream==='function');let stream,timer;const ac=new AbortController();
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();stream?.destroy?.();reject(failure());},ms);});
 try{
  stream=await Promise.race([Promise.resolve().then(()=>provider.getObjectStream(key,{signal:ac.signal})).then(s=>{if(ac.signal.aborted){s?.destroy?.();throw failure();}return s;}),timeout]);
  need(stream&&typeof stream[Symbol.asyncIterator]==='function');let n=0;const chunks=[];
  return await Promise.race([(async()=>{for await(const x of stream){need(Buffer.isBuffer(x)||x instanceof Uint8Array);n+=x.length;need(n<=size);chunks.push(Buffer.from(x));}need(n===size);return Buffer.concat(chunks,n);})(),timeout]);
 }finally{clearTimeout(timer);stream?.destroy?.();}
}
async function put(provider,key,input,ms){
 need(typeof provider?.putObjectIfAbsent==='function');const ac=new AbortController();let timer;
 try{const r=await Promise.race([Promise.resolve().then(()=>provider.putObjectIfAbsent(key,Buffer.from(input),{signal:ac.signal,contentType:'application/pdf'})),new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(failure());},ms);})]);need(r?.stored===true);}finally{clearTimeout(timer);}
}
async function fixtureUpload({client,proofClient,documentId,operationId,agreementId,actorId,filename,input,provider,timeoutMs=5000}){
 try{
  need(client!==proofClient&&typeof client?.query==='function'&&typeof proofClient?.query==='function'&&[documentId,operationId,agreementId,actorId].every(x=>typeof x==='string'&&UUID.test(x)));
  need(Buffer.isBuffer(input)&&input.length>0&&input.length<=MAX&&input.subarray(0,5).toString()==='%PDF-'&&typeof filename==='string'&&filename.length>0&&[...filename].length<=255&&!/[\x00-\x1f\x7f/\\]/.test(filename));
  need(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=5000);
  const bytes=Buffer.from(input),size=bytes.length,sha=digest(bytes),key='private/work-agreements/documents/'+crypto.randomBytes(16).toString('hex')+'.pdf',version=1;
  const identity='SELECT pg_backend_pid() pid,current_database() db,(pg_control_system()).system_identifier::text cluster';
  const w=(await client.query(identity)).rows[0],v=(await proofClient.query(identity)).rows[0];need(w&&v&&w.pid!==v.pid&&w.db===v.db&&w.cluster===v.cluster);
  await client.query('SELECT work_agreement_document_stage.reserve_upload($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[documentId,operationId,version,agreementId,actorId,key,size,sha,filename,'application/pdf']);
  const query='SELECT document_id::text,operation_id::text,version,agreement_id::text,uploader_id::text,helper_id::text,customer_id::text,source_key,source_size::text,source_sha256,file_name,content_type,state FROM work_agreement_document_stage.reservations WHERE document_id=$1';
  const expected={document_id:documentId,operation_id:operationId,version,agreement_id:agreementId,uploader_id:actorId,source_key:key,source_size:String(size),source_sha256:sha,file_name:filename,content_type:'application/pdf'};
  const read=async state=>{const {rows}=await proofClient.query(query,[documentId]);need(rows.length===1&&Object.entries({...expected,state}).every(([k,v])=>rows[0][k]===v));return rows[0];};
  const reserved=await read('reserved');await put(provider,key,bytes,timeoutMs);
  const stored=await bounded(provider,key,size,timeoutMs);need(stored.equals(bytes)&&digest(stored)===sha);
  await client.query('SELECT work_agreement_document_stage.commit_upload($1,$2,$3,$4,$5,$6,$7,$8)',[documentId,operationId,version,agreementId,actorId,key,size,sha]);
  const done=await read('committed');need(done.helper_id===reserved.helper_id&&done.customer_id===reserved.customer_id);
  const {rows}=await proofClient.query('SELECT d.id::text,d.agreement_id::text,d.uploaded_by::text,d.storage_key,d.file_url,d.content_type,d.file_name FROM public.work_agreement_documents d WHERE id=$1',[documentId]);
  need(rows.length===1&&Object.entries({id:documentId,agreement_id:agreementId,uploaded_by:actorId,storage_key:key,file_url:null,content_type:'application/pdf',file_name:filename}).every(([k,v])=>rows[0][k]===v));
  return Object.freeze({syntheticOnly:true,documentId,operationId,version,agreementId,uploaderId:actorId,sourceKey:key,size,sha256:sha,activationReady:false,retirementAuthorized:false});
 }catch{throw failure();}
}
module.exports=Object.freeze({gate,reserve:refuse,upload:refuse,commit:refuse,deleteProviderObject:refuse,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({fixtureUpload})}:{})});
