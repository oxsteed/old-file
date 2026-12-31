'use strict';
// Source-only, detached. All actual I/O supplied by synthetic test adapters.
const crypto=require('node:crypto'),{Readable}=require('node:stream');
const keyring=require('../../utils/encryptionKeyring');
const gate=Object.freeze({providerWrites:false,authenticatedDownloads:false,providerDeletion:false,retireOriginal:false});
const failure=()=>Object.assign(Error('Consulting private byte proof unavailable'),{code:'consulting_private_bytes_unavailable'});
const refuse=()=>{throw failure();};
const need=x=>{if(!x)throw failure();};
const MAX=10*1024*1024,ENC_MAX=4*Math.ceil(4*Math.ceil(MAX/3)/3)+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH=/^[0-9a-f]{64}$/,SHADOW=/^private\/encrypted-consulting-deliverable-documents\/[0-9a-f]{64}\.enc$/;
const FORMAT='consulting-document-v2',VIS=new Set(['shared','client_only','consultant_only','limited','internal']);
const MIME=new Set(['application/pdf','image/jpeg','image/png','image/webp','image/gif','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
function bigint(x){need(typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n);return x;}
function scope(row,reservation){
 need(row&&reservation&&UUID.test(row.id)&&UUID.test(row.uploaded_by)&&reservation.state==='committed');
 const session=bigint(row.session_id),deliverable=bigint(row.deliverable_id);
 const source=new RegExp('^consulting-deliverables/private/'+deliverable+'/[a-f0-9]{32}(\\.[a-z0-9]{1,12})?$');
 need(typeof row.storage_key==='string'&&source.test(row.storage_key)&&row.storage_key===reservation.storage_key&&
  row.id===reservation.document_id&&session===reservation.session_id&&deliverable===reservation.deliverable_id&&row.uploaded_by===reservation.actor_id);
 need(typeof row.size_bytes==='string'&&/^[1-9][0-9]{0,7}$/.test(row.size_bytes)&&row.size_bytes===reservation.expected_size);
 const size=Number(row.size_bytes);need(Number.isSafeInteger(size)&&size>0&&size<=MAX);
 need(HASH.test(row.sha256)&&row.sha256===reservation.expected_sha256&&MIME.has(row.content_type));
 need(typeof row.original_name==='string'&&row.original_name.length>0&&[...row.original_name].length<=255&&
  !/[\x00-\x1f\x7f/\\]/.test(row.original_name)&&Buffer.from(row.original_name,'utf8').toString('utf8')===row.original_name);
 return [row.id,session,deliverable,row.uploaded_by,row.storage_key,row.size_bytes,row.sha256,row.content_type,row.original_name];
}
function ctx(row,reservation,shadow){
 need(typeof shadow==='string'&&SHADOW.test(shadow));
 const versioned=reservation.shadow_intent_id!==undefined||reservation.shadow_version!==undefined;
 if(versioned)need(typeof reservation.shadow_intent_id==='string'&&UUID.test(reservation.shadow_intent_id)&&reservation.shadow_version===1);
 return {purpose:'uploads',table:'consulting_deliverable_documents',column:'encrypted_object_v2',rowId:JSON.stringify([FORMAT,...scope(row,reservation),shadow,...(versioned?['durable-shadow',reservation.shadow_intent_id,reservation.shadow_version]:[])])};
}
const branded=new WeakSet();
function keys(env){
 try{
  const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
  need(typeof pinned.OXSTEED_KEK==='string'&&/^[0-9a-f]{64}$/i.test(pinned.OXSTEED_KEK)&&(!pinned.ENCRYPTION_KEY||/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY)));
  const ring=keyring.loadKeyring(pinned),active=ring.activeByPurpose.get('uploads');
  need(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
  const kek=Buffer.from(pinned.OXSTEED_KEK,'hex'),legacy=pinned.ENCRYPTION_KEY?Buffer.from(pinned.ENCRYPTION_KEY,'hex'):null;
  need((!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&!active.dek.equals(keyring.deriveBootstrapDek(kek,'uploads'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(keyring.deriveBootstrapDek(legacy,'uploads')))));
  const seen=new Set();for(const e of ring.keys.values()){const x=e.dek.toString('hex');need(!seen.has(x));seen.add(x);}
  const k=Object.freeze({ring,pinned,activeKeyId:active.keyId});branded.add(k);return k;
 }catch{throw failure();}
}
function checkBytes(raw,row){need(Buffer.isBuffer(raw)&&raw.length===Number(row.size_bytes)&&crypto.createHash('sha256').update(raw).digest('hex')===row.sha256);}
function open(raw,row,reservation,shadow,k){
 try{
  need(branded.has(k)&&Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=ENC_MAX);
  const text=raw.toString('ascii');need(Buffer.from(text,'ascii').equals(raw));
  const f=keyring.classifyCiphertext(text);need(f.format==='v2'&&f.wellFormed===true&&k.ring.keys.get(f.keyId)?.purpose==='uploads'&&!f.keyId.includes('bootstrap'));
  const encoded=keyring._internals.decryptWithKeyring(k.ring,text,ctx(row,reservation,shadow),k.pinned);
  const bytes=Buffer.from(encoded,'base64');need(bytes.toString('base64')===encoded);checkBytes(bytes,row);
  return {bytes,keyId:f.keyId};
 }catch{throw failure();}
}
function seal(raw,row,reservation,shadow,k){
 try{
  need(branded.has(k));checkBytes(raw,row);
  const object=Buffer.from(keyring._internals.encryptWithKeyring(k.ring,raw.toString('base64'),ctx(row,reservation,shadow)),'ascii');
  need(open(object,row,reservation,shadow,k).bytes.equals(raw));return object;
 }catch{throw failure();}
}
// Read bounded by explicit bytes, monotonic timeout, and abort signal. A
// provider that ignores abort may finish later but does not release bytes.
async function readBounded(provider,key,max,ms){
 need(provider&&typeof provider.getObjectStream==='function'&&Number.isSafeInteger(ms)&&ms>0&&ms<=5000);
 const controller=new AbortController();let stream,timer;
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();stream?.destroy?.();reject(failure());},ms);});
 try{
  stream=await Promise.race([Promise.resolve().then(()=>provider.getObjectStream(key,{signal:controller.signal})).then(s=>{if(controller.signal.aborted){s?.destroy?.();throw failure();}return s;}),timeout]);
  need(stream&&typeof stream[Symbol.asyncIterator]==='function');const chunks=[];let n=0;
  return await Promise.race([(async()=>{for await(const x of stream){need(Buffer.isBuffer(x)||x instanceof Uint8Array);n+=x.length;need(n<=max);chunks.push(Buffer.from(x));}need(n>0);return Buffer.concat(chunks,n);})(),timeout]);
 }catch{throw failure();}finally{clearTimeout(timer);stream?.destroy?.();}
}
async function putBounded(provider,shadow,bytes,ms){
 need(typeof provider?.putObjectIfAbsent==='function');
 const ac=new AbortController();let timer;
 try{
  const x=await Promise.race([Promise.resolve().then(()=>provider.putObjectIfAbsent(shadow,Buffer.from(bytes),{signal:ac.signal,contentType:'application/octet-stream'})),new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(failure());},ms);})]);
  need(x?.stored===true);
 }catch{throw failure();}finally{clearTimeout(timer);}
}
// Fixture-only pre-encryption/readback; a failed put or uncertain ACK never
// deletes either object and never returns a committed pointer.
async function stageObject({row,reservation,shadow,provider,k,timeoutMs=5000}){
 try{
  const immutable=ctx(row,reservation,shadow);need(row.deleted_at===null);
  const stableRow={...row},stableReservation={...reservation};
  const source=await readBounded(provider,stableRow.storage_key,Number(stableRow.size_bytes),timeoutMs);
  const cipher=seal(source,stableRow,stableReservation,shadow,k);
  await putBounded(provider,shadow,cipher,timeoutMs);
  const stored=await readBounded(provider,shadow,ENC_MAX,timeoutMs);
  need(stored.equals(cipher));const checked=open(stored,stableRow,stableReservation,shadow,k);
  need(checked.bytes.equals(source)&&checked.keyId===k.activeKeyId&&JSON.stringify(ctx(row,reservation,shadow))===JSON.stringify(immutable)&&row.deleted_at===null);
  return Object.freeze({syntheticOnly:true,format:FORMAT,shadow,documentId:stableRow.id,objectBytes:stored.length,aadSha256:crypto.createHash('sha256').update(JSON.stringify(immutable)).digest('hex'),...(stableReservation.shadow_intent_id?{shadowIntentId:stableReservation.shadow_intent_id,shadowVersion:stableReservation.shadow_version}:{}),objectSha256:crypto.createHash('sha256').update(stored).digest('hex'),keyId:checked.keyId,activationReady:false,retirementAuthorized:false});
 }catch{throw failure();}
}
function eligible(load,actorId,documentId){
 try{
  const {row,reservation,actor,session,participant,share,databaseNow,receipt}=load;
  scope(row,reservation);need(row.id===documentId&&row.deleted_at===null&&actor?.id===actorId&&UUID.test(actor.id)&&actor.is_active===true&&actor.deleted_at===null&&session?.id===row.session_id&&VIS.has(row.visibility));
  need(typeof databaseNow==='string'&&Number.isFinite(Date.parse(databaseNow)));
  if(row.expires_at!==null){need(typeof row.expires_at==='string'&&Number.isFinite(Date.parse(row.expires_at))&&Date.parse(row.expires_at)>Date.parse(databaseNow));}
  let allowed=false;
  if(['admin','super_admin'].includes(actor.role))allowed=true;
  else if(actor.id===session.user_id)allowed=['shared','client_only'].includes(row.visibility);
  else if(actor.id===session.consultant_assigned_id)allowed=['shared','consultant_only'].includes(row.visibility);
  else if(participant?.user_id===actor.id&&participant.session_id===session.id&&participant.removed_at===null)
   allowed=row.visibility==='shared'||(row.visibility==='limited'&&share?.user_id===actor.id&&share.document_id===row.id);
  need(allowed&&receipt?.syntheticOnly===true&&receipt.format===FORMAT&&receipt.documentId===row.id&&receipt.activationReady===false&&receipt.retirementAuthorized===false&&HASH.test(receipt.objectSha256));
  const context=ctx(row,reservation,receipt.shadow);
  if(reservation.shadow_intent_id!==undefined){need(receipt.shadowIntentId===reservation.shadow_intent_id&&receipt.shadowVersion===reservation.shadow_version&&Number.isSafeInteger(receipt.objectBytes)&&receipt.objectBytes>0&&receipt.objectBytes<=ENC_MAX&&receipt.aadSha256===crypto.createHash('sha256').update(JSON.stringify(context)).digest('hex'));}
  return true;
 }catch{return false;}
}
// A fresh authoritative loader must bind current authenticated user. This
// fixture is NOT route authorization. Full byte auth before final recheck;
// no bearer URL, no data stream, no fallback prior to final authorization.
async function readContent({actorId,documentId,loadCurrent,provider,k,timeoutMs=5000}){
 try{
  need(UUID.test(actorId)&&UUID.test(documentId)&&typeof loadCurrent==='function');
  const loaded=await loadCurrent(documentId,actorId);need(eligible(loaded,actorId,documentId));
  const initial=structuredClone(loaded),context=JSON.stringify(ctx(initial.row,initial.reservation,initial.receipt.shadow));
  const stored=await readBounded(provider,initial.receipt.shadow,ENC_MAX,timeoutMs);
  need(crypto.createHash('sha256').update(stored).digest('hex')===initial.receipt.objectSha256&&(initial.reservation.shadow_intent_id===undefined||stored.length===initial.receipt.objectBytes));
  const recovered=open(stored,initial.row,initial.reservation,initial.receipt.shadow,k);
  need(recovered.keyId===initial.receipt.keyId);
  const final=await loadCurrent(documentId,actorId);need(eligible(final,actorId,documentId)&&final.receipt.objectSha256===initial.receipt.objectSha256&&final.receipt.keyId===initial.receipt.keyId&&final.receipt.objectBytes===initial.receipt.objectBytes&&final.receipt.aadSha256===initial.receipt.aadSha256&&
   JSON.stringify(ctx(final.row,final.reservation,final.receipt.shadow))===context);
  return {body:Readable.from([recovered.bytes]),contentType:initial.row.content_type,contentLength:recovered.bytes.length,filename:initial.row.original_name,cacheControl:'private, no-store'};
 }catch{throw failure();}
}
module.exports=Object.freeze({gate,stageObject:refuse,readContent:refuse,deleteProviderObject:refuse,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({keys,scope,ctx,seal,open,stageObject,readContent,MAX,ENC_MAX})}:{})});
