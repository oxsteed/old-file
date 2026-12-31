'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createSelectiveRotationJournal}=require('./selectiveDekRotationJournal.cjs');
const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
const binding=Object.fromEntries(['intentSha256','backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256','sourceSha256','fenceSha256'].map(k=>[k,hash(k)]));
const refused={code:'selective_dek_journal_refused'},nonce=hash('synthetic one use intent');
function setup(t){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-rotation-journal-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,operationNonce:nonce,binding};}
test('every mutation phase has a durable prior entry, verification and final encrypted backup',t=>{
 const p=setup(t),j=createSelectiveRotationJournal(p);
 const phases=['intent-recorded','compatibility-entering','compatibility-verified','active-entering','active-verified','ciphertext-entering','ciphertext-commit-acknowledged','ciphertext-readback-verified','recovery-backup-verified','complete'];
 try{for(const [i,state] of phases.entries()){
  assert.deepEqual(j.stamp(state,hash(state)),{state,sequence:i+1,productionAuthorized:false});
  const file=path.join(p.root,nonce,String(i+1).padStart(2,'0')+'-'+state+'.json'),r=JSON.parse(fs.readFileSync(file));
  assert.equal(r.operationNonce,nonce);assert.deepEqual(r.binding,binding);assert.equal(r.proofDigest,hash(state));assert.equal(r.previous,phases[i-1]||'new');
  assert.equal(fs.statSync(file).mode&0o777,0o600);
 }}finally{j.close();}
 assert.throws(()=>createSelectiveRotationJournal(p),refused);
});
test('interrupted before any acknowledgement irrevocably consumes nonce; no original-key rollback or replay',t=>{
 const p=setup(t),j=createSelectiveRotationJournal(p);
 j.stamp('intent-recorded',hash('intent'));j.stamp('compatibility-entering',hash('enter'));j.close();
 assert.throws(()=>createSelectiveRotationJournal(p),refused);
 assert.throws(()=>j.stamp('compatibility-verified',hash('unproven')),refused);
 const second=createSelectiveRotationJournal({...p,operationNonce:hash('second')});
 second.stamp('intent-recorded',hash('intent'));second.stamp('compatibility-entering',hash('enter'));
 second.stamp('reconciliation-required',hash('unknown receipt'));
 assert.throws(()=>second.stamp('compatibility-entering',hash('retry')),refused);second.close();
});
test('missing identity, wrong state, insecure root and symlink paths fail closed',t=>{
 const p=setup(t);
 assert.throws(()=>createSelectiveRotationJournal({...p,binding:{...binding,activeSha256:binding.originalSha256}}),refused);
 const j=createSelectiveRotationJournal(p);assert.throws(()=>j.stamp('active-entering',hash('skip')),refused);
 assert.throws(()=>j.stamp('intent-recorded',hash('late')),refused);j.close();
 const link=path.join(p.root,'link');fs.symlinkSync(p.root,link);assert.throws(()=>createSelectiveRotationJournal({...p,root:link}),refused);
 const insecure=path.join(p.root,'insecure');fs.mkdirSync(insecure,{mode:0o755});assert.throws(()=>createSelectiveRotationJournal({...p,root:insecure}),refused);
});
