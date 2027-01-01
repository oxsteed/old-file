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


test('January UTC rollover reconstructs the exact observed hosted reference and preserves the original schema authority',()=>{
 const parity=require('./migration-baseline-schema-parity.cjs'),hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
 const {schema}=candidate.verify(root);
 const original=parity.transformation(schema);
 // Independently reproduce the four-month sliding window from the immutable
 // migration's reviewed Dec-2026 reference bytes, not the verifier helper.
 const old=['2026_12','2027_01','2027_02','2027_03'],next=['2027_01','2027_02','2027_03','2027_04'];
 const oldDates=['2026-12-01','2027-01-01','2027-02-01','2027-03-01','2027-04-01'],newDates=['2027-01-01','2027-02-01','2027-03-01','2027-04-01','2027-05-01'];
 let shifted=schema.toString('utf8');
 for(let i=0;i<4;i++){
  const prefix=`ALTER TABLE ONLY public.job_revisions ATTACH PARTITION public.job_revisions_${old[i]}`;
  const before=`${prefix} FOR VALUES FROM ('${oldDates[i]} 00:00:00+00') TO ('${oldDates[i+1]} 00:00:00+00');`;
  const after=`${prefix} FOR VALUES FROM ('${newDates[i]} 00:00:00+00') TO ('${newDates[i+1]} 00:00:00+00');`;
  assert.equal(shifted.split(before).length,2);shifted=shifted.replace(before,after);
 }
 shifted=shifted.replace(/\bjob_revisions_(\d{4}_\d{2})(?=\b|_)/g,(_,m)=>{assert(old.includes(m));return 'job_revisions_'+next[old.indexOf(m)];});
 const raw=Buffer.from(shifted),observed='0fd585e67d28a4e8260803ac74399fb7ccc36a9d901caaf9fddcddc13d4172dc';
 assert.equal(hash(raw),observed,'exact hosted failure reconstructed by only month identities/bounds');
 const window={version:1,replayStartMonth:'2027_01',replayEndMonth:'2027_01'};
 const proof=parity.compare(raw,original.schema,window);
 assert.equal(proof.referenceObservedNormalizedSchemaSha256,observed);
 assert.equal(proof.referenceNormalizedSchemaSha256,'d313ed7c67225e90fd7f2e0289c7d85a9a4844e853dc3146120c13f570f35005');
 assert.equal(proof.candidateNormalizedSchemaSha256,'56b5593affa42bdad82dfe88e8f7b5d51d78352ac5de64105eaa7f581f88912e');
 assert.equal(proof.referenceJobRevisionFirstMonth,'2027_01');assert.equal(proof.referenceJobRevisionWindowCanonicalized,true);
 assert.equal(parity.truthSql(raw,window),parity.truthSql(schema));
 assert.throws(()=>parity.transformation(raw),/month evidence/);
 assert.throws(()=>parity.transformation(raw,{...window,replayEndMonth:'2027_02'}),/month crossed/);
 assert.throws(()=>parity.transformation(raw,{...window,replayStartMonth:'2027_02',replayEndMonth:'2027_02'}),/bounds differ/);
 assert.throws(()=>parity.transformation(Buffer.from(shifted.replace("TO ('2027-05-01 00:00:00+00');","TO ('2027-05-02 00:00:00+00');")),window),/bounds differ/);
 assert.throws(()=>parity.transformation(Buffer.from(shifted.replace('job_revisions_2027_04_pkey','job_revisions_2027_04_wrong_idx')),window),/identity/);
 assert.throws(()=>parity.transformation(Buffer.from(shifted+'\nCREATE TABLE public.job_revisions_2027_05();'),window),/identity/);
 assert.throws(()=>parity.transformation(Buffer.from(shifted.replace('ALTER TABLE public.job_revisions_2027_04 OWNER TO baseline_fixture_owner;','ALTER TABLE public.job_revisions_2027_04 OWNER TO wrong_owner;')),window),/reference normalized hash/);
 assert.throws(()=>parity.transformation(Buffer.from(shifted+'\n-- unrelated schema change'),window),/reference normalized hash/);
 // Candidate is still the fixed reviewed archive; a shifted candidate or any
 // unreviewed candidate schema change may not normalize its way to acceptance.
 assert.throws(()=>parity.compare(raw,Buffer.concat([original.schema,Buffer.from('\n-- candidate drift')]),window),/restored normalized hash/);
});
