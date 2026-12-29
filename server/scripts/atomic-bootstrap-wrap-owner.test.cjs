'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {prepareOwnerRecovery,applyOwnerRecovery,verifyOwnerRecovery}=require('./atomicBootstrapWrapOwner.cjs');
const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'owner-wrap-synthetic-')));
after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const keyPath=path.join(dir,'synthetic-age-identity');
const run=(cmd,args,input)=>{const p=spawnSync(cmd,args,{input,maxBuffer:32*1024*1024});if(p.status!==0)throw Error('Synthetic age operation failed');return p.stdout;};
// This is a unique disposable TEST identity, no actual owner identity/data.
run('age-keygen',['-o',keyPath]);const recipient=run('age-keygen',['-y',keyPath]).toString().trim();
const adapter={encrypt:b=>run('age',['-r',recipient],b),decrypt:b=>run('age',['-d','-i',keyPath],b)};
const hex=()=>crypto.randomBytes(32).toString('hex');
const bytes=(e,extra='')=>Buffer.from(Object.entries(e).map(([k,v])=>k+'='+v).join('\n')+'\n'+extra);
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function inputs(){
 const env={ENCRYPTION_KEY:hex(),OXSTEED_KEK:hex(),OXSTEED_BLIND_INDEX_KEY:hex(),OXSTEED_DEK_KEYRING:'',OXSTEED_TIN_HMAC_KEY:''};
 const a=bytes(env,'UNRELATED=a=b\nOTHER=\nLAST=literal value'),b=bytes(env,'UNRELATED=other\nHOST=mac\n');
 return {env,a,b};
}
function create(snapshots){let pkg;const result=prepareOwnerRecovery({snapshots,adapter,writeEncryptedPackage:b=>(pkg=Buffer.from(b),Buffer.from(pkg))});return {pkg,result};}
function entry(id,envBytes){return {id,envBytes,expectedSha256:digest(envBytes)};}
function privateFile(name,bytes){const f=path.join(dir,name);fs.writeFileSync(f,bytes,{mode:0o600});return f;}
function apply(pkg,id,file,direction){return applyOwnerRecovery({packageBytes:pkg,adapter,id,file,direction});}
function eq(a,b){assert.equal(Buffer.from(a).equals(Buffer.from(b)),true);}
function changedKeys(b){return Object.fromEntries(b.toString().split('\n').filter(x=>x.startsWith('OXSTEED_')).map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));}
test('actual age authenticated owner readback, two named exact snapshots, atomic install and exact rollback',()=>{
 const {a,b,env}=inputs(),{pkg,result}=create([entry('cloud',a),entry('host_b',b)]);
 assert.equal(result.ok,true);assert.equal(result.hosts,2);assert.equal(result.purposes,12);assert.equal(result.activationChanged,false);assert.equal(result.packageReadbackVerified,true);
 const fa=privateFile('cloud.env',a),fb=privateFile('host_b.env',b);
 assert.equal(verifyOwnerRecovery({packageBytes:pkg,adapter,id:'cloud',file:fa}).state,'source');
 assert.equal(apply(pkg,'cloud',fa,'install').atomicFileVerified,true);
 assert.equal(verifyOwnerRecovery({packageBytes:pkg,adapter,id:'cloud',file:fa}).state,'candidate');assert.equal(apply(pkg,'host_b',fb,'install').atomicFileVerified,true);
 const ca=fs.readFileSync(fa),cb=fs.readFileSync(fb),ka=changedKeys(ca),kb=changedKeys(cb);
 assert.equal(ka.OXSTEED_KEK!==env.OXSTEED_KEK,true);assert.equal(ka.OXSTEED_BLIND_INDEX_KEY===env.OXSTEED_BLIND_INDEX_KEY,true);
 assert.equal(Object.keys(ka).every(k=>ka[k]===kb[k]),true);
 assert.equal(ca.toString().endsWith('UNRELATED=a=b\nOTHER=\nLAST=literal value'),true);
 assert.equal(cb.toString().endsWith('UNRELATED=other\nHOST=mac\n'),true);
 assert.equal(fs.statSync(fa).mode&0o777,0o600);
 assert.throws(()=>apply(pkg,'cloud',fa,'install'),{code:'owner_wrap_snapshot'});
 assert.equal(apply(pkg,'cloud',fa,'rollback').ok,true);assert.equal(apply(pkg,'host_b',fb,'rollback').ok,true);
 eq(fs.readFileSync(fa),a);eq(fs.readFileSync(fb),b);
 assert.equal(JSON.stringify(result).includes(env.ENCRYPTION_KEY),false);
});
test('missing patch keys append, no final newline or original unrelated content lost',()=>{
 const a=Buffer.from('ENCRYPTION_KEY='+hex()+'\nUNRELATED=x=y');const {pkg}=create([entry('cloud',a)]),f=privateFile('missing.env',a);
 apply(pkg,'cloud',f,'install');const n=fs.readFileSync(f);
 assert.equal(n.subarray(0,a.length).equals(a),true);assert.equal(n[a.length],10);
 apply(pkg,'cloud',f,'rollback');eq(fs.readFileSync(f),a);
});
test('stale digest, ambiguous config and different host root reject before sink',()=>{
 const {a}=inputs();let called=0;const make=snapshots=>prepareOwnerRecovery({snapshots,adapter,writeEncryptedPackage:b=>(called++,b)});
 assert.throws(()=>make([{...entry('cloud',a),expectedSha256:'0'.repeat(64)}]),{code:'owner_wrap_snapshot'});
 assert.throws(()=>make([entry('cloud',Buffer.concat([a,Buffer.from('\nUNRELATED=x\n')]))]),{code:'owner_wrap_env'});
 const {b}=inputs();assert.throws(()=>make([entry('cloud',a),entry('host_b',b)]));assert.equal(called,0);
});
test('refuse unverified sink readback or wrong encrypted content; no plaintext sent to persistence',()=>{
 const {a,env}=inputs();let captured;
 assert.throws(()=>prepareOwnerRecovery({snapshots:[entry('cloud',a)],adapter,writeEncryptedPackage:b=>(captured=Buffer.from(b),Buffer.from('wrong'))}),{code:'owner_wrap_custody_readback'});
 assert.equal(captured.includes(Buffer.from(env.ENCRYPTION_KEY)),false);
 assert.throws(()=>prepareOwnerRecovery({snapshots:[entry('cloud',a)],adapter:{...adapter,encrypt:()=>Buffer.from('raw')},writeEncryptedPackage:()=>{throw Error('never');}}),{code:'owner_wrap_package'});
});
test('tampered age package, divergent target, symlink, hardlink, broad mode and cooperative lock all reject without changing target',()=>{
 const {a}=inputs(),{pkg}=create([entry('cloud',a)]),f=privateFile('fenced.env',a),bad=Buffer.from(pkg);bad[bad.length-1]^=1;
 assert.throws(()=>apply(bad,'cloud',f,'install'),{code:'owner_wrap_package_authentication'});
 fs.appendFileSync(f,'\nOTHER2=x');const changed=fs.readFileSync(f);
 assert.throws(()=>apply(pkg,'cloud',f,'install'),{code:'owner_wrap_snapshot'});eq(fs.readFileSync(f),changed);fs.writeFileSync(f,a);
 fs.chmodSync(f,0o644);assert.throws(()=>apply(pkg,'cloud',f,'install'),{code:'owner_wrap_file_permissions'});fs.chmodSync(f,0o600);
 const sym=path.join(dir,'sym');fs.symlinkSync(f,sym);assert.throws(()=>apply(pkg,'cloud',sym,'install'));
 const hard=path.join(dir,'hard');fs.linkSync(f,hard);assert.throws(()=>apply(pkg,'cloud',f,'install'),{code:'owner_wrap_file_permissions'});fs.unlinkSync(hard);
 fs.mkdirSync(f+'.owner-wrap-lock',{mode:0o700});assert.throws(()=>apply(pkg,'cloud',f,'install'),{code:'owner_wrap_lock_unavailable'});fs.rmdirSync(f+'.owner-wrap-lock');eq(fs.readFileSync(f),a);
});
test('fsync failure after rename preserves manual-review lock; never silently rolls back or reopens',()=>{
 const {a}=inputs(),{pkg}=create([entry('cloud',a)]),f=privateFile('uncertain.env',a);
 const original=fs.fsyncSync;let count=0;
 fs.fsyncSync=fd=>{if(++count===3)throw Error('Synthetic fsync fault');return original(fd);};
 try{assert.throws(()=>apply(pkg,'cloud',f,'install'),{code:'owner_wrap_post_write_uncertain'});}
 finally{fs.fsyncSync=original;}
 assert.equal(fs.existsSync(f+'.owner-wrap-lock'),true);
 const state=verifyOwnerRecovery({packageBytes:pkg,adapter,id:'cloud',file:f});assert.equal(state.state,'candidate');assert.equal(state.cooperativeLockPresent,true);assert.equal(fs.readFileSync(f).equals(a),false);
 assert.throws(()=>apply(pkg,'cloud',f,'rollback'),{code:'owner_wrap_lock_unavailable'});
 // Synthetic operator inspects exact file and removes own fence, then rollback.
 fs.rmdirSync(f+'.owner-wrap-lock');apply(pkg,'cloud',f,'rollback');eq(fs.readFileSync(f),a);
});
