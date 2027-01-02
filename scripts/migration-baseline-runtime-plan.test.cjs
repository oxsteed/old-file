'use strict';
const test=require('node:test'),{before,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const logical=require('../server/services/logicalMigrationCatalog'),layoutApi=require('../server/services/migrationRuntimeLayout'),p=require('../server/services/migrationBaselineRuntimePlan');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const mf=path.resolve(__dirname,'../docs/migration-consolidation/historical-migration-inventory-1640.json');
let dir,archive,tail,combined,split,manifest;
before(()=>{
 dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-layout-test-'));archive=path.join(dir,'history');tail=path.join(dir,'tail');fs.mkdirSync(archive);fs.mkdirSync(tail);
 const history=logical.parseHistoricalManifest(fs.readFileSync(mf));
 const raw=cp.execFileSync('git',['cat-file','--batch'],{input:history.map(x=>x.gitBlob).join('\n')+'\n',maxBuffer:16*1024*1024});
 let i=0;for(const e of history){const end=raw.indexOf(10,i);assert.equal(raw.subarray(i,end).toString(),e.gitBlob+' blob '+e.bytes);const bytes=raw.subarray(end+1,end+1+e.bytes);assert.equal(sha(bytes),e.sha256);fs.writeFileSync(path.join(archive,e.filename),bytes);i=end+2+e.bytes;}assert.equal(i,raw.length);
 combined=layoutApi.loadLayout({legacyDir:archive,manifestFile:mf});
 fs.writeFileSync(path.join(tail,'20261229125400_synthetic_tail.sql'),'SELECT 1;\n');split=layoutApi.loadLayout({legacyDir:archive,tailDir:tail,manifestFile:mf});
 const rawManifest=Buffer.from(JSON.stringify({version:1,kind:'fresh-baseline-unit-manifest',cutoffFilename:logical.CUTOFF,historicalManifestSha256:logical.MANIFEST_SHA256,baselineActivationAuthorized:false,units:[{ordinal:1,id:'schema-first',sha256:'a'.repeat(64)},{ordinal:2,id:'seed-first',sha256:'b'.repeat(64)}]}));
 manifest=p.parsePinnedUnitManifest(rawManifest,sha(rawManifest));
});
after(()=>fs.rmSync(dir,{recursive:true,force:true}));
function census(extra={}){return {legacyLedgerPresent:false,legacyRows:[],baselineJournalPresent:false,journalHeader:null,journalRows:[],userSchemaObjectCount:0,...extra};}
const row=e=>({filename:e.filename,checksum:e.sha256,status:'applied'});
test('frozen combined directory and exact split archive have same legacy history; tail is genuine',()=>{
 assert.equal(combined.history.length,1640);assert.equal(combined.tail.length,0);assert.equal(split.tail.length,1);
 assert.deepEqual(combined.history,split.history);
 assert.equal(split.readSql(split.tail[0].filename),'SELECT 1;\n');
 assert.throws(()=>split.readSql('../invalid'),{code:'LAYOUT_UNKNOWN_FILE'});
 fs.appendFileSync(path.join(tail,split.tail[0].filename),'-- changed\n');
 assert.throws(()=>split.readSql(split.tail[0].filename),{code:'LAYOUT_SQL_CHANGED_AFTER_VERIFY'});
 fs.writeFileSync(path.join(tail,split.tail[0].filename),'SELECT 1;\n');
 const first=combined.history[0].filename;fs.copyFileSync(path.join(archive,first),path.join(tail,first));
 assert.throws(()=>layoutApi.loadLayout({legacyDir:archive,tailDir:tail,manifestFile:mf}),{code:'LAYOUT_MIXED_HISTORICAL_TAIL'});
 fs.unlinkSync(path.join(tail,first));
});
test('legacy partial/existing cannot opt in fresh; empty ledger plus app schema refuses',()=>{
 const partial=census({legacyLedgerPresent:true,legacyRows:combined.history.slice(0,1600).map(row),userSchemaObjectCount:100});
 const r=p.classifyDatabase({layout:combined,snapshot:partial});assert.equal(r.classification,'partial-existing-legacy');assert.equal(r.legacy.pending,40);
 assert.throws(()=>p.classifyDatabase({layout:combined,snapshot:partial,requestedMode:'fresh-baseline',unitManifest:manifest}),{code:'BASELINE_FORBIDDEN_EXISTING_LEGACY_LEDGER'});
 assert.equal(p.classifyDatabase({layout:combined,snapshot:census()}).classification,'empty-legacy-install');
 assert.throws(()=>p.classifyDatabase({layout:combined,snapshot:census({legacyLedgerPresent:true,userSchemaObjectCount:3})}),{code:'EMPTY_LEDGER_NONEMPTY_SCHEMA_REFUSED'});
 const f=p.classifyDatabase({layout:split,snapshot:census(),unitManifest:manifest,requestedMode:'fresh-baseline'});assert.equal(f.activeFreshUnits,3);assert.equal(f.baselineActivationAuthorized,false);
});
test('fresh journal proof does not fabricate legacy history or authorize production, old mode refused',()=>{
 const id='c'.repeat(64),operationId='00000000-0000-0000-0000-000000000001';
 const header={epoch:'1640-v1',manifestSha256:manifest.sha256,cutoffFilename:logical.CUTOFF,historicalManifestSha256:logical.MANIFEST_SHA256,targetIdentity:id,operationId,authority:'synthetic-only',state:'complete',validationReceiptSha256:'d'.repeat(64)};
 const rows=manifest.units.map(u=>({ordinal:u.ordinal,unitId:u.id,sha256:u.sha256,operationId,status:'applied'}));
 const snap=census({legacyLedgerPresent:true,legacyRows:split.tail.map(row),baselineJournalPresent:true,journalHeader:header,journalRows:rows,targetIdentity:id,userSchemaObjectCount:1000,legacyWriterConnectDenied:true,runtimeAppJournalWriteDenied:true,runtimeAppSchemaCreateDenied:true,runtimeAppMigrationWriteDenied:true,nativeCatalogAclVerified:true,independentReceiptSha256:header.validationReceiptSha256,journalOwnerOnly:true});
 assert.throws(()=>p.classifyDatabase({layout:split,snapshot:snap,unitManifest:manifest}),{code:'LEGACY_RUNTIME_MUST_NOT_OPEN_BASELINE_DATABASE'});
 const ok=p.classifyDatabase({layout:split,snapshot:snap,unitManifest:manifest,requestedMode:'fresh-baseline'});
 assert.equal(ok.classification,'baseline-synthetic-proof-only');assert.equal(ok.genuineHistoricalMarkers,0);assert.equal(ok.logicalHistoricalSatisfied,1640);assert.equal(ok.tail.genuineTailApplied,1);assert.equal(ok.runtimeActivationAllowed,false);
 const mixed={...snap,legacyRows:[row(combined.history[0]),...snap.legacyRows]};
 assert.throws(()=>p.classifyDatabase({layout:split,snapshot:mixed,unitManifest:manifest,requestedMode:'fresh-baseline'}),{code:'BASELINE_MIXED_LEGACY_OR_UNKNOWN_TAIL'});
 const unknown={...snap,journalRows:[{...rows[0],status:'applying'}]};
 assert.throws(()=>p.classifyDatabase({layout:split,snapshot:unknown,unitManifest:manifest,requestedMode:'fresh-baseline'}),{code:'BASELINE_UNIT_UNKNOWN_COMMIT_OR_FAILED'});
 const wrong={...snap,targetIdentity:'e'.repeat(64)};assert.throws(()=>p.classifyDatabase({layout:split,snapshot:wrong,unitManifest:manifest,requestedMode:'fresh-baseline'}),{code:'BASELINE_TARGET_IDENTITY_MISMATCH'});
 const fence={...snap,legacyWriterConnectDenied:false};assert.equal(p.classifyDatabase({layout:split,snapshot:fence,unitManifest:manifest,requestedMode:'fresh-baseline'}).classification,'baseline-incomplete-or-fence-unverified');
});

test('synthetic tail uses genuine exact marker only and lost intent ack is not retried',async()=>{
 const t=require('./migration-baseline-synthetic-tail.cjs').__testOnly,op='00000000-0000-0000-0000-000000000001',target='c'.repeat(64);
 const header={epoch:'1640-v1',manifestSha256:manifest.sha256,cutoffFilename:logical.CUTOFF,historicalManifestSha256:logical.MANIFEST_SHA256,targetIdentity:target,operationId:op,authority:'synthetic-only',state:'complete',validationReceiptSha256:'d'.repeat(64)};
 const journalRows=manifest.units.map(u=>({ordinal:u.ordinal,unitId:u.id,sha256:u.sha256,operationId:op,status:'applied'}));
 const existing=()=>census({legacyLedgerPresent:true,baselineJournalPresent:true,journalHeader:header,journalRows,targetIdentity:target,userSchemaObjectCount:1,legacyWriterConnectDenied:true,runtimeAppJournalWriteDenied:true,runtimeAppSchemaCreateDenied:true,runtimeAppMigrationWriteDenied:true,nativeCatalogAclVerified:true,independentReceiptSha256:header.validationReceiptSha256,journalOwnerOnly:true});
 let rows=[],calls=[];
 const adapter={readSnapshot:async()=>({...existing(),legacyRows:rows}),execute:async sql=>{calls.push(sql);if(calls.length===1)rows=[{...row(split.tail[0]),status:'applying'}];else rows=[row(split.tail[0])];return 1;}};
 const a=await t.runSyntheticTail({layout:split,unitManifest:manifest,adapter});assert.equal(a.newTailUnitsApplied,1);assert.equal(a.genuineHistoricalMarkers,0);assert.equal(calls.length,2);assert.match(calls[0],/INSERT INTO public._migrations/);assert.match(calls[1],/SELECT 1;/);
 assert.equal((await t.runSyntheticTail({layout:split,unitManifest:manifest,adapter})).newTailUnitsApplied,0);assert.equal(calls.length,2);
 rows=[];const lost={readSnapshot:adapter.readSnapshot,execute:async sql=>{calls.push(sql);rows=[{...row(split.tail[0]),status:'applying'}];throw Error('lost intent acknowledgement');}};
 await assert.rejects(t.runSyntheticTail({layout:split,unitManifest:manifest,adapter:lost}),/lost intent acknowledgement/);assert.equal(calls.length,3);
 await assert.rejects(t.runSyntheticTail({layout:split,unitManifest:manifest,adapter}),{code:'BASELINE_TAIL_UNKNOWN_COMMIT'});assert.equal(calls.length,3);
});

test('reviewed real outer transactions preserve exact source marker checksum and reject unknown wrappers',()=>{
 const {atomicBody}=require('./migration-baseline-synthetic-tail.cjs').__testOnly;
 const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
 for(const filename of ['20261230174831_calendar_proposal_delivery.sql','20261230174832_consulting_reminder_revision.sql','20261230174833_business_reminder_claim.sql','20261230174834_direct_reminder_revision.sql','20261231055900_business_no_show_notice_retry.sql','20261231110056_support_shift_templates_break_catalog.sql']){
  const sql=fs.readFileSync(path.join(__dirname,'../server/migrations',filename),'utf8');
  const unit={filename,sha256:sha(sql)};
  assert.equal(atomicBody(sql,unit),sql.slice(7,-8));
  assert.throws(()=>atomicBody(sql+'-- changed\n',{...unit,sha256:sha(sql+'-- changed\n')}),{code:'TAIL_REVIEWED_WRAPPER_HASH'});
 }
 const filename='20270101014550_qr_export_operational_price_attempts.sql';
 const qr=fs.readFileSync(path.join(__dirname,'../server/migrations',filename),'utf8');
 const preamble='-- Preserve every legacy $1 purchase and its original Stripe reference.\n'+
  '-- A reviewed operational rate applies only to a newly pinned export.\n';
 const pinned='69ab3b874b897209de4efb423f872efaaf5b53a6f3304c1f63cd34f12fa4b4e5';
 assert.equal(sha(qr),pinned);
 assert.ok(qr.startsWith(preamble+'BEGIN;\n')&&qr.endsWith('COMMIT;\n'));
 assert.equal(atomicBody(qr,{filename,sha256:pinned}),preamble+qr.slice(preamble.length+7,-8));
 for(const changed of [qr.replace('legacy $1','legacy $2'),qr.replace('BEGIN;','START TRANSACTION;'),qr.replace('COMMIT;','ROLLBACK;'),qr.replace('ALTER TABLE','COMMIT;\nALTER TABLE')]){
  assert.throws(()=>atomicBody(changed,{filename,sha256:sha(changed)}),{code:'TAIL_REVIEWED_WRAPPER_HASH'});
 }
 for(const [f,digest] of [
  ['20270101113011_marketplace_refund_evidence.sql','3c0d69006d3d2b95b57325d1d057b50eba2cac2415d14ff0776d86bdcdfeb864'],
  ['20270101113020_delivery_expired_checkout_retry.sql','1e388563717014257f5dbc4c9a5722a36c7fbbbccec2f411a164d1482a844ee5'],
  ['20270101113021_marketplace_line_refund_allocation.sql','5fa8a910e720a5450115f4f6354a236bb5b3389dc3ccf50c6efc3136fbfff621']
 ]){
  const sql=fs.readFileSync(path.join(__dirname,'../server/migrations',f),'utf8');
  assert.equal(sha(sql),digest);
  const at=sql.indexOf('BEGIN;\n');
  assert.ok(at>=0&&sql.endsWith('COMMIT;\n'));
  assert.equal(atomicBody(sql,{filename:f,sha256:digest}),sql.slice(0,at)+sql.slice(at+7,-8));
  assert.throws(()=>atomicBody(sql+'-- changed\n',{filename:f,sha256:sha(sql+'-- changed\n')}),{code:'TAIL_REVIEWED_WRAPPER_HASH'});
 }
 assert.throws(()=>atomicBody(qr,{filename:'20990101000000_unknown.sql',sha256:pinned}),{code:'TAIL_TRANSACTION_BOUNDARY'});
 const unknown='BEGIN;\nSELECT 1;\nCOMMIT;\n';
 assert.throws(()=>atomicBody(unknown,{filename:'20990101000000_unknown.sql',sha256:sha(unknown)}),{code:'TAIL_TRANSACTION_BOUNDARY'});
});


test('every current genuine tail migration is admissible to the source-exact synthetic atomic runner',()=>{
 const {atomicBody,sqlUnit}=require('./migration-baseline-synthetic-tail.cjs').__testOnly;
 const layout=layoutApi.loadLayout({legacyDir:path.resolve(__dirname,'../server/migrations'),manifestFile:mf});
 assert.ok(layout.tail.length>0);
 const op='00000000-0000-0000-0000-000000000001';
 const units=p.freshTailUnits(layout);
 assert.deepEqual(units.flat(),layout.tail);
 assert.equal(layout.tail.length-units.length,75);
 assert.ok(27+units.length<100,'current source must stay below the fresh logical-unit cap');
 for(const files of units){
   const statement=sqlUnit(layout,files,op);
   let cursor=0;
   for(const unit of files){
    const body=atomicBody(layout.readSql(unit.filename),unit);
    assert.ok(body.length>0,unit.filename);
    assert.ok(statement.intent.includes(unit.sha256),unit.filename+' intent checksum');
    assert.ok(statement.apply.includes(unit.sha256),unit.filename+' apply checksum');
    const at=statement.apply.indexOf(body,cursor);
    assert.ok(at>=cursor,unit.filename+' exact body in runner order');
    cursor=at+body.length;
   }
   assert.match(statement.intent,new RegExp('IF affected <> '+files.length+' THEN'));
   assert.match(statement.apply,new RegExp('IF affected <> '+files.length+' THEN'));
   assert.match(statement.apply,/^BEGIN;\n/);
   assert.match(statement.apply,/\nCOMMIT;$/);
   assert.throws(()=>sqlUnit(layout,[...files],op),{code:'TAIL_IDENTITY'});
 }
});

test('fresh groups require exact source bytes and complete per-file evidence',()=>{
 const current=layoutApi.loadLayout({legacyDir:path.resolve(__dirname,'../server/migrations'),manifestFile:mf});
 const files=p.freshTailUnits(current).find(unit=>unit.length>1);
 const tailDir=fs.mkdtempSync(path.join(dir,'reviewed-'));
 const read=()=>layoutApi.loadLayout({legacyDir:archive,tailDir,manifestFile:mf});
 for(const file of files)fs.writeFileSync(path.join(tailDir,file.filename),current.readSql(file.filename));
 const layout=read(),rows=files.map(row);
 const report=p.assessTail(layout,rows);
 assert.equal(report.appliedUnits,1);
 assert.equal(report.genuineTailApplied,files.length);
 assert.equal(report.tailComplete,true);
 assert.throws(()=>p.assessTail(layout,rows.slice(1)),{code:'BASELINE_TAIL_PARTIAL_GROUP'});
 assert.throws(()=>p.assessTail(layout,[...rows,rows[0]]),{code:'BASELINE_MIXED_LEGACY_OR_UNKNOWN_TAIL'});
 for(const [override,code] of [
  [{status:'applying'},'BASELINE_TAIL_UNKNOWN_COMMIT'],
  [{status:'failed'},'BASELINE_TAIL_PARTIAL_GROUP'],
  [{checksum:'0'.repeat(64)},'BASELINE_TAIL_CHECKSUM_OR_STATUS']
 ]){
  assert.throws(()=>p.assessTail(layout,[{...rows[0],...override},...rows.slice(1)]),{code});
 }
 const changed=path.join(tailDir,files[1].filename);
 fs.appendFileSync(changed,'-- altered\n');
 assert.throws(()=>p.freshTailUnits(read()),{code:'BASELINE_TAIL_GROUP_MISMATCH'});
 fs.unlinkSync(changed);
 assert.throws(()=>p.freshTailUnits(read()),{code:'BASELINE_TAIL_GROUP_MISMATCH'});
});

test('unreviewed future files stay separate and 100 active units still refuse admission',()=>{
 const tailDir=fs.mkdtempSync(path.join(dir,'future-'));
 const add=i=>{
  const stamp=new Date(Date.UTC(2099,0,1,0,0,i)).toISOString().replace(/\D/g,'').slice(0,14);
  fs.writeFileSync(path.join(tailDir,stamp+'_future.sql'),'SELECT 1;\n');
 };
 const classify=()=>p.classifyDatabase({
  layout:layoutApi.loadLayout({legacyDir:archive,tailDir,manifestFile:mf}),
  snapshot:census(),unitManifest:manifest,requestedMode:'fresh-baseline'
 });
 for(let i=0;i<97;i++)add(i);
 assert.equal(classify().activeFreshUnits,99);
 add(97);
 assert.throws(classify,{code:'BASELINE_ACTIVE_UNIT_LIMIT'});
});
