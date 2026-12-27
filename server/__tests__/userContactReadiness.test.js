'use strict';
const { generateExplicitKeyring } = require('../utils/encryptionKeyring');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { verifyUserContactReadiness, reindexVerifiedUserContactBatch, explicitContactKeyState } = require('../services/userContactReadiness');
const { parseArgs, runWithPool } = require('../scripts/userContactReadiness');
const kek = 'c'.repeat(64), previous = 'a'.repeat(64);
const env = { OXSTEED_KEK: kek, OXSTEED_DEK_KEYRING: JSON.stringify(generateExplicitKeyring({ newKekHex:kek, oldEncryptionKeyHex:previous, version:'readiness1' })), OXSTEED_BLIND_INDEX_KEY:'d'.repeat(64) };
const oldIndexEnv = { ...env, OXSTEED_BLIND_INDEX_KEY:'e'.repeat(64) };
const bootstrapEnv = { ENCRYPTION_KEY:previous, OXSTEED_BLIND_INDEX_KEY:env.OXSTEED_BLIND_INDEX_KEY };
const state = explicitContactKeyState(env);
const time = new Date('2026-12-26T20:01:00Z');
const run = { id:'7', mode:'sweep', errors:0, created_at:new Date('2026-12-26T20:00:00Z'), snapshot_at:time, report:{ mode:'sweep',keyring:{mode:'explicit-wrapped',kekSource:'OXSTEED_KEK',activeKeyIds:{contact:state.contactKeyId}}, plaintextSecrets:{surfaces:{userContactBlindIndexes:{errors:0,remainingPlaintext:0,converted:2}}} } };
function row({email='fixture@example.test',phone=null,keys=env,id=generateUserId()}={}) { return {...userContactColumns(id,{email,phone},keys),deleted_at:null}; }
function fakePool(fixtures,options={}) {
 const sorted=[...fixtures].sort((a,b)=>a.id.localeCompare(b.id));
 const query=jest.fn(async(sql,params)=>{
  if(sql.startsWith('BEGIN')||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[]};
  if(sql.includes('FROM encryption_rotation_runs'))return {rows:options.run===null?[]:[options.run||run]};
  if(sql.includes('COUNT(*)::bigint AS all_rows'))return {rows:[{all_rows:String(options.total??sorted.length),active_rows:String(options.total??sorted.length),deleted_rows:'0',active_unclassified:String(options.unclassified||0),classification_mismatched:String(options.mismatched||0)}]};
  if(sql.includes('FROM users WHERE deleted_at IS NULL'))return {rows:sorted.filter(r=>!params[0]||r.id>params[0]).slice(0,params[1])};
  if(sql.startsWith('UPDATE users'))return {rowCount:options.updateCount??1};
  throw new Error('private synthetic error must not escape');
 });
 const release=jest.fn();return {query,release,connect:jest.fn(async()=>({query,release}))};
}
function noData(report, fixtures) {const out=JSON.stringify(report);for(const row of fixtures){expect(out).not.toContain(row.id);expect(out).not.toContain(row.email);expect(out).not.toContain(row.email_encrypted);expect(out).not.toContain(row.email_blind_index);}expect(out).not.toContain(kek);expect(out).not.toContain(env.OXSTEED_BLIND_INDEX_KEY);}

