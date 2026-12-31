'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const ring=require('../utils/encryptionKeyring');
const {executeOwnerAdapter,createSelectiveDekOwnerHandoff}=require('./selectiveDekRotationOwnerAdapter.cjs');
const AGE=process.platform==='darwin'?'/opt/homebrew/bin/age':'/usr/bin/age';
const KEYGEN=process.platform==='darwin'?'/opt/homebrew/bin/age-keygen':'/usr/bin/age-keygen';
const SHA=b=>crypto.createHash('sha256').update(b).digest('hex'),FIELD='OXSTEED_DEK_KEYRING';
function run(bin,args,input){
 const p=spawnSync(bin,args,{input,env:{PATH:'/usr/bin:/bin:/opt/homebrew/bin',LANG:'C',LC_ALL:'C',HOME:os.homedir()},timeout:30000,maxBuffer:7*1024*1024});
 try{assert.equal(p.status,0,'synthetic age command failed');return Buffer.from(p.stdout);}
 finally{p.stdout?.fill(0);p.stderr?.fill(0);}
}
function write(file,bytes){fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});}
function setup(t,{lastLineRing=false}={}){
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-selective-dek-age-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const identity=path.join(dir,'fixture.agekey'),otherIdentity=path.join(dir,'other.agekey');
 run(KEYGEN,['-o',identity]);run(KEYGEN,['-o',otherIdentity]);
 const recipient=run(KEYGEN,['-y',identity]).toString('ascii').trim(),otherRecipient=run(KEYGEN,['-y',otherIdentity]).toString('ascii').trim();
 const legacy='a'.repeat(64),kek='b'.repeat(64),keys=ring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy,version:'fixture1'});
 for(const e of keys){
  if(['messaging','jsonb'].includes(e.purpose))e.status=e.keyId.endsWith('bootstrap-1')?'active':'retired';
 }
 const lines=['SOME_UNRELATED= spaces = héllo  ','ENCRYPTION_KEY='+legacy,'OXSTEED_KEK='+kek,'OXSTEED_TIN_HMAC_KEY='+'c'.repeat(64),'OXSTEED_BLIND_INDEX_KEY='+'d'.repeat(64),'EMPTY_VALUE='];
 const assignment=FIELD+'='+JSON.stringify(keys);
 if(lastLineRing)lines.push(assignment);else lines.splice(2,0,assignment);
 const raw=Buffer.from(lines.join('\n')+(lastLineRing?'':'\n')),current=path.join(dir,'current.age');
 const ciphertext=run(AGE,['-r',recipient],raw);write(current,ciphertext);
 const base=['--current',current,'--current-cipher-sha',SHA(ciphertext),'--current-plain-sha',SHA(raw),'--identity',identity,'--recipient',recipient,
 '--purposes','messaging,jsonb','--version','rotation2'];
 ciphertext.fill(0);
 t.after(()=>raw.fill(0));
 return {dir,identity,recipient,otherIdentity,otherRecipient,raw,base,current,
  encrypt:(bytes,recipients=[recipient])=>run(AGE,recipients.flatMap(r=>['-r',r]),bytes),decrypt:bytes=>run(AGE,['-d','-i',identity],bytes)};
}
function argsReplace(args,key,value){const a=[...args],i=a.indexOf('--'+key);assert(i>=0);a[i+1]=value;return a;}
function prep(f,file=path.join(f.dir,'bundle.age')){const receipt=executeOwnerAdapter(['prepare',...f.base,'--output',file]);return {file,receipt};}
function verifyArgs(f,p){return ['verify',...f.base,'--package',p.file,'--package-sha',p.receipt.packageSha256,
 '--compatibility-sha',p.receipt.compatibilitySha256,'--active-sha',p.receipt.activeSha256];}
