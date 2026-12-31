'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../security/payrollWageActivation',()=>({dualWrite:true,strictRead:true}));
jest.mock('../services/scopeModel',()=>({resolveRestaurantAccess:jest.fn()}));
jest.mock('../services/permissionsService',()=>({getEffectivePermissions:jest.fn()}));
const {generateExplicitKeyring,encryptValue}=require('../utils/encryptionKeyring');
const fields=require('../security/payrollWageFields');
const {insertPayRunLines}=require('../services/restaurantPayRunLineWriter');
const audit=require('../services/payrollWageReadiness');
const controller=require('../controllers/restaurantPayrollController');
const admin=require('../controllers/adminRestaurantPayRunsController');
const payroll=require('../services/restaurantPayrollService');
const {resolveRestaurantAccess}=require('../services/scopeModel');
const {getEffectivePermissions}=require('../services/permissionsService');
const KEK='31'.repeat(32);
const env={OXSTEED_KEK:KEK,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:KEK,version:'payrollfixture'}))};
let oldKek,oldRing;
beforeAll(()=>{oldKek=process.env.OXSTEED_KEK;oldRing=process.env.OXSTEED_DEK_KEYRING;Object.assign(process.env,env);});
afterAll(()=>{for(const [key,value] of Object.entries({OXSTEED_KEK:oldKek,OXSTEED_DEK_KEYRING:oldRing}))if(value===undefined)delete process.env[key];else process.env[key]=value;});
beforeEach(()=>{resetMocks();resolveRestaurantAccess.mockResolvedValue({id:3,business_id:'fixture-business',effective_role:'owner',currency_code:'USD'});getEffectivePermissions.mockResolvedValue({permissions:new Set(['*'])});});
const encrypt=(id,wage)=>fields.encryptHourlyWage(id,wage,env);
const line=(id,wage,overrides={})=>({id:String(id),staff_user_id:'fixture-staff',staff_label:'Synthetic Staff',regular_hours:2,overtime_hours:0,doubletime_hours:0,total_pay_cents:1100,hourly_wage_cents_encrypted:encrypt(id,wage),...overrides});

