'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {intentBytes,verifyOwnerContactRepairIntent:verify,consumeOwnerContactRepairIntent:consume,isVerifiedOwnerContactRepairBinding}=require('./contactRepairOwnerIntent.cjs');
const {createOwnerContactRepairDurableJournal:create}=require('./contactRepairDurableJournal.cjs');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
const pem=publicKey.export({format:'pem',type:'spki'}),pin=sha(publicKey.export({type:'spki',format:'der'}));
const counts={activeRows:16,deletedRows:0,deletedWithContactMaterial:0,erasedOrRetiring:0,classificationMismatch:0,invalidCanonical:0,
 missingPairs:25,missingIndexes:0,nonCurrentCipher:0,invalidCipher:0,plaintextMismatch:0,indexMismatch:0,missingCipherWithIndex:0,inconsistentNull:0,repairableRows:16,verifiedRows:0};
const context={operationNonce:'1'.repeat(64),sourceBase:'2'.repeat(40),ownerApprovalDigest:'3'.repeat(64),configDigest:'4'.repeat(64),backupDigest:'5'.repeat(64),fleetFenceDigest:'6'.repeat(64),recoveryDigest:'7'.repeat(64),operatorSourceDigest:'8'.repeat(64),expectedDbAddress:'127.0.0.1',
 expectedScope:{databaseName:'synthetic',roleName:'synthetic',schemaMigrationCount:1,migrationCatalogSha256:'9'.repeat(64)},approvedCounts:counts,
 expectedKeyProof:{mode:'explicit-wrapped',contactKeyId:'fixture-contact',blindIndexKeySource:'dedicated',blindIndexProbe:'a'.repeat(64)}};
const now=Date.now();
function fixture(overrides={}){const intent={...context,version:1,purpose:'users-contact-missing-pairs-only',expiresAt:now+60000,...overrides};
 return {intent,signature:crypto.sign(null,intentBytes(intent),privateKey),publicKey:pem,expectedPublicKeySha256:pin,expectedContext:context,now};}
test('verified signed independent context yields opaque one-use capability and exact digest',()=>{
 const a=fixture(),token=verify(a);assert.deepEqual(Object.keys(token),[]);
 const binding=consume(token,now);assert.equal(binding.intentDigest,sha(intentBytes(a.intent)));
 assert(isVerifiedOwnerContactRepairBinding(binding));assert(!isVerifiedOwnerContactRepairBinding({...binding}));
 assert.throws(()=>consume(token,now));assert.throws(()=>consume({intent:a.intent},now));
});
test('wrong signer, digest, owner scope, counts, expiration and tampering are refused',()=>{
 const a=fixture();
 for(const bad of [
  {...a,expectedPublicKeySha256:'0'.repeat(64)},
  {...a,expectedContext:{...context,ownerApprovalDigest:'0'.repeat(64)}},
  {...a,expectedContext:{...context,approvedCounts:{...counts,missingPairs:24}}},
  {...a,expectedContext:{...context,expectedDbAddress:'127.0.0.2'}},
  {...a,signature:Buffer.alloc(64)}, {...a,now:now+60001},
  {...a,intent:{...a.intent,backupDigest:'0'.repeat(64)}},
  {...a,intent:{...a.intent,syntheticOnly:true}},
 ])assert.throws(()=>verify(bad),{code:'contact_owner_intent_refused'});
 assert.throws(()=>fixture({approvedCounts:{...counts,classificationMismatch:1}}));
 assert.throws(()=>verify(fixture({expiresAt:now+31*60*1000})));
 const t=verify(a);assert.throws(()=>consume(t,now+60001));
});
test('owner journal requires consumed capability; durable nonce cannot be reclaimed',async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'private-owner-')));fs.chmodSync(root,0o700);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const token=verify(fixture()),binding=consume(token,now);
 assert.throws(()=>create({root,binding:{...binding}}));
 const j=create({root,binding});t.after(()=>j.close());
 const base={version:1,syntheticOnly:false,productionAuthorized:true,operationNonce:context.operationNonce,intentDigest:binding.intentDigest};
 await j.stamp({...base,state:'intent-recorded'});
 const post={...counts,missingPairs:0,repairableRows:0,verifiedRows:16};
 await j.stamp({...base,state:'commit-pending',counts:post});
 await j.stamp({...base,state:'commit-acknowledged'});
 await j.stamp({...base,state:'readback-verified',counts:post});
 assert.equal(fs.readdirSync(path.join(root,context.operationNonce)).length,4);
 j.close();assert.throws(()=>create({root,binding}));
});
