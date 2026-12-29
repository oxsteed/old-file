'use strict';
// Synthetic explicit inputs only. No DB, actual backup, process.env keys,
// provider access, or secret output in this test.
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path'),{spawn}=require('node:child_process');
const {rehearseSnapshot}=require('./offlineSnapshotKeyContinuity.cjs');
const {userContactColumns}=require('../security/contactFields');
const keyring=require('../utils/encryptionKeyring');
const random=()=>crypto.randomBytes(32).toString('hex');
function env(){return {ENCRYPTION_KEY:random(),OXSTEED_KEK:random(),OXSTEED_BLIND_INDEX_KEY:random()};}
function bytes(e,extra=''){return Buffer.from(Object.entries(e).map(([k,v])=>k+'='+v).join('\n')+'\n'+extra);}
function row(e,{email='Synthetic@example.invalid',phone='+1 (555) 010-0101'}={}){
 const id=crypto.randomUUID();return {...userContactColumns(id,{email,phone},e),deleted_at:null};
}
function noLeak(result,values){const s=JSON.stringify(result);for(const v of values)if(typeof v==='string'&&v.length>0)assert.equal(s.includes(v),false);}
test('strict app.env parsing and non-secret metadata, old effective KEK+dedicated BI preserved',()=>{
 const e=env(),unrelated=random(),b=bytes(e,'UNRELATED_TOKEN='+unrelated+'\nUNRELATED_JSON={"x":"a=b"}\n');
 const r=rehearseSnapshot({envBytes:b});
 assert.equal(r.ok,true);assert.equal(r.continuityVerified,true);assert.equal(r.purposeCount,12);assert.equal(r.tinEquivalent,true);assert.equal(r.blindIndexEquivalent,true);
 assert.equal(r.blindIndexSource,'dedicated');assert.equal(r.sample.status,'not_requested');assert.equal(r.completeSweep,false);assert.equal(r.activationChanged,false);assert.equal(r.patchEmitted,false);
 noLeak(r,[...Object.values(e),unrelated]);b.fill(0);
});
test('duplicate/ambiguous/malformed raw Docker env-file input refuses without raw values',()=>{
 const e=env(),base=bytes(e).toString();
 for(const input of [
  base+'ENCRYPTION_KEY='+random()+'\n',base+'OTHER=x\nOTHER=y\n',base+'# ambiguous comment\n',base+'\n',
  '\ufeff'+base,base+' BAD=x\n',base+'BROKEN\n',base+'OTHER=bad\r\n',base+'OTHER=bad\0\n',
  'ENCRYPTION_KEY="'+e.ENCRYPTION_KEY+'"\n','ENCRYPTION_KEY= '+e.ENCRYPTION_KEY+'\n','OXSTEED_KEK='+e.OXSTEED_KEK+'\n',
  base+'OXSTEED_TIN_HMAC_KEY=bad\n',base+'OXSTEED_DEK_KEYRING=invalid\n'
 ]){
  const b=Buffer.from(input),r=rehearseSnapshot({envBytes:b});assert.equal(r.ok,false);assert.equal(r.reason,'offline_snapshot_env_invalid');noLeak(r,Object.values(e));b.fill(0);
 }
 const explicit={...e,OXSTEED_DEK_KEYRING:'[]'},r=rehearseSnapshot({envBytes:bytes(explicit)});
 assert.equal(r.reason,'offline_snapshot_explicit_mode_requires_review');assert.equal(r.ok,false);
});
test('actual canonical contact writer samples authenticate under old and ephemeral wrapped keyring including null phone',()=>{
 const e=env(),rows=[row(e),row(e,{email:'Another.Synthetic@example.invalid',phone:null})];
 const r=rehearseSnapshot({envBytes:bytes(e),sampleRows:rows});
 assert.equal(r.ok,true);assert.equal(r.continuityVerified,true);assert.equal(r.sample.status,'verified');
 assert.equal(r.sample.counts.rows,2);assert.equal(r.sample.counts.emailAuthenticated,2);assert.equal(r.sample.counts.phoneAuthenticated,1);assert.equal(r.sample.counts.nullPhones,1);
 assert.equal(r.sample.completeCensus,false);assert.equal(r.completeSweep,false);
 noLeak(r,[...Object.values(e),...rows.flatMap(x=>Object.values(x))]);keyring.resetKeyringCacheForTests();
});
test('missing vs partial pairs, wrong row AAD, stale generation, wrong index/plaintext and duplicate/deleted rows are counted and fail sample only',()=>{
 const e=env(),missing=row(e),partial=row(e),transplant=row(e),unknown=row(e),wrongIndex=row(e),wrongPlain=row(e),deleted=row(e),duplicate=row(e),malformed=row(e);
 missing.email_encrypted=null;missing.email_blind_index=null;
 partial.phone_blind_index=null;
 transplant.id=crypto.randomUUID();
 unknown.email_encrypted=unknown.email_encrypted.replace('contact-bootstrap-1','contact-unknown');
 wrongIndex.email_blind_index='0'.repeat(64);
 wrongPlain.email='different-synthetic@example.invalid';
 deleted.deleted_at='2030-01-01T00:00:00Z';
 malformed.email_encrypted=malformed.email_encrypted+'!';
 const rows=[missing,partial,transplant,unknown,wrongIndex,wrongPlain,deleted,duplicate,{...duplicate},malformed];
 const r=rehearseSnapshot({envBytes:bytes(e),sampleRows:rows});
 assert.equal(r.ok,false);assert.equal(r.continuityVerified,true);assert.equal(r.sample.status,'failed');assert.equal(r.completeSweep,false);
 const c=r.sample.counts;assert.equal(c.missingPairs,1);assert.equal(c.partialPairs,1);assert.equal(c.unknownGeneration,1);assert.equal(c.authenticationFailed,3);
 assert.equal(c.indexMismatch,1);assert.equal(c.plaintextMismatch,1);assert.equal(c.invalidRows,1);assert.equal(c.duplicateRows,1);
 noLeak(r,[...Object.values(e),...rows.flatMap(x=>Object.values(x))]);keyring.resetKeyringCacheForTests();
});
test('empty/invalid samples cannot claim coverage; wrong snapshot BI root is detected by stored index not by bootstrap equivalence alone',()=>{
 const e=env(),r0=rehearseSnapshot({envBytes:bytes(e),sampleRows:[]});
 assert.equal(r0.ok,false);assert.equal(r0.continuityVerified,true);assert.equal(r0.sample.status,'empty');
 const bad=rehearseSnapshot({envBytes:bytes(e),sampleRows:{not:'array'}});
 assert.equal(bad.ok,false);assert.equal(bad.continuityVerified,true);assert.equal(bad.sample.status,'invalid');
 const sample=row(e),wrong={...e,OXSTEED_BLIND_INDEX_KEY:random()};
 const r=rehearseSnapshot({envBytes:bytes(wrong),sampleRows:[sample]});
 assert.equal(r.continuityVerified,true);assert.equal(r.ok,false);assert.equal(r.sample.counts.indexMismatch,2);
 keyring.resetKeyringCacheForTests();
});
async function cli(envBytes,rows){
 return new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,[path.join(__dirname,'offlineSnapshotKeyContinuity.cjs'),'--samples-fd3'],{stdio:['pipe','pipe','pipe','pipe'],env:{}});
  let out='',err='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);
  p.on('error',reject);p.on('close',code=>{try{resolve({code,out,err,result:JSON.parse(out)});}catch(e){reject(e);}});
  p.stdin.end(envBytes);p.stdio[3].end(JSON.stringify(rows));
 });
}
test('CLI accepts only private stdin/fd3, emits one metadata JSON line/no stderr, exits nonzero on bad sample',async()=>{
 const e=env(),sample=row(e),b=bytes(e,'UNRELATED_SECRET='+random()+'\n');
 const good=await cli(b,[sample]);assert.equal(good.code,0);assert.equal(good.err,'');assert.equal(good.out.trim().split('\n').length,1);
 assert.equal(good.result.sample.status,'verified');noLeak(good.result,[...Object.values(e),...Object.values(sample)]);
 const bad=await cli(b,[{...sample,id:crypto.randomUUID()}]);assert.equal(bad.code,1);assert.equal(bad.err,'');assert.equal(bad.result.sample.status,'failed');
 noLeak(bad.result,[...Object.values(e),...Object.values(sample)]);b.fill(0);keyring.resetKeyringCacheForTests();
});
