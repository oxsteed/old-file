'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const proof=require('./migration-baseline-reference-evidence.cjs');
test('only exact matched generated pg_dump nonce pair is normalized',()=>{
 const a=Buffer.from('-- dump\n\\restrict abc\nCREATE TABLE x(i int);\n\\unrestrict abc\n');
 const b=Buffer.from('-- dump\n\\restrict xyz\nCREATE TABLE x(i int);\n\\unrestrict xyz\n');
 assert.deepEqual(proof.normalizeSchema(a),proof.normalizeSchema(b));
 assert.throws(()=>proof.normalizeSchema(Buffer.from('\\restrict abc\n\\unrestrict wrong\n')),{code:'pg_dump_nonce'});
 assert.throws(()=>proof.normalizeSchema(Buffer.from('\\restrict abc\n')),{code:'pg_dump_nonce'});
 assert.notDeepEqual(proof.normalizeSchema(a),proof.normalizeSchema(Buffer.from('-- dump\nCREATE TABLE x(i text);\n')));
});
test('seed artifacts preserve complete ordered fingerprints; malformed and duplicate denied',()=>{
 const item={schema:'public',table:'example',rows:'2',sha256:'a'.repeat(64)};
 const line=JSON.stringify(item)+'\n';
 assert.deepEqual(proof.seedRows(Buffer.from(line)),[item]);
 assert.throws(()=>proof.seedRows(Buffer.from(line+line)),{code:'seed_order_or_duplicate'});
 assert.throws(()=>proof.seedRows(Buffer.from(JSON.stringify({...item,rows:'0'}))),{code:'seed_shape'});
 assert.throws(()=>proof.seedRows(Buffer.from(JSON.stringify({...item,sha256:'bad'}))),{code:'seed_shape'});
});
test('exact artifact parity is not activation or candidate bootstrap proof',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'baseline-artifact-fixture-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const cat={serverVersion:'16.16',serverVersionNum:'160016',encoding:'UTF8',collation:'C',ctype:'C',extensions:[{name:'postgis',version:'3.4.3',schema:'public'}],roles:[],memberships:[],databaseAcl:'{}',defaultAcls:[]};
 for(const n of ['a','b']){
  const d=path.join(dir,n);fs.mkdirSync(d,{mode:0o700});
  for(const [f,v] of [['schema.sql','CREATE TABLE x(i int);\n'],['catalog.json',JSON.stringify(cat)],['seed-candidates.ndjson','']])fs.writeFileSync(path.join(d,f),v,{mode:0o600});
 }
 const a=path.join(dir,'a'),b=path.join(dir,'b');
 assert.deepEqual(proof.compareArtifacts(a,b),{artifactParity:true,candidateBootstrapVerified:false,seedReviewComplete:false,baselineActivationAuthorized:false});
 fs.writeFileSync(path.join(b,'catalog.json'),JSON.stringify({...cat,databaseAcl:'{public=x}'}));
 assert.throws(()=>proof.compareArtifacts(a,b),{code:'artifact_mismatch_catalogAclSha256'});
 fs.writeFileSync(path.join(b,'catalog.json'),JSON.stringify(cat));
 fs.writeFileSync(path.join(b,'schema.sql'),'CREATE TABLE x(i text);\n');
 assert.throws(()=>proof.compareArtifacts(a,b),{code:'artifact_mismatch_schemaSha256'});
});
