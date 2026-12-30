'use strict';
const {readHistoricalSource}=require('./migration-baseline-archive-source.cjs');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/seed');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const expectedHash='76bc813a5f9aa9a184fafd8bdaca6402b6348c6fbe14080f5115a1a894836d31';
const expected=Object.freeze({corporate_permissions:'51',credit_limit_reference_rates:'50',credit_sanctions_list_sources:'7',customer360_queues:'3',fee_rules:'6',franchise_programs:'1',growth_grants:'6',growth_programs:'3',logistics_lanes:'8',logistics_parcel_config:'19',markets:'1',planned_need_templates:'8',pricing_overrides:'24',site_links:'1',team_job_roles:'4',team_roles:'5',wholesale_listings:'2',writing_assistant_settings:'1'});
function verify(){
 const data=fs.readFileSync(path.join(root,'02-reviewed-static-reference.sql'));
 const m=JSON.parse(fs.readFileSync(path.join(root,'manifest-stage-two.json')));
 assert.equal(hash(data),expectedHash);assert.equal(m.sha256,expectedHash);
 assert.equal(m.sourceCommit,'2c44de09ce9ed4d49badb0d20fd84199bde87da7');assert.equal(m.activationAuthorized,false);
 assert.deepEqual(m.tables.map(t=>t.table).sort(),Object.keys(expected));
 for(const t of m.tables){
  assert.equal(t.rows,expected[t.table]);
  const old=readHistoricalSource(m.sourceCommit,t.sourceMigration,t.sourceSha256);
  assert.equal(hash(old),t.sourceSha256);
  const statement=old.toString('utf8').match(new RegExp('^INSERT INTO '+t.table+'\\s*\\([\\s\\S]*?;','m'))[0];
  assert.equal(hash(statement),t.sourceStatementSha256);
  assert(statement.includes('VALUES'));
  let transformed=statement.replace(/\nON CONFLICT[\s\S]*?;$/,t.table==='pricing_overrides'?'\n;':';').replace('INSERT INTO '+t.table,'INSERT INTO public.'+t.table);
  if(t.table==='logistics_lanes'){assert.equal((transformed.match(/::freight_option\[\]/g)||[]).length,8);transformed=transformed.replaceAll('::freight_option[]','::public.freight_option[]');}
  assert.equal(hash(transformed),t.candidateStatementSha256);assert(data.includes(transformed));
 }
 return data;
}
function projection(raw){
 const rows=JSON.parse(raw);assert.deepEqual(rows.map(x=>x.table),Object.keys(expected));
 for(const r of rows){assert.equal(r.rows,expected[r.table]);assert.equal(r.generatedTimestampInLocalReplay,true);assert.match(r.sha256,/^[0-9a-f]{64}$/);}
 return rows;
}
function compare(ref,out){
 verify();
 const read=(p,n)=>fs.readFileSync(path.join(p,n));
 const a=projection(read(ref,'seed-stage-two.json')),b=projection(read(out,'seed-stage-two.json'));
 assert.deepEqual(a,b,'second reviewed source seed projection differs');
 return {kind:'partial-synthetic-static-seed-second-batch-proof',verifiedAdditionalSourceSeedTables:18,verifiedAdditionalSourceSeedRows:200,
 sourceSeedProjectionSha256:hash(JSON.stringify(a)),seedReviewComplete:false,sequenceStateVerified:false,materializedViewPopulationVerified:false,candidateBootstrapVerified:false,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);if(mode==='--verify'&&!args.length){verify();console.log(JSON.stringify({verifiedSourceSeedTables:18,baselineActivationAuthorized:false}));}else if(mode==='--emit'&&!args.length)process.stdout.write(verify());else if(mode==='--verify-reference'&&args.length===1)console.log(JSON.stringify({tableCount:projection(fs.readFileSync(path.join(args[0],'seed-stage-two.json'))).length}));else if(mode==='--compare'&&args.length===2){const r=compare(...args);fs.writeFileSync(path.join(args[1],'seed-stage-two-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}else throw Error('explicit second seed stage command required');}
module.exports={verify,projection,compare,expected};
