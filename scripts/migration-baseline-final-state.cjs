'use strict';
// Exact two-reference synthetic counter state, not production authority.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/final-state');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const expected={'reference-sequence-state.ndjson':'7401c815e128c0f85641a9ce6e42faa31810f0d61ffb49a6a8b5f17e87783d3d','reference-mv-state.ndjson':'beb15c5cdf930ed0a7a13e65e5c1f332cc5aa28636db7ed6915b69990faa0a13'};
function verify(){
 const seqBytes=fs.readFileSync(path.join(root,'reference-sequence-state.ndjson')),mvBytes=fs.readFileSync(path.join(root,'reference-mv-state.ndjson'));
 assert.equal(hash(seqBytes),expected['reference-sequence-state.ndjson']);assert.equal(hash(mvBytes),expected['reference-mv-state.ndjson']);
 const seq=seqBytes.toString().split('\n').filter(Boolean).map(JSON.parse),mv=mvBytes.toString().split('\n').filter(Boolean).map(JSON.parse);
 assert.equal(seq.length,813);assert.equal(seq.filter(r=>r.isCalled).length,40);
 let prior='';const header='-- Verified synthetic reference state from two independent exact legacy replays.\n-- Fresh isolated baseline candidate only, AFTER all seed units.\n-- Never apply to existing/production database, no fake historical markers.\n';
 const generated=header+seq.map(x=>{
  assert(['public','careers_private'].includes(x.schema));assert.match(x.sequence,/^[a-z_][a-z_0-9]*$/);assert.match(x.lastValue,/^-?[0-9]+$/);assert.equal(typeof x.isCalled,'boolean');
  const key=x.schema+'\0'+x.sequence;assert(prior<key);prior=key;
  return "SELECT pg_catalog.setval('"+x.schema+'.'+x.sequence+"'::regclass,"+x.lastValue+','+x.isCalled+');\n';
 }).join('');
 const stateSql=fs.readFileSync(path.join(root,'01-sequence-state.sql'),'utf8');assert.equal(stateSql,generated);
 assert.deepEqual(mv.map(x=>x.view),['customer_cancellation_stats','helper_cancellation_stats']);
 for(const x of mv){assert.equal(x.schema,'public');assert.equal(x.populated,true);assert.equal(x.rows,'0');assert.equal(x.sha256,hash(''));}
 const mvSql=fs.readFileSync(path.join(root,'02-materialized-view-population.sql'),'utf8');
 assert.equal(mvSql,'-- Fresh isolated candidate after schema and seeds; actual refresh, not historical log evidence.\nREFRESH MATERIALIZED VIEW public.customer_cancellation_stats;\nREFRESH MATERIALIZED VIEW public.helper_cancellation_stats;\n');
 return {seqBytes,mvBytes,stateSql,mvSql};
}
function compare(ref,out){
 const {seqBytes,mvBytes}=verify();
 for(const [name,pinned] of [['sequence-state.ndjson',seqBytes],['mv-state.ndjson',mvBytes]]){
  assert(fs.readFileSync(path.join(ref,name)).equals(pinned),'current reference differs: '+name);
  assert(fs.readFileSync(path.join(out,name)).equals(pinned),'candidate state differs: '+name);
 }
 return {kind:'partial-synthetic-candidate-counter-view-state-proof',sequenceStateExact:true,sequenceCount:813,materializedViewStateExact:true,materializedViewCount:2,
  sequenceStateSha256:expected['reference-sequence-state.ndjson'],materializedViewStateSha256:expected['reference-mv-state.ndjson'],
  // Only a partial schema/seed fixture until all source seed tables pass.
  finalSeedLayerComplete:false,seedReviewComplete:false,candidateBootstrapVerified:false,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);if(mode==='--emit'&&!args.length){const s=verify();process.stdout.write(s.stateSql+s.mvSql);}else if(mode==='--emit-sequences'&&!args.length)process.stdout.write(verify().stateSql);else if(mode==='--emit-view-refresh'&&!args.length)process.stdout.write(verify().mvSql);else if(mode==='--compare'&&args.length===2){const r=compare(...args);fs.writeFileSync(path.join(args[1],'final-state-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}else if(mode==='--verify'&&!args.length){verify();console.log(JSON.stringify({sequences:813,materializedViews:2,baselineActivationAuthorized:false}));}else throw Error('explicit final state command required');}
module.exports={verify,compare};
