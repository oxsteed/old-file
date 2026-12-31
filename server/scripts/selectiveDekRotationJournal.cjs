'use strict';
// Durable append-only phase journal for the private rotation coordinator.
// No authority to generate/install keys, modify configuration or write data.
const fs=require('node:fs'),path=require('node:path');
const HEX=/^[a-f0-9]{64}$/;
const NEXT=Object.freeze({
 'new':['intent-recorded','reconciliation-intent-recorded'],
 'reconciliation-intent-recorded':['active-entering','aborted-before-mutation'],
 'intent-recorded':['compatibility-entering','aborted-before-mutation'],
 'compatibility-entering':['compatibility-verified','reconciliation-required'],
 'compatibility-verified':['active-entering','reconciliation-required'],
 'active-entering':['active-verified','reconciliation-required'],
 'active-verified':['ciphertext-entering','reconciliation-required'],
 'ciphertext-entering':['ciphertext-commit-acknowledged','reconciliation-required'],
 'ciphertext-commit-acknowledged':['ciphertext-readback-verified','reconciliation-required'],
 'ciphertext-readback-verified':['recovery-backup-verified','reconciliation-required'],
 'recovery-backup-verified':['complete','reconciliation-required'],
 'complete':[],'reconciliation-required':[],'aborted-before-mutation':[],
});
const C=fs.constants,handles=new WeakMap();
function refuse(){return Object.assign(new Error('Selective rotation journal refused'),{code:'selective_dek_journal_refused'});}
function must(v){if(!v)throw refuse();}
function dir(p,fd){
 const a=fs.fstatSync(fd),b=fs.lstatSync(p);
 must(a.isDirectory()&&b.isDirectory()&&a.uid===process.getuid()&&b.uid===a.uid&&
  (a.mode&0o777)===0o700&&(b.mode&0o777)===0o700&&a.ino===b.ino&&a.dev===b.dev);
}
function openDir(p){const fd=fs.openSync(p,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{dir(p,fd);return fd;}catch(e){fs.closeSync(fd);throw e;}}
function exact(o,keys){return o&&Object.getPrototypeOf(o)===Object.prototype&&Reflect.ownKeys(o).length===keys.length&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(o,k)||{},'value'));}
const BINDING=['intentSha256','backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256','sourceSha256','fenceSha256'];
// Root must be private and outside the repo. Reopening an earlier operation
// for mutation is forbidden even if the first process failed before fsync.
// Reconciliation performs independent read-only actual state checks; never
// replays an ambiguous key or data commit using this journal.
function createSelectiveRotationJournal({root,operationNonce,binding,activeOnly=false}){
 let rootFd,fd,state='new',sequence=0,closed=false,failed=false;
 try{
  must(typeof root==='string'&&path.isAbsolute(root)&&fs.realpathSync(root)===root&&HEX.test(operationNonce)&&
    exact(binding,BINDING)&&BINDING.every(k=>typeof binding[k]==='string'&&HEX.test(binding[k]))&&
    new Set([binding.originalSha256,binding.compatibilitySha256,binding.activeSha256]).size===3);
  binding=Object.freeze(Object.fromEntries(BINDING.map(k=>[k,binding[k]])));
  rootFd=openDir(root);dir(root,rootFd);
  const target=path.join(root,operationNonce);
  fs.mkdirSync(target,{mode:0o700});fs.fsyncSync(rootFd);fd=openDir(target);
  const close=()=>{if(!closed){closed=true;fs.closeSync(fd);fs.closeSync(rootFd);}};
  function stamp(next,proofDigest){
   must(!closed&&!failed);
   try{
    must(typeof next==='string'&&NEXT[state].includes(next)&&(state!=='new'||next===(activeOnly?'reconciliation-intent-recorded':'intent-recorded'))&&typeof proofDigest==='string'&&HEX.test(proofDigest));
    const event={version:1,operationNonce,binding,sequence:sequence+1,previous:state,state:next,proofDigest,productionAuthorized:false};
    dir(root,rootFd);dir(target,fd);
    const record=fs.openSync(path.join(target,String(sequence+1).padStart(2,'0')+'-'+next+'.json'),C.O_CREAT|C.O_EXCL|C.O_WRONLY|C.O_NOFOLLOW,0o600);
    try{fs.writeFileSync(record,JSON.stringify(event)+'\n');fs.fsyncSync(record);}finally{fs.closeSync(record);}
    fs.fsyncSync(fd);dir(root,rootFd);dir(target,fd);sequence++;state=next;
    return Object.freeze({state,sequence,productionAuthorized:false});
   }catch(_){failed=true;throw refuse();}
  }
  const handle=Object.freeze({stamp,close});
  handles.set(handle,{root,operationNonce,binding,activeOnly,status:()=>({state,closed,failed})});
  return handle;
 }catch(_){if(fd!==undefined)fs.closeSync(fd);if(rootFd!==undefined)fs.closeSync(rootFd);throw refuse();}
}
// Same-process capability only. A copied object or reopened prior nonce
// cannot stand in for the root coordinator's durable live journal handle.
function isOpenSelectiveRotationJournal(handle,expected,state,activeOnly=false){
 try{const actual=handles.get(handle);if(!actual||!exact(expected,['root','operationNonce','binding'])||!exact(expected.binding,BINDING))return false;
  const s=actual.status();return actual.activeOnly===activeOnly&&s.state===state&&!s.closed&&!s.failed&&actual.root===expected.root&&actual.operationNonce===expected.operationNonce&&
   BINDING.every(k=>actual.binding[k]===expected.binding[k]);
 }catch(_){return false;}
}
function createActiveOnlyReconciliationJournal(input){must(exact(input,['root','operationNonce','binding']));return createSelectiveRotationJournal({...input,activeOnly:true});}
module.exports=Object.freeze({createSelectiveRotationJournal,createActiveOnlyReconciliationJournal,isOpenSelectiveRotationJournal});
