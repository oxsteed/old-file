'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const c=require('./migration-baseline-active-units.cjs'),{__testOnly:j}=require('./migration-baseline-synthetic-journal.cjs');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640');
const raw=fs.readFileSync(path.join(root,'active-unit-manifest.json'));
const PIN='2270e9aa2ba7d616edf88c5ee0e7845368e68ace998c5ec52376e23ea5b80fdc';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
let v;
const op='12345678-1234-1234-1234-123456789abc',target='a'.repeat(64),history=require('../server/services/logicalMigrationCatalog').MANIFEST_SHA256;
test('27 actual source-only logical unit bytes compile exactly to pinned manifest',()=>{
 v=c.verifySyntheticUnits(raw,PIN);assert.equal(v.units.length,27);assert.equal(v.units[0].id,'schema-01-pre-data');assert.equal(v.units[26].id,'exact-sequence-state');
 for(const u of v.units)assert.equal(hash(u.bytes),u.sha256);
 assert.throws(()=>c.verifySyntheticUnits(Buffer.concat([raw,Buffer.from('\n')]),PIN),/HASH/);
});
function fixture({failAt=-1,proof=true,fresh=true}={}){
 const calls=[];const adapter={classifyFresh:async()=>({isolatedSynthetic:true,legacyRows:0,journalPresent:!fresh,appObjectCount:0,targetIdentity:target}),execute:async s=>{calls.push(s);if(calls.length===failAt)throw Error('unknown commit');return s.includes('RETURNING 1;')?1:undefined;},independentProof:async()=>({allNativeParityVerified:proof,legacyRows:0,unitCount:27,targetIdentity:target,operationId:op,receiptSha256:'b'.repeat(64)}),readCompletedJournal:async()=>({header:{state:'complete',manifestSha256:v.manifest.sha256,operationId:op,targetIdentity:target,validationReceiptSha256:'b'.repeat(64)},legacyRows:0,journalOwnerOnly:true,units:v.units.map(x=>({ordinal:x.ordinal,unitId:x.id,sha256:x.sha256,operationId:op,status:'applied'}))})};
 return{calls,adapter};
}
const run=f=>j.runSyntheticJournal({adapter:f.adapter,verified:v,targetIdentity:target,historicalManifestSha256:history,operationId:op});
test('fresh fixture journals genuine unit bytes only, completion needs independent proof',async()=>{
 const f=fixture(),r=await run(f);assert.equal(f.calls.length,30);assert.equal(r.genuineLegacyMarkers,0);assert.equal(r.baselineActivationAuthorized,false);
 assert.match(f.calls[2],/INSERT INTO oxsteed_baseline_control.unit VALUES\(1,/);
 assert.match(f.calls.at(-1),/state='complete'/);
 const p=fixture({proof:false});await assert.rejects(run(p),/INDEPENDENT_PROOF/);assert.equal(p.calls.length,29);
});
test('unknown commit never retried or marked complete, preexisting journal refused',async()=>{
 const f=fixture({failAt:5});await assert.rejects(run(f),/unknown commit/);assert.equal(f.calls.length,5);assert(!f.calls.some(s=>s.includes("SET state='complete'")));
 const p=fixture({fresh:false});await assert.rejects(run(p),/FRESH_SCOPE/);assert.equal(p.calls.length,0);
 const u={...v.units[0],bytes:Buffer.from('COMMIT;')};u.sha256=hash(u.bytes);assert.throws(()=>j.unitSql(u,op),/TRANSACTION_BOUNDARY/);
});
