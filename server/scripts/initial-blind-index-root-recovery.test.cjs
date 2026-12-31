'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {prepareInitialRootRecovery:prepare,verifyInitialRootRecovery:verify,withVerifiedInitialRootCandidate:handoff}=require('./initialBlindIndexRootRecovery.cjs');
const kr=require('../utils/encryptionKeyring');
const ageHeader=Buffer.from('age-encryption.org/v1\n');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const values={ENCRYPTION_KEY:'a'.repeat(64),OXSTEED_KEK:'b'.repeat(64),OXSTEED_TIN_HMAC_KEY:'c'.repeat(64),
 OXSTEED_DEK_KEYRING:JSON.stringify(kr.generateExplicitKeyring({newKekHex:'b'.repeat(64),oldEncryptionKeyHex:'a'.repeat(64),version:'fixture'})),
 JWT_SECRET:'synthetic-not-live-opaque-value',OXSTEED_USERS_CONTACT_ENCRYPTED_READS:'false',UNRELATED:'a=b c'};
const current=Buffer.from(Object.entries(values).map(([k,v])=>k+'='+v).join('\n'));
function dir(t){const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'initial-root-package-')));fs.chmodSync(d,0o700);t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
// Synthetic adapter for failure injection only, not actual age authority.
function syntheticAdapter(){
 const k=crypto.randomBytes(32);
 return {encrypt(body){const nonce=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',k,nonce);return Buffer.concat([ageHeader,nonce,c.update(body),c.final(),c.getAuthTag()]);},
 decrypt(blob){const d=crypto.createDecipheriv('aes-256-gcm',k,blob.subarray(ageHeader.length,ageHeader.length+12));d.setAuthTag(blob.subarray(-16));return Buffer.concat([d.update(blob.subarray(ageHeader.length+12,-16)),d.final()]);}};
}
function opts(currentBytes,outputFile,adapter){return {authenticatedCurrentBytes:currentBytes,expectedCurrentSha256:sha(currentBytes),outputFile,ageAdapter:adapter};}
function roundtrip(t,adapter,old=current){
 const output=path.join(dir(t),'owner-recovery.age'),args=opts(old,output,adapter);
 const result=prepare(args),sealed=fs.readFileSync(output);
 assert.equal(result.productionAuthorized,false);assert.equal(result.productionChanged,false);assert.equal(result.actualFenceVerified,false);
 assert.equal(result.purposeKeysPreserved,12);assert.equal(result.encryptedPackageReadbackVerified,true);
 assert.equal(fs.statSync(output).mode&0o777,0o600);assert.equal(result.packageSha256,sha(sealed));assert.equal(result.currentSha256,sha(old));
 assert(!sealed.includes(old));assert(!JSON.stringify(result).includes(values.JWT_SECRET));
 const verified=verify({...args,encryptedPackage:sealed,expectedPackageSha256:result.packageSha256});
 assert.equal(result.candidateSha256,verified.candidateSha256);assert.equal(verified.authenticatedCandidateVerified,true);
 assert.throws(()=>prepare(args),{code:'initial_root_recovery_refused'});
 assert.equal(sha(fs.readFileSync(output)),sha(sealed));
 assert.throws(()=>verify({...args,encryptedPackage:sealed,expectedPackageSha256:'0'.repeat(64)}));
 const altered=Buffer.concat([old,Buffer.from('\nUNRELATED2=unexpected')]);
 assert.throws(()=>verify({...opts(altered,output,adapter),encryptedPackage:sealed,expectedPackageSha256:sha(sealed)}));
 const bad=Buffer.from(sealed);bad[bad.length-1]^=1;
 assert.throws(()=>verify({...args,encryptedPackage:bad,expectedPackageSha256:sha(bad)}));
 assert.throws(()=>verify({...args,ageAdapter:syntheticAdapter(),encryptedPackage:sealed,expectedPackageSha256:sha(sealed)}));
 return result;
}
test('recover both exact snapshots, one new root, no output of key material and no overwrite',t=>{
 const a=syntheticAdapter(),first=roundtrip(t,a),second=roundtrip(t,a,Buffer.concat([current,Buffer.from('\nOXSTEED_BLIND_INDEX_KEY=\n')]));
 assert.notEqual(first.candidateSha256,second.candidateSha256);
});
test('reject unbound, ambiguous, prior-root, unreadable or unsafe custody before generating a report',t=>{
 const output=path.join(dir(t),'candidate.age'),age=syntheticAdapter(),args=opts(current,output,age);
 assert.throws(()=>prepare({...args,expectedCurrentSha256:'0'.repeat(64)}));
 for(const suffix of ['\nJWT_SECRET=duplicate','\nOXSTEED_BLIND_INDEX_KEY='+ 'f'.repeat(64),'\r\nOTHER=value','\n# comment']){
  assert.throws(()=>prepare(opts(Buffer.concat([current,Buffer.from(suffix)]),output,age)));
 }
 assert.throws(()=>prepare({...args,ageAdapter:{encrypt:age.encrypt,decrypt:()=>Buffer.from('bad')}}));
 assert.equal(fs.existsSync(output),false);
 fs.symlinkSync(path.join(path.dirname(output),'missing'),output);
 assert.throws(()=>prepare(args));assert(fs.lstatSync(output).isSymbolicLink());
 const unsafe=dir(t);fs.chmodSync(unsafe,0o755);
 assert.throws(()=>prepare({...args,outputFile:path.join(unsafe,'candidate.age')}));
});
test('private handoff binds all authenticated evidence and wipes the buffer; ambiguous writer errors cannot be replayed as preparation',t=>{
 const output=path.join(dir(t),'candidate.age'),age=syntheticAdapter(),args=opts(current,output,age);
 const made=prepare(args),sealed=fs.readFileSync(output);
 const input={...args,encryptedPackage:sealed,expectedPackageSha256:made.packageSha256,expectedCandidateSha256:made.candidateSha256};
 let calls=0,ref;
 assert.throws(()=>handoff({...input,expectedCandidateSha256:'0'.repeat(64)},()=>{calls++;}),{code:'initial_root_recovery_refused'});
 assert.equal(calls,0);
 const receipt=handoff(input,key=>{calls++;ref=key;assert.match(key.toString('ascii'),/^[a-f0-9]{64}$/);assert(!key.equals(Buffer.from(values.ENCRYPTION_KEY)));});
 assert.equal(calls,1);assert(ref.every(b=>b===0));assert.equal(receipt.actualInstallVerified,false);
 assert.throws(()=>handoff(input,key=>{ref=key;throw Error('unexpected secret-bearing error');}),{code:'initial_root_private_handoff_ambiguous'});
 assert(ref.every(b=>b===0));
 assert.throws(()=>handoff(input,key=>key),{code:'initial_root_private_handoff_ambiguous'});
});
const realBin=process.env.OXSTEED_TEST_AGE_BIN,realKeygen=process.env.OXSTEED_TEST_AGE_KEYGEN_BIN;
test('real age encryption and authenticated readback with ephemeral test recipient',{skip:!(realBin&&realKeygen)},t=>{
 const d=dir(t),identity=path.join(d,'identity');
 const keygen=spawnSync(realKeygen,['-o',identity],{encoding:'utf8',timeout:10000});
 assert.equal(keygen.status,0);assert.equal(fs.statSync(identity).mode&0o777,0o600);
 const pub=spawnSync(realKeygen,['-y',identity],{encoding:'utf8',timeout:10000});assert.equal(pub.status,0);
 const recipient=pub.stdout.trim();assert.match(recipient,/^age1[a-z0-9]+$/);
 const run=(args,input)=>{const p=spawnSync(realBin,args,{input,timeout:10000,maxBuffer:5*1024*1024});assert.equal(p.status,0);assert.equal(p.stderr.length,0);return p.stdout;};
 roundtrip(t,{encrypt:buf=>run(['-r',recipient],buf),decrypt:buf=>run(['-d','-i',identity],buf)});
 const snapshot=path.join(d,'current.age'),output=path.join(d,'managed.age');
 const ciphertext=run(['-r',recipient],current);fs.writeFileSync(snapshot,ciphertext,{mode:0o600,flag:'wx'});
 const cli=require.resolve('./initialBlindIndexRootOwnerAdapter.cjs');
 const base=['--current',snapshot,'--current-cipher-sha',sha(ciphertext),'--current-plain-sha',sha(current),'--identity',identity];
 function call(args){const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:30000});assert.equal(r.stderr,'');return {status:r.status,report:JSON.parse(r.stdout)};}
 const made=call(['prepare',...base,'--output',output]);assert.equal(made.status,0);assert.equal(made.report.productionChanged,false);
 const checked=call(['verify',...base,'--package',output,'--package-sha',made.report.packageSha256]);
 assert.equal(checked.status,0);assert.equal(checked.report.candidateSha256,made.report.candidateSha256);
 assert.equal(call(['prepare',...base,'--output',output]).status,1);
 assert.equal(call(['verify',...base,'--package',output,'--package-sha','0'.repeat(64)]).status,1);
});
