'use strict';
const testCase=typeof global.test==='function'?global.test:require('node:test');
const assert=require('node:assert/strict');
const jwt=require('jsonwebtoken');
const crypto=require('node:crypto');
const prep=require('../utils/accessSigningRotationPrep.cjs');
const {verifyAccessToken}=require('../utils/accessToken');
const {hashLowEntropyCode}=require('../security/bearerTokens');
const LEGACY='synthetic-only-fixture-signing-secret-shared-with-other-hmacs';
const NEXT=crypto.randomBytes(32), ID='next-fixture-key';
const access={id:'synthetic-user',role:'customer',sid:'synthetic-session',jti:'synthetic-jti',typ:'access'};
const config=phase=>({version:1,phase,nextKeyId:ID,nextKeyBase64:NEXT.toString('base64')});
const adapter=phase=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:config(phase)});
const original=(payload=access, options={})=>jwt.sign(payload,LEGACY,{algorithm:'HS256',expiresIn:300,...options});
const nextToken=(payload=access,options={})=>jwt.sign(payload,NEXT,{algorithm:'HS256',expiresIn:300,keyid:ID,...options});
const refuses=fn=>assert.throws(fn,{code:'access_signing_rotation_refused'});

testCase('uninstalled source refuses actual activation before inspecting any secret input',()=>{
 assert.deepEqual(prep.readiness({OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED:'true',OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED:'true'}),{
   sourceEnabled:false,verifyRequested:true,signRequested:true,verificationEnabled:false,signingEnabled:false,runtimeActivationAllowed:false});
 refuses(()=>prep.createRuntimeAccessSigningAdapter(new Proxy({}, {get(){throw Error('must not inspect');}})));
});
testCase('compatibility preserves existing no-kid sessions and verifies only the known next generation',()=>{
 const c=adapter('compatibility'),legacy=original(),n=nextToken();
 assert.equal(c.verifyAccess(legacy).sid,access.sid);assert.equal(c.verifyAccess(n).sid,access.sid);
 const signed=c.signAccess(access,300);
 assert.equal(jwt.decode(signed,{complete:true}).header.kid,undefined);
 assert.equal(verifyAccessToken(signed,LEGACY).sid,access.sid);
 assert.equal(c.metadata.signsLegacyNoKid,true);
});
testCase('active signing uses new kid, preserves old session token bytes and rollback reads both',()=>{
 // Snapshot the actual legacy utility's HMAC and a synthetic existing
 // refresh-session hash before enabling the fixture's next signer.
 const legacyEnv=Object.freeze({JWT_SECRET:LEGACY});
 const storedOtp=hashLowEntropyCode('123456',legacyEnv);
 const refresh=jwt.sign({id:access.id,type:'refresh',jti:'synthetic-refresh'},LEGACY,{algorithm:'HS256',expiresIn:600});
 const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
 const sessionRows=new Map([[hash(refresh),{sid:access.sid,id:access.id}]]);
 const a=adapter('active'),legacy=original(),signed=a.signAccess(access,300);
 assert.equal(jwt.decode(signed,{complete:true}).header.kid,ID);
 assert.equal(a.verifyAccess(signed).sid,access.sid);assert.equal(a.verifyAccess(legacy).sid,access.sid);
 assert.throws(()=>verifyAccessToken(signed,LEGACY));
 const c=adapter('compatibility');assert.equal(c.verifyAccess(signed).jti,access.jti);
 assert.equal(prep.testOnly.verifyTransition(config('active'),config('compatibility'),'rollback-compatibility').sameNextGeneration,true);
 // Refresh session lookup is byte-hash based; adapter never rewrites existing
 // cookie or DB token material. Original fallback HMAC secret stays exact.
 assert.deepEqual(sessionRows.get(hash(refresh)),{sid:access.sid,id:access.id});
 assert.equal(sessionRows.has(hash(signed)),false);
 refuses(()=>a.verifyAccess(refresh));
 assert.equal(hashLowEntropyCode('123456',legacyEnv),storedOtp);
 assert.notEqual(hashLowEntropyCode('123456',{JWT_SECRET:NEXT.toString('base64')}),storedOtp);
});
testCase('unknown or malformed kid never falls back and HS256/type/expiry requirements remain strict',()=>{
 const a=adapter('active');
 const signedHeader=header=>{
   const b=Buffer.from(header).toString('base64url')+'.'+nextToken().split('.')[1];
   return b+'.'+crypto.createHmac('sha256',NEXT).update(b).digest('base64url');
 };
 for(const token of [
   signedHeader('{"alg":"HS256","typ":"JWT","kid":"other","kid":"'+ID+'"}'),
   signedHeader('{"alg":"HS256","typ":"JWT","kid":"'+ID+'","jku":"https://example.invalid"}'),
   signedHeader('{"alg":"HS256","typ":"JWT","kid":null}'),
   original(access,{keyid:'unknown'}), original(access,{keyid:ID}), nextToken(access,{keyid:'unknown'}),
   jwt.sign(access,NEXT,{algorithm:'HS256',expiresIn:300}), // new key without kid
   jwt.sign(access,NEXT,{algorithm:'HS384',expiresIn:300,keyid:ID}),
   jwt.sign({...access,exp:Math.floor(Date.now()/1000)-1},NEXT,{algorithm:'HS256',keyid:ID}),
   jwt.sign(access,NEXT,{algorithm:'HS256',keyid:ID}), // missing expiry
   nextToken({...access,isMfaToken:true}),nextToken({...access,isInternalAccessToken:true}),
   nextToken({...access,isPasskeyToken:true}),nextToken({...access,type:'refresh'}),
   nextToken({...access,aud:'wrong-purpose'}),nextToken({...access,typ:'guest'}),
   'not-a-token',
 ]) refuses(()=>a.verifyAccess(token));
 refuses(()=>a.signAccess({...access,type:'refresh'},300));
 refuses(()=>a.signAccess(access,0));refuses(()=>a.signAccess(access,31*86400));
 const impersonation={id:'synthetic-target',role:'customer',typ:'access',impersonation:true,jti:'synthetic-imp',impersonated_by:'synthetic-admin'};
 assert.equal(a.verifyAccess(a.signAccess(impersonation,60)).impersonation,true);
});
testCase('legacy retirement and exact transition do not reactivate old verification or replace key material',()=>{
 const retired=adapter('legacy-retired');refuses(()=>retired.verifyAccess(original()));
 assert.equal(retired.verifyAccess(retired.signAccess(access,300)).sid,access.sid);
 const step=prep.testOnly.verifyTransition;
 assert.equal(step(config('compatibility'),config('active'),'advance').sameNextGeneration,true);
 assert.equal(step(config('active'),config('legacy-retired'),'advance').nextPhase,'legacy-retired');
 refuses(()=>step(config('compatibility'),config('legacy-retired'),'advance'));
 refuses(()=>step(config('legacy-retired'),config('compatibility'),'rollback-compatibility'));
 refuses(()=>step(config('compatibility'),{...config('active'),nextKeyBase64:crypto.randomBytes(32).toString('base64')},'advance'));
 refuses(()=>step(config('compatibility'),{...config('active'),nextKeyId:'other-key'},'advance'));
 refuses(()=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:{...config('active'),nextKeyBase64:Buffer.from(LEGACY).toString('base64')}}));
 refuses(()=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:{...config('active'),nextKeyBase64:'malformed'}}));
 refuses(()=>prep.testOnly.fixtureAdapter({legacySecret:LEGACY,config:{...config('active'),unexpected:true}}));
});
