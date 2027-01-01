'use strict';
jest.mock('../services/careers/notify',()=>({
 notifyApplicant:jest.fn(),notifyHiringTeam:jest.fn(),hiringWorkspaceUrl:jest.fn(()=>'/fixture'),
}));
const {generateExplicitKeyring,wrapDek}=require('../utils/encryptionKeyring');
const {classifyJsonbKey}=require('../security/jsonbClassification');
const {WRITE_ACTIVE,STRICT_READ_ACTIVE,BACKFILL_ACTIVE,insertGuestRequest,readPayload,backfillOpeningPayload,testOnly}=require('../security/careerGuestApplicationPayload');
const {encodePayload,decodePayload,insertEncryptedGuestRequest,planOpeningBackfill}=testOnly;
const {startGuestApplication,confirmGuestApplication}=require('../services/careers/applications');
const A='9007199254740993', B='9007199254740994', opening='11';
const kek='2'.repeat(64);
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'}))};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...generateExplicitKeyring({newKekHex:kek,version:'fixture2'}),...JSON.parse(env.OXSTEED_DEK_KEYRING).map(x=>({...x,status:'retired'}))])};
const payload={first_name:'Synthetic A',last_name:'Synthetic B',phone:'+15555550100',resume_url:'https://example.invalid/resume',
 city:'Synthetic city',authorized_to_work:true,needs_sponsorship:false,preferred_location_ids:[5],languages:['en:fluent'],
 cover_letter:'Synthetic separate debt',accommodation_requested:false,ai_notice_shown:false,
 screener:{answers:[{question_id:'4',preset_code:null,prompt:'Sample?',answer_type:'choice',answer:['sample'],dealbreaker:false}],passed:true,failed:[]}};
