'use strict';
const fs=require('node:fs'),path=require('node:path');
const {generateExplicitKeyring,encryptValue}=require('../utils/encryptionKeyring');
const {FIELDS,ENC_FIELDS,binding,encode,decode,requireExplicitKeys,backfillLegacyUserBackground,verifyLegacyUserBackground}=require('../security/legacyUserBackgroundArchive');
const {parseArgs}=require('../scripts/legacyUserBackgroundArchive');
const {ENCRYPTED_COLUMNS,contextFor}=require('../security/encryptedColumns');
const {classifyColumn}=require('../security/dataClassification');
const { _internals:{sweepColumn} }=require('../services/encryptionRotationSweeper');
const key='23'.repeat(32),env={OXSTEED_KEK:key};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:key,version:'archivefixture'}));
const next={OXSTEED_KEK:'35'.repeat(32)};
const originalEntries=JSON.parse(env.OXSTEED_DEK_KEYRING);
const {wrapDek,unwrapDek}=require('../utils/encryptionKeyring');
next.OXSTEED_DEK_KEYRING=JSON.stringify([
 ...JSON.parse(JSON.stringify(generateExplicitKeyring({newKekHex:next.OXSTEED_KEK,version:'archivev2'}))),
 ...originalEntries.map(x=>({...x,status:'retired',wrapped:wrapDek(Buffer.from(next.OXSTEED_KEK,'hex'),x.keyId,x.purpose,unwrapDek(Buffer.from(key,'hex'),x.keyId,x.purpose,x.wrapped))})),
]);
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C='cccccccc-cccc-4ccc-8ccc-cccccccccccc',D='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const raw='  Fixture-Candidate / A  ';
function projected({id=A,eligible=true,active=true,candidate=raw,providerReport=null,archived=true}={}){
 return {id,eligible,active,background_check_id:candidate,background_check_report_id:providerReport,
 archived_user_id:archived?id:null,background_check_id_encrypted:archived?encode(id,FIELDS[0],candidate,env):null,
 background_check_report_id_encrypted:archived?encode(id,FIELDS[1],providerReport,env):null};
}
test('typed null, empty and exact opaque whitespace remain distinct and authenticated, row/field/purpose AAD',()=>{
 const a=encode(A,FIELDS[0],raw,env);
 expect(decode(A,FIELDS[0],a,env)).toBe(raw);
 expect(a).not.toContain(raw);
 expect(decode(A,FIELDS[1],encode(A,FIELDS[1],null,env),env)).toBeNull();
 expect(decode(A,FIELDS[1],encode(A,FIELDS[1],'',env),env)).toBe('');
 expect(()=>decode(B,FIELDS[0],a,env)).toThrow();
 expect(()=>decode(A,FIELDS[1],a,env)).toThrow();
 expect(()=>decode(A,FIELDS[0],encryptValue(' null ',binding(A,FIELDS[0]),env),env)).toThrow();
 expect(()=>encode(A,FIELDS[0],undefined,env)).toThrow();
 expect(()=>decode(A,FIELDS[0],null,env)).toThrow();
});
test('owner apply/verify require explicit KEK+wrapped nonbootstrap key before SQL; no BI required',async()=>{
 const db={query:jest.fn().mockResolvedValue({rows:[{missing:0}]})};
 const fallback={...env,OXSTEED_KEK:undefined,ENCRYPTION_KEY:key};
 for(const bad of [{OXSTEED_KEK:key},fallback,{}]){
   await expect(backfillLegacyUserBackground(db,{apply:true,env:bad})).rejects.toThrow();
   await expect(verifyLegacyUserBackground(db,{env:bad})).rejects.toThrow();
 }
 expect(db.query).not.toHaveBeenCalled();
 expect(await backfillLegacyUserBackground(db,{env:{}})).toMatchObject({mode:'dry-run',remaining:0});
 const keyProof=requireExplicitKeys(env);
 expect(keyProof).toEqual({keyringMode:'explicit-wrapped',kekSource:'OXSTEED_KEK',activeBackgroundKeyId:'background-archivefixture',retiredBackgroundKeyIds:[]});
 expect(JSON.stringify(keyProof)).not.toContain(key);
 expect(await backfillLegacyUserBackground(db,{apply:true,env})).toMatchObject({keyProof,remaining:0});
 expect(()=>parseArgs(['--apply'])).toThrow();
 expect(()=>parseArgs(['--apply','--ack-derived-only','--batch-size','501'])).toThrow();
});
function snapshotDb(rows){
 const query=jest.fn(async sql=>{
  if(sql.startsWith('BEGIN')||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[]};
  if(sql.includes('transaction_timestamp() AS snapshot_as_of'))return {rows:[{snapshot_as_of:new Date('2026-12-27T00:00:00Z')}]};
  return {rows};
 });
 return {query};
}
test('verifier counts eligible active/retained, null-only, unresolved ineligible and incomplete scans; never returns IDs or values',async()=>{
 const rows=[
  projected(),projected({id:B,active:false,candidate:null,providerReport:'retained-fixture'}),
  projected({id:C,candidate:null,providerReport:null,archived:false}),
  projected({id:D,eligible:false,active:false,archived:false,candidate:'unresolved-fixture'}),
 ];
 const db=snapshotDb(rows);
 const report=await verifyLegacyUserBackground(db,{env,batchSize:5,maxBatches:1});
 expect(report).toMatchObject({complete:true,eligibleActive:2,eligibleRetainedDeleted:1,eligibleBothNull:1,authenticatedArchives:2,
   unresolvedDeletedOrIneligibleWithValues:1,zeroArchiveCoverageDebt:false});
 expect(JSON.stringify(report)).not.toContain(A);expect(JSON.stringify(report)).not.toContain(raw);
 expect(report.verifiedCipherKeyIds).toEqual(['background-archivefixture']);
 expect(report.snapshotAsOf).toBe('2026-12-27T00:00:00.000Z');
 expect(db.query.mock.calls[0][0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 expect(db.query.mock.calls.at(-1)[0]).toBe('COMMIT');
 const partial=await verifyLegacyUserBackground(snapshotDb(rows.slice(0,1)),{env,batchSize:1,maxBatches:1});
 expect(partial).toMatchObject({complete:false,zeroArchiveCoverageDebt:false});
 const verified=await verifyLegacyUserBackground(snapshotDb(rows.slice(0,3)),{env,batchSize:5,maxBatches:1});
 expect(verified.zeroArchiveCoverageDebt).toBe(true);
 const invalid=await verifyLegacyUserBackground(snapshotDb([{...rows[0],background_check_report_id_encrypted:rows[1].background_check_report_id_encrypted}]),{env,batchSize:2,maxBatches:1});
 expect(invalid).toMatchObject({invalidArchives:1,zeroArchiveCoverageDebt:false});
});
test('registered rotation authenticates retired null envelope before changing key and leaves tampered binding untouched',async()=>{
 const previous={...process.env};
 try{
  Object.assign(process.env,next);
  const entry=ENCRYPTED_COLUMNS.find(x=>x.table==='public.user_legacy_background_identity'&&x.column===ENC_FIELDS[1]);
  const old=encode(A,FIELDS[1],null,env);
  expect(contextFor(entry,{user_id:A})).toEqual(binding(A,FIELDS[1]));
  const updates=[];
  const db={query:jest.fn(async(sql,params)=>{
   if(sql.includes('SELECT'))return {rows:[{user_id:A,[entry.column]:old},{user_id:B,[entry.column]:old}]};
   if(sql.includes('UPDATE')){updates.push(params);return{rowCount:1};}
   throw Error('unexpected SQL');
  })};
  const result=await sweepColumn(db,entry,{batchSize:3,maxBatches:1,delayMs:0,dryRun:false});
  expect(result).toMatchObject({converted:1,errors:1});
  expect(updates).toHaveLength(1);expect(updates[0][1]).toBe(old);expect(updates[0][2]).toBe(A);
  expect(updates[0][0]).toMatch(/^v2\.background-archivev2\./);
  expect(decode(A,FIELDS[1],updates[0][0],next)).toBeNull();
 }finally{process.env={...previous};}
});
test('explicit dormant source references remain enumerated, no application sidecar consumer; registry old debt retained',()=>{
 const root=path.resolve(__dirname,'..'),sourceReferences=[],sidecarReferences=[];
 function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){
  if(['node_modules','__tests__','migrations','scripts','coverage'].includes(item.name))continue;
  const full=path.join(dir,item.name);if(item.isDirectory()){walk(full);continue;}
  if(!/\.(js|cjs)$/.test(item.name))continue;
  const rel=path.relative(root,full),source=fs.readFileSync(full,'utf8');
  if(/\b(?:background_check_id|background_check_report_id)\b/.test(source))sourceReferences.push(rel);
  if(/\buser_legacy_background_identity\b/.test(source))sidecarReferences.push(rel);
 }}
 walk(root);
 // The generation sidecar has a separate SERIAL background_checks FK with the
 // same identifier as the legacy users column. Enumerate it without relaxing
 // the exact scan, and fence its use to the successor-index SQL only.
 expect(sourceReferences.sort()).toEqual(['security/backgroundCandidateSuccessor.js','security/dataClassification.js','security/legacyUserBackgroundArchive.js','services/careers/backgroundChecks.js']);
 const successor=fs.readFileSync(path.join(root,'security/backgroundCandidateSuccessor.js'),'utf8');
 expect(successor.split('\n').filter(line=>/\bbackground_check_id\b/.test(line)).map(line=>line.trim())).toEqual([
  's.background_check_id::text AS successor_background_check_id,s.owner_user_id::text AS successor_owner_user_id,',
  "AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='background_check_id') AS sidecar_pk,",
  'LEFT JOIN public.background_candidate_successor_indexes s ON s.background_check_id=b.id',
  'LEFT JOIN public.background_candidate_successor_indexes s ON s.background_check_id=b.id WHERE b.id=$1::int FOR UPDATE OF b`,[row.id]);',
  '(background_check_id,owner_user_id,generation_id,checkr_candidate_id_blind_index) VALUES($1,$2,$3,$4) ON CONFLICT(background_check_id) DO NOTHING`,'
 ]);
 expect(successor.split('\n').filter(line=>/\bpublic\.users\b/.test(line)).map(line=>line.trim())).toEqual([
  'EXISTS(SELECT 1 FROM public.users u WHERE u.id=b.user_id) AS owner_exists,',
  "AND confrelid='public.users'::regclass AND contype='f' AND convalidated AND confdeltype='c'"
 ]);
 expect(successor).not.toMatch(/\bbackground_check_report_id\b/);
 expect(sidecarReferences.sort()).toEqual(['security/dataClassification.js','security/encryptedColumns.js','security/legacyUserBackgroundArchive.js']);
 for(const field of FIELDS){
  expect(classifyColumn('public.users',field,'varchar').protection).toBe('plaintext-debt');
  expect(classifyColumn('public.user_legacy_background_identity',field+'_encrypted','text').protection).toBe('encrypted');
 }
});

test('owner verification keeps one checked-out read-only snapshot and releases after failure',async()=>{
 const client=snapshotDb([projected()]);
 client.release=jest.fn();
 const pool={connect:jest.fn().mockResolvedValue(client),query:jest.fn()};
 expect((await verifyLegacyUserBackground(pool,{env,batchSize:2,maxBatches:1})).zeroArchiveCoverageDebt).toBe(true);
 expect(pool.query).not.toHaveBeenCalled();expect(client.release).toHaveBeenCalledTimes(1);
 client.query.mockImplementation(async sql=>{if(sql.startsWith('SELECT')&&!sql.includes('snapshot_as_of'))throw Error('synthetic failed read');if(sql.includes('snapshot_as_of'))return{rows:[{snapshot_as_of:new Date()}]};return{rows:[]};});
 await expect(verifyLegacyUserBackground(pool,{env})).rejects.toThrow();
 expect(client.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');expect(client.release).toHaveBeenCalledTimes(2);
});
