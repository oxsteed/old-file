'use strict';
jest.mock('../security/legalSignatureActivation',()=>({dualWrite:true,strictRead:true}));
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../utils/logger',()=>({info:jest.fn(),error:jest.fn(),warn:jest.fn()}));
const pool=require('../db');
const ctrl=require('../controllers/legalDocumentsController');
const fields=require('../security/legalSignatureFields');
const store=require('../services/legalSignatureStore');
const readiness=require('../services/legalSignatureReadiness');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='56'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'legalfixture'}))};
const row={id:'11111111-1111-4111-8111-111111111111',user_id:'22222222-2222-4222-8222-222222222222',
  document_id:'33333333-3333-4333-8333-333333333333',document_type:'contractor_agreement',version_number:1,
  signature_first_name:'  historic  ',signature_last_name:null,first_name:'Modern-许可证',last_name:''};
const encrypted=()=>({...row,...Object.fromEntries(fields.FIELDS.map(field=>[field+'_encrypted',fields.encryptName(row,field,row[field],env)]))});
const req=(overrides={})=>({user:{id:row.user_id,role:'user'},params:{documentType:row.document_type},query:{},
  body:{firstName:'Fixture',lastName:'Person',versionNumber:1},get:()=>null,...overrides});
const res=()=>({json:jest.fn(),status:jest.fn().mockReturnThis()});
let prior;
beforeAll(()=>{prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);});
afterAll(()=>{for(const [key,value] of Object.entries(prior))if(value===undefined)delete process.env[key];else process.env[key]=value;});
beforeEach(()=>jest.clearAllMocks());
test.each([null,'','  ','signed 空欄','\u{1f642}'])('exact typed encrypted signature: %p',value=>{
 const cipher=fields.encryptName(row,'first_name',value,env);
 expect(fields.decryptName(row,'first_name',cipher,env)).toBe(value);
 expect(cipher).toMatch(/^v2\.identity-legalfixture\./);
});
test.each([
 {id:'44444444-4444-4444-8444-444444444444'},
 {user_id:'44444444-4444-4444-8444-444444444444'},
 {document_id:null},{document_type:null},{version_number:2},
])('each binding independently authenticates: %j',change=>{
 const cipher=fields.encryptName(row,'first_name','Name',env);
 expect(()=>fields.decryptName({...row,...change},'first_name',cipher,env)).toThrow('review required');
});
test('field swaps, legacy envelope, missing, wrong key and invalid value fail closed',()=>{
 const cipher=fields.encryptName(row,'first_name','Name',env);
 expect(()=>fields.decryptName(row,'signature_first_name',cipher,env)).toThrow('review required');
 expect(()=>fields.decryptName(row,'first_name',null,env)).toThrow('review required');
 expect(()=>fields.decryptName(row,'first_name','wrong',env)).toThrow('review required');
 expect(()=>fields.decryptName(row,'first_name',cipher,{...env,OXSTEED_KEK:'57'.repeat(32)})).toThrow('review required');
 expect(()=>fields.encryptName(row,'first_name','Name',{ENCRYPTION_KEY:kek})).toThrow('review required');
 expect(()=>fields.encryptName(row,'signature_first_name','x'.repeat(101),env)).toThrow('review required');
 expect(()=>fields.encryptName(row,'first_name',42,env)).toThrow('review required');
});
test('strict self/history real endpoint handlers use explicit projection and preserve actual owner filter',async()=>{
 for(const handler of [ctrl.getUserAcceptances,ctrl.getAcceptanceHistory]){
  pool.query.mockResolvedValue({rows:[encrypted()]});
  const response=res(),next=jest.fn();
  await handler(req(),response,next);
  expect(next).not.toHaveBeenCalled();
  const [sql,params]=pool.query.mock.calls.at(-1);
  expect(sql).not.toContain('SELECT *');expect(sql).not.toMatch(/\bfirst_name\s*[, ]/);
  expect(sql).toContain('first_name_encrypted');expect(sql).toContain('deleted_at IS NULL');expect(params[0]).toBe(row.user_id);
  const dto=response.json.mock.calls[0][0];const record=(dto.history||dto.acceptances)[0];
  expect(record.firstName).toBe(row.first_name);expect(record.lastName).toBe('');
  expect(JSON.stringify(dto)).not.toContain('v2.');expect(JSON.stringify(dto)).not.toContain('historic');
 }
});
test('strict self scope fails closed if supplied plaintext is accompanied by invalid shadow',async()=>{
 pool.query.mockResolvedValue({rows:[{...encrypted(),first_name_encrypted:null}]});
 const response=res(),next=jest.fn();await ctrl.getUserAcceptances(req(),response,next);
 expect(response.json).not.toHaveBeenCalled();expect(next.mock.calls[0][0].code).toBe('legal_signature_encryption_unavailable');
});
test('strict actual admin list still searches CURRENT account names/contact, hydrates exact signature independently',async()=>{
 pool.query.mockImplementation(async sql=>{
  if(/COUNT\(\*\) as total/.test(sql))return{rows:[{total:'1'}]};
  if(/GROUP BY document_type/.test(sql))return{rows:[]};
  return{rows:[{...encrypted(),email:'synthetic@example.invalid',user_first_name:'Account',user_last_name:'Name'}]};
 });
 const response=res(),next=jest.fn();await ctrl.listAllAcceptances(req({query:{search:'Account'}}),response,next);
 expect(next).not.toHaveBeenCalled();
 const data=pool.query.mock.calls.find(([sql])=>sql.includes('ula.first_name_encrypted'));
 expect(data[0]).not.toContain('ula.*');expect(data[0]).not.toMatch(/ula\.first_name\b/);
 expect(data[0]).toContain('u.first_name ILIKE');expect(data[1]).toEqual(['%Account%',50,0]);
 const record=response.json.mock.calls[0][0].acceptances[0];
 expect(record.firstName).toBe(row.first_name);expect(record.userName).toBe('Account Name');expect(record).not.toHaveProperty('document_id');
});
test.each([false,true])('new or revoked recording hard-blocked before write/audit: %s',revoked=>{
 pool.query.mockImplementation(async sql=>/FROM users/.test(sql)?{rows:[{id:row.user_id,is_active:true}]}:
  /deleted_at IS NOT NULL/.test(sql)?{rows:revoked?[{id:row.id}]:[]}:{rows:[]});
 const response=res(),next=jest.fn();return ctrl.recordAcceptance(req(),response,next).then(()=>{
  expect(response.json).not.toHaveBeenCalled();expect(next.mock.calls[0][0].code).toBe('legal_signature_audit_protection_required');
  expect(pool.query.mock.calls.some(([sql])=>/^\s*(INSERT|UPDATE|DELETE)/i.test(sql))).toBe(false);
 });
});
test('existing already-accepted record authenticates evidence before mapped consent repair',async()=>{
 const active={...row,document_type:'privacy_policy'};
 const valid={...active,...Object.fromEntries(fields.FIELDS.map(field=>[field+'_encrypted',fields.encryptName(active,field,active[field],env)]))};
 for(const corrupt of [true,false]){
  pool.query.mockClear();
  pool.query.mockImplementation(async sql=>/FROM users/.test(sql)?{rows:[{id:row.user_id,is_active:true}]}:
    /FROM user_legal_acceptances/.test(sql)?{rows:[corrupt?{...valid,last_name_encrypted:null}:valid]}:{rows:[]});
  const response=res(),next=jest.fn();await ctrl.recordAcceptance(req({params:{documentType:'privacy_policy'}}),response,next);
  expect(pool.query.mock.calls.some(([sql])=>sql.includes('INSERT INTO user_consents'))).toBe(!corrupt);
  if(corrupt)expect(response.json).not.toHaveBeenCalled();else expect(response.json.mock.calls[0][0].alreadyAccepted).toBe(true);
 }
});
test('staged new writer preallocates exact bound id and writes authenticated null old fields on same statement',async()=>{
 const db={query:jest.fn().mockResolvedValue({rows:[]})};
 await store.insertAcceptance(db,{userId:row.user_id,documentType:row.document_type,versionNumber:1,firstName:'New',lastName:'Name',ipAddress:null,userAgent:null},{dualWrite:true,env});
 const [sql,p]=db.query.mock.calls[0],binding={...row,id:p[0],document_id:null};
 expect(sql).toContain('signature_first_name_encrypted');expect(p).toHaveLength(12);
 expect(fields.FIELDS.map((f,i)=>fields.decryptName(binding,f,p[8+i],env))).toEqual([null,null,'New','Name']);
});
test('actual owner branch cannot backfill or claim activation even with perfect synthetic records',async()=>{
 const db={query:jest.fn(),connect:jest.fn()};
 await expect(readiness.backfillLegalSignatures(db,{apply:true,env})).rejects.toThrow('not ready');
 expect(db.query).not.toHaveBeenCalled();expect(db.connect).not.toHaveBeenCalled();
 expect(fields.auditMirrorProtected()).toBe(false);expect(fields.freshAcceptanceSchemaReady()).toBe(false);
});
test('actual unmocked source switches remain hard off, historical raw mirror contract unchanged and legacy write covered by sole store',()=>{
 const fs=require('fs'),path=require('path');
 expect(jest.requireActual('../security/legalSignatureActivation')).toEqual({dualWrite:false,strictRead:false});
 const code=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const controller=code('controllers/legalDocumentsController.js');
 expect(controller).toContain('{ documentType, versionNumber, firstName, lastName }');
 expect(controller).not.toMatch(/INSERT INTO user_legal_acceptances/);
 expect(controller).not.toMatch(/SELECT (?:ula\.\*|\*) FROM user_legal_acceptances/);
 const writer=code('services/legalSignatureStore.js');
 expect(writer).toMatch(/INSERT INTO user_legal_acceptances/);
 expect(writer).toMatch(/UPDATE user_legal_acceptances/);
});
