'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {automaticPaths,approvedCompatibility,isExact}=require('./two-host-auto-release.cjs');
test('automatically permits narrow UI/docs/release helper edits and rejects mixed server or CI changes',()=>{
 assert.equal(automaticPaths(['client/src/example.jsx','docs/readme.md','scripts/two-host-auto-release.cjs']),true);
 for(const p of ['server/routes/payments.js','server/migrations/20261229000000_test.sql','.github/workflows/ci.yml','Dockerfile','client/package-lock.json','client/src/../package.json','scripts/deploy-coolify.cjs'])
  assert.equal(automaticPaths(['client/src/example.jsx',p]),false);
});
test('reviewed compatibility must be explicit, local-only and exact base tree paths',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rolling-compatibility-'));
 try{
  const p=path.join(dir,'approval.json'),plan={sha:'b'.repeat(40),tree:'c'.repeat(40),base:{sha:'a'.repeat(40),digest:'sha256:'+'d'.repeat(64),schema:1619}};
  const paths=['server/routes/example.js'];
  assert.equal(approvedCompatibility(plan,paths,p),false);
  const record={version:1,reviewed:true,baseSha:plan.base.sha,baseDigest:plan.base.digest,baseSchema:1619,targetSha:plan.sha,targetTree:plan.tree,paths,evidence:'independently reviewed synthetic bridge compatibility'};
  fs.writeFileSync(p,JSON.stringify(record),{mode:0o600});
  assert.equal(approvedCompatibility(plan,paths,p),true);
  assert.equal(approvedCompatibility({...plan,tree:'e'.repeat(40)},paths,p),false);
  assert.equal(approvedCompatibility(plan,[...paths,'server/jobs/extra.js'],p),false);
  fs.chmodSync(p,0o644);assert.equal(approvedCompatibility(plan,paths,p),false);
 }finally{fs.rmSync(dir,{force:true,recursive:true});}
});
test('readiness demands exact immutable image/migration and explicit role',()=>{
 const r={sha:'a'.repeat(40),digest:'sha256:'+'b'.repeat(64),schema:1619};
 const d={status:'ready',releaseMetadata:{gitSha:r.sha,imageDigest:r.digest},checks:{workers:{mode:'delegated',ok:true},migrations:{ok:true,applied:1619,expected:1619,pendingCount:0,unexpectedCount:0}}};
 assert.equal(isExact(d,r,'delegated'),true);assert.equal(isExact(d,r,'combined'),false);
 assert.equal(isExact(d,{...r,digest:'sha256:'+'c'.repeat(64)},'delegated'),false);
});