test('complete consistent read-only census proves persisted current sweep, verifies every row, no payload leaks',async()=>{
 const fixtures=[row({phone:'+15551234567'}),row({email:'second@example.test'})];const pool=fakePool(fixtures);const result=await verifyUserContactReadiness(pool,{sweepRunId:'7',batchSize:1,env});expect(result).toMatchObject({ready:true,censusComplete:true,batches:2,activationChanged:false,keys:{contactKeyId:state.contactKeyId,blindIndexKeySource:'dedicated'},counts:{active_rows:'2',integrity:{activeRows:'2'},nonActiveGeneration:{email:'0',phone:'0'}}});noData(result,fixtures);expect(pool.query.mock.calls[0][0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');expect(pool.query.mock.calls.at(-1)[0]).toBe('COMMIT');expect(pool.release).toHaveBeenCalledTimes(1);expect(pool.query.mock.calls.map(([sql])=>sql).some(sql=>/^UPDATE|^INSERT|^DELETE/.test(sql))).toBe(false);
});

test.each([['missing persisted sweep',null],['dry run',{...run,mode:'dry-run'}],['nonzero errors',{...run,errors:1}],['missing user contact surface',{...run,report:{...run.report,plaintextSecrets:{surfaces:{}}}}],['stale sweep',{...run,created_at:new Date('2026-12-24T20:00:00Z')}],['active key changed',{...run,report:{...run.report,keyring:{...run.report.keyring,activeKeyIds:{contact:'different'}}}}]])('%s refuses before census',async(_,sweep)=>{
 const pool=fakePool([row()],{run:sweep});const result=await verifyUserContactReadiness(pool,{sweepRunId:'7',env});expect(result.ready).toBe(false);expect(result.censusComplete).toBe(false);expect(pool.query.mock.calls.some(([sql])=>sql.includes('FROM users'))).toBe(false);expect(pool.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');
});

test('missing explicit owner keys never calls pool or accepts bootstrap-derived keyring',async()=>{const pool=fakePool([]);await expect(verifyUserContactReadiness(pool,{sweepRunId:'7',env:bootstrapEnv})).rejects.toMatchObject({code:'contact_readiness_explicit_keys_required'});expect(pool.connect).not.toHaveBeenCalled();});

test('non-null stale blind index, wrong owner ciphertext, retired generation, classification and empty census refuse activation proof',async()=>{
 const stale=row({keys:oldIndexEnv}),wrong=row(),other=row({email:'another@example.test'}),retired=row({email:'retired@example.test',keys:bootstrapEnv});wrong.email_encrypted=other.email_encrypted;
 const result=await verifyUserContactReadiness(fakePool([stale,wrong,retired],{unclassified:1,mismatched:2}),{sweepRunId:'7',env});expect(result).toMatchObject({ready:false,censusComplete:true,counts:{integrity:{email:{indexMismatch:'1',corrupt:'1'}},nonActiveGeneration:{email:'1'}}});expect(result.reasons).toEqual(expect.arrayContaining(['email_indexMismatch','email_corrupt','email_non_active_generation','active_user_classification_missing','user_classification_mismatch']));noData(result,[stale,wrong,retired]);
 const empty=await verifyUserContactReadiness(fakePool([]),{sweepRunId:'7',env});expect(empty).toMatchObject({ready:false,censusComplete:true,reasons:['empty_contact_census']});
});

test('census count disagreement fails closed with rollback and no misleading report',async()=>{const pool=fakePool([row()],{total:2});await expect(verifyUserContactReadiness(pool,{sweepRunId:'7',env})).rejects.toMatchObject({code:'contact_readiness_census_incomplete'});expect(pool.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');expect(pool.release).toHaveBeenCalledTimes(1);});

test('dry-run and apply only repair authenticated matching ciphertext blind indexes with full CAS',async()=>{
 const valid=row({phone:'+15551234567',keys:oldIndexEnv}),corrupt=row(),other=row({email:'other@example.test'});corrupt.email_encrypted=other.email_encrypted;
 let pool=fakePool([valid,corrupt]);let report=await runWithPool(pool,{mode:'--reindex-dry-run',batchSize:1,maxBatches:4},env);expect(report.report.counts).toMatchObject({scanned:'2',wouldUpdate:'1',updated:'0',unverified:'1'});expect(pool.query.mock.calls.some(([sql])=>sql.startsWith('UPDATE'))).toBe(false);noData(report,[valid,corrupt]);
 pool=fakePool([valid,corrupt],{updateCount:0});report=await runWithPool(pool,{mode:'--reindex-apply',batchSize:2,maxBatches:4},env);const q=pool.query.mock.calls.find(([sql])=>sql.startsWith('UPDATE'));expect(q[0]).toContain('email_encrypted IS NOT DISTINCT FROM $6');expect(q[0]).toContain('email_blind_index IS NOT DISTINCT FROM $8');expect(q[0]).toContain('deleted_at IS NULL');expect(q[1].slice(2)).toEqual([valid.id,valid.email,valid.phone,valid.email_encrypted,valid.phone_encrypted,valid.email_blind_index,valid.phone_blind_index]);expect(report.report.counts).toMatchObject({scanned:'2',wouldUpdate:'1',updated:'0',skippedConcurrent:'1',unverified:'1'});expect(report.report.reindexComplete).toBe(false);noData(report,[valid,corrupt]);
});

test('bounded apply never pretends the remaining rows were checked, current rows skipped and actual updated counted',async()=>{const fixtures=[row({keys:oldIndexEnv}),row({email:'current@example.test'})];const pool=fakePool(fixtures);const result=await runWithPool(pool,{mode:'--reindex-apply',batchSize:1,maxBatches:1},env);expect(result.report.censusComplete).toBe(false);expect(result.report.sweepProofIssued).toBe(false);expect(result.exitCode).toBe(1);const final=await runWithPool(fakePool(fixtures),{mode:'--reindex-apply',batchSize:2,maxBatches:3},env);expect(final.report.counts).toMatchObject({scanned:'2',alreadyCurrent:'1',wouldUpdate:'1',updated:'1'});expect(final.report.reindexComplete).toBe(true);expect(final.report.sweepProofIssued).toBe(false);});

test('operator CLI rejects unknown, duplicate, malformed or implicit modes without connecting',()=>{expect(parseArgs(['--verify-only','--sweep-run-id','7','--batch-size','10'])).toMatchObject({mode:'--verify-only',sweepRunId:'7',batchSize:10});expect(parseArgs(['--reindex-apply','--max-batches','5'])).toMatchObject({mode:'--reindex-apply',maxBatches:5});for(const args of [[],['--verify-only'],['--verify-only','--sweep-run-id','0'],['--reindex-dry-run','--batch-size','0'],['--verify-only','--sweep-run-id','7','--sweep-run-id','8'],['--verify-only','--sweep-run-id','7','--max-batches','1'],['--reindex-apply','--sweep-run-id','7'],['--reindex-apply','--unknown','1']])expect(()=>parseArgs(args)).toThrow('contact_readiness_usage');});
