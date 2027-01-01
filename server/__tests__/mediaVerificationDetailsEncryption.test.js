'use strict';
const fs = require('fs');
const path = require('path');
const {
  WRITE_ACTIVE, STRICT_READ_ACTIVE, BACKFILL_ACTIVE, EXACT_MAINTENANCE_ACTIVE, writeDetails, readDetails,
  readRequest, readCenterRequest, backfillOwnerDetails, testOnly,
} = require('../security/mediaVerificationDetails');
const { classifyJsonbKey } = require('../security/jsonbClassification');
const { encodeDetails, decodeDetails, planOwnerBackfill } = testOnly;
const USER='10000000-0000-4000-8000-000000000001';
const A='20000000-0000-4000-8000-000000000001';
const B='20000000-0000-4000-8000-000000000002';
const { generateExplicitKeyring }=require('../utils/encryptionKeyring');
const legacyEnv={ENCRYPTION_KEY:'1'.repeat(64)};
const kek='2'.repeat(64);
const env={...legacyEnv,OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({
 newKekHex:kek,oldEncryptionKeyHex:legacyEnv.ENCRYPTION_KEY,version:'fixture1',
}))};
const rotatedEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify([
 ...generateExplicitKeyring({newKekHex:kek,version:'fixture2'}),
 ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(x=>({...x,status:'retired'})),
])};
let previousEnv;
beforeEach(()=>{
 // Jest implements process.env as a Proxy; strict codec deliberately
 // refuses proxy inputs. Give these scoped fixtures a plain synthetic
 // environment exactly like native Node, without changing production code.
 previousEnv=process.env;process.env={...previousEnv,...env};
});
afterEach(()=>{process.env=previousEnv;});
const opts={active:true,env};
const note='Synthetic sensitive verification evidence only. مثال';
test('exact key path classified S3; runtime writer active and reader pinned, typed owner scope authenticated, both maintenance paths hard off', async()=>{
 expect(classifyJsonbKey('notes')).toMatchObject({class:'S3',protection:'encrypt-per-value'});
 expect([WRITE_ACTIVE,STRICT_READ_ACTIVE,BACKFILL_ACTIVE,EXACT_MAINTENANCE_ACTIVE]).toEqual([true,true,false,false]);
 process.env.JSONB_MEDIA_DETAILS_WRITE_ACTIVE='false';
 const scope={id:A,requester_user_id:USER,entity_type:'restaurant',entity_id:'7'};
 const active=writeDetails({notes:note},A,scope);
 expect(active.notes.$encPath).toMatch(/^v2\.jsonb-fixture1\./);
 expect(JSON.stringify(active)).not.toContain(note);
 const typed=testOnly.encodeBoundDetails({notes:note},scope,env);
 expect(typed.notes.$encPath).toMatch(/^v2\.jsonb-fixture1\./);
 expect(readDetails(typed,A,scope)).toEqual({notes:note});
 expect(()=>readDetails(typed,B,scope)).toThrow(/authenticate/);
 expect(readDetails(active,A,scope)).toEqual({notes:note});
 expect(()=>readDetails({notes:note},A,scope)).toThrow(/Owner-bound/);
 expect(()=>testOnly.decodeBoundDetails({notes:note},scope,{strict:true,env})).toThrow(/Owner-bound/);
 const db={query:jest.fn()}; await expect(backfillOwnerDetails(db,{requesterUserId:USER,apply:true})).rejects.toThrow(/inactive/);
 expect(db.query).not.toHaveBeenCalled();
 await expect(require('../security/mediaVerificationDetails').exactMediaNotesMaintenance({connect(){throw Error('must not connect')}},{apply:true})).rejects.toThrow(/inactive/);
 delete process.env.JSONB_MEDIA_DETAILS_WRITE_ACTIVE;
});
test('enabled synthetic mode encrypts only exact nonempty string, random envelope binds row/key, preserves value type',()=>{
 const v=encodeDetails({notes:note},A,opts);
 expect(Object.keys(v)).toEqual(['notes']); expect(v.notes.$enc).toMatch(/^v2\.jsonb-fixture1\./); expect(JSON.stringify(v)).not.toContain(note);
 expect(encodeDetails({notes:note},A,opts)).not.toEqual(v);
 expect(decodeDetails(v,A,{strict:true,env})).toEqual({notes:note});
 expect(()=>decodeDetails(v,B,{env})).toThrow();
 expect(()=>decodeDetails(v,A,{env:{ENCRYPTION_KEY:'2'.repeat(64)}})).toThrow();
 expect(()=>encodeDetails({notes:note},A,{active:true,env:{}})).toThrow();
 expect(()=>encodeDetails({notes:note},null,opts)).toThrow();
 expect(()=>encodeDetails({notes:v.notes},A,opts)).toThrow();
 expect(()=>encodeDetails({notes:note,secret:'synthetic'},A,opts)).toThrow();
});
test('compatibility legacy shapes, unknown keys preserved, strict read rejects plaintext and unknown keys',()=>{
 for(const d of [{},{notes:''},{notes:null},null,undefined]) {
  expect(decodeDetails(d,A,{strict:true,env})).toEqual(d);
 }
 const unknown={notes:note,operational_id:'fixture'};
 expect(decodeDetails(unknown,A,{env})).toEqual(unknown);
 expect(()=>decodeDetails(unknown,A,{strict:true,env})).toThrow();
 expect(()=>decodeDetails({notes:note},A,{strict:true,env})).toThrow();
 expect(()=>decodeDetails({notes:{$enc:'bad'}},A,{env})).toThrow();
 expect(()=>decodeDetails({notes:{$enc:2}},A,{env})).toThrow();
});
test('authorized serialization uses row UUID; compatibility readers decrypt and never expose raw envelope',()=>{
 const keyEnv=env;
 const scope={id:A,requester_user_id:USER,entity_type:'restaurant',entity_id:'7'};
 const d=testOnly.encodeBoundDetails({notes:note},scope,keyEnv);
 expect(readRequest({...scope,details:d,status:'submitted'})).toEqual({...scope,details:{notes:note},status:'submitted'});
 expect(readCenterRequest({request_id:A,request_details:d},scope)).toEqual({request_id:A,request_details:{notes:note}});
 expect(()=>readRequest({...scope,id:B,details:d})).toThrow();
 expect(()=>readRequest({...scope,details:encodeDetails({notes:note},A,opts)})).toThrow(/Owner-bound/);
 expect(()=>testOnly.decodeBoundDetails(encodeDetails({notes:note},A,opts),scope,{strict:true,env})).toThrow(/Owner-bound/);
 expect(readCenterRequest({request_id:null,request_details:null})).toEqual({request_id:null,request_details:null});
});
test('owner-bounded backfill dry run and CAS apply; unknown/malformed cases quarantine, no note records logged',async()=>{
 const rows=[{id:A,details:{notes:note}},{id:B,details:{notes:'',unknown:'legacy'}}];
 const db={query:jest.fn(async(q,p)=>q.includes('SELECT')?{rows}:{rowCount:0})};
 const dry=await planOwnerBackfill(db,{requesterUserId:USER,limit:2,env});
 expect(dry).toMatchObject({scanned:2,pending:1,encrypted:0,raced:0,quarantined:1,nextId:B});
 expect(db.query).toHaveBeenCalledTimes(1);
 expect(db.query.mock.calls[0][1]).toEqual([USER,null,2]);
 db.query.mockClear();
 const apply=await planOwnerBackfill(db,{requesterUserId:USER,limit:2,apply:true,env});
 expect(apply).toMatchObject({pending:1,encrypted:0,raced:1,quarantined:1});
 const [sql,params]=db.query.mock.calls[1];
 expect(sql).toContain('requester_user_id = $2 AND details = $4::jsonb');
 expect(sql).not.toContain('updated_at');
 expect(params.slice(0,2)).toEqual([A,USER]);
 expect(decodeDetails(JSON.parse(params[2]),A,{strict:true,env})).toEqual({notes:note});
 expect(JSON.parse(params[3])).toEqual({notes:note});
 await expect(planOwnerBackfill(db,{requesterUserId:null,env})).rejects.toThrow();
});
test('enabled modes require dedicated KEK and explicit wrapped non-bootstrap generation, including empty writes/reads',async()=>{
 const unavailable=[legacyEnv,{OXSTEED_KEK:kek},{...env,OXSTEED_KEK:undefined},
  {...env,ENCRYPTION_KEY:kek},{...env,OXSTEED_DEK_KEYRING:'broken'}];
 for(const badEnv of unavailable) {
  expect(()=>encodeDetails({},A,{active:true,env:badEnv})).toThrow(/keyring required/);
  expect(()=>decodeDetails(null,A,{strict:true,env:badEnv})).toThrow(/keyring required/);
  const db={query:jest.fn()};
  await expect(planOwnerBackfill(db,{requesterUserId:USER,env:badEnv})).rejects.toThrow(/keyring required/);
  expect(db.query).not.toHaveBeenCalled();
 }
 const v=encodeDetails({notes:note},A,opts);
 expect(decodeDetails(v,A,{strict:true,env:rotatedEnv})).toEqual({notes:note});
 expect(encodeDetails({notes:note},A,{active:true,env:rotatedEnv}).notes.$enc).toMatch(/^v2\.jsonb-fixture2\./);
});
test('proof counts all row shapes and authenticates current and retired generations without content; no implicit rotation',async()=>{
 const rows=[
  {details:encodeDetails({notes:note},A,{active:true,env:rotatedEnv})},
  {details:encodeDetails({notes:note},A,opts)},
  {details:{notes:note}},{details:null},{details:{}},{details:{notes:''}},{details:{notes:null}},
  {details:{notes:{$enc:'v2.invalid'}}},{details:{notes:'old',unknown:'legacy'}},
  {details:{notes:42}},{details:[]},
 ].map(x=>({...x,id:A}));
 const db={query:jest.fn(async()=>({rows}))};
 const result=await planOwnerBackfill(db,{requesterUserId:USER,env:rotatedEnv});
 expect(result).toMatchObject({scanned:11,activeKeyId:'jsonb-fixture2',activeGeneration:1,retiredGeneration:1,
  pending:1,skipped:6,malformed:3,unknownKeys:1,quarantined:4,nullDetails:1,absentNotes:1,emptyNotes:1,nullNotes:1});
 expect(JSON.stringify(result)).not.toContain(note);
 expect(db.query).toHaveBeenCalledTimes(1);
});
test('writer and all response paths route through only scoped helper; maker/checker still operational-only',()=>{
 const root=path.join(__dirname,'..');
 const owner=fs.readFileSync(path.join(root,'controllers/mediaVerificationController.js'),'utf8');
 expect(owner.match(/JSON.stringify\(writeDetails\(/g)).toHaveLength(2);
 expect(owner.match(/rows.map\(row=>readCenterRequest\(row,/g)).toHaveLength(2);
 expect(owner).toContain('request: readRequest(existing.rows[0])');
 expect(owner).toContain('request: readRequest(request)');
 expect(owner.indexOf('readWrittenRequestIfActive(request')).toBeLessThan(owner.lastIndexOf("await client.query('COMMIT')"));
 expect(owner).toContain('lockActorIfWriting(client,req.user.id)');
 const admin=fs.readFileSync(path.join(root,'controllers/mediaVerificationAdminController.js'),'utf8');
 expect(admin).toContain('readRequest(contactRead.hydrateJoined(raw,verificationContact))');
 const oversight=fs.readFileSync(path.join(root,'services/mediaVerificationApprovalService.js'),'utf8');
 expect(oversight).not.toMatch(/request\.details/);
});

describe('actual pinned controller serialization',()=>{
 const {mockQuery,resetMocks}=require('./setup');
 const {getCenter,createRequest}=require('../controllers/mediaVerificationController');
 const {listVerificationRequests}=require('../controllers/mediaVerificationAdminController');
 const mockRes=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
 const scope={id:A,requester_user_id:USER,entity_type:'business',entity_id:'7'};
 const encrypted=()=>testOnly.encodeBoundDetails({notes:note},scope,env);
 beforeEach(()=>resetMocks());
 test('requester center and reviewer list return exact plaintext, not envelopes',async()=>{
  const cipher=encrypted();
  mockQuery.mockResolvedValueOnce({rows:[{id:USER}]})
   .mockResolvedValueOnce({rows:[{id:'7',request_id:A,request_details:cipher}]})
   .mockResolvedValueOnce({rows:[]});
  const own=mockRes(); await getCenter({user:{id:USER}},own);
  expect(own.json.mock.calls[0][0].businesses[0].request_details).toEqual({notes:note});
  expect(mockQuery.mock.calls[1][0]).toContain('r.requester_user_id = $1');
  expect(mockQuery.mock.calls[1][1]).toEqual([USER]);
  mockQuery.mockResolvedValueOnce({rows:[{...scope,details:cipher,status:'submitted'}]});
  const review=mockRes();await listVerificationRequests({query:{status:'submitted'}},review);
  expect(review.json.mock.calls[0][0].requests[0].details).toEqual({notes:note});
  expect(mockQuery.mock.calls.at(-1)[1]).toEqual(['submitted']);
 });
 test('duplicate requester response recovers exact notes, wrong binding fails closed',async()=>{
  for(const id of [A,B]){
   resetMocks();
   mockQuery.mockResolvedValueOnce({rows:[]}) // BEGIN
    .mockResolvedValueOnce({rowCount:1,rows:[{ok:1}]}) // current requester lock
    .mockResolvedValueOnce({rows:[{id:'7',is_verified:false}]})
    .mockResolvedValueOnce({rows:[{...scope,id,entity_type:'restaurant',status:'submitted',details:testOnly.encodeBoundDetails({notes:note},{...scope,entity_type:'restaurant'},env)}]})
    .mockResolvedValueOnce({rows:[]});
   const out=mockRes();
   await createRequest({user:{id:USER},body:{entity_type:'restaurant',entity_id:'7'}},out);
   if(id===A){
    expect(out.status).toHaveBeenCalledWith(409);
    expect(out.json.mock.calls[0][0].request.details).toEqual({notes:note});
   }else{
    expect(out.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(out.json.mock.calls)).not.toContain('$enc');
   }
   expect(mockQuery.mock.calls.some(([sql])=>String(sql).includes('INSERT INTO media_verification_requests'))).toBe(false);
  }
 });
});

test('owner-bound typed notes and actual writer avoid request/entity substitutions',async()=>{
 const scope={id:A,requester_user_id:USER,entity_type:'restaurant',entity_id:'7'};
 const d=testOnly.encodeBoundDetails({notes:note},scope,env);
 expect(d.notes.$encPath).toMatch(/^v2\.jsonb-fixture1\./);
 expect(testOnly.decodeBoundDetails(d,scope,{strict:true,env})).toEqual({notes:note});
 expect(readRequest({...scope,details:writeDetails({notes:note},A,scope)}).details).toEqual({notes:note});
 expect(readRequest({...scope,details:d}).details).toEqual({notes:note});
 expect(readCenterRequest({request_id:A,request_details:d},scope).request_details).toEqual({notes:note});
 for(const changed of [{id:B},{requester_user_id:'10000000-0000-4000-8000-000000000002'},{entity_type:'business'},{entity_id:'8'}]){
  expect(()=>testOnly.decodeBoundDetails(d,{...scope,...changed},{strict:false,env})).toThrow(/authenticate/);
 }
 expect(()=>readCenterRequest({request_id:A,request_details:d})).toThrow(/authenticate/);
 const old=encodeDetails({notes:note},A,opts);
 expect(testOnly.decodeBoundDetails(old,scope,{env})).toEqual({notes:note});
 expect(()=>testOnly.decodeBoundDetails(old,scope,{strict:true,env})).toThrow(/Owner-bound/);
});

test('an authorized entity without a verification request remains an empty center slot',()=>{
 const empty={id:'7',request_id:null,request_details:null};
 expect(readCenterRequest(empty,{requester_user_id:USER,entity_type:'restaurant',entity_id:'7'})).toBe(empty);
});
