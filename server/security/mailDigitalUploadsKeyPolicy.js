'use strict';
// New Mail writes require independent uploads DEK *material*, not merely a
// non-bootstrap label. Existing authenticated reads retain prior wrapped keys.
const crypto=require('node:crypto'),ring=require('../utils/encryptionKeyring');
const unavailable=()=>Error('mail_digital_upload_key_unavailable');
function requireDedicatedUploadsGeneration(env=process.env){
 let loaded;const candidates=[];
 try{
  loaded=ring.loadKeyring(env);
  const active=loaded.activeByPurpose.get('uploads'),key=active?.keyId;
  if(loaded.mode!=='explicit-wrapped'||loaded.kekSource!=='OXSTEED_KEK'||active?.purpose!=='uploads'||typeof key!=='string'||key===ring.bootstrapKeyId('uploads')||key.includes('bootstrap')||!Buffer.isBuffer(active.dek)||active.dek.length!==32)throw unavailable();
  // Explicitly compare against all other wrapped active/retired purpose keys,
  // raw KEK and retained v1 key, and every possible current/legacy bootstrap
  // derivation. A renamed bootstrap or duplicate wrapped DEK cannot pass.
  for(const entry of loaded.keys.values()){
   if(entry.keyId!==key&&crypto.timingSafeEqual(active.dek,entry.dek))throw unavailable();
  }
  for(const name of ['OXSTEED_KEK','ENCRYPTION_KEY']){
   const value=String(env[name]||'').trim();
   if(!value&&name==='ENCRYPTION_KEY')continue;
   if(!/^[a-f0-9]{64}$/i.test(value))throw unavailable();
   const raw=Buffer.from(value,'hex');candidates.push(raw);
   for(const purpose of ring.PURPOSES)candidates.push(ring.deriveBootstrapDek(raw,purpose));
  }
  // Compare known independently configured HMAC/blind-index secrets when
  // represented as 32-byte hex; their own policy validates other formats.
  for(const name of ['OXSTEED_BLIND_INDEX_KEY','OXSTEED_TIN_HMAC_KEY']){
   const value=String(env[name]||'').trim();
   if(/^[a-f0-9]{64}$/i.test(value))candidates.push(Buffer.from(value,'hex'));
  }
  if(candidates.some(candidate=>crypto.timingSafeEqual(active.dek,candidate)))throw unavailable();
  return key;
 }catch{throw unavailable();}
 finally{
  // loadKeyring creates fresh unwrapped buffers (not the shared cached
  // keyring); clear only our copies, never alter the active runtime keyring.
  for(const candidate of candidates)candidate.fill(0);
  if(loaded)for(const entry of loaded.keys.values())entry.dek.fill(0);
 }
}
function requireCurrentUploadEnvelope(envelope,expected,context,expectedPlaintext,env=process.env){
 try{
  if(requireDedicatedUploadsGeneration(env)!==expected)throw unavailable();
  const parsed=ring.classifyCiphertext(envelope);
  if(parsed.format!=='v2'||parsed.wellFormed!==true||parsed.keyId!==expected||context?.purpose!=='uploads'||typeof expectedPlaintext!=='string')throw unavailable();
  // A same-ID key material replacement must not be accepted on syntax
  // alone. Authenticate the exact sealed body under the current keyring.
  if(ring.decryptValue(envelope,context,env)!==expectedPlaintext)throw unavailable();
 }catch{throw unavailable();}
}
module.exports={requireDedicatedUploadsGeneration,requireCurrentUploadEnvelope};
