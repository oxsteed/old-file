'use strict';
// Alternative branch exercised by a source-module mock ONLY.
jest.mock('../security/backgroundCheckReadActivation',()=>({BACKGROUND_CHECK_STRICT_READ:true}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup');
const {routeQueries}=require('./helpers/sqlRouter');
jest.unmock('../utils/transaction');
const {encodeField,FIELDS,CANDIDATE,candidateIndex,strictValue,insertBackgroundCheck}=require('../security/backgroundCheckIdentity');
const controller=require('../controllers/verificationController');
const {sendNotification}=require('../services/notificationService');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'21'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'42'.repeat(32),CHECKR_WEBHOOK_SECRET:'fixture-signing-secret'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'strictfixture'}));
const original={...process.env},CAND='Opaque-Fixture-A/B',REPORT='Fixture-report';
beforeEach(()=>{resetMocks();jest.clearAllMocks();process.env={...original,...env};});
afterEach(()=>{process.env={...original};});
function projected(candidate=CAND){
 const row={id:7,user_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'};
 FIELDS.forEach((field,i)=>Object.assign(row,encodeField(row.id,field,[candidate,'invite',null][i],env)));
 return row;
}
function request(){
 const body=Buffer.from(JSON.stringify({id:'strictfixture',created_at:new Date().toISOString(),type:'report.completed',data:{object:{id:REPORT,candidate_id:CAND,adjudication:'clear'}}}));
 return {body,headers:{'x-checkr-signature':crypto.createHmac('sha256',env.CHECKR_WEBHOOK_SECRET).update(body).digest('hex')}};
}
function routes(row){
 return [
  [/INSERT INTO webhook_event_receipts/,{rows:[{id:1}]}],
  [/FROM background_checks[\s\S]*FOR UPDATE/,(_sql,args)=>{expect(args[0]).toBe(candidateIndex(CAND,env));return {rows:row?[row]:[]};}],
  [/UPDATE background_checks/,(_sql,args)=>{expect(args[4]).toBe(7);expect(strictValue({id:7,checkr_report_id_present:args[2],checkr_report_id_encrypted:args[1]},FIELDS[2],env)).toBe(REPORT);return {rows:[{user_id:row.user_id}]};}],
 ];
}
test('strict authenticated webhook searches exact BI and projects only ciphertext/markers/index (never legacy values)',async()=>{
 const calls=routeQueries(mockQuery,routes(projected()));
 const res={json:jest.fn()},next=jest.fn();
 await controller.checkrWebhook(request(),res,next);
 expect(next).not.toHaveBeenCalled();
 const lock=calls.find(c=>c.sql.includes('FOR UPDATE'));
 expect(lock.sql).toContain('WHERE checkr_candidate_id_blind_index=$1');
 expect(lock.sql).not.toMatch(/\bcheckr_(?:candidate|invitation|report)_id\b|SELECT\s+\*/i);
 expect(lock.sql).toContain('last_report_event_created_at');
 expect(calls.at(-1).sql).toBe('COMMIT');
 expect(sendNotification).toHaveBeenCalledTimes(1);
});
test.each([
 {...projected(),checkr_invitation_id_present:null},
 {...projected(),checkr_report_id_present:true},
 {...projected(),checkr_candidate_id_blind_index:'invalid'},
 {...projected('wrong-row'),checkr_candidate_id_blind_index:candidateIndex(CAND,env)},
 {...projected(),id:8},
])('unclassified/malformed/mismatched strict lookup rolls back receipt with no state changes',async row=>{
 const calls=routeQueries(mockQuery,routes(row)),next=jest.fn();
 await controller.checkrWebhook(request(),{json:jest.fn()},next);
 expect(next).toHaveBeenCalled();expect(calls.at(-1).sql).toBe('ROLLBACK');
 expect(calls.some(c=>c.sql.includes('UPDATE background_checks')||c.sql.includes('UPDATE users SET'))).toBe(false);
 expect(sendNotification).not.toHaveBeenCalled();
});

test('strict active branch refuses bootstrap or missing dedicated BI before candidate read/write, rolls back receipt',async()=>{
 for(const key of ['OXSTEED_DEK_KEYRING','OXSTEED_BLIND_INDEX_KEY']){
   process.env={...original,...env};delete process.env[key];
   const calls=routeQueries(mockQuery,routes(projected())),next=jest.fn();
   await controller.checkrWebhook(request(),{json:jest.fn()},next);
   expect(next).toHaveBeenCalled();expect(calls.at(-1).sql).toBe('ROLLBACK');
   expect(calls.some(c=>c.sql.includes('FROM background_checks')||c.sql.includes('UPDATE background_checks'))).toBe(false);
 }
});

test('strict insert uses active explicit background key and refuses unavailable configuration before sequence allocation',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[{id:17}]}).mockResolvedValueOnce({rows:[]})};
 await insertBackgroundCheck(db,{userId:'fixture-user',candidateId:CAND,invitationId:'fixture-invite'},env);
 const values=db.query.mock.calls[1][1];
 expect(values.filter(x=>typeof x==='string'&&x.startsWith('v2.'))).toHaveLength(2);
 expect(values.filter(x=>typeof x==='string'&&x.startsWith('v2.')).every(x=>x.startsWith('v2.background-strictfixture.'))).toBe(true);
 db.query.mockClear();
 await expect(insertBackgroundCheck(db,{userId:'fixture-user',candidateId:CAND,invitationId:'fixture-invite'},{...env,OXSTEED_DEK_KEYRING:undefined})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});
