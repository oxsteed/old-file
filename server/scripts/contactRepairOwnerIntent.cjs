'use strict';
// Local owner coordinator signs only AFTER verifying the user's actual scoped
// approval and current external writer fence. This signature authenticates
// that coordinator's operation, not a remote user's cryptographic signature.
// Not a web/API authorization mechanism. Never ship a private signing key.
const crypto=require('node:crypto');
const HEX=/^[a-f0-9]{64}$/;
const SHA=/^[a-f0-9]{40}$/;
const COUNTS=['activeRows','deletedRows','deletedWithContactMaterial','erasedOrRetiring','classificationMismatch','invalidCanonical','missingPairs','missingIndexes','nonCurrentCipher','invalidCipher','plaintextMismatch','indexMismatch','missingCipherWithIndex','inconsistentNull','repairableRows','verifiedRows'];
const fields=['version','purpose','operationNonce','sourceBase','ownerApprovalDigest','configDigest','backupDigest','fleetFenceDigest','recoveryDigest','operatorSourceDigest','expiresAt','expectedDbAddress','expectedScope','approvedCounts','expectedKeyProof'];
const capabilities=new WeakMap(),bindings=new WeakSet();
function refuse(){return Object.assign(Error('Private contact repair intent refused'),{code:'contact_owner_intent_refused'});}
function check(x){if(!x)throw refuse();}
function exact(o,keys){return o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).sort().join(',')===keys.slice().sort().join(',');}
function canonical(i){
 check(exact(i,fields)&&i.version===1&&i.purpose==='users-contact-missing-pairs-only'&&SHA.test(i.sourceBase||'')
  &&['operationNonce','ownerApprovalDigest','configDigest','backupDigest','fleetFenceDigest','recoveryDigest','operatorSourceDigest'].every(k=>HEX.test(i[k]||''))
  &&Number.isSafeInteger(i.expiresAt)&&i.expiresAt>0&&require('node:net').isIP(i.expectedDbAddress)>0);
 const s=i.expectedScope,c=i.approvedCounts,k=i.expectedKeyProof;
 check(exact(s,['databaseName','roleName','schemaMigrationCount','migrationCatalogSha256'])&&[s.databaseName,s.roleName].every(v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,63}$/.test(v))
  &&Number.isSafeInteger(s.schemaMigrationCount)&&s.schemaMigrationCount>0&&s.schemaMigrationCount<=10000&&HEX.test(s.migrationCatalogSha256||''));
 check(exact(c,COUNTS)&&COUNTS.every(n=>Number.isSafeInteger(c[n])&&c[n]>=0)
  &&c.activeRows>0&&c.activeRows<=1000&&c.repairableRows>0&&c.repairableRows<=c.activeRows
  &&c.missingPairs+c.missingIndexes>0&&c.deletedWithContactMaterial===0
  &&COUNTS.filter(n=>!['activeRows','deletedRows','missingPairs','missingIndexes','repairableRows','verifiedRows'].includes(n)).every(n=>c[n]===0));
 check(exact(k,['mode','contactKeyId','blindIndexKeySource','blindIndexProbe'])
  &&k.mode==='explicit-wrapped'&&k.blindIndexKeySource==='dedicated'&&typeof k.contactKeyId==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(k.contactKeyId)&&HEX.test(k.blindIndexProbe||''));
 return Object.freeze(Object.fromEntries(fields.map(n=>[n,n==='expectedScope'?Object.freeze(Object.fromEntries(Object.keys(s).sort().map(x=>[x,s[x]]))):
  n==='approvedCounts'?Object.freeze(Object.fromEntries(COUNTS.map(x=>[x,c[x]]))):
  n==='expectedKeyProof'?Object.freeze(Object.fromEntries(Object.keys(k).sort().map(x=>[x,k[x]]))):i[n]])));
}
function intentBytes(intent){return Buffer.from(JSON.stringify(canonical(intent)));}
function digest(b){return crypto.createHash('sha256').update(b).digest('hex');}
// expectedContext is derived from independently authenticated owner/fence/
// archive/current-release proofs by the private coordinator, not from the
// signed intent itself. Matching the signature alone is never enough.
function verifyOwnerContactRepairIntent({intent,signature,publicKey,expectedPublicKeySha256,expectedContext,now=Date.now()}){
 try{
  const value=canonical(intent),data=intentBytes(value);
  check(Buffer.isBuffer(signature)&&signature.length===64&&HEX.test(expectedPublicKeySha256||'')
   &&exact(expectedContext,['operationNonce','sourceBase','ownerApprovalDigest','configDigest','backupDigest','fleetFenceDigest','recoveryDigest','operatorSourceDigest','expectedDbAddress','expectedScope','approvedCounts','expectedKeyProof'])
   &&Number.isSafeInteger(now)&&now<value.expiresAt&&value.expiresAt-now<=30*60*1000);
  const key=crypto.createPublicKey(publicKey);check(key.asymmetricKeyType==='ed25519');
  check(digest(key.export({type:'spki',format:'der'}))===expectedPublicKeySha256&&crypto.verify(null,data,key,signature));
  const expected=canonical({...expectedContext,version:1,purpose:'users-contact-missing-pairs-only',expiresAt:value.expiresAt});
  check(intentBytes(expected).equals(data));
  const token=Object.freeze({});
  capabilities.set(token,{intent:value,intentDigest:digest(data),used:false});
  return token;
 }catch(_){throw refuse();}
}
// One-shot opaque process capability, not a caller-set Boolean.
function consumeOwnerContactRepairIntent(token,now=Date.now()){
 const v=capabilities.get(token);check(v&&!v.used&&Number.isSafeInteger(now)&&now<v.intent.expiresAt);
 v.used=true;const binding=Object.freeze({intent:v.intent,intentDigest:v.intentDigest});bindings.add(binding);return binding;
}
module.exports=Object.freeze({intentBytes,verifyOwnerContactRepairIntent,consumeOwnerContactRepairIntent,isVerifiedOwnerContactRepairBinding:binding=>bindings.has(binding)});
