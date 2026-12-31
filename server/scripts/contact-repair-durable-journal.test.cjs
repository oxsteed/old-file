'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {createContactRepairDurableJournal:create}=require('./contactRepairDurableJournal.cjs');
const nonce='a'.repeat(64),digest='b'.repeat(64);
const counts={activeRows:16,deletedRows:0,deletedWithContactMaterial:0,erasedOrRetiring:0,
 classificationMismatch:0,invalidCanonical:0,missingPairs:0,missingIndexes:0,nonCurrentCipher:0,invalidCipher:0,
 plaintextMismatch:0,indexMismatch:0,missingCipherWithIndex:0,inconsistentNull:0,repairableRows:0,verifiedRows:16};
function event(state,extra={}){
 return {version:1,syntheticOnly:true,operationNonce:nonce,intentDigest:digest,state,productionAuthorized:false,
  ...(['commit-pending','readback-verified'].includes(state)?{counts}:{}) ,...extra};
}
function root(t){
 const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'contact-journal-')));
 fs.chmodSync(d,0o700);
 t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;
}
test('exclusive durable intent gates commit/readback and permanently denies reuse',async t=>{
 const r=root(t),j=create({root:r,operationNonce:nonce,intentDigest:digest});
 t.after(()=>j.close());
 for(const state of ['intent-recorded','commit-pending','commit-acknowledged','readback-verified'])assert.equal(await j.stamp(event(state)),true);
 const dir=path.join(r,nonce),files=fs.readdirSync(dir).sort();
 assert.equal(files.length,4);
 assert.equal(fs.statSync(dir).mode&0o777,0o700);
 for(const name of files){
  const target=path.join(dir,name);assert.equal(fs.statSync(target).mode&0o777,0o600);
  assert.equal(JSON.parse(fs.readFileSync(target,'utf8')).productionAuthorized,false);
 }
 await assert.rejects(j.stamp(event('commit-pending')),{code:'contact_journal_refused'});
 j.close();assert.throws(()=>create({root:r,operationNonce:nonce,intentDigest:digest}),{code:'contact_journal_refused'});
});
test('abrupt exit after intent or pre-commit leaves nonce permanently claimed',async t=>{
 for(const state of ['intent-recorded','commit-pending']){
  const r=root(t),code=`const {createContactRepairDurableJournal:c}=require(${JSON.stringify(require.resolve('./contactRepairDurableJournal.cjs'))});
   (async()=>{const j=c({root:${JSON.stringify(r)},operationNonce:${JSON.stringify(nonce)},intentDigest:${JSON.stringify(digest)}});
   await j.stamp(${JSON.stringify(event('intent-recorded'))});
   ${state==='commit-pending'?'await j.stamp('+JSON.stringify(event('commit-pending'))+');':''}
   process.exit(9);})()`;
  assert.equal(spawnSync(process.execPath,['-e',code]).status,9);
  assert.throws(()=>create({root:r,operationNonce:nonce,intentDigest:digest}),{code:'contact_journal_refused'});
 }
});
test('mismatching binding, malformed counts, fake authority and extra payload fail closed',async t=>{
 for(const bad of [event('commit-pending',{intentDigest:'c'.repeat(64)}),event('commit-pending',{counts:{...counts,missingPairs:1}}),
  event('commit-pending',{productionAuthorized:true}),event('commit-pending',{secret:'never persist this'})]){
  const r=root(t),j=create({root:r,operationNonce:nonce,intentDigest:digest});
  await j.stamp(event('intent-recorded'));
  await assert.rejects(j.stamp(bad),{code:'contact_journal_refused'});await assert.rejects(j.stamp(event('commit-pending')));
  assert.equal(fs.readdirSync(path.join(r,nonce)).length,1);j.close();
 }
});
test('unknown commit remains reconciliation required and cannot return to apply',async t=>{
 const r=root(t),j=create({root:r,operationNonce:nonce,intentDigest:digest});
 await j.stamp(event('intent-recorded'));await j.stamp(event('commit-pending'));
 await j.stamp(event('reconciliation-required-no-retry'));
 await assert.rejects(j.stamp(event('commit-acknowledged')),{code:'contact_journal_refused'});j.close();
});
test('wrong permissions and symlink roots rejected; incomplete claim is never erased',t=>{
 const r=root(t);fs.chmodSync(r,0o755);
 assert.throws(()=>create({root:r,operationNonce:nonce,intentDigest:digest}));
 fs.chmodSync(r,0o700);const alias=path.join(root(t),'alias');fs.symlinkSync(r,alias);
 assert.throws(()=>create({root:alias,operationNonce:nonce,intentDigest:digest}));
 fs.mkdirSync(path.join(r,nonce),{mode:0o700});
 assert.throws(()=>create({root:r,operationNonce:nonce,intentDigest:digest}));
 assert(fs.existsSync(path.join(r,nonce)));
});
test('readback mismatch and duplicate event paths refuse without rewriting prior receipts',async t=>{
 const r=root(t),j=create({root:r,operationNonce:nonce,intentDigest:digest});
 await j.stamp(event('intent-recorded'));
 await j.stamp(event('commit-pending'));await j.stamp(event('commit-acknowledged'));
 await assert.rejects(j.stamp(event('readback-verified',{counts:{...counts,activeRows:15,verifiedRows:15}})));
 j.close();assert.equal(fs.readdirSync(path.join(r,nonce)).length,3);
});

test('a separate process cannot claim the held nonce',async t=>{
 const r=root(t),j=create({root:r,operationNonce:nonce,intentDigest:digest});
 t.after(()=>j.close());
 await j.stamp(event('intent-recorded'));
 const script=`const {createContactRepairDurableJournal:c}=require(${JSON.stringify(require.resolve('./contactRepairDurableJournal.cjs'))});
 try{c(${JSON.stringify({root:r,operationNonce:nonce,intentDigest:digest})});process.exit(7)}catch(e){process.exit(e.code==='contact_journal_refused'?0:8)}`;
 assert.equal(spawnSync(process.execPath,['-e',script]).status,0);
 assert.equal(await j.stamp(event('rolled-back')),true);
});