function refused(fn){assert.throws(fn,e=>e.code==='selective_dek_owner_adapter_refused'&&e.message==='Selective DEK owner adapter refused'&&!('cause' in e));}
function parseBody(raw){
 const magic=Buffer.from('OXSTEED-SELECTIVE-DEK-RECOVERY-v1\0');assert(raw.subarray(0,magic.length).equals(magic));
 const lengths=Array.from({length:4},(_,i)=>raw.readUInt32BE(magic.length+i*4));
 let i=magic.length+16;const records=lengths.map(n=>{const b=raw.subarray(i,i+n);i+=n;return b;});assert.equal(i,raw.length);return records;
}
function getRing(raw){const line=raw.toString('utf8').split('\n').find(x=>x.startsWith(FIELD+'='));return line.slice(FIELD.length+1);}
for(const lastLineRing of [false,true])test('real age owner package authenticates all three exact raw configs; last line ring='+lastLineRing,t=>{
 const f=setup(t,{lastLineRing}),p=prep(f),receipt=executeOwnerAdapter(verifyArgs(f,p));
 assert.equal(receipt.authenticatedPackageVerified,true);assert.equal(receipt.productionAuthorized,false);assert.equal(receipt.productionChanged,false);
 assert.equal(receipt.compatibilitySha256,p.receipt.compatibilitySha256);assert.equal(receipt.activeSha256,p.receipt.activeSha256);
 assert.equal(p.receipt.oldEntriesPreserved,24);assert.equal(p.receipt.encryptedPackageReadbackVerified,true);
 const st=fs.statSync(p.file);assert.equal(st.mode&0o777,0o600);assert.equal(st.nlink,1);
 const encrypted=fs.readFileSync(p.file),body=f.decrypt(encrypted);
 try{
  const [meta,old,compat,active]=parseBody(body);
  assert.deepEqual(JSON.parse(meta),{purposes:['messaging','jsonb'],version:'rotation2',recipient:f.recipient});
  assert(old.equals(f.raw));assert.equal(SHA(compat),p.receipt.compatibilitySha256);assert.equal(SHA(active),p.receipt.activeSha256);
  const originalLine=FIELD+'='+getRing(old);
  for(const next of [compat,active])assert.equal(next.toString('utf8'),old.toString('utf8').replace(originalLine,FIELD+'='+getRing(next)));
  const initial=JSON.parse(getRing(old)),pre=JSON.parse(getRing(compat)),post=JSON.parse(getRing(active));
  assert.deepEqual(receipt.ringDigests,{original:SHA(Buffer.from(getRing(old))),compatibility:SHA(Buffer.from(getRing(compat))),active:SHA(Buffer.from(getRing(active)))});
  assert.deepEqual(p.receipt.ringDigests,receipt.ringDigests);
  assert.deepEqual(pre.slice(0,initial.length),initial);
  for(let i=0;i<initial.length;i++)assert.deepEqual(post[i],{...initial[i],status:['messaging','jsonb'].includes(initial[i].purpose)&&initial[i].status==='active'?'retired':initial[i].status});
  assert.equal(post.filter(x=>x.status==='active').length,12);assert.equal(post.length,26);
  assert(!JSON.stringify(p.receipt).includes('w1.'));assert(!JSON.stringify(receipt).includes(FIELD));
 }finally{body.fill(0);encrypted.fill(0);}
 // No overwrite on repeat; existing authentic package preserved.
 const digest=SHA(fs.readFileSync(p.file));refused(()=>prep(f,p.file));assert.equal(SHA(fs.readFileSync(p.file)),digest);
});
test('wrong identity/recipient, stale source/digest and wrong package/candidate versions fail closed',t=>{
 const f=setup(t),p=prep(f),v=verifyArgs(f,p);
 for(const [k,value] of [['recipient',f.otherRecipient],['identity',f.otherIdentity],['current-cipher-sha','0'.repeat(64)],
 ['current-plain-sha','0'.repeat(64)],['package-sha','0'.repeat(64)],['compatibility-sha','0'.repeat(64)],['active-sha','0'.repeat(64)],
 ['purposes','messaging'],['version','rotation3'],['purposes','messaging,messaging']]){
  refused(()=>executeOwnerAdapter(argsReplace(v,k,value)));
 }
 // Different independently encrypted old raw config, correct digests,
 // still refuses because authenticated package pins original exact bytes.
 const stale=Buffer.from(f.raw.toString('utf8').replace('SOME_UNRELATED=','SOME_UNRELATED=changed')),sb=f.encrypt(stale),sf=path.join(f.dir,'stale.age');
 write(sf,sb);let bad=argsReplace(v,'current',sf);bad=argsReplace(bad,'current-cipher-sha',SHA(sb));bad=argsReplace(bad,'current-plain-sha',SHA(stale));
 refused(()=>executeOwnerAdapter(bad));stale.fill(0);sb.fill(0);
 // A genuine alternate bundle with same source, version and recipients
 // cannot substitute its freshly generated keyring under prior digests.
 const p2=prep(f,path.join(f.dir,'otherbundle.age'));
 let wrong=argsReplace(v,'package',p2.file);wrong=argsReplace(wrong,'package-sha',p2.receipt.packageSha256);refused(()=>executeOwnerAdapter(wrong));
 // Caller may verify a known package repeatedly; no generation or install.
 assert.equal(executeOwnerAdapter(v).authenticatedPackageVerified,true);
});
test('extra recipient, tamper, insecure destination, identity links and fake CLI action refuse',t=>{
 const f=setup(t),p=prep(f),v=verifyArgs(f,p);
 const body=f.decrypt(fs.readFileSync(p.file));
 try{
  const multi=f.encrypt(body,[f.recipient,f.otherRecipient]),mf=path.join(f.dir,'multi.age');write(mf,multi);
  let args=argsReplace(v,'package',mf);args=argsReplace(args,'package-sha',SHA(multi));refused(()=>executeOwnerAdapter(args));multi.fill(0);
  const tampered=fs.readFileSync(p.file);tampered[tampered.length-8]^=1;const tf=path.join(f.dir,'tampered.age');write(tf,tampered);
  args=argsReplace(v,'package',tf);args=argsReplace(args,'package-sha',SHA(tampered));refused(()=>executeOwnerAdapter(args));tampered.fill(0);
 }finally{body.fill(0);}
 const badDir=path.join(f.dir,'shared');fs.mkdirSync(badDir,{mode:0o755});
 const destination=path.join(badDir,'refused.age');refused(()=>prep(f,destination));assert(!fs.existsSync(destination));
 const link=path.join(f.dir,'identity-link');fs.symlinkSync(f.identity,link);refused(()=>executeOwnerAdapter(argsReplace(v,'identity',link)));
 const hard=path.join(f.dir,'identity-hard');fs.linkSync(f.identity,hard);refused(()=>executeOwnerAdapter(v));fs.unlinkSync(hard);
 const stdout=spawnSync(process.execPath,[path.join(__dirname,'selectiveDekRotationOwnerAdapter.cjs'),'install',...f.base],{encoding:'utf8'});
 assert.equal(stdout.status,1);assert.deepEqual(JSON.parse(stdout.stdout),{ok:false,productionChanged:false,reason:'selective_dek_owner_adapter_refused'});assert.equal(stdout.stderr,'');
});
test('duplicate/malformed raw env and reused selected generation refuse before successful output',t=>{
 const f=setup(t);
 // Reuse an already selected active ID in the exact current ring.
 const a=JSON.parse(getRing(f.raw)),selected=a.find(k=>k.purpose==='messaging'&&k.status==='active');
 // Create a valid new wrapping under the existing synthetic KEK but same
 // requested version as the new selected ID.
 const kek=Buffer.from('b'.repeat(64),'hex'),dek=ring.unwrapDek(kek,selected.keyId,selected.purpose,selected.wrapped);
 selected.keyId='messaging-rotation2';selected.wrapped=ring.wrapDek(kek,selected.keyId,selected.purpose,dek);
 const repeated=Buffer.from(f.raw.toString('utf8').replace(getRing(f.raw),JSON.stringify(a)));kek.fill(0);dek.fill(0);
 const inputs=[Buffer.concat([f.raw,Buffer.from('OXSTEED_KEK='+'b'.repeat(64)+'\n')]),Buffer.concat([f.raw,Buffer.from('BROKEN_LINE\n')]),repeated];
 for(let i=0;i<inputs.length;i++){
  const raw=inputs[i],cipher=f.encrypt(raw),file=path.join(f.dir,'invalid'+i+'.age'),out=path.join(f.dir,'invalidout'+i+'.age');write(file,cipher);
  let base=argsReplace(f.base,'current',file);base=argsReplace(base,'current-cipher-sha',SHA(cipher));base=argsReplace(base,'current-plain-sha',SHA(raw));
  refused(()=>executeOwnerAdapter(['prepare',...base,'--output',out]));assert(!fs.existsSync(out));raw.fill(0);cipher.fill(0);
 }
});

