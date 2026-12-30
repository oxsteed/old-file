'use strict';
const {readHistoricalSource}=require('./migration-baseline-archive-source.cjs');
// Source-derived seeds restricted to four explicitly reviewed static tables.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/seed');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const expected={'activity_tracking_rollout':'1','country_access':'2','credit_business_holidays':'50','currency_minor_units':'43'};
const expectedHash='ffa07d4b7f31d86861cf6f0e8349eb049af62568585fd30c9a8712a2674fc9c5';
function verify(){
 const data=fs.readFileSync(path.join(root,'01-reviewed-static-reference.sql'));
 const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
 assert.equal(hash(data),expectedHash);assert.equal(m.sha256,expectedHash);
 assert.equal(m.sourceCommit,'2c44de09ce9ed4d49badb0d20fd84199bde87da7');assert.equal(m.activationAuthorized,false);
 assert.deepEqual(m.tables.map(t=>t.table).sort(),Object.keys(expected));
 for(const t of m.tables){
  const old=readHistoricalSource(m.sourceCommit,t.sourceMigration,t.sourceSha256);
  assert.equal(hash(old),t.sourceSha256);
  const statement=old.toString('utf8').match(new RegExp('^INSERT INTO '+t.table+'\\s*\\([\\s\\S]*?;','m'))[0];
  assert.equal(hash(statement),t.sourceStatementSha256);
  const transformed=statement.replace(/\nON CONFLICT(?: \([^\n]*\))? DO NOTHING;$/,';').replace('INSERT INTO '+t.table,'INSERT INTO public.'+t.table);
  assert.equal(hash(transformed),t.candidateStatementSha256);assert(data.includes(transformed));
 }
 return data;
}
function projection(raw){
 const rows=JSON.parse(raw);
 assert.deepEqual(rows.map(r=>r.table),Object.keys(expected));
 for(const r of rows){assert.equal(r.rows,expected[r.table]);assert.equal(r.generatedTimestampInLocalReplay,true);assert.match(r.sha256,/^[0-9a-f]{64}$/);}
 return rows;
}
function metadata(raw,kind){
 const rows=raw.toString('utf8').split('\n').filter(Boolean).map(JSON.parse);
 const name=kind==='sequence'?'sequence':'view';
 let prior='';
 for(const r of rows){
  const key=r.schema+'\0'+r[name]; assert(prior<key);prior=key;
  if(kind==='sequence'){assert.match(r.lastValue,/^-?[0-9]+$/);assert.equal(typeof r.isCalled,'boolean');}
  else{assert.equal(typeof r.populated,'boolean');if(r.populated){assert.match(r.rows,/^[0-9]+$/);assert.match(r.sha256,/^[0-9a-f]{64}$/);}else{assert.equal(r.rows,null);assert.equal(r.sha256,null);}}
 }
 return rows;
}
function verifyReference(ref){
 const names=['mv-state.ndjson','seed-stage-one.json','seed-stage-two.json','sequence-state.ndjson','static-catalog-projection.json'];
 assert.deepEqual(fs.readdirSync(ref).sort(),names);
 for(const name of names){const st=fs.lstatSync(path.join(ref,name));assert(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o077)===0);}
 const projectionRows=projection(fs.readFileSync(path.join(ref,'seed-stage-one.json')));
 const seq=metadata(fs.readFileSync(path.join(ref,'sequence-state.ndjson')),'sequence');
 const mv=metadata(fs.readFileSync(path.join(ref,'mv-state.ndjson')),'view');
 assert.equal(seq.length,813);assert.equal(mv.length,2);
 return {projectionRows,sequenceCount:seq.length,materializedViewCount:mv.length};
}
function compare(ref,out){
 verify();
 const file=(p,n)=>fs.readFileSync(path.join(p,n));
 const a=projection(file(ref,'seed-stage-one.json')),b=projection(file(out,'seed-stage-one.json'));
 assert.deepEqual(a,b,'first-four seed semantic fingerprint mismatch');
 const seqRef=metadata(file(ref,'sequence-state.ndjson'),'sequence'),seqCandidate=metadata(file(out,'sequence-state.ndjson'),'sequence');
 const mvRef=metadata(file(ref,'mv-state.ndjson'),'view'),mvCandidate=metadata(file(out,'mv-state.ndjson'),'view');
 const seqKey=r=>r.schema+'\0'+r.sequence,mvKey=r=>r.schema+'\0'+r.view;
 assert.deepEqual(seqRef.map(seqKey),seqCandidate.map(seqKey),'sequence identity mismatch');
 assert.deepEqual(mvRef.map(mvKey),mvCandidate.map(mvKey),'materialized view identity mismatch');
 const sequenceStateMismatch=seqRef.filter((x,i)=>JSON.stringify(x)!==JSON.stringify(seqCandidate[i])).length;
 const materializedViewStateMismatch=mvRef.filter((x,i)=>JSON.stringify(x)!==JSON.stringify(mvCandidate[i])).length;
 return {kind:'partial-synthetic-static-seed-proof',verifiedSourceSeedTables:4,verifiedSourceSeedRows:96,
  sourceSeedProjectionSha256:hash(JSON.stringify(a)),referenceSequenceCount:seqRef.length,sequenceStateMismatch,
  referenceMaterializedViewCount:mvRef.length,materializedViewStateMismatch,
  sequenceStateVerified:false,materializedViewPopulationVerified:false,seedReviewComplete:false,
  candidateBootstrapVerified:false,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);if(mode==='--verify'&&!args.length){verify();console.log(JSON.stringify({verifiedSourceSeedTables:4,baselineActivationAuthorized:false}));}else if(mode==='--emit'&&!args.length)process.stdout.write(verify());else if(mode==='--verify-reference'&&args.length===1)console.log(JSON.stringify(verifyReference(args[0])));else if(mode==='--compare'&&args.length===2){const r=compare(...args);fs.writeFileSync(path.join(args[1],'seed-stage-one-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}else throw Error('explicit seed stage command required');}
module.exports={verify,projection,metadata,compare,verifyReference};
