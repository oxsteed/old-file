'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {acknowledgeFixturePersonaTerms}=require('./practiceMountedConsent.fixture.cjs');
const world='de45b518-67bd-480e-8abf-0a4f8ba76267';
const user='be45b518-67bd-480e-8abf-0a4f8ba76267';
const foreign='ae45b518-67bd-480e-8abf-0a4f8ba76267';
const copy={title:'Updated Terms',acceptContinue:'Accept & Continue'};
function fake({worldId=world,userId=user,upToDate=false,unexpected=false}={}){
  const calls=[];let checks=0,accepted=upToDate;
  const types=unexpected?['terms_of_service','security_policy']:['terms_of_service','privacy_policy'];
  const boxes={count:async()=>2,nth:i=>({check:async()=>{calls.push('checkbox'+i);checks++;}})};
  const accept={isEnabled:async()=>checks===2,click:async()=>{assert.equal(checks,2);calls.push('ui-accept');accepted=true;}};
  const gate={getByRole:(role,opts)=>{if(role==='checkbox')return boxes;assert.equal(role,'button');assert.equal(opts.name,copy.acceptContinue);return accept;}};
  return {calls,session:{api:async route=>{calls.push(route);switch(route){
    case '/api/practice/current':return {status:200,data:{world:{id:worldId},personas:[{userId:user}]}};
    case '/api/auth/me':return {status:200,data:{user:{id:userId}}};
    case '/api/consent/status':return {status:200,data:{up_to_date:accepted,outstanding:accepted?[]:types.map(consent_type=>({consent_type}))}};
    default:throw new Error('Unexpected API, no direct POST allowed');}},
    page:{url:()=> 'https://practice-app.test:8443/practice/home',getByRole:(role,opts)=>{assert.equal(role,'heading');assert.equal(opts.name,copy.title);return {waitFor:async opts=>{calls.push(opts?.state==='detached'?'gate-closed':'gate-visible');},locator:s=>{assert.equal(s,'..');return gate;}};},waitForResponse:async predicate=>{const response={url:()=> 'https://practice-app.test:8443/api/consent/accept',request:()=>({method:()=> 'POST'}),status:()=>200,json:async()=>({success:true,accepted:types.map(consent_type=>({consent_type}))})};assert.ok(predicate(response));return response;}}}};
}
test('fresh exact synthetic fixture identity accepts through mounted controls and verifies actual readback',async()=>{
  const {session,calls}=fake();assert.equal(await acknowledgeFixturePersonaTerms(session,{worldId:world,userId:user,expectFresh:true,copy}),true);
  assert.deepEqual(calls,['/api/practice/current','/api/auth/me','/api/consent/status','gate-visible','checkbox0','checkbox1','ui-accept','gate-closed','/api/consent/status']);
});
test('already acknowledged identity never mutates and wrong world or user refuses before acceptance',async()=>{
  const previous=fake({upToDate:true});assert.equal(await acknowledgeFixturePersonaTerms(previous.session,{worldId:world,userId:user,expectFresh:false,copy}),false);assert.ok(!previous.calls.includes('ui-accept'));
  for(const input of [{worldId:foreign},{userId:foreign},{unexpected:true}]){
    const x=fake(input);await assert.rejects(acknowledgeFixturePersonaTerms(x.session,{worldId:world,userId:user,expectFresh:true,copy}));assert.ok(!x.calls.includes('ui-accept'));
  }
});
