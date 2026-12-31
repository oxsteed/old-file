'use strict';
// Filesystem durability primitive for the scoped contact repair protocol.
// Deliberately no DB, key, environment, approval or production entrypoint.
// A consumed nonce remains consumed even after power/process interruption.
const fs=require('node:fs');
const path=require('node:path');
const {O_RDONLY,O_DIRECTORY,O_NOFOLLOW,O_CREAT,O_EXCL,O_WRONLY}=fs.constants;
const HEX=/^[a-f0-9]{64}$/;
const COUNTS=['activeRows','deletedRows','deletedWithContactMaterial','erasedOrRetiring',
  'classificationMismatch','invalidCanonical','missingPairs','missingIndexes','nonCurrentCipher',
  'invalidCipher','plaintextMismatch','indexMismatch','missingCipherWithIndex','inconsistentNull',
  'repairableRows','verifiedRows'];
const NEXT=Object.freeze({
  new:['intent-recorded'],
  'intent-recorded':['commit-pending','rolled-back','reconciliation-required-no-retry'],
  'commit-pending':['commit-acknowledged','reconciliation-required-no-retry'],
  'commit-acknowledged':['readback-verified','reconciliation-required-no-retry'],
  'readback-verified':[],
  'rolled-back':[],
  'reconciliation-required-no-retry':[],
});
function refuse(){return Object.assign(new Error('Contact maintenance journal refused'),{code:'contact_journal_refused'});}
function must(ok){if(!ok)throw refuse();}
function descriptor(o,keys){
  return !!o&&Object.getPrototypeOf(o)===Object.prototype&&Reflect.ownKeys(o).length===keys.length
    &&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(o,k)||{},'value'));
}
function sameInode(a,b){
  return a.dev===b.dev&&a.ino===b.ino;
}
function privateDir(st){
  return st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700;
}
function checkDir(p,fd){
  const opened=fs.fstatSync(fd), current=fs.lstatSync(p);
  must(privateDir(opened)&&privateDir(current)&&sameInode(opened,current));
}
function openDir(p){
  const fd=fs.openSync(p,O_RDONLY|O_DIRECTORY|O_NOFOLLOW);
  try{checkDir(p,fd);return fd;}catch(e){fs.closeSync(fd);throw e;}
}
function checkedEvent(raw,expectedNonce,expectedDigest,state,syntheticOnly){
  const withCounts=raw?.state==='commit-pending'||raw?.state==='readback-verified';
  const keys=['version','syntheticOnly','operationNonce','intentDigest','state','productionAuthorized',...(withCounts?['counts']:[])];
  must(descriptor(raw,keys)&&raw.version===1&&raw.syntheticOnly===syntheticOnly&&raw.productionAuthorized===!syntheticOnly
    &&raw.operationNonce===expectedNonce&&raw.intentDigest===expectedDigest&&NEXT[state].includes(raw.state));
  let counts;
  if(withCounts){
    must(descriptor(raw.counts,COUNTS)&&COUNTS.every(k=>Number.isSafeInteger(raw.counts[k])&&raw.counts[k]>=0));
    must(raw.counts.activeRows<=1000&&raw.counts.verifiedRows===raw.counts.activeRows
      &&raw.counts.missingPairs===0&&raw.counts.missingIndexes===0&&raw.counts.repairableRows===0
      &&raw.counts.deletedWithContactMaterial<=raw.counts.deletedRows
      &&COUNTS.filter(k=>!['activeRows','deletedRows','deletedWithContactMaterial','verifiedRows'].includes(k))
        .every(k=>raw.counts[k]===0));
    counts=Object.fromEntries(COUNTS.map(k=>[k,raw.counts[k]]));
  }
  return {version:1,syntheticOnly,operationNonce:expectedNonce,intentDigest:expectedDigest,
    state:raw.state,productionAuthorized:!syntheticOnly,...(counts?{counts}:{})};
}
// root MUST be a pre-created, trusted owner-only directory on local durable
// storage, outside the repo, and its ancestor hierarchy must be owner-controlled.
// This does not authenticate an approval; use only with synthetic fixtures now.
function createJournal({root,operationNonce,intentDigest,syntheticOnly}){
  let rootFd;
  try{
    must(typeof root==='string'&&path.isAbsolute(root)&&root===fs.realpathSync(root)
      &&typeof operationNonce==='string'&&HEX.test(operationNonce)&&typeof intentDigest==='string'&&HEX.test(intentDigest));
    rootFd=openDir(root);
  }catch(_){throw refuse();}
  const dir=path.join(root,operationNonce);
  let fd=null,state='new',sequence=0,failed=false,closed=false,postCounts=null;
  // Exclusive claim before ANY database operation. Never remove it even if
  // mkdir/fsync/open fails or the transaction subsequently rolls back.
  try{
    checkDir(root,rootFd);
    fs.mkdirSync(dir,{mode:0o700});
    fs.fsyncSync(rootFd);
    fd=openDir(dir);
  }catch(_){
    if(fd!==null)fs.closeSync(fd);fs.closeSync(rootFd);throw refuse();
  }
  function close(){
    if(closed)return;
    closed=true;fs.closeSync(fd);fs.closeSync(rootFd);
  }
  async function stamp(raw){
    must(!closed&&!failed);
    try{
      const event=checkedEvent(raw,operationNonce,intentDigest,state,syntheticOnly);
      if(event.state==='readback-verified')must(JSON.stringify(event.counts)===postCounts);
      checkDir(root,rootFd);checkDir(dir,fd);
      const target=path.join(dir,String(sequence+1).padStart(2,'0')+'-'+event.state+'.json');
      const recordFd=fs.openSync(target,O_CREAT|O_EXCL|O_WRONLY|O_NOFOLLOW,0o600);
      try{
        fs.writeFileSync(recordFd,JSON.stringify(event)+'\n',{encoding:'utf8'});
        fs.fsyncSync(recordFd);
      }finally{fs.closeSync(recordFd);}
      // The file and directory entry must both be durable before commit.
      fs.fsyncSync(fd);checkDir(root,rootFd);checkDir(dir,fd);
      state=event.state;sequence++;
      if(state==='commit-pending')postCounts=JSON.stringify(event.counts);
      return true;
    }catch(_){failed=true;throw refuse();}
  }
  return Object.freeze({stamp,close});
}
function createContactRepairDurableJournal({root,operationNonce,intentDigest}){
 return createJournal({root,operationNonce,intentDigest,syntheticOnly:true});
}
function createOwnerContactRepairDurableJournal({root,binding}){
 must(require('./contactRepairOwnerIntent.cjs').isVerifiedOwnerContactRepairBinding(binding));
 return createJournal({root,operationNonce:binding.intent.operationNonce,intentDigest:binding.intentDigest,syntheticOnly:false});
}
module.exports=Object.freeze({createContactRepairDurableJournal,createOwnerContactRepairDurableJournal});
