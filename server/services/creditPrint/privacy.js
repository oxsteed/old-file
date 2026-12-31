'use strict';
// Identity-bound portrait material. No plaintext persistence or fallback
// key for a new paper credential. Retired explicit keys remain readable
// until the registered rotation sweeper has converted all live envelopes.
const { requireThat, uuid } = require('./rules');
const keyring = require('../../utils/encryptionKeyring');
const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
const context = rowId=>({purpose:'identity',table:'credit_print_editions',column:'profile_cipher',rowId:uuid(rowId)});
function requireIdentityKeyring(){
  const status=keyring.keyringStatus();
  requireThat(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.identity,'portrait_unavailable',503);
  return status.activeKeyIds.identity;
}
function checkedProfile(value){
  requireThat(value&&typeof value==='object'&&typeof value.name==='string'&&value.name.length>0&&value.name.length<=40
    && !/[\p{C}]/u.test(value.name)&&typeof value.photo==='string'&&value.photo.length<=100000&&PHOTO.test(value.photo)
    && (value.handoverHash===undefined||/^[a-f0-9]{64}$/.test(value.handoverHash)),'portrait_unavailable',503);
  return {name:value.name,photo:value.photo,...(value.handoverHash?{handoverHash:value.handoverHash}:{})};
}
function seal(id,value){
  const active=requireIdentityKeyring();
  try{
    const envelope=keyring.encryptValue(JSON.stringify(checkedProfile(value)),context(id));
    requireThat(envelope.startsWith('v2.'+active+'.'),'portrait_unavailable',503);
    return envelope;
  }catch{requireThat(false,'portrait_unavailable',503);}
}
function profile(e){
  requireIdentityKeyring();
  try{
    requireThat(typeof e.profile_cipher==='string'&&e.profile_cipher.startsWith('v2.'),'portrait_unavailable',503);
    return checkedProfile(JSON.parse(keyring.decryptValue(e.profile_cipher,context(e.id))));
  }catch{requireThat(false,'portrait_unavailable',503);}
}
async function portrait(value){
  requireThat(typeof value==='string'&&value.length<=80000&&PHOTO.test(value),'portrait',400);
  const encoded=value.slice('data:image/jpeg;base64,'.length);
  const input=Buffer.from(encoded,'base64');
  requireThat(input.toString('base64')===encoded,'portrait',400);
  try{
    const image=require('sharp')(input,{limitInputPixels:2000000,failOn:'error'});
    const meta=await image.metadata();
    requireThat(meta.format==='jpeg'&&meta.width>=120&&meta.height>=120,'portrait',400);
    const bytes=await image.rotate().resize(240,300).jpeg({quality:82}).toBuffer();
    const output='data:image/jpeg;base64,'+bytes.toString('base64');
    requireThat(output.length<=100000,'portrait',400);
    return output;
  }catch{requireThat(false,'portrait',400);}
  finally{input.fill(0);}
}
module.exports={context,seal,profile,portrait,requireIdentityKeyring};
