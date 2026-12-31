'use strict';
// Source-only fixture: no runtime imports, database or provider client.
const activation=Object.freeze({archiveWrites:false,archiveReads:false,encryptedAuditAppend:false,plaintextRetirement:false,anchorPublication:false});
const failure=()=>Object.assign(new Error('Credit audit archive proof unavailable'),{code:'credit_audit_archive_unavailable'});
function refuse(){throw failure();}
const runtime=Object.freeze({activation,archive:refuse,readArchive:refuse,retirePlaintext:refuse});
const {loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext,_internals}=require('../../utils/encryptionKeyring');
const PURPOSE='jsonb',FIELDS=Object.freeze(['before_state','after_state','metadata']),MAX=1024*1024;
const keysBrand=new WeakSet();
function need(ok){if(!ok)throw failure();}
function keys(env){
 try{
  const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
  need(typeof pinned.OXSTEED_KEK==='string'&&/^[a-f0-9]{64}$/i.test(pinned.OXSTEED_KEK)&&(!pinned.ENCRYPTION_KEY||/^[a-f0-9]{64}$/i.test(pinned.ENCRYPTION_KEY)));
  const ring=loadKeyring(pinned),active=ring.activeByPurpose.get(PURPOSE);
  need(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&active.keyId!==bootstrapKeyId(PURPOSE)&&!active.keyId.includes('bootstrap'));
  const kek=Buffer.from(pinned.OXSTEED_KEK,'hex'),legacy=pinned.ENCRYPTION_KEY?Buffer.from(pinned.ENCRYPTION_KEY,'hex'):null;
  need((!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
  const seen=new Set();for(const r of ring.keys.values()){const s=r.dek.toString('hex');need(!seen.has(s));seen.add(s);}
  const k=Object.freeze({ring,pinned,activeKeyId:active.keyId});keysBrand.add(k);return k;
 }catch{throw failure();}
}
function context(event,field){
 need(event&&typeof event.id==='string'&&/^[1-9][0-9]{0,18}$/.test(event.id)&&BigInt(event.id)<=9223372036854775807n&&typeof event.event_hash==='string'&&/^[a-f0-9]{64}$/.test(event.event_hash)&&FIELDS.includes(field));
 return {purpose:PURPOSE,table:'oxsteed_credit_audit_events',column:'archive-'+field,rowId:JSON.stringify(['credit-audit-exact-postgres-text-v1',event.id,event.event_hash])};
}
// Input must be text directly from each authoritative PG jsonb::text column.
// Never parse through JavaScript numbers; SQL NULL maps to null, JSON null
// is the distinct string 'null'. PG, not this codec, validates canonical text.
function payload(value){
 need(value===null||(typeof value==='string'&&value.length>0&&Buffer.byteLength(value)<=MAX&&Buffer.from(value,'utf8').toString('utf8')===value&&!value.includes('\0')));
 return JSON.stringify(['credit-audit-exact-postgres-text-v1',value]);
}
function seal(event,field,value,k){
 try{need(keysBrand.has(k));return _internals.encryptWithKeyring(k.ring,payload(value),context(event,field));}catch{throw failure();}
}
function open(event,field,cipher,k){
 try{
  need(keysBrand.has(k)&&typeof cipher==='string'&&Buffer.byteLength(cipher)<=MAX*8+1024);
  const f=classifyCiphertext(cipher);
  need(f.format==='v2'&&f.wellFormed===true&&k.ring.keys.get(f.keyId)?.purpose===PURPOSE&&!f.keyId.includes('bootstrap'));
  const raw=_internals.decryptWithKeyring(k.ring,cipher,context(event,field),k.pinned),a=JSON.parse(raw);
  need(Array.isArray(a)&&a.length===2&&payload(a[1])===raw);
  return a[1];
 }catch{throw failure();}
}
module.exports=Object.freeze({...runtime,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({keys,seal,open,FIELDS})}:{})});
