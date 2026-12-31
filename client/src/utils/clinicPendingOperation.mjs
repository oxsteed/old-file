// Keep only opaque operation UUID and a salted digest in this tab's
// sessionStorage. Never persist invoice/Rx ID, tender, amount or patient
// details in browser storage. Do not auto-retry or mint a replacement ID
// on uncertain responses. An operator must retry the same intent.
const working=new Set();
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export class ClinicPendingOperationError extends Error{
 constructor(){super('Clinic operation requires reconciliation');this.name='ClinicPendingOperationError';}
}
async function digest(crypto,operationId,intent){
 const bytes=new TextEncoder().encode(JSON.stringify([operationId,intent]));
 const hash=await crypto.subtle.digest('SHA-256',bytes);
 return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export async function withClinicPendingOperation({clinicId,kind,intent,send,accept},storage=globalThis.sessionStorage,crypto=globalThis.crypto) {
 if(!clinicId||!['payment','dispense','receive','prescription','appointment'].includes(kind)||!storage||!crypto?.randomUUID||!crypto?.subtle)
  throw new ClinicPendingOperationError();
 const key='oxs:clinic-pending:'+clinicId+':'+kind;
 if(working.has(key))throw new ClinicPendingOperationError();
 working.add(key);
 try{
  let pending;
  try{
   const raw=storage.getItem(key);
   if(raw!==null){pending=JSON.parse(raw);if(!UUID.test(pending?.id)||!(/^[a-f0-9]{64}$/).test(pending?.digest))throw Error('invalid');}
   const id=pending?.id||crypto.randomUUID();
   const signature=await digest(crypto,id,intent);
   if(pending&&pending.digest!==signature)throw Error('different request');
   if(!pending){pending={id,digest:signature};storage.setItem(key,JSON.stringify(pending));}
   if(storage.getItem(key)!==JSON.stringify(pending))throw Error('storage unavailable');
  }catch(_){throw new ClinicPendingOperationError();}
  const response=await send(pending.id);
  if(!response||response[kind]?.operationId!==pending.id||typeof response.replayed!=='boolean')
   throw new ClinicPendingOperationError();
  await accept(response);
  try{if(storage.getItem(key)===JSON.stringify(pending))storage.removeItem(key);}
  catch(_){throw new ClinicPendingOperationError();}
  return response;
 }finally{working.delete(key);}
}

export function hasClinicPendingOperation(clinicId,kind) {
 try{return globalThis.sessionStorage?.getItem('oxs:clinic-pending:'+clinicId+':'+kind)!=null;}
 catch(_){return true;}
}
// A read-only, actor-scoped lookup can recover a committed operation that
// no longer has an active invoice/Rx form. Missing/unknown never clears it.
export async function reconcileClinicPendingOperation({clinicId,kind,lookup},storage=globalThis.sessionStorage,crypto=globalThis.crypto){
 const key='oxs:clinic-pending:'+clinicId+':'+kind;
 const receiptKind=['receive','prescription','appointment'].includes(kind);
 if(working.has(key)||!storage||!crypto?.subtle||(!receiptKind&&!['payment','dispense'].includes(kind)))throw new ClinicPendingOperationError();
 working.add(key);
 try{
  const raw=storage.getItem(key);
  if(!raw)return false;
  const pending=JSON.parse(raw);
  if(!UUID.test(pending?.id)||!(/^[a-f0-9]{64}$/).test(pending?.digest))throw new ClinicPendingOperationError();
  const result=await lookup(pending.id);
  if(!result?.recorded||result.operationId!==pending.id||result.kind!==kind||!['completed','voided'].includes(result.status)
    ||(!receiptKind&&(!Array.isArray(result.intent)||await digest(crypto,pending.id,result.intent)!==pending.digest)))return false;
  if(storage.getItem(key)!==raw)throw new ClinicPendingOperationError();
  storage.removeItem(key);
  return true;
 }finally{working.delete(key);}
}
