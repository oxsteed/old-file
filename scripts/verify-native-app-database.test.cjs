'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {fixtureEnv,verify}=require('./verify-native-app-database.cjs');
test('synthetic environment uses only exact local fixture endpoints and fresh inert secrets, standby hard gates',()=>{
 const a=fixtureEnv('fixture-pg','fixture-redis','a'.repeat(64),'b'.repeat(64),'c'.repeat(40));
 const b=fixtureEnv('fixture-pg','fixture-redis','a'.repeat(64),'b'.repeat(64),'c'.repeat(40));
 assert.equal(new URL(a.DATABASE_URL).hostname,'fixture-pg');
 assert.equal(new URL(a.REDIS_URL).hostname,'fixture-redis');
 assert.equal(a.NODE_ENV,'production');assert.equal(a.OXSTEED_MANAGED_WORKER,'true');
 assert.equal(a.OXSTEED_RUNTIME_ROLE,'combined');assert.equal(a.GROWTH_TRACKING_HARD_OFF,'true');
 assert.equal(a.FILE_SCAN_REQUIRE_MALWARE,'true');assert.equal(a.ORIGIN_LOCK_DISABLED,undefined);assert.equal(a.SENTRY_ENABLED,'false');
 for(const k of ['JWT_SECRET','ENCRYPTION_KEY','SIGNED_URL_SECRET','CAREERS_IP_PEPPER','OXSTEED_CREDIT_LEDGER_HMAC_SECRET','ORIGIN_SHARED_SECRET']){
   assert.match(a[k],/^[a-f0-9]{64}$/);assert.notEqual(a[k],b[k]);
 }
 assert.match(a.STRIPE_SECRET_KEY,/^fixture_[a-f0-9]{64}$/);
 assert(!Object.keys(a).some(k=>/AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|RESEND_API_KEY|TWILIO_AUTH_TOKEN/.test(k)));
});
test('actual fixture refuses arbitrary local invocation or image',async()=>{
 const old=process.env.GITHUB_ACTIONS;delete process.env.GITHUB_ACTIONS;
 try{await assert.rejects(verify('malicious','a'.repeat(40)));}finally{if(old!==undefined)process.env.GITHUB_ACTIONS=old;}
});
