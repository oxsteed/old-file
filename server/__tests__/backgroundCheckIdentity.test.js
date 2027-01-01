'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {mockQuery,resetMocks}=require('./setup');
const {routeQueries}=require('./helpers/sqlRouter');
jest.unmock('../utils/transaction');
jest.mock('node-fetch',()=>jest.fn());
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const fetch=require('node-fetch');
const {sendNotification}=require('../services/notificationService');
const controller=require('../controllers/verificationController');
const {FIELDS,STORAGE,CANDIDATE,encodeField,candidateIndex,legacyIntegrity,strictValue,binding,requireExplicitBackgroundKeys}=require('../security/backgroundCheckIdentity');
const {parseArgs}=require('../scripts/backgroundCheckBackfill');
const {verifyBackgroundChecks,backfillBackgroundChecks}=require('../security/backgroundCheckBackfill');
const {classifyColumn}=require('../security/dataClassification');
const {ENCRYPTED_COLUMNS,contextFor}=require('../security/encryptedColumns');
const {decryptValue,generateExplicitKeyring,wrapDek,PURPOSES,bootstrapKeyId}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'21'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'42'.repeat(32),CHECKR_WEBHOOK_SECRET:'fixture-signing-secret'};
// Legacy bootstrap writer compatibility above remains intentional; owner and
// strict cutover tests use an explicit wrapped synthetic keyring.
const explicitEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.OXSTEED_KEK,version:'fixtureexplicit'}))};
const oldEnv={...process.env};
const USER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',ID=7,CAND='Candidate-a/B',REPORT='Report-Fixture';
beforeEach(()=>{resetMocks();jest.clearAllMocks();process.env={...oldEnv,...env};});
afterEach(()=>{process.env={...oldEnv};});
function row(id=ID,values=[CAND,'Invite-FIX',null]){
 const r={id,user_id:USER};
 for(let i=0;i<FIELDS.length;i++)Object.assign(r,{[FIELDS[i]]:values[i]},encodeField(id,FIELDS[i],values[i],env));
 return r;
}
function webhook({id='event-synthetic',candidateId=CAND,reportId=REPORT,createdAt=new Date().toISOString(),signature}={}){
 const body=Buffer.from(JSON.stringify({id,created_at:createdAt,type:'report.completed',data:{object:{id:reportId,candidate_id:candidateId,adjudication:'clear'}}}));
 return {body,headers:{'x-checkr-signature':signature||crypto.createHmac('sha256',env.CHECKR_WEBHOOK_SECRET).update(body).digest('hex')}};
}
function response(){return {json:jest.fn()};}
function baseRoutes(prior=row()){
 return [
  [/INSERT INTO webhook_event_receipts/,{rows:[{id:1}]}],
  [/FROM background_checks[\s\S]*FOR UPDATE/,(_sql,args)=>{expect(args[0]).toBe(CAND);return {rows:prior?[prior]:[]};}],
  [/UPDATE background_checks/,(_sql,args)=>{expect(args[4]).toBe(ID);expect(args[0]).toBe(REPORT);expect(strictValue({id:ID,checkr_report_id_encrypted:args[1],checkr_report_id_present:args[2]},FIELDS[2],env)).toBe(REPORT);return {rows:[{user_id:USER}]};}],
  [/SELECT preferred_language FROM users/,{rows:[{preferred_language:'en'}]}],
 ];
}
test('exact candidate BI, including case/punctuation/spacing/empty vs null; row/field AAD and marker verification',()=>{
 const first=row();expect(candidateIndex(CAND,env)).toMatch(/^[a-f0-9]{64}$/);
 for(const other of [CAND.toLowerCase(),CAND+' ',CAND.replace('/',''),'',null])expect(candidateIndex(other,env)).not.toBe(first.checkr_candidate_id_blind_index);
 expect(candidateIndex('',env)).not.toBeNull();
 expect(legacyIntegrity(first,CANDIDATE,env)).toBe(CAND);
 expect(strictValue(first,CANDIDATE,env)).toBe(CAND);
 expect(strictValue(first,FIELDS[2],env)).toBeNull();
 expect(()=>legacyIntegrity({...first,id:99},CANDIDATE,env)).toThrow();
 expect(()=>legacyIntegrity({...first,checkr_candidate_id_encrypted:first.checkr_invitation_id_encrypted},CANDIDATE,env)).toThrow();
 expect(()=>legacyIntegrity({...first,checkr_candidate_id_blind_index:candidateIndex(CAND.toLowerCase(),env)},CANDIDATE,env)).toThrow();
 expect(()=>strictValue({...first,checkr_report_id_present:null},FIELDS[2],env)).toThrow();
 expect(()=>strictValue({...first,checkr_candidate_id_present:false},CANDIDATE,env)).toThrow();
 expect(()=>candidateIndex(CAND,{})).toThrow();
});
test('initiation preflights keys and actual controller writes candidate, invitation and explicit null report in one INSERT',async()=>{
 const calls=routeQueries(mockQuery,[
  [/SELECT email, first_name, last_name, phone, zip_code/, {rows:[{email:'fixture@example.invalid',first_name:'Fixture',last_name:'Person'}]}],
  [/SELECT id FROM background_checks/, {rows:[]}],
  [/nextval\(pg_get_serial_sequence/, {rows:[{id:ID}]}],
  [/INSERT INTO background_checks/, (sql,args)=>{
    expect(args.slice(0,2)).toEqual([ID,USER]);
    const columns=sql.match(/INSERT INTO background_checks\(id,user_id,status,([^)]*)\)/)[1].split(',');
    const saved={id:ID,...Object.fromEntries(columns.map((k,i)=>[k,args[i+2]]))};
    expect(legacyIntegrity(saved,CANDIDATE,env)).toBe(CAND);
    expect(strictValue(saved,FIELDS[1],env)).toBe('Invite-FIX');
    expect(strictValue(saved,FIELDS[2],env)).toBeNull();
    return {rows:[]};
  }],
 ]);
 fetch.mockResolvedValueOnce({ok:true,json:async()=>({data:{id:CAND}})}).mockResolvedValueOnce({ok:true,json:async()=>({data:{id:'Invite-FIX'}})});
 const res=response(),next=jest.fn();
 await controller.initiateBackgroundCheck({user:{id:USER}},res,next);
 expect(next).not.toHaveBeenCalled();expect(res.json).toHaveBeenCalledWith(expect.objectContaining({status:'invited'}));
 expect(fetch).toHaveBeenCalledTimes(2);expect(calls.some(c=>c.sql.includes('INSERT INTO background_checks'))).toBe(true);
 fetch.mockClear();delete process.env.OXSTEED_BLIND_INDEX_KEY;delete process.env.ENCRYPTION_KEY;
 await controller.initiateBackgroundCheck({user:{id:USER}},response(),next);
 expect(next).toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
});
test('signed report locks exact candidate/watermark, atomically persists receipt+projections, notification after COMMIT',async()=>{
 const calls=routeQueries(mockQuery,baseRoutes());
 process.env.BACKGROUND_CHECK_STRICT_READ='true'; // hard gate cannot be switched by env.
 sendNotification.mockImplementationOnce(async()=>{expect(calls.at(-1).sql).toBe('COMMIT');});
 const res=response(),next=jest.fn();
 await controller.checkrWebhook(webhook(),res,next);
 expect(next).not.toHaveBeenCalled();expect(res.json).toHaveBeenCalledWith({received:true});
 expect(calls[0].sql).toBe('BEGIN');expect(calls.at(-1).sql).toBe('COMMIT');
 const lock=calls.find(c=>c.sql.includes('FOR UPDATE'));expect(lock.sql).toContain('WHERE checkr_candidate_id=$1');
 expect(lock.sql).toContain('last_report_event_created_at <= $2::timestamptz');
 expect(calls.some(c=>c.sql.includes('UPDATE users SET background_check_status'))).toBe(true);
 expect(calls.some(c=>c.sql.includes('UPDATE helper_profiles SET is_background_checked'))).toBe(true);
 expect(calls.some(c=>c.sql.includes('INSERT INTO badges'))).toBe(true);
 expect(sendNotification).toHaveBeenCalledTimes(1);
});
test('crypto corruption rolls back receipt before mutation, exact retry succeeds; duplicate and old watermark no transition',async()=>{
 const invalid={...row(),checkr_report_id_present:true,checkr_report_id_encrypted:'invalid'};
 let calls=routeQueries(mockQuery,baseRoutes(invalid));
 let next=jest.fn();
 await controller.checkrWebhook(webhook(),response(),next);
 expect(next).toHaveBeenCalled();expect(calls.at(-1).sql).toBe('ROLLBACK');
 expect(calls.some(c=>c.sql.includes('UPDATE background_checks'))).toBe(false);expect(sendNotification).not.toHaveBeenCalled();
 calls=routeQueries(mockQuery,baseRoutes());next=jest.fn();
 await controller.checkrWebhook(webhook(),response(),next);expect(next).not.toHaveBeenCalled();expect(calls.at(-1).sql).toBe('COMMIT');
 sendNotification.mockClear();
 calls=routeQueries(mockQuery,[[/INSERT INTO webhook_event_receipts/,{rows:[]}]]);
 let res=response();await controller.checkrWebhook(webhook(),res,jest.fn());expect(res.json).toHaveBeenCalledWith({received:true,duplicate:true});
 expect(calls.some(c=>c.sql.includes('FROM background_checks'))).toBe(false);
 calls=routeQueries(mockQuery,baseRoutes(null));res=response();await controller.checkrWebhook(webhook({id:'old'}),res,jest.fn());
 expect(calls.some(c=>c.sql.includes('UPDATE background_checks'))).toBe(false);expect(sendNotification).not.toHaveBeenCalled();
});
test('signature and stale envelope reject before DB, and status reader never selects provider identity',async()=>{
 const calls=routeQueries(mockQuery,[]);
 for(const input of [webhook({signature:'bad'}),webhook({createdAt:new Date(Date.now()-2*86400000).toISOString()})]){
   const next=jest.fn();await controller.checkrWebhook(input,response(),next);expect(next).toHaveBeenCalled();
 }
 expect(calls).toHaveLength(0);
 const dto={status:'complete',result:'clear',completed_at:'date',expires_at:'date'};
 const read=routeQueries(mockQuery,[[/FROM background_checks/,{rows:[dto]}]]);
 const res=response();await controller.getBackgroundCheckStatus({user:{id:USER}},res,jest.fn());
 expect(read[0].sql).not.toMatch(/checkr_|SELECT\s+\*/i);expect(read[0].params).toEqual([USER]);
});
test('bounded verification, no key or row leakage; writer inventory and rotation binding',async()=>{
 expect(()=>parseArgs(['--apply'])).toThrow();expect(()=>parseArgs(['--apply','--ack-legacy-dual-write','--batch-size','501'])).toThrow();
 expect(await backfillBackgroundChecks({query:async()=>({rows:[{missing:3}]})})).toMatchObject({mode:'dry-run',remaining:3,converted:0});
 const r=row();const check=await verifyBackgroundChecks({query:async()=>({rows:[{...r,checkr_candidate_id_blind_index:'bad'}]})},{batchSize:2,env:explicitEnv});
 expect(check).toMatchObject({complete:true,invalid:1,zeroCoverageDebt:false});expect(JSON.stringify(check)).not.toContain(CAND);
 for(const field of FIELDS){
  expect(classifyColumn('public.background_checks',field+'_encrypted','text').protection).toBe('encrypted');
  expect(classifyColumn('public.background_checks',field,'varchar').protection).toBe('plaintext-debt');
  const reg=ENCRYPTED_COLUMNS.find(x=>x.table==='public.background_checks'&&x.column===field+'_encrypted');
  expect(String(contextFor(reg,{id:ID}).rowId)).toBe(String(binding(ID,field).rowId));
  if(r[field]!=null)expect(decryptValue(r[field+'_encrypted'],contextFor(reg,{id:ID}),env)).toBe(r[field]);
 }
 const root=path.resolve(__dirname,'..'),found=[];
 function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){
   if(['node_modules','migrations','__tests__','coverage'].includes(item.name))continue;
   const full=path.join(dir,item.name);if(item.isDirectory()){walk(full);continue;}
   if(!/\.(js|cjs)$/.test(item.name))continue;
   const rel=path.relative(root,full);if(rel==='scripts/background-check-sql-check.cjs')continue;
   const n=[...fs.readFileSync(full,'utf8').matchAll(/\b(?:INSERT\s+INTO|UPDATE)\s+(?:public\.)?background_checks\b/gi)].length;
   if(n)found.push([rel,n]);
 }}
 walk(root);expect(found.sort()).toEqual([['scripts/institutionCheckBoundary.native.test.cjs',1],['security/backgroundCheckBackfill.js',1],['security/backgroundCheckIdentity.js',2]]);
});