test('private one-use phase handoff authenticates the three states, fence and exact current before any callback',t=>{
 const f=setup(t),p=prep(f),v=verifyArgs(f,p),body=f.decrypt(fs.readFileSync(p.file)),[,old,compat,active]=parseBody(body);
 let current=Buffer.from(old),allowed=true,steps=[],calls=0;const fenceId='synthetic-exclusive-fence-01';
 const gate=createSelectiveDekOwnerHandoff({
  verifyFence:(binding,step)=>{steps.push(step);return allowed&&binding.fenceId===fenceId&&binding.packageSha256===p.receipt.packageSha256&&
   binding.originalSha256===p.receipt.currentSha256&&binding.compatibilitySha256===p.receipt.compatibilitySha256&&binding.activeSha256===p.receipt.activeSha256;},
  readFencedCurrent:()=>Buffer.from(current)
 });
 const option=(phase,expectedObservedCurrentSha256,which=fenceId)=>({phase,expectedObservedCurrentSha256,fenceId:which});
 let savedA,savedB;
 const mutation=expected=>row=>{
  assert(row.currentBytes.equals(current));assert(row.candidateBytes.equals(expected));
  assert.equal(SHA(row.currentBytes),row.currentSha256);assert.equal(SHA(row.candidateBytes),row.candidateSha256);
  assert.deepEqual(row.ringDigests,p.receipt.ringDigests);
  savedA=row.currentBytes;savedB=row.candidateBytes;current.fill(0);current=Buffer.from(row.candidateBytes);calls++;
 };
 try{
  refused(()=>gate.issue(v,option('active',p.receipt.compatibilitySha256))); // original not compat
  refused(()=>gate.issue(v,option('compatibility',p.receipt.activeSha256))); // wrong phase digest
  refused(()=>gate.issue(v,option('compatibility',p.receipt.currentSha256,'synthetic-forged-fence-99')));
  assert.equal(calls,0);
  const first=gate.issue(v,option('compatibility',p.receipt.currentSha256));
  refused(()=>gate.consume(v,{...first},mutation(compat))); // copied receipt not branded
  refused(()=>gate.consume(v,first,async()=>{calls++;})); // declared async consumer never starts
  assert.equal(calls,0);
  refused(()=>gate.issue(v,option('compatibility',p.receipt.currentSha256))); // already reserved
  const receipt=gate.consume(v,first,mutation(compat));
  assert.equal(receipt.oneUseReceiptConsumed,true);assert.equal(receipt.actualInstallVerified,false);
  assert(savedA.every(x=>x===0)&&savedB.every(x=>x===0));assert(current.equals(compat));
  refused(()=>gate.consume(v,first,mutation(compat)));
  const second=gate.issue(v,option('active',p.receipt.compatibilitySha256));
  // Callback may have committed before readback fails: no retry or false
  // success. Exact active bytes retained; only separate compatibility
  // rollback under a fresh verified phase capability remains possible.
  assert.throws(()=>gate.consume(v,second,row=>{mutation(active)(row);throw Error('synthetic post-write failure');}),
   {code:'selective_dek_private_handoff_ambiguous'});
  assert(savedA.every(x=>x===0)&&savedB.every(x=>x===0));assert(current.equals(active));
  refused(()=>gate.consume(v,second,mutation(active)));
  refused(()=>gate.issue(v,option('active',p.receipt.compatibilitySha256)));
  const third=gate.issue(v,option('rollback-compatibility',p.receipt.activeSha256));
  gate.consume(v,third,mutation(compat));assert(current.equals(compat));assert.equal(calls,3);
  assert(steps.includes('issue')&&steps.includes('consume'));
 }finally{current.fill(0);body.fill(0);}
});
test('revoked fence or changed current between issue and consume blocks callback and receipt replay',t=>{
 const f=setup(t),p=prep(f),v=verifyArgs(f,p),fenceId='synthetic-exclusive-fence-02',options={phase:'compatibility',expectedObservedCurrentSha256:p.receipt.currentSha256,fenceId};
 let live=true,observed=Buffer.from(f.raw),calls=0;
 const make=()=>createSelectiveDekOwnerHandoff({verifyFence:binding=>live&&binding.fenceId===fenceId,readFencedCurrent:()=>Buffer.from(observed)});
 try{
  const gate=make(),receipt=gate.issue(v,options);live=false;
  refused(()=>gate.consume(v,receipt,()=>{calls++;}));live=true;
  refused(()=>gate.consume(v,receipt,()=>{calls++;}));
  const next=make(),r=next.issue(v,options);observed.fill(0);observed=Buffer.from('changed-synthetic-config');
  refused(()=>next.consume(v,r,()=>{calls++;}));assert.equal(calls,0);
 }finally{observed.fill(0);}
});

