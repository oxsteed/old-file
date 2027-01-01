'use strict';
const {generateExplicitKeyring,encryptValue}=require('../utils/encryptionKeyring');
const {contextForJsonbPath,MARKER}=require('../security/jsonbStrictEncryption');
const family=require('../security/careerScreenerAnswers');
const {sourceVariant}=require('../scripts/career-screener-read-source-fixture.cjs');
const {encode,decode,planOpeningBackfill}=family.testOnly;
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const id='9007199254740993';
const item={question_id:'9007199254740994',preset_code:null,prompt:'Synthetic prompt?',answer_type:'text',answer:'fixture answer',dealbreaker:false};
test('typed exact snapshot is private and immutable row-bound; source gates are inactive',()=>{
 expect(family.COMPATIBLE_READ_ACTIVE).toBe(false);expect(family.WRITE_ACTIVE).toBe(false);expect(family.STRICT_READ_ACTIVE).toBe(false);expect(family.BACKFILL_ACTIVE).toBe(false);expect(family.SCOPED_CUTOVER_APPROVED).toBe(false);
 const input=[item,{...item,answer_type:'yes_no',answer:false},{...item,answer_type:'number',answer:0},{...item,answer:null},{...item,answer:''}];
 const stored=encode(input,id,env);
 expect(stored.content[MARKER]).toMatch(/^v2\.jsonb-fixture\./);
 expect(JSON.stringify(stored)).not.toContain('fixture answer');
 expect(decode(stored,id,{strict:true,env})).toEqual(input);
 expect(decode(stored,id,{env})).toEqual(input);
 expect(encode(null,id,env)).toBeNull();
 expect(decode(null,id,{strict:true,env})).toBeNull();
 expect(decode(encode([],id,env),id,{strict:true,env})).toEqual([]);
 expect(family.writeAnswers(input,id)).toBe(input);
 expect(family.readAnswers(input,id)).toBe(input);
 expect(()=>decode(input,id,{strict:true,env})).toThrow();
 for(const other of ['9007199254740994',Number(id)])expect(()=>decode(stored,other,{env})).toThrow(/unauthenticated/);
 expect(()=>encode(input,id,{ENCRYPTION_KEY:'32'.repeat(32)})).toThrow();
});
test('shape, secret fields, proxies, malformed and authenticated invalid snapshots all reject',()=>{
 for(const bad of [[{...item,secret:'raw'}],[{...item,answer:{secret:'raw'}}],[{...item,answer_type:'number',answer:NaN}],[{...item,question_id:Number(id)}],[{...item,answer:'x'.repeat(1001)}],[{...item,prompt:'\ud800'}],[new Proxy(item,{})],Array(11).fill(item),new Array(1)])expect(()=>encode(bad,id,env)).toThrow();
 const accessor={...item};Object.defineProperty(accessor,'answer',{get(){throw Error('must not invoke')},enumerable:true});
 expect(()=>encode([accessor],id,env)).toThrow(/Invalid or unauthenticated/);
 const ctx=contextForJsonbPath({table:'public.career_applications',column:'screener_answers',rowId:id},[['key','content']]);
 const forged={content:{[MARKER]:encryptValue(JSON.stringify(JSON.stringify([{...item,password:'raw'}])),ctx,env)}};
 expect(()=>decode(forged,id,{env})).toThrow(/unauthenticated/);
 expect(()=>decode({content:{[MARKER]:'forged'}},id,{env})).toThrow(/unauthenticated/);
});
test('no backfill connection until activation and explicit keyring verification',async()=>{
 const db={query:jest.fn()};
 await expect(family.backfillOpeningAnswers(db,{openingId:'7',env})).rejects.toThrow(/inactive/);
 await expect(planOpeningBackfill(db,{openingId:'7',env:{}})).rejects.toThrow();
 await expect(planOpeningBackfill(db,{openingId:'7',limit:201,env})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});
test('runtime preserves hidden identity and export scope while routing recognized envelopes',()=>{
 const fs=require('fs'),path=require('path'),root=path.join(__dirname,'..');
 const get=file=>fs.readFileSync(path.join(root,file),'utf8');
 expect(get('services/careers/marketplace/screeners.js')).toContain('JSON.stringify(writeAnswers(screen.answers, application.id)), screen.passed');
 const applicationSource=get('services/careers/applications.js');
 expect(applicationSource.match(/prepareOutcomeIfActive\(db,/g)).toHaveLength(2);
 expect(get('services/careers/applications.js')).toContain('includeScreenerAnswers ? { screener_answers: hide ? null : (readAnswers(app.screener_answers, app.id, {openingId:app.opening_id,anonymizedAt:app.anonymized_at}) || null)');
 const privacy=get('services/careers/privacy.js');
 expect(privacy).toContain('WHERE a.user_id = $1 ORDER BY a.created_at');
 expect(privacy).toContain('applications.map(({__cover_anonymized_at,...row})=>');
 expect(privacy).toContain('screener_answers:readAnswers(row.screener_answers,row.id,{openingId:row.opening_id,anonymizedAt:__cover_anonymized_at})');
});

test('literal OFF preserves legacy reserved marker collision and refuses unapproved scoped reader or partial writer/strict stages',async()=>{
 const wrapper=family.testOnly.encodeScoped([item],id,'7',env);
 const legacy={scopeVersion:'opening-v1',historical:'legacy non-wrapper'};
 expect(family.readAnswers(legacy,id,{openingId:'7'})).toBe(legacy);
 expect(()=>family.readAnswers(wrapper,id,{openingId:'7'})).toThrow(/unauthenticated/);
 const compatible=sourceVariant({COMPATIBLE_READ_ACTIVE:true});
 const old=process.env;process.env={...old,...env};
 try{
  expect(compatible.readAnswers(wrapper,id,{openingId:'7'})).toEqual([item]);
  expect(()=>compatible.readAnswers(legacy,id,{openingId:'7'})).toThrow(/unauthenticated/);
  for(const gates of [{WRITE_ACTIVE:true},{STRICT_READ_ACTIVE:true},{COMPATIBLE_READ_ACTIVE:true,STRICT_READ_ACTIVE:true},{COMPATIBLE_READ_ACTIVE:true,WRITE_ACTIVE:true,STRICT_READ_ACTIVE:true}]){
   const invalid=sourceVariant(gates),db={query:jest.fn()};
   expect(()=>invalid.readAnswers([item],id,{openingId:'7'})).toThrow(/unauthenticated/);
   expect(()=>invalid.writeAnswers([item],id,{openingId:'7'})).toThrow(/unauthenticated/);
   await expect(invalid.writeApplicationAnswersIfActive(db,{})).rejects.toThrow(/unauthenticated/);expect(db.query).not.toHaveBeenCalled();
  }
 }finally{process.env=old;}
});
test('opening-bound compatible reader preserves hidden employer identity and authorized applicant export without exposing envelopes',async()=>{
 const compatible=sourceVariant({COMPATIBLE_READ_ACTIVE:true});
 let presentForEmployer,privacy;
 jest.isolateModules(()=>{
  jest.doMock('../security/careerScreenerAnswers',()=>compatible);
  try{({presentForEmployer}=require('../services/careers/applications'));privacy=require('../services/careers/privacy');}
  finally{jest.dontMock('../security/careerScreenerAnswers');}
 });
 const scoped=family.testOnly.encodeScoped([item],id,'7',env);
 const candidate={id,opening_id:'7',screener_answers:scoped,screener_passed:false,stage:'offer',hide_identity_until_offer:true};
 const old=process.env;process.env={...old,...env};
 try{
  const hidden=presentForEmployer({...candidate,stage:'screening',screener_answers:{scopeVersion:'opening-v1',content:{$encPath:'invalid'}}},{includeScreenerAnswers:true});
  expect(hidden.screener_answers).toBeNull();expect(hidden.screener_passed).toBe(false);
  const visible=presentForEmployer(candidate,{includeScreenerAnswers:true});
  expect(visible.screener_answers).toEqual([item]);expect(JSON.stringify(visible)).not.toContain('$encPath');
  expect(()=>presentForEmployer({...candidate,opening_id:'8'},{includeScreenerAnswers:true})).toThrow(/unauthenticated/);
  const userId='10000000-0000-4000-8000-000000000001';
  const db={query:jest.fn(async(sql,args)=>{
   if(sql.includes('FROM career_applications a JOIN career_openings')){
    expect(sql).toContain('WHERE a.user_id = $1');expect(args).toEqual([userId]);
    return {rows:[{id,opening_id:'7',screener_answers:scoped}]};
   }
   return {rows:[]};
  })};
  const exported=await privacy.exportData(db,userId);
  expect(exported.careers.applications[0].screener_answers).toEqual([item]);
  expect(JSON.stringify(exported.careers.applications)).not.toContain('$encPath');
 }finally{process.env=old;}
});
