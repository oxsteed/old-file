'use strict';
const {before,test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const catalog=require('../server/services/logicalMigrationCatalog');
const order=require('../server/migrationOrder');
const source=require('./historical-migration-inventory.cjs');
const manifestBytes=fs.readFileSync(source.MANIFEST);
let entries,legacy,history;
before(()=>{
  history=source.inventoryFromGit(process.cwd());
  const input=history.map(e=>e.gitBlob).join('\n')+'\n';
  const batch=execFileSync('git',['cat-file','--batch'],{input,maxBuffer:16*1024*1024});
  let offset=0;
  entries=history.map(e=>{
    const header=batch.indexOf(10,offset);
    assert.equal(batch.subarray(offset,header).toString('ascii'),e.gitBlob+' blob '+e.bytes);
    const bytes=batch.subarray(header+1,header+1+e.bytes);
    offset=header+1+e.bytes+1;
    return {filename:e.filename,bytes};
  });
  assert.equal(offset,batch.length);
  legacy=catalog.fromSqlEntries({sqlEntries:entries,manifestBytes});
});
const code=(code)=>({code});
const row=(e,status='applied',checksum=e.sha256)=>({filename:e.filename,status,checksum});

test('complete legacy catalog uses exact old runner order and all 1640 verified SQL checksums',()=>{
  assert.equal(legacy.files.length,1640);
  assert.deepEqual(legacy.files.map(e=>e.filename),order.sortMigrationFiles(entries.map(e=>e.filename)));
  assert.deepEqual(legacy.files.map(e=>e.sha256),history.map(e=>e.sha256));
  const reversed=catalog.fromSqlEntries({sqlEntries:[...entries].reverse(),manifestBytes});
  assert.deepEqual(reversed.files,legacy.files);
});
test('empty, existing and partially upgraded ledger assessment creates no fake markers',()=>{
  const empty=catalog.assessLegacyLedger(legacy,[]);
  assert.equal(empty.pending,1640);assert.equal(empty.applied,0);assert.equal(empty.schemaComplete,false);
  const rows=legacy.files.map(e=>row(e)), snapshot=JSON.stringify(rows);
  const full=catalog.assessLegacyLedger(legacy,rows);
  assert.equal(full.applied,1640);assert.equal(full.checksumVerified,1640);assert.equal(full.allChecksumsVerified,true);
  assert.equal(JSON.stringify(rows),snapshot);
  const partial=catalog.assessLegacyLedger(legacy,rows.slice(0,1600));
  assert.equal(partial.applied,1600);assert.equal(partial.pending,40);assert.equal(partial.schemaComplete,false);
});
test('legacy NULL applied checksum explicitly unverified; reviewed failed terminal may retry',()=>{
  const rows=legacy.files.slice(0,100).map(e=>row(e));
  rows[0]=row(legacy.files[0],'applied',null);
  rows.push(row(legacy.files[100],'failed'));
  const result=catalog.assessLegacyLedger(legacy,rows);
  assert.equal(result.legacyUnverified,1);assert.equal(result.checksumVerified,99);
  assert.equal(result.failed,1);assert.equal(result.plan[0].disposition,'legacy-applied-unverified');
  assert.equal(result.plan[100].disposition,'retry-reviewed');
  assert.equal(result.allChecksumsVerified,false);
  assert.throws(()=>catalog.assessLegacyLedger(legacy,[row(legacy.files[0],'failed',null)]),code('MIGRATION_LEDGER_FAILED_UNVERIFIED'));
});
test('unknown commit, stale checksum, unknown/duplicate/out-of-order rows refuse',()=>{
  assert.throws(()=>catalog.assessLegacyLedger(legacy,[row(legacy.files[0],'applying')]),code('MIGRATION_LEDGER_UNKNOWN_COMMIT'));
  assert.throws(()=>catalog.assessLegacyLedger(legacy,[row(legacy.files[0],'applied','f'.repeat(64))]),code('MIGRATION_LEDGER_CHECKSUM_CHANGED'));
  assert.throws(()=>catalog.assessLegacyLedger(legacy,[row(legacy.files[1])]),code('MIGRATION_LEDGER_NONCONTIGUOUS'));
  assert.throws(()=>catalog.assessLegacyLedger(legacy,[row(legacy.files[0]),row(legacy.files[0])]),code('MIGRATION_LEDGER_DUPLICATE'));
  assert.throws(()=>catalog.assessLegacyLedger(legacy,[{filename:'20300101000000_unknown.sql',status:'applied',checksum:'a'.repeat(64)}]),code('MIGRATION_LEDGER_UNEXPECTED'));
  assert.throws(()=>catalog.assessLegacyLedger({files:legacy.files},[]),code('MIGRATION_CATALOG_UNVERIFIED'));
});
test('new exact ordered timestamp tail allowed, history removal/rewrite or duplicate tail blocked',()=>{
  const extra={filename:'20261229125400_new_fixture.sql',bytes:Buffer.from('SELECT 1;\n')};
  const extended=catalog.fromSqlEntries({sqlEntries:[...entries,extra],manifestBytes});
  assert.equal(extended.files.length,1641);
  assert.throws(()=>catalog.assessLegacyLedger(extended,[...legacy.files.map(e=>row(e)),row(extended.files.at(-1),'applied',null)]),code('POST_CUTOFF_LEDGER_UNVERIFIED'));
  assert.throws(()=>catalog.fromSqlEntries({sqlEntries:entries.slice(1),manifestBytes}),code('HISTORICAL_MIGRATION_MISSING'));
  const changed=[...entries];changed[0]={...changed[0],bytes:Buffer.from('SELECT 1;\n')};
  assert.throws(()=>catalog.fromSqlEntries({sqlEntries:changed,manifestBytes}),code('HISTORICAL_SQL_HASH'));
  assert.throws(()=>catalog.fromSqlEntries({sqlEntries:[...entries,extra,{...extra,filename:'20261229125400_duplicate.sql'}],manifestBytes}),code('POST_CUTOFF_ORDER_OR_DUPLICATE'));
  assert.throws(()=>catalog.fromSqlEntries({sqlEntries:[...entries,{...extra,filename:'20261229125400_Illegal.sql'}],manifestBytes}),code('POST_CUTOFF_INVALID_FILENAME'));
  assert.throws(()=>catalog.fromSqlEntries({sqlEntries:entries,manifestBytes:Buffer.concat([manifestBytes,Buffer.from(' ')])}),code('HISTORICAL_MANIFEST_HASH'));
});
test('baseline activation always refused even for empty ledger or caller-supplied catalog',()=>{
  for(const mode of ['fresh','baseline','baseline-proven',true,null]) {
    assert.throws(()=>catalog.fromSqlEntries({sqlEntries:entries,manifestBytes,mode}),code('MIGRATION_BASELINE_DISABLED'));
    assert.throws(()=>catalog.assessLegacyLedger(legacy,[],{mode}),code('MIGRATION_BASELINE_DISABLED'));
  }
});

test('reference receipt requires cutoff-complete genuine checksum markers and no tail applied',()=>{
  const reference=require('./migration-baseline-reference-evidence.cjs');
  const rows=legacy.files.map(e=>row(e));
  assert.deepEqual(reference.assessExactReference(legacy,rows),{historicalApplied:1640,historicalChecksumVerified:1640,tailPending:0});
  assert.throws(()=>reference.assessExactReference(legacy,rows.slice(0,-1)),code('reference_ledger_not_exact_cutoff'));
  const incomplete=rows.slice();incomplete[0]=row(legacy.files[0],'applied',null);
  assert.throws(()=>reference.assessExactReference(legacy,incomplete),code('reference_ledger_not_exact_cutoff'));
  const extra={filename:'20261229125400_new_fixture.sql',bytes:Buffer.from('SELECT 1;\n')};
  const extended=catalog.fromSqlEntries({sqlEntries:[...entries,extra],manifestBytes});
  assert.equal(reference.assessExactReference(extended,rows).tailPending,1);
  assert.throws(()=>reference.assessExactReference(extended,[...rows,row(extended.files.at(-1))]),code('reference_ledger_not_exact_cutoff'));
});