test('real encrypted handoff binds exact Coolify CAS phases and refuses original-ring rollback',t=>{
 const {verifyTransitionMetadata,verifyMutationReceipt}=require('./selectiveDekCoolifyOwnerBridge.cjs');
 const f=setup(t),p=prep(f),v=verifyArgs(f,p),fenceId='synthetic-coolify-fence-01';
 let current=Buffer.from(f.raw),sequence=0,mutations=0;
 const gate=createSelectiveDekOwnerHandoff({
  verifyFence:b=>b.fenceId===fenceId&&b.packageSha256===p.receipt.packageSha256,
  readFencedCurrent:()=>Buffer.from(current),
 });
 const snapshot=(raw,index)=>({snapshot_sha256:SHA(Buffer.from('snapshot:'+index)),production_row_id:42,
  production_raw_value_sha256:SHA(Buffer.from('encrypted-row:'+index)),
  production_wrapped_value_sha256:SHA(Buffer.from(getRing(raw))),
  environment_rows:17,preview_present:true,existing_runtime_only_literal:true,production_is_shown_once:false});
 const phase=(name,expected)=>gate.issue(v,{phase:name,expectedObservedCurrentSha256:expected,fenceId});
 const mutate=row=>{
  const before=snapshot(current,sequence);
  const currentRingBytes=Buffer.from(getRing(row.currentBytes)),candidateRingBytes=Buffer.from(getRing(row.candidateBytes));
  try{
   const plan=verifyTransitionMetadata({
    phase:row.phase,ringDigests:row.ringDigests,before,expectedPackageSha256:p.receipt.packageSha256,
    actualPackageSha256:row.packageSha256,currentRingBytes,candidateRingBytes,
   });
   assert.equal(plan.mutationAuthorized,false);
   current.fill(0);current=Buffer.from(row.candidateBytes);sequence++;mutations++;
   const after={...snapshot(current,sequence),production_keyring_verified:true,preview_rows_unchanged:true,
    unrelated_environment_rows_unchanged:true,runtime_restart_verified:false,external_writer_fence_verified:false,owner_authority_verified:false};
   const receipt=verifyMutationReceipt({before,after,plan});
   assert.equal(receipt.configurationReceiptConsistent,true);
   assert.equal(receipt.ownerAuthorityVerified,false);
  }finally{currentRingBytes.fill(0);candidateRingBytes.fill(0);}
 };
 try{
  const compatible=phase('compatibility',p.receipt.currentSha256);
  gate.consume(v,compatible,mutate);
  assert.equal(SHA(current),p.receipt.compatibilitySha256);
  const active=phase('active',p.receipt.compatibilitySha256);
  gate.consume(v,active,mutate);
  assert.equal(SHA(current),p.receipt.activeSha256);
  refused(()=>phase('rollback-original',p.receipt.activeSha256));
  refused(()=>gate.consume(v,active,mutate));
  const rollback=phase('rollback-compatibility',p.receipt.activeSha256);
  gate.consume(v,rollback,mutate);
  assert.equal(SHA(current),p.receipt.compatibilitySha256);
  assert.equal(mutations,3);
 }finally{current.fill(0);}
});
