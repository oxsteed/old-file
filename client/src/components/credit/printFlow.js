import { openLocalImage, frameSize } from './printedQrScanner.js';

export function parsePrice(value) {
  const match = /^([0-9]{1,8})(?:[.,]([0-9]{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const n = Number(match[1])*100 + Number((match[2] || '').padEnd(2,'0'));
  return n > 0 && n <= 2147483647 ? n : null;
}
export function terms(s) {
  return {id:s.id, editionId:s.editionId, amountMinor:s.amountMinor, currencyCode:s.currencyCode, merchant:s.merchant};
}
export function loadDraft(key) {
  try {
    const d=JSON.parse(sessionStorage.getItem(key));
    if (d && typeof d.terminal==='string' && ['USD','HTG'].includes(d.currencyCode)
      && Number.isSafeInteger(d.amountMinor) && d.amountMinor>0 && d.amountMinor<=2147483647
      && typeof d.id==='string') {
      const {id,terminal,currencyCode,amountMinor}=d;
      return {id,terminal,currencyCode,amountMinor};
    }
  } catch { /* Saving must succeed before scanning. */ }
  return null;
}
export function saveDraft(key,d) {
  if(!d) return sessionStorage.removeItem(key);
  // Never store the scanned QR, photo, approval fields or PIN.
  const {id,terminal,currencyCode,amountMinor}=d;
  sessionStorage.setItem(key,JSON.stringify({id,terminal,currencyCode,amountMinor}));
}
export function newPrintId() {
  if(typeof crypto.randomUUID==='function') return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
// A pending issuance stores only its opaque operation identifier scoped to
// this account/card. A lost response is retried with exactly this ID, never
// with new credentials, a photo or an automatically generated second ID.
const issueKey=(storageKey,cardId)=>storageKey+':issue:'+cardId;
const validUuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
export function issuanceIntent(storageKey,cardId) {
  const key=issueKey(storageKey,cardId);
  const existing=sessionStorage.getItem(key);
  if(validUuid(existing)) return existing;
  const id=newPrintId();
  sessionStorage.setItem(key,id);
  return id;
}
export function clearConfirmedIssuance(storageKey,editions) {
  for(const edition of editions) {
    if(validUuid(edition.id)&&validUuid(edition.cardId)) {
      try {sessionStorage.removeItem(issueKey(storageKey,edition.cardId));} catch { /* The confirmed edition still blocks another request. */ }
    }
  }
}
export async function portrait(file) {
  if(!file?.size || file.size>10000000 || !/^image\/(jpeg|png|webp)$/.test(file.type)) throw Error();
  const {image,close}=await openLocalImage(file);
  try {
    const canvas=document.createElement('canvas');
    canvas.width=240;
    canvas.height=300;
    const width=image.naturalWidth||image.width,height=image.naturalHeight||image.height;
    if(!frameSize(image,1600)) throw Error('invalid_portrait_dimensions');
    const ratio=Math.max(240/width,300/height);
    const w=width*ratio,h=height*ratio;
    canvas.getContext('2d').drawImage(image,(240-w)/2,(300-h)/2,w,h);
    return canvas.toDataURL('image/jpeg',0.84);
  } finally { close(); }
}