const fixture={openingId:opening,email:'fixture@example.invalid',tokenHash:'a'.repeat(64),ipHash:'b'.repeat(64),payload,locale:'en',ttlHours:24};
beforeEach(()=>{Object.assign(process.env,env);jest.clearAllMocks();});
afterEach(()=>{delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;});
test('exact classified keys, hard source OFF, env cannot activate production backfill or writer',async()=>{
 for(const k of ['first_name','last_name','phone','resume_url']) expect(classifyJsonbKey(k)).toMatchObject({protection:'encrypt-per-value'});
 expect([WRITE_ACTIVE,STRICT_READ_ACTIVE,BACKFILL_ACTIVE]).toEqual([false,false,false]);
 Object.assign(process.env,{CAREER_GUEST_PAYLOAD_WRITE_ACTIVE:'true',CAREER_GUEST_PAYLOAD_STRICT_READ_ACTIVE:'true',CAREER_GUEST_PAYLOAD_BACKFILL_ACTIVE:'true'});
 const db={query:jest.fn()};
 await insertGuestRequest(db,fixture);
 expect(db.query).toHaveBeenCalledTimes(1);
 expect(JSON.parse(db.query.mock.calls[0][1][4])).toEqual(payload);
 expect(readPayload(payload,A)).toEqual(payload);
 await expect(backfillOpeningPayload(db,{openingId:opening,apply:true})).rejects.toThrow(/inactive/);
 expect(db.query).toHaveBeenCalledTimes(1);
 for(const key of ['WRITE','STRICT_READ','BACKFILL']) delete process.env['CAREER_GUEST_PAYLOAD_'+key+'_ACTIVE'];
});
test('only four exact paths encrypted with dedicated generation, other keys and queryable shapes exact',()=>{
 const cipher=encodePayload(payload,A,{active:true,env});
 for(const key of ['first_name','last_name','phone','resume_url']) {
  expect(cipher[key].$enc).toMatch(/^v2\.jsonb-fixture1\./);
  expect(JSON.stringify(cipher)).not.toContain(payload[key]);
 }
 for(const key of Object.keys(payload).filter(k=>!['first_name','last_name','phone','resume_url'].includes(k))) expect(cipher[key]).toEqual(payload[key]);
 expect(decodePayload(cipher,A,{strict:true,env})).toEqual(payload);
 expect(readPayload(cipher,A)).toEqual(payload);
 expect(encodePayload(payload,A,{active:true,env})).not.toEqual(cipher);
 expect(()=>decodePayload(cipher,B,{env})).toThrow();
 expect(()=>decodePayload({...cipher,phone:cipher.first_name},A,{env})).toThrow();
 expect(()=>decodePayload({...cipher,phone:{$enc:'v2.unknown'}},A,{env})).toThrow();
 expect(()=>decodePayload({...cipher,phone:{$enc:123}},A,{env})).toThrow();
 expect(()=>decodePayload({...cipher,phone:{...cipher.phone,x:'legacy'}},A,{env})).toThrow();
 expect(()=>encodePayload(payload,Number(A),{active:true,env})).toThrow();
});
test('strict, enabled insert and maintenance require distinct dedicated explicit keyring before SQL; retired generation remains readable',async()=>{
 const bootstrapActive={...env,OXSTEED_DEK_KEYRING:JSON.stringify(JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>k.purpose==='jsonb'?{...k,keyId:'jsonb-bootstrap-1',wrapped:wrapDek(Buffer.from(kek,'hex'),'jsonb-bootstrap-1','jsonb',Buffer.alloc(32,7))}:k))};
 for(const bad of [bootstrapActive,{ENCRYPTION_KEY:'1'.repeat(64)},{...env,OXSTEED_KEK:undefined},{...env,ENCRYPTION_KEY:kek},{...env,OXSTEED_DEK_KEYRING:'wrong'}]) {
  expect(()=>encodePayload({},A,{active:true,env:bad})).toThrow(/keyring required/);
  expect(()=>decodePayload({},A,{strict:true,env:bad})).toThrow(/keyring required/);
  const db={query:jest.fn()};
  await expect(insertEncryptedGuestRequest(db,{...fixture,env:bad})).rejects.toThrow(/keyring required/);
  await expect(planOpeningBackfill(db,{openingId:opening,env:bad})).rejects.toThrow(/keyring required/);
  expect(db.query).not.toHaveBeenCalled();
 }
 const old=encodePayload(payload,A,{active:true,env});
 expect(decodePayload(old,A,{strict:true,env:rotated})).toEqual(payload);
 expect(encodePayload(payload,A,{active:true,env:rotated}).phone.$enc).toMatch(/^v2\.jsonb-fixture2\./);
});
test('enabled insert preallocates actual bigint primary key; no new clear target value in bind',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[{id:A}]}).mockResolvedValueOnce({rowCount:1})};
 await insertEncryptedGuestRequest(db,{...fixture,env});
 const [sql,args]=db.query.mock.calls[1];
 expect(sql).toContain('expires_at, id');
 expect(args[7]).toBe(A);
 expect(args.slice(0,4)).toEqual([opening,fixture.email,fixture.tokenHash,fixture.ipHash]);
 expect(decodePayload(JSON.parse(args[4]),A,{strict:true,env})).toEqual(payload);
 expect(args.slice(5,7)).toEqual(['en',24]);
});
test('compatibility exact unknown legacy shape; strict and backfill quarantine unknown nested or malformed target',async()=>{
 const unknown={...payload,unknown:'old'};
 expect(decodePayload(unknown,A,{env})).toEqual(unknown);
 expect(()=>decodePayload(unknown,A,{strict:true,env})).toThrow();
 expect(()=>encodePayload({...payload,screener:{...payload.screener,unknown:'old'}},A,{active:true,env})).toThrow();
 const legacyNull={phone:null,resume_url:'',languages:[]};
 expect(decodePayload(legacyNull,A,{strict:true,env})).toEqual(legacyNull);
 const db={query:jest.fn().mockResolvedValueOnce({rows:[{id:A,payload},{id:B,payload:unknown}]})
  .mockResolvedValueOnce({rowCount:0})};
 const proof=await planOpeningBackfill(db,{openingId:opening,limit:2,apply:true,env});
 expect(proof).toMatchObject({scanned:2,pending:1,plaintextKeys:4,raced:1,quarantined:1,unknownShapes:1,nextId:B});
 const [sql,args]=db.query.mock.calls[1];
 expect(sql).toContain('id=$1 AND opening_id=$2 AND payload=$4::jsonb');
 expect(args.slice(0,2)).toEqual([A,opening]);
 expect(decodePayload(JSON.parse(args[2]),A,{strict:true,env})).toEqual(payload);
 expect(JSON.parse(args[3])).toEqual(payload);
 expect(JSON.stringify(proof)).not.toContain(payload.first_name);
});
test('generation proof authenticates each target; unknown, malformed, missing, null and empty explicit counts',async()=>{
 const rows=[
 {id:A,payload:encodePayload(payload,A,{active:true,env:rotated})},
 {id:A,payload:encodePayload(payload,A,{active:true,env})},
 {id:A,payload:{first_name:null,last_name:''}},
 {id:A,payload:null},{id:A,payload:{screener:{bad:'legacy'}}},
 {id:A,payload:{phone:{$enc:'v2.bad'}}},
 ];
 const db={query:jest.fn().mockResolvedValue({rows})};
 const proof=await planOpeningBackfill(db,{openingId:opening,env:rotated});
 expect(proof).toMatchObject({scanned:6,activeKeyId:'jsonb-fixture2',activeGeneration:4,retiredGeneration:4,
  skipped:3,absentKeys:2,nullKeys:1,emptyKeys:1,quarantined:3,nullPayload:1,unknownShapes:1,malformed:1,pending:0});
});
test('actual guest start preserves rate-limit, one-time hash, plaintext legacy insert, no employer write and mocked email',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{by_email:0,by_ip:0}]}).mockResolvedValueOnce({rows:[]})};
 const sendEmail=jest.fn();
 const body={...payload,email:fixture.email,age_attested:true};
 const open={id:opening,is_accepting:true,allow_guest_applications:true,location_ids:[5],country_code:'US'};
 await expect(startGuestApplication(db,{opening:open,body,ipHash:fixture.ipHash,sendEmail})).resolves.toEqual({sent:true,expiresInHours:24});
 expect(db.query.mock.calls[1][0]).toContain('lower(email) = $1');
 expect(db.query.mock.calls[2][0]).toContain('INSERT INTO career_guest_apply_requests');
 const args=db.query.mock.calls[2][1];
 expect(JSON.parse(args[4])).toMatchObject({first_name:payload.first_name,phone:payload.phone,preferred_location_ids:[5]});
 expect(args[2]).toMatch(/^[a-f0-9]{64}$/);
 expect(sendEmail).toHaveBeenCalledTimes(1);
});
test('actual confirm authenticates row after token/opening/expiry checks, preserves application fields; replay and corrupt fail before insert',async()=>{
 const open={id:opening,is_accepting:true,allow_guest_applications:true,country_code:'US',employer_type:'platform'};
 const cipher=encodePayload({...payload,screener:null},A,{active:true,env});
 const base={id:A,email:fixture.email,locale:'en',expires_at:new Date(Date.now()+60000),payload:cipher};
 const db={query:jest.fn().mockResolvedValueOnce({rows:[base]})
  .mockResolvedValueOnce({rows:[{id:opening,status:'open',moderation_status:'ok',in_window:true,allow_guest_applications:true}]}).mockResolvedValueOnce({rows:[{n:1}]})
  .mockResolvedValueOnce({rows:[]}) // current screener, no required questions
  .mockResolvedValueOnce({rows:[{id:'99'}]}).mockResolvedValue({rows:[]})};
 await expect(confirmGuestApplication(db,{opening:open,token:'fixture-token'})).resolves.toEqual({application_id:'99',replayed:false});
 expect(db.query.mock.calls[0][0]).toContain('token_hash = $1 AND opening_id = $2 FOR UPDATE');
 const args=db.query.mock.calls.find(([sql])=>sql.includes('INSERT INTO career_applications'))[1];
 expect(args.slice(2,9)).toEqual([payload.first_name,payload.last_name,payload.phone,payload.city,'en',payload.resume_url,payload.cover_letter]);
 const expired={query:jest.fn().mockResolvedValue({rows:[{...base,id:B,expires_at:new Date(0)}]})};
 await expect(confirmGuestApplication(expired,{opening:open,token:'fixture-token'})).rejects.toMatchObject({code:'guest_token_expired'});
 expect(expired.query).toHaveBeenCalledTimes(1);
 for(const [row,replay] of [[{...base,id:B},false],[{...base,id:B,confirmed_at:new Date(),application_id:'99'},true]]) {
  const check={query:jest.fn().mockResolvedValue({rows:[row]})};
  if(replay) await expect(confirmGuestApplication(check,{opening:open,token:'fixture-token'})).resolves.toEqual({application_id:'99',replayed:true});
  else await expect(confirmGuestApplication(check,{opening:open,token:'fixture-token'})).rejects.toThrow(/authenticate/);
  expect(check.query).toHaveBeenCalledTimes(1);
 }
});

