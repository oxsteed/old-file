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
export async function portrait(file) {
  if(!file?.size || file.size>10000000 || !/^image\/(jpeg|png|webp)$/.test(file.type)) throw Error();
  const image=await createImageBitmap(file);
  try {
    const canvas=document.createElement('canvas');
    canvas.width=240;
    canvas.height=300;
    const ratio=Math.max(240/image.width,300/image.height);
    const w=image.width*ratio,h=image.height*ratio;
    canvas.getContext('2d').drawImage(image,(240-w)/2,(300-h)/2,w,h);
    return canvas.toDataURL('image/jpeg',0.84);
  } finally { image.close(); }
}
