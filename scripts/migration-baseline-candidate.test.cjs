'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const candidate=require('./migration-baseline-candidate.cjs');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640');
test('15 proposed immutable units reassemble exact verified schema with pre/post boundary',()=>{
 const {m,seeds}=candidate.verify(root);
 assert.equal(m.units.length,15);assert.equal(m.units[4].nextObject,4796);assert.equal(m.units[14].nextObject,15918);
 assert.equal(seeds.tables.length,77);assert.equal(seeds.seedLoadAuthorized,false);assert.equal(m.baselineActivationAuthorized,false);
});
test('tampered unit and activation flag fail closed',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'baseline-unit-test-'));
 try{
  fs.cpSync(root,temp,{recursive:true});
  const p=path.join(temp,'manifest.json');
  const manifest=JSON.parse(fs.readFileSync(p));
  fs.writeFileSync(p,JSON.stringify({...manifest,baselineActivationAuthorized:true}));
  assert.throws(()=>candidate.verify(temp),{code:'activation_flags'});
  fs.writeFileSync(p,JSON.stringify(manifest));
  fs.appendFileSync(path.join(temp,'schema','01-pre-data.sql'),'-- tampered\n');
  assert.throws(()=>candidate.verify(temp),{code:'unit_hash'});
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});

test('exact parser-form proof is restricted to two pinned full-schema hashes',()=>{
 const parity=require('./migration-baseline-schema-parity.cjs');
 const {schema}=candidate.verify(root);
 const restored=parity.transformation(schema);
 const p=parity.compare(schema,restored.schema);
 assert.equal(p.arrayCastRewrites,1037);assert.equal(p.orderedObjectIdentityCount,15918);
 assert.equal(p.andFlattenedChecks.length,2);assert.equal(p.exactTransformedBytesVerified,true);
 assert.throws(()=>parity.compare(schema,Buffer.concat([restored.schema,Buffer.from('-- extra')])));
 assert.throws(()=>parity.transformation(Buffer.concat([schema,Buffer.from('-- extra')])));
 const sql=parity.truthSql(schema);
 assert(sql.includes("array_proof.count=1038"));assert(sql.includes("and_proof.count=81"));
});
