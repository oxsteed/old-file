'use strict';
// Synthetic acceptance only. The real TermsGate remains unchanged: browser
// interaction records consent for the verified disposable world/persona,
// never for an ordinary user, and never via a direct API write or seed row.
const assert=require('node:assert/strict');
const {REQUIRED_CONSENTS}=require('../../server/constants/termsConfig');
const {normalizeWorldId}=require('../../server/practice/worldScope');
const ORIGIN='https://practice-app.test:8443';
async function acknowledgeFixturePersonaTerms(session,{worldId,userId,expectFresh,copy}){
  assert.ok(normalizeWorldId(worldId)&&normalizeWorldId(userId));
  assert.equal(new URL(session.page.url()).origin,ORIGIN);
  const current=await session.api('/api/practice/current');
  assert.equal(current.status,200);assert.equal(current.data.world.id,worldId);
  assert.ok(current.data.personas.some(p=>p.userId===userId));
  const identity=await session.api('/api/auth/me');
  assert.equal(identity.status,200);assert.equal((identity.data.user||identity.data).id,userId);
  const status=await session.api('/api/consent/status');
  assert.equal(status.status,200);assert.ok(Array.isArray(status.data.outstanding));
  const types=status.data.outstanding.map(item=>item.consent_type).sort();
  const required=[...REQUIRED_CONSENTS].sort();
  if(!expectFresh){assert.equal(status.data.up_to_date,true);assert.deepEqual(types,[]);return false;}
  assert.equal(status.data.up_to_date,false);assert.deepEqual(types,required);
  const heading=session.page.getByRole('heading',{name:copy.title,exact:true});
  await heading.waitFor();
  // This is the actual mounted TermsGate card, not unrelated page controls.
  const gate=heading.locator('..');
  const boxes=gate.getByRole('checkbox');
  assert.equal(await boxes.count(),required.length);
  const accept=gate.getByRole('button',{name:copy.acceptContinue,exact:true});
  assert.equal(await accept.isEnabled(),false);
  for(let i=0;i<required.length;i++)await boxes.nth(i).check();
  const responsePromise=session.page.waitForResponse(response=>response.url()===ORIGIN+'/api/consent/accept'&&response.request().method()==='POST');
  await accept.click();
  const response=await responsePromise;
  assert.equal(response.status(),200);
  const body=await response.json();assert.equal(body.success,true);assert.deepEqual(body.accepted.map(item=>item.consent_type).sort(),required);
  await heading.waitFor({state:'detached'});
  const after=await session.api('/api/consent/status');
  assert.equal(after.status,200);assert.equal(after.data.up_to_date,true);assert.deepEqual(after.data.outstanding,[]);
  return true;
}
module.exports={acknowledgeFixturePersonaTerms};