test.each([null,0,1,-1,2147483647,-2147483648])('authenticated exact signed INTEGER or NULL: %s',wage=>{
 const ciphertext=encrypt('9007199254740993',wage);
 expect(ciphertext).toMatch(/^v2\.payroll-payrollfixture\./);
 expect(fields.decryptHourlyWage('9007199254740993',ciphertext,env)).toBe(wage);
 expect(encrypt('9007199254740993',wage)).not.toBe(ciphertext);
 expect(()=>fields.decryptHourlyWage('9007199254740994',ciphertext,env)).toThrow('review required');
});
test.each([undefined,false,NaN,Infinity,1.2,'','1e3','001',2147483648,-2147483649])('invalid stored domain is rejected: %s',value=>{
 expect(()=>encrypt(1,value)).toThrow('review required');
});
test('explicit wrapped payroll key only; no v1/unknown/malformed payload or legacy fallback',()=>{
 expect(()=>fields.encryptHourlyWage(1,0,{ENCRYPTION_KEY:KEK})).toThrow('review required');
 const wrong=encryptValue('hourly-wage-cents:v1:01',{...fields.CONTEXT,rowId:'1'},env);
 expect(()=>fields.decryptHourlyWage(1,wrong,env)).toThrow('review required');
 expect(()=>fields.hydratePayRunLine({id:1,hourly_wage_cents:500,hourly_wage_cents_encrypted:null})).toThrow('review required');
 expect(()=>fields.hydratePayRunLine({id:1,hourly_wage_cents:500,hourly_wage_cents_encrypted:'invalid'})).toThrow('review required');
 const old=fields.hydratePayRunLine({id:1,hourly_wage_cents:0,hourly_wage_cents_encrypted:'invalid'},{strict:false});
 expect(old).toEqual({id:1,hourly_wage_cents:0});
 expect(fields.payRunLineProjection('',{strict:false})).toBe('*');
 expect(fields.payRunLineProjection().split(', ')).not.toContain('hourly_wage_cents');
 expect(fields.payRunLineProjection('l',{includeWage:false})).not.toContain('hourly_wage_cents');
 expect(jest.requireActual('../security/payrollWageActivation')).toEqual({dualWrite:false,strictRead:false});
});
test('actual sole writer preallocates exact bigint ID, atomically persists original amounts and authenticated nullable wage',async()=>{
 const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:'9007199254740993'}]}).mockResolvedValue({rows:[]})};
 const original={staff_user_id:'fixture-staff',staff_label:'Synthetic',regular_hours:2,overtime_hours:0,doubletime_hours:0,
  hourly_wage_cents:0,regular_wages_cents:9,overtime_wages_cents:0,doubletime_wages_cents:0,wages_cents:9,
  meal_break_premium_cents:0,predictability_premium_cents:0,unpriced_premium_hours:0,gross_tips_cents:2,tip_out_cents:0,tip_in_cents:0,net_tips_cents:2,total_pay_cents:11};
 await insertPayRunLines(client,17,[original],3);
 expect(client.query.mock.calls[0][0]).toContain("pg_get_serial_sequence('public.restaurant_pay_run_lines','id')");
 const [sql,args]=client.query.mock.calls[1];expect(sql).toContain('id, hourly_wage_cents_encrypted');expect(args[6]).toBe(0);expect(args[18]).toBe(11);expect(args[19]).toBe(3);expect(args[22]).toBe('9007199254740993');expect(fields.decryptHourlyWage(args[22],args[23],env)).toBe(0);
 const disabled={query:jest.fn()};expect(await fields.stagePayRunLineWage(disabled,null,{dualWrite:false,env:{}})).toBeNull();expect(disabled.query).not.toHaveBeenCalled();
});
test('actual admin controller and same-user pay stub decrypt only exact authorized rows; serialize no cipher',async()=>{
 const fixture=line(7,0);
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM restaurant_pay_runs'))return{rows:[{id:17,restaurant_id:3,period_from:'2026-01-01',period_to:'2026-01-08',status:'finalized',totals:{currency:'JPY'},currency_code:'JPY'}]};
  if(sql.includes('FROM restaurant_pay_run_lines')){expect(sql).not.toMatch(/SELECT\s+\*|(?:^|, )hourly_wage_cents(?:,|\sFROM)/);expect(params[0]).toBe(17);return{rows:[fixture]};}
  return{rows:[]};
 });
 const res={json:jest.fn()},next=jest.fn();
 await admin.getPayRun({params:{payRunId:'17'}},res,next);expect(next).not.toHaveBeenCalled();
 const result=res.json.mock.calls[0][0].payRun.lines[0];expect(result.hourly_wage_cents).toBe(0);expect(result).not.toHaveProperty('hourly_wage_cents_encrypted');
 const stub=await payroll.getMyPayStub(3,17,'fixture-staff');
 expect(stub.line.hourly_wage_cents).toBe(0);expect(stub.pay_run.totals).toEqual({currency:'JPY'});
 expect(mockQuery.mock.calls.find(([sql])=>sql.includes('staff_user_id = $2'))[1]).toEqual([17,'fixture-staff']);
});
test('actual getPayRunWithLines refuses corrupt row without returning the raw ciphertext or guessed wage',async()=>{
 const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:17,restaurant_id:3}]}).mockResolvedValue({rows:[line(7,500,{id:'8'})]})};
 await expect(controller._getPayRunWithLines(client,3,17)).rejects.toMatchObject({code:'payroll_wage_encryption_unavailable'});
 expect(client.query).toHaveBeenCalledTimes(2);
});
test.each([[null,'pay_run_missing_wages'],['corrupt','payroll_wage_encryption_unavailable']])('actual finalize fails closed for %s before payroll update',async(wage,code)=>{
 mockQuery.mockImplementation(async(sql)=>{
  if(sql.includes('FROM restaurant_pay_runs'))return{rows:[{id:17,restaurant_id:3,status:'draft'}]};
  if(sql.includes('FROM restaurant_pay_run_lines')){
   if(/^SELECT id,hourly_wage_cents,/.test(sql))return{rows:[{id:'7',hourly_wage_cents:wage==='corrupt'?0:wage,hourly_wage_cents_encrypted:wage==='corrupt'?'bad':encrypt(7,wage)}]};
   return{rows:[wage==='corrupt'?line(7,0,{hourly_wage_cents_encrypted:'bad'}):line(7,wage)]};
  }
  return{rows:[]};
 });
 const next=jest.fn(),res={json:jest.fn()};await controller.finalizePayRun({params:{restaurantId:'3',payRunId:'17'},user:{id:'fixture-owner'}},res,next);
 expect(next.mock.calls[0][0]).toMatchObject({code});expect(res.json).not.toHaveBeenCalled();
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE restaurant_pay_runs'))).toBe(false);
 expect(mockQuery.mock.calls.find(([sql])=>sql.includes('FROM restaurant_pay_run_lines'))[0]).toContain('FOR SHARE');
});
test('strict maker-checker approval rejects corrupt locked wage before approval mutation',async()=>{
 const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:17,status:'finalized',finalized_by:'maker'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:7,hourly_wage_cents_encrypted:'bad'}]})};
 await expect(controller._approvePayRunTx(client,{restaurantId:3,payRunId:17,approverUserId:'checker'})).rejects.toMatchObject({code:'payroll_wage_encryption_unavailable'});
 expect(client.query.mock.calls.at(-1)[0]).toContain('FOR SHARE');expect(client.query.mock.calls.some(([sql])=>/^UPDATE restaurant_pay_runs/i.test(sql.trim()))).toBe(false);
});
test('source-off gate prevents applying sweep even if explicit synthetic key exists',async()=>{
 const db={query:jest.fn(),connect:jest.fn()};
 await expect(audit.backfillPayrollWages(db,{apply:true,writerActive:false,env})).rejects.toThrow('disabled');
 expect(db.connect).not.toHaveBeenCalled();expect(db.query).not.toHaveBeenCalled();
});

