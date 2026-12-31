// All image processing stays in this tab. Only the signed edition token is
// passed to the existing payment API; a decoded string never proves validity.
let decoderPromise;
const getDecoder=()=>decoderPromise ||= import('jsqr').then(m=>m.default).catch(error=>{decoderPromise=null;throw error;});
export const CAMERA_EDGE=960;
export const PHOTO_EDGE=1600;
export const SCAN_INTERVAL=350;

export function plausibleEditionToken(value) {
  // Verify uses a base64url body and a 64-byte Ed25519 signature encoded
  // without padding. This is only a bounded local shape check, not trust.
  return typeof value==='string' && value.length<=1024
    && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(value);
}
export async function nativeQrDetector() {
  try {
    const Detector=globalThis.BarcodeDetector;
    if(!Detector) return null;
    if(Detector.getSupportedFormats && !(await Detector.getSupportedFormats()).includes('qr_code')) return null;
    return new Detector({formats:['qr_code']});
  } catch { return null; }
}
export function frameSize(source,maxEdge) {
  const width=source.videoWidth || source.naturalWidth || source.width;
  const height=source.videoHeight || source.naturalHeight || source.height;
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||width*height>50_000_000) return null;
  const scale=Math.min(1,maxEdge/Math.max(width,height));
  return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];
}
export async function decodeLocalFrame(source,{canvas=document.createElement('canvas'),maxEdge=CAMERA_EDGE}={}) {
  const dims=frameSize(source,maxEdge);
  if(!dims) return null;
  const [width,height]=dims;
  if(canvas.width!==width || canvas.height!==height) {canvas.width=width;canvas.height=height;}
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context) throw Error('qr_frame_unavailable');
  try {
    // Await the decoder before copying any image pixels. Nothing is held in
    // module state or storage, and the frame is erased even on failure.
    const decode=await getDecoder();
    context.drawImage(source,0,0,width,height);
    const pixels=context.getImageData(0,0,width,height);
    return decode(pixels.data,width,height,{inversionAttempts:'attemptBoth'})?.data || null;
  } finally { context.clearRect(0,0,width,height); }
}
export async function openLocalImage(file) {
  if(!file?.size||file.size>12_000_000||!/^image\/(jpeg|png|webp)$/.test(file.type)) throw Error('invalid_local_image');
  if(typeof createImageBitmap==='function') {
    try {
      const image=await createImageBitmap(file);
      return {image,close:()=>image.close()};
    } catch { /* Safari versions can decode via HTMLImageElement instead. */ }
  }
  const url=URL.createObjectURL(file);
  const image=new Image();
  try {
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
    return {image,close:()=>{image.src='';URL.revokeObjectURL(url);}};
  } catch(error) {URL.revokeObjectURL(url);throw error;}
}
export async function decodeLocalImage(file) {
  const {image,close}=await openLocalImage(file);
  const canvas=document.createElement('canvas');
  try {
    const small=await decodeLocalFrame(image,{canvas,maxEdge:CAMERA_EDGE});
    if(small) return small;
    return await decodeLocalFrame(image,{canvas,maxEdge:PHOTO_EDGE});
  } finally {canvas.width=0;canvas.height=0;close();}
}