test('guest confirmation with newly required question rejects before application insert',async()=>{
 const openingState={id:opening,is_accepting:true,allow_guest_applications:true,country_code:'US',employer_type:'platform'};
 const cipher=encodePayload({...payload,screener:null},A,{active:true,env});
 const db={query:jest.fn().mockResolvedValueOnce({rows:[{id:A,email:fixture.email,locale:'en',expires_at:new Date(Date.now()+60000),payload:cipher}]})
  .mockResolvedValueOnce({rows:[{id:opening,status:'open',moderation_status:'ok',in_window:true,allow_guest_applications:true}]})
  .mockResolvedValueOnce({rows:[{n:1}]})
  .mockResolvedValueOnce({rows:[{id:17,answer_type:'yes_no',required:true,choices:[],dealbreaker:false,prompt:'Synthetic question'}]})};
 await expect(confirmGuestApplication(db,{opening:openingState,token:'fixture-token'})).rejects.toMatchObject({code:'validation_failed'});
 expect(db.query.mock.calls.some(([sql])=>sql.includes('INSERT INTO career_applications'))).toBe(false);
});

test('actual authorized guest confirmation decrypts precise pending private text before downstream revalidation and rejects changed binding',async()=>{
 const {createHash}=require('node:crypto'),token='fixture-private-text-token',tokenHash=createHash('sha256').update(token).digest('hex');
 const scope={openingId:opening,tokenHash};
 const currentPayload={...payload,screener:{...payload.screener,answers:payload.screener.answers.map(a=>({...a,answer:'sample'}))}};
 const typed=testOnly.encodePrivateText(currentPayload,A,scope,env);
 const base={id:A,opening_id:opening,token_hash:tokenHash,email:fixture.email,locale:'en',expires_at:new Date(Date.now()+60000),payload:typed};
 const open={id:opening,is_accepting:true,allow_guest_applications:true,country_code:'US',employer_type:'platform'};
 const oldEnv=process.env;process.env={...oldEnv,...env}; // strict codec rejects Jest Proxy
 try{
  const db={query:jest.fn().mockResolvedValueOnce({rows:[base]})
   .mockResolvedValueOnce({rows:[{id:opening,status:'open',moderation_status:'ok',in_window:true,allow_guest_applications:true}]})
   .mockResolvedValueOnce({rows:[{n:1}]})
   .mockResolvedValueOnce({rows:[{id:'4',preset_code:null,prompt:'Current synthetic question',answer_type:'choice',choices:['sample'],required:true,dealbreaker:false}]})
   .mockResolvedValueOnce({rows:[{id:'99'}]}).mockResolvedValue({rows:[]})};
  await expect(confirmGuestApplication(db,{opening:open,token})).resolves.toEqual({application_id:'99',replayed:false});
  expect(db.query.mock.calls[0][1]).toEqual([tokenHash,opening]);
  const application=db.query.mock.calls.find(([sql])=>sql.includes('INSERT INTO career_applications'));
  expect(application[1][8]).toEqual(payload.cover_letter); // downstream remains separate debt
  const answers=db.query.mock.calls.find(([sql])=>sql.includes('SET screener_answers'));
  expect(JSON.parse(answers[1][1])[0]).toMatchObject({question_id:'4',prompt:'Current synthetic question',answer:'sample'});
  const corrupt={query:jest.fn().mockResolvedValue({rows:[{...base,token_hash:'b'.repeat(64)}]})};
  await expect(confirmGuestApplication(corrupt,{opening:open,token})).rejects.toThrow(/unavailable/);
  expect(corrupt.query).toHaveBeenCalledTimes(1);
 }finally{process.env=oldEnv;}
});