test('owner apply/verify require dedicated explicit wrapped nonbootstrap keys before any SQL; dry-run is only count',async()=>{
 const db={query:jest.fn().mockResolvedValue({rows:[{missing:0}]})};
 const fallbackKek={...explicitEnv,OXSTEED_KEK:undefined,ENCRYPTION_KEY:env.OXSTEED_KEK};
 const fallbackBi={...explicitEnv,OXSTEED_BLIND_INDEX_KEY:undefined,ENCRYPTION_KEY:env.OXSTEED_KEK};
 const bootstrapActive={...explicitEnv,OXSTEED_DEK_KEYRING:JSON.stringify(PURPOSES.map(p=>{
   const keyId=bootstrapKeyId(p);return {keyId,purpose:p,status:'active',wrapped:wrapDek(Buffer.from(env.OXSTEED_KEK,'hex'),keyId,p,Buffer.alloc(32,23))};
 }))};
 for(const incompatible of [env,fallbackKek,fallbackBi,bootstrapActive,{}]){
   await expect(backfillBackgroundChecks(db,{apply:true,env:incompatible})).rejects.toThrow();
   await expect(verifyBackgroundChecks(db,{env:incompatible})).rejects.toThrow();
 }
 expect(db.query).not.toHaveBeenCalled();
 expect(await backfillBackgroundChecks(db,{env:{}})).toMatchObject({mode:'dry-run',remaining:0});
 const keyProof=requireExplicitBackgroundKeys(explicitEnv);
 expect(keyProof).toEqual({keyringMode:'explicit-wrapped',kekSource:'OXSTEED_KEK',blindIndexKeySource:'dedicated',
   activeBackgroundKeyId:'background-fixtureexplicit',retiredBackgroundKeyIds:['background-bootstrap-1']});
 expect(JSON.stringify(keyProof)).not.toContain(env.OXSTEED_KEK);
 expect(JSON.stringify(keyProof)).not.toContain(env.OXSTEED_BLIND_INDEX_KEY);
 expect(await backfillBackgroundChecks(db,{apply:true,env:explicitEnv})).toMatchObject({keyProof,remaining:0});
 const oldRow=row(); // correctly retired bootstrap ciphertext; explicit proof reads it.
 const report=await verifyBackgroundChecks({query:async()=>({rows:[oldRow]})},{batchSize:2,env:explicitEnv});
 expect(report).toMatchObject({keyProof,verifiedCipherKeyIds:['background-bootstrap-1'],zeroCoverageDebt:true});
 expect(JSON.stringify(report)).not.toContain(CAND);
});