test.each(['linkPayRunPayout','recordPayRunDisbursement'])('strict %s rejects corrupted wage inside existing run transaction before any payout attribution',async(handler)=>{
 const run={id:17,restaurant_id:3,status:'finalized',currency_code:'USD',approved_by:'checker',totals:{total_pay_cents:1100}};
 mockQuery.mockImplementation(async(sql)=>{
  if(sql.includes('FROM restaurant_pay_runs WHERE'))return{rows:[run]};
  if(sql.includes('FROM restaurant_payouts WHERE'))return{rows:[{id:'fixture-payout',status:'completed',currency_code:'USD',amount_cents:1100}]};
  if(sql.includes('FROM restaurant_pay_run_lines')&&sql.includes('FOR UPDATE'))return{rows:[{id:7,staff_user_id:'employee',staff_label:'Synthetic',total_pay_cents:1100}]};
  if(sql.includes('FROM restaurant_pay_run_lines')&&sql.includes('FOR SHARE'))return{rows:[{id:'7',hourly_wage_cents_encrypted:'v2.bad'}]};
  if(sql.includes('SUM('))return{rows:[{linked:0}]};
  return{rows:[]};
 });
 const next=jest.fn(),res={json:jest.fn()};
 await controller[handler]({params:{restaurantId:'3',payRunId:'17'},user:{id:'owner'},body:{payoutId:'fixture-payout',payRunLineId:7,amountCents:1100,method:'bank_transfer'}},res,next);
 expect(next.mock.calls[0][0]).toMatchObject({code:'payroll_wage_encryption_unavailable'});
 expect(mockQuery.mock.calls.some(([sql])=>/^(?:INSERT INTO restaurant_pay_run_(?:payout_links|disbursements)|UPDATE restaurant_pay_runs)/i.test(sql.trim()))).toBe(false);
 expect(mockQuery.mock.calls.map(([sql])=>sql)).toContain('ROLLBACK');
});
test.each([[500,501],[null,0],[0,null],[-1,-2]])('strict approval rejects authenticated but noncongruent retained wage %s / %s',async(raw,cipher)=>{
 const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:17,status:'finalized',finalized_by:'maker'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:7,hourly_wage_cents:raw,hourly_wage_cents_encrypted:encrypt(7,cipher)}]})};
 await expect(controller._approvePayRunTx(client,{restaurantId:3,payRunId:17,approverUserId:'checker'})).rejects.toMatchObject({code:'payroll_wage_encryption_unavailable'});
 expect(client.query.mock.calls.at(-1)[0]).toContain('FOR SHARE');
 expect(client.query.mock.calls.some(([sql])=>/^UPDATE restaurant_pay_runs/i.test(sql.trim()))).toBe(false);
});
test('actual finalize rejects authenticated stale rate before status mutation',async()=>{
 mockQuery.mockImplementation(async(sql)=>{
  if(sql.includes('FROM restaurant_pay_runs'))return{rows:[{id:17,restaurant_id:3,status:'draft'}]};
  if(/^SELECT id,hourly_wage_cents,/.test(sql))return{rows:[{id:'7',hourly_wage_cents:500,hourly_wage_cents_encrypted:encrypt(7,501)}]};
  if(sql.includes('FROM restaurant_pay_run_lines'))return{rows:[line(7,501)]};
  return{rows:[]};
 });
 const next=jest.fn(),res={json:jest.fn()};await controller.finalizePayRun({params:{restaurantId:'3',payRunId:'17'},user:{id:'fixture-owner'}},res,next);
 expect(next.mock.calls[0][0]).toMatchObject({code:'payroll_wage_encryption_unavailable'});
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE restaurant_pay_runs'))).toBe(false);
});
test('strict maker-checker still approves a correctly authenticated historic signed wage without changing any amounts',async()=>{
 const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:17,status:'finalized',finalized_by:'maker'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:7,hourly_wage_cents:-1,hourly_wage_cents_encrypted:encrypt(7,-1)}]}).mockResolvedValueOnce({rows:[{id:17,status:'finalized',approved_by:'checker'}]})};
 expect(await controller._approvePayRunTx(client,{restaurantId:3,payRunId:17,approverUserId:'checker'})).toEqual({id:17,status:'finalized',approved_by:'checker'});
 expect(client.query.mock.calls.at(-1)[1]).toEqual([17,'checker']);
});
test('full census distinguishes missing, matching, wrong binding, and drift without exposing values',async()=>{
 const proofRows=[
  {id:'1',hourly_wage_cents:null,hourly_wage_cents_encrypted:encrypt(1,null)},
  {id:'2',hourly_wage_cents:0,hourly_wage_cents_encrypted:null},
  {id:'3',hourly_wage_cents:3,hourly_wage_cents_encrypted:encrypt(4,3)},
  {id:'4',hourly_wage_cents:-1,hourly_wage_cents_encrypted:encrypt(4,-2)},
 ];
 const query=jest.fn(async(sql,params)=>{
  if(sql.includes('SELECT id,hourly_wage_cents'))return{rows:proofRows.filter(r=>params[0]===null||BigInt(r.id)>BigInt(params[0])).slice(0,params[1])};
  if(sql.includes('COUNT(*)'))return{rows:[{count:String(proofRows.length)}]};
  return{rows:[]};
 });
 const db={connect:async()=>({query,release(){}})};
 const report=await audit.verifyPayrollWages(db,{batchSize:1,env,writerActive:true});
 expect(report).toMatchObject({checked:4,matching:1,missing:1,invalid:1,mismatch:1,strictReadReady:false,snapshotTotal:'4'});
 expect(query.mock.calls[0][0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 expect(query.mock.calls.at(-1)[0]).toBe('COMMIT');
 expect(JSON.stringify(report)).not.toContain('hourly_wage_cents');
});
test('retired but authentic payroll generation cannot attest current coverage',async()=>{
 const retiredCipher=encrypt(7,500);
 const oldPayroll=JSON.parse(env.OXSTEED_DEK_KEYRING).find(entry=>entry.purpose==='payroll');
 const nextRing=generateExplicitKeyring({newKekHex:KEK,version:'payrollnew'});
 const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...nextRing,{...oldPayroll,status:'retired'}])};
 expect(fields.decryptHourlyWage(7,retiredCipher,rotated)).toBe(500);
 const query=jest.fn(async(sql,params)=>{
  if(sql.includes('SELECT id,hourly_wage_cents'))return{rows:params[0]===null?[{id:'7',hourly_wage_cents:500,hourly_wage_cents_encrypted:retiredCipher}]:[]};
  if(sql.includes('COUNT(*)'))return{rows:[{count:'1'}]};
  return{rows:[]};
 });
 const report=await audit.verifyPayrollWages({connect:async()=>({query,release(){}})},{env:rotated,writerActive:true});
 expect(report).toMatchObject({checked:1,matching:1,retired:1,strictReadReady:false});
 const entry=require('../security/encryptedColumns').ENCRYPTED_COLUMNS.find(e=>e.table==='public.restaurant_pay_run_lines');
 expect(require('../security/encryptedColumns').contextFor(entry,{id:'7'})).toEqual({...fields.CONTEXT,rowId:'7'});
});
test('runtime writer coverage and exact strict projection match classified schema; no new direct wage writers',()=>{
 const fs=require('fs'),path=require('path');
 const server=path.resolve(__dirname,'..');
 const inserts=[],updates=[];
 const walk=dir=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})){const abs=path.join(dir,e.name);if(e.isDirectory())walk(abs);else if(/\.[jt]s$/.test(e.name)){const source=fs.readFileSync(abs,'utf8'),rel=path.relative(server,abs);if(/INSERT\s+INTO\s+(?:public\.)?restaurant_pay_run_lines\b/i.test(source))inserts.push(rel);if(/UPDATE\s+(?:public\.)?restaurant_pay_run_lines\b/i.test(source))updates.push(rel);}}};
 for(const dir of ['controllers','services','jobs','routes','security','utils'])walk(path.join(server,dir));
 expect(inserts).toEqual(['services/restaurantPayRunLineWriter.js']);
 expect(updates).toEqual(['services/restaurantRetentionService.js']);
 const retention=fs.readFileSync(path.join(server,updates[0]),'utf8');expect(retention).toMatch(/UPDATE restaurant_pay_run_lines\s+SET staff_label = \$3/);
 const readiness=fs.readFileSync(path.join(server,'services/payrollWageReadiness.js'),'utf8');expect(readiness).toContain('SET ${CIPHER}=$1');
 expect(readiness).toContain('hourly_wage_cents IS NOT DISTINCT FROM $3::integer');
 const registry=require('../security/dataClassificationRegistry.json').tables['public.restaurant_pay_run_lines'];
 expect(registry.hourly_wage_cents[1]).toBe('plaintext-debt');expect(registry.hourly_wage_cents_encrypted.slice(0,2)).toEqual(['S2','encrypted']);
 expect(new Set(fields.payRunLineProjection('',{strict:true}).split(', '))).toEqual(new Set(Object.keys(registry).filter(k=>k!=='hourly_wage_cents')));
});
