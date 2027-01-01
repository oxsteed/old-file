'use strict';
const assert=require('node:assert/strict'),Module=require('node:module'),path=require('node:path'),fs=require('node:fs');
process.env.NODE_ENV='test';const root=fs.realpathSync(path.join(__dirname,'..'));
const appfile=path.join(root,'services/careers/applications.js'),privfile=path.join(root,'services/careers/privacy.js'),screenfile=path.join(root,'services/careers/marketplace/screeners.js');
const family=require(path.join(root,'security/careerScreenerAnswers.js')),ring=require(path.join(root,'utils/encryptionKeyring.js'));
const {sourceVariant}=require('./career-screener-read-source-fixture.cjs');
const compatible=sourceVariant({COMPATIBLE_READ_ACTIVE:true});
const original=Module._load;let stagedWrites=0,fixtureXid='101';const simulatedEffects=[];
Module._load=function(request,parent,...rest){
 if(parent?.filename===appfile){
  if(request==='../../security/careerScreenerAnswers')return compatible;
  if(request==='../../security/careerApplicationCoverLetter')return original.call(this,request,parent,...rest);
  if(request==='../../security/careerOpeningBackground')return {mode:{strictRead:false}};
  if(request==='../../security/careerOfferCompensation')return {mode:{strictRead:false}};
  if(request==='../../security/userContactRead')return {userContactRead:{}};
  return {};
 }
 if(parent?.filename===privfile){
  if(request==='../../security/careerScreenerAnswers')return compatible;
  if(request==='../../security/careerApplicationCoverLetter')return original.call(this,request,parent,...rest);
  if(request==='../../security/careerOfferCompensation')return {mode:{strictRead:false}};
  return {};
 }
 if(parent?.filename===screenfile){
  if(request==='../../../security/careerScreenerAnswers')return {...compatible,writeApplicationAnswersIfActive:async(_db,o)=>{stagedWrites++;return {transactionId:fixtureXid,applicationId:String(o.application.id),openingId:String(o.opening.id),passed:o.screen.passed,actorBinding:compatible.confirmedActorBinding(o.actor),decisionBinding:compatible.confirmedScreenBinding(o.screen)};}};
  if(request==='node:crypto')return original.call(this,request,parent,...rest);
  if(request==='../retention')return {stampDecision:async()=>simulatedEffects.push('decision')};
  if(request==='../notify')return {notifyApplicant:async()=>simulatedEffects.push('notice')};
  if(request==='../applications')return {recordEvent:async(_db,event)=>simulatedEffects.push(event.metadata.requirement),employerName:()=> 'Fixture employer'};
  return {};
 }
 return original.call(this,request,parent,...rest);
};
(async()=>{
 const env={OXSTEED_KEK:'82'.repeat(32)};env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'careeranswer'}));Object.assign(process.env,env);
 const appId='9007199254740993',openingId='7',uid='10000000-0000-4000-8000-000000000001';
 const answers=[{question_id:'4',preset_code:null,prompt:'Synthetic prompt',answer_type:'text',answer:'Synthetic response',dealbreaker:false}];
 const wrapped=family.testOnly.encodeScoped(answers,appId,openingId,env);
 assert.equal(family.COMPATIBLE_READ_ACTIVE,false);const collision={scopeVersion:'opening-v1',legacy:'non-wrapper'};
 assert.equal(family.readAnswers(collision,appId,{openingId}),collision);
 assert.throws(()=>family.readAnswers(wrapped,appId,{openingId}),/unauthenticated/);
 assert.throws(()=>compatible.readAnswers(collision,appId,{openingId}),/unauthenticated/);
 const writer=sourceVariant({COMPATIBLE_READ_ACTIVE:true,WRITE_ACTIVE:true});
 const strict=sourceVariant({COMPATIBLE_READ_ACTIVE:true,WRITE_ACTIVE:true,STRICT_READ_ACTIVE:true,SCOPED_CUTOVER_APPROVED:true});
 const syntheticStored=writer.writeAnswers(answers,appId,{openingId});
 assert.deepEqual(compatible.readAnswers(syntheticStored,appId,{openingId}),answers);
 assert.deepEqual(strict.readAnswers(syntheticStored,appId,{openingId}),answers);
 assert.throws(()=>strict.readAnswers(answers,appId,{openingId}),/unauthenticated/);
 for(const gates of [{WRITE_ACTIVE:true},{STRICT_READ_ACTIVE:true},{COMPATIBLE_READ_ACTIVE:true,STRICT_READ_ACTIVE:true},{COMPATIBLE_READ_ACTIVE:true,WRITE_ACTIVE:true,STRICT_READ_ACTIVE:true}]){
  const invalid=sourceVariant(gates),untouched={query(){throw Error('must not query')}};
  assert.throws(()=>invalid.readAnswers(answers,appId,{openingId}),/unauthenticated/);
  assert.throws(()=>invalid.writeAnswers(answers,appId,{openingId}),/unauthenticated/);
  await assert.rejects(invalid.writeApplicationAnswersIfActive(untouched,{}),/unauthenticated/);
 }

 const {presentForEmployer}=require(appfile),privacy=require(privfile),screeners=require(screenfile);
 const row={id:appId,opening_id:openingId,stage:'offer',hide_identity_until_offer:true,screener_answers:wrapped,screener_passed:false};
 const hidden=presentForEmployer({...row,stage:'screening',screener_answers:{scopeVersion:'opening-v1',content:{$encPath:'invalid'}}},{includeScreenerAnswers:true});
 assert.equal(hidden.screener_answers,null);assert.equal(hidden.screener_passed,false);
 assert.deepEqual(presentForEmployer(row,{includeScreenerAnswers:true}).screener_answers,answers);
 assert.throws(()=>presentForEmployer({...row,opening_id:'8'},{includeScreenerAnswers:true}),/unauthenticated/);
 const exported=await privacy.exportData({query:async(sql,params)=>{
   if(sql.includes('FROM career_applications a JOIN career_openings')){assert(sql.includes('WHERE a.user_id = $1'));assert.deepEqual(params,[uid]);return {rows:[row]};}
   return {rows:[]};
 }},uid);
 assert.deepEqual(exported.careers.applications[0].screener_answers,answers);assert(!JSON.stringify(exported.careers.applications).includes('$encPath'));
 const anomaly={...row,__cover_anonymized_at:new Date()};
 const anomalyExport=value=>privacy.exportData({query:async(sql,params)=>{
  if(sql.includes('FROM career_applications a JOIN career_openings')){assert.deepEqual(params,[uid]);return {rows:[{...anomaly,screener_answers:value}]};}
  return {rows:[]};
 }},uid);
 await assert.rejects(anomalyExport(wrapped),/unauthenticated/);
 const legacy=await anomalyExport(answers);assert.deepEqual(legacy.careers.applications[0].screener_answers,answers);
 assert(!Object.hasOwn(legacy.careers.applications[0],'__cover_anonymized_at'));

 const db={query(sql){assert.equal(sql,'SELECT pg_current_xact_id()::text AS transaction_id');return {rows:[{transaction_id:fixtureXid}]};}},scope={application:{id:appId},opening:{id:openingId},screen:{answers,passed:true,failed:[]},actor:{kind:'user',userId:uid}};
 const receipt=await screeners.prepareOutcomeIfActive(db,scope);assert(receipt);
 await assert.rejects(screeners.applyOutcome({query(){throw Error('wrong db')}},{...scope,preparedWrite:receipt}),/Invalid confirmed screener write receipt/);
 await assert.rejects(screeners.applyOutcome(db,{...scope,actor:{kind:'user',userId:'10000000-0000-4000-8000-000000000002'},preparedWrite:receipt}),/Invalid confirmed screener write receipt/);
 const oldAnswer=scope.screen.answers[0].answer;scope.screen.answers[0].answer='mutated';
 await assert.rejects(screeners.applyOutcome(db,{...scope,preparedWrite:receipt}),/Invalid confirmed screener write receipt/);scope.screen.answers[0].answer=oldAnswer;
 assert.deepEqual(await screeners.applyOutcome(db,{...scope,preparedWrite:receipt}),{autoRejected:false});
 await assert.rejects(screeners.applyOutcome(db,{...scope,preparedWrite:receipt}),/Invalid confirmed screener write receipt/);assert.equal(stagedWrites,1);
 const stale=await screeners.prepareOutcomeIfActive(db,scope);fixtureXid='102';
 await assert.rejects(screeners.applyOutcome(db,{...scope,preparedWrite:stale}),/Invalid confirmed screener write receipt/);assert.equal(stagedWrites,2);
 const rejectionScreen={answers,passed:false,failed:['fixture_requirement']},rejection={...scope,screen:rejectionScreen};
 const rejectionDb={query(sql,params){
  if(sql==='SELECT pg_current_xact_id()::text AS transaction_id')return {rows:[{transaction_id:fixtureXid}]};
  if(sql==='SELECT screener_auto_reject FROM career_openings WHERE id = $1'){rejectionScreen.failed[0]='mutated-after-proof';return {rows:[{screener_auto_reject:true}]};}
  assert(sql.includes("UPDATE career_applications SET stage = 'rejected'"));assert.deepEqual(params,[appId,'screener:fixture_requirement']);return {rows:[]};
 }};
 const rejectedReceipt=await screeners.prepareOutcomeIfActive(rejectionDb,rejection);
 assert.deepEqual(await screeners.applyOutcome(rejectionDb,{...rejection,preparedWrite:rejectedReceipt}),{autoRejected:true});
 assert.deepEqual(simulatedEffects,['decision','screener:fixture_requirement','notice']);assert.equal(stagedWrites,3);
 // Actual legacy adapter with source OFF performs its original UPDATE only;
 // no XID/actor/decision query or other new side effect.
 const legacyModule={exports:{}};new Function('require','module','exports',fs.readFileSync(screenfile,'utf8'))(name=>{
  if(name==='../../../security/careerScreenerAnswers')return family;if(name==='node:crypto')return require(name);return {};
 },legacyModule,legacyModule.exports);
 const legacyDb={query(sql,params){assert.equal(sql,'UPDATE career_applications SET screener_answers = $2, screener_passed = $3 WHERE id = $1');assert.deepEqual(params,[appId,JSON.stringify(answers),true]);return {rows:[]};}};
 assert.equal(await legacyModule.exports.prepareOutcomeIfActive({query(){throw Error('OFF prepare queried')}},scope),null);
 assert.deepEqual(await legacyModule.exports.applyOutcome(legacyDb,scope),{autoRejected:false});
 console.log('PASS actual employer hidden/visible presenter, applicant DSR export owner scope, same-XID/actor/decision prepared receipt replay denial, exact legacy OFF write');
})().catch(e=>{console.error('Synthetic confirmed-career service proof failed:',e.code||e.name);process.exitCode=1;});
