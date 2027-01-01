'use strict';

// Source-gated runtime preparation. Every gate is OFF in this release.
// No environment switch can enable a source-disabled verifier/issuer, and
// JWT_SECRET-derived non-access keys are never changed.
const SOURCE_ACCESS_SIGNING_ROTATION_ENABLED = false;
const SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED = false;
const SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED = false;
const KEYRING_ENV = 'OXSTEED_ACCESS_SIGNING_KEYRING_JSON';
const VERIFY_FLAG = 'OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED';
const SIGN_FLAG = 'OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED';
const jwt = require('jsonwebtoken'), crypto = require('node:crypto');
const { isAccessTokenPayload } = require('./accessToken');
const {accessTokenMaxSeconds,IMPERSONATION_ACCESS_MAX_SECONDS}=require('./accessTokenLifetime');
const PHASES = ['compatibility', 'active', 'legacy-retired'];
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const CFG = ['version', 'phase', 'nextKeyId', 'nextKeyBase64'];

function refuse() { return Object.assign(new Error('Access signing rotation preparation refused'), { code: 'access_signing_rotation_refused' }); }
function need(value) { if (!value) throw refuse(); }
function exact(obj, keys) {
  return obj && Object.getPrototypeOf(obj) === Object.prototype
    && Reflect.ownKeys(obj).length === keys.length
    && keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(obj,k) || {}, 'value'));
}
function own(obj, prop) { return Object.hasOwn(obj, prop); }
function flag(value) { return /^(1|true|yes|on)$/i.test(String(value || '').trim()); }
// Legacy mode is available only with an unrequested rotation. Accept the
// exact absent/empty/false flag spellings and absent/empty keyring, not
// arbitrary false-like/invalid values or a silently ignored keyring.
function requireUnrequestedRotation(env) {
  const off=value=>value===undefined||value===''||value==='false';
  need(off(env[VERIFY_FLAG])&&off(env[SIGN_FLAG]));
  const raw=env[KEYRING_ENV];
  need(raw===undefined||raw==='');
}

function readiness(env = {}) {
  // Only the named switches are examined; never read a JWT or key value.
  const verifyRequested = flag(env[VERIFY_FLAG]), signRequested = flag(env[SIGN_FLAG]);
  return Object.freeze({ sourceEnabled: SOURCE_ACCESS_SIGNING_ROTATION_ENABLED, verifyRequested, signRequested,
    verificationEnabled: false, signingEnabled: false, runtimeActivationAllowed: false });
}
function createRuntimeAccessSigningAdapter(input) {
  // Refuse before touching arguments while verifier source gate is OFF.
  need(SOURCE_ACCESS_SIGNING_ROTATION_ENABLED);
  const {legacySecret,env}=input;
  need(env&&legacySecret===env.JWT_SECRET&&typeof legacySecret==='string');
  need(String(env.OXSTEED_APP_MODE||'standard').trim().toLowerCase()==='standard');
  const verify=env[VERIFY_FLAG],sign=env[SIGN_FLAG],raw=env[KEYRING_ENV];
  need(verify==='true'&&(sign==='true'||sign==='false')&&typeof raw==='string'&&raw.length<=1024);
  let config;try{config=JSON.parse(raw);need(config&&typeof config==='object'&&JSON.stringify(config)===raw);}catch(_){throw refuse();}
  need(config.phase==='compatibility'?sign==='false':sign==='true'&&SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED);
  if(config.phase==='legacy-retired')need(SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED);
  return buildAdapter({legacySecret,config,preserveJwtErrors:true,syntheticOnly:false});
}
let runtime;
function getRuntimeAccessSigningAdapter(legacySecret,env=process.env){
  if(!SOURCE_ACCESS_SIGNING_ROTATION_ENABLED){
    need(!SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED&&!SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED);
    requireUnrequestedRotation(env);
    return null;
  }
  need(!SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED||SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED);
  // Bind once per process, including app mode; never silently reinterpret
  // mutable settings or switch to a weaker practice verifier.
  const fingerprint=crypto.createHash('sha256').update(JSON.stringify([
    legacySecret,env.JWT_SECRET,env[VERIFY_FLAG],env[SIGN_FLAG],env[KEYRING_ENV],env.OXSTEED_APP_MODE,env.JWT_EXPIRES_IN])).digest('hex');
  if(runtime){need(runtime.fingerprint===fingerprint);return runtime.adapter;}
  // Practice remains a distinct deployment with its own legacy secret and
  // mixed access/refresh world-context verifier. No standard keyring there.
  let adapter;
  if(String(env.OXSTEED_APP_MODE||'standard').trim().toLowerCase()==='practice'){
    requireUnrequestedRotation(env);
    need(legacySecret===env.JWT_SECRET);
    adapter=null;
  }else adapter=createRuntimeAccessSigningAdapter({legacySecret,env});
  runtime=Object.freeze({fingerprint,adapter});return adapter;
}
function parseFixtureConfig(config) {
  need(exact(config, CFG) && config.version === 1 && PHASES.includes(config.phase)
    && typeof config.nextKeyId === 'string' && ID.test(config.nextKeyId)
    && typeof config.nextKeyBase64 === 'string' && config.nextKeyBase64.length <= 88);
  const key = Buffer.from(config.nextKeyBase64, 'base64');
  if (key.length < 32 || key.length > 64 || key.toString('base64') !== config.nextKeyBase64) { key.fill(0); throw refuse(); }
  return key;
}
function equalKey(a,b) { return a.length === b.length && crypto.timingSafeEqual(a,b); }

function verifyTransition(prior, next, direction) {
  let a,b;
  try {
    a=parseFixtureConfig(prior); b=parseFixtureConfig(next);
    need(prior.nextKeyId===next.nextKeyId && equalKey(a,b));
    // No skipped phase, no key-ID reuse/replacement, no reopening retired
    // legacy validation. Rollback retains recognition of the same new kid.
    need(direction==='advance'
      ? (prior.phase==='compatibility'&&next.phase==='active') || (prior.phase==='active'&&next.phase==='legacy-retired')
      : direction==='rollback-compatibility'&&prior.phase==='active'&&next.phase==='compatibility');
    return Object.freeze({sameNextGeneration:true,priorPhase:prior.phase,nextPhase:next.phase,
      legacySecretChanged:false,runtimeActivationAllowed:false});
  } finally { a?.fill(0); b?.fill(0); }
}

// Detached operator-proof fixture. A timestamp cannot prove issuer closure
// or socket disconnection. A future separately authorized operator must
// independently establish those facts against the exact physical release,
// including absence of rollback issuers. This fixture is never runtime auth.
function retirementWindowFixture({clock,activeConfig,fenceId,cutoffSeconds,legacyMaxSeconds,skewSeconds}){
  need(activeConfig?.phase==='active');
  const key=parseFixtureConfig(activeConfig),nextKeyId=activeConfig.nextKeyId;
  let generation;try{generation=crypto.createHash('sha256').update(key).digest();}finally{key.fill(0);}
  need(typeof clock==='function'&&typeof nextKeyId==='string'&&ID.test(nextKeyId)
    &&typeof fenceId==='string'&&ID.test(fenceId)&&Number.isSafeInteger(cutoffSeconds)&&cutoffSeconds>=0
    &&Number.isSafeInteger(legacyMaxSeconds)&&legacyMaxSeconds>=IMPERSONATION_ACCESS_MAX_SECONDS
    &&Number.isSafeInteger(skewSeconds)&&skewSeconds>=0);
  const earliest=cutoffSeconds+legacyMaxSeconds+2*skewSeconds;
  need(Number.isSafeInteger(earliest));
  const receipts=new WeakSet();let observed=false;
  const fields=['nextKeyId','fenceId','cutoffSeconds','issuerCount','rollbackIssuerCount','socketDrainAtSeconds','legacySocketCount','observedAtSeconds'];
  const now=()=>{const t=clock();need(Number.isSafeInteger(t)&&t>=0);return t;};
  function observe(evidence){
    need(!observed&&exact(evidence,fields)&&evidence.nextKeyId===nextKeyId&&evidence.fenceId===fenceId
      &&evidence.cutoffSeconds===cutoffSeconds&&evidence.issuerCount===0&&evidence.rollbackIssuerCount===0
      &&evidence.legacySocketCount===0&&Number.isSafeInteger(evidence.socketDrainAtSeconds)
      &&Number.isSafeInteger(evidence.observedAtSeconds)&&evidence.socketDrainAtSeconds>=earliest
      &&evidence.observedAtSeconds>=evidence.socketDrainAtSeconds&&evidence.observedAtSeconds===now());
    const receipt=Object.freeze({...evidence});observed=true;receipts.add(receipt);return receipt;
  }
  function verify(prior,next,receipt){
    // Consume even on wrong phase/key or stale observation. No reusable
    // deserialized receipt, no cross-fence instance, no rollback reopening.
    need(receipts.has(receipt));receipts.delete(receipt);
    need(receipt.observedAtSeconds===now()&&prior?.phase==='active'&&next?.phase==='legacy-retired'
      &&prior.nextKeyId===nextKeyId&&next.nextKeyId===nextKeyId);
    const key=parseFixtureConfig(prior);try{need(equalKey(generation,crypto.createHash('sha256').update(key).digest()));}finally{key.fill(0);}
    verifyTransition(prior,next,'advance');
    return Object.freeze({windowElapsed:true,issuerAndSocketEvidenceRequired:true,syntheticOnly:true,runtimeActivationAllowed:false});
  }
  return Object.freeze({observe,verify});
}

function buildAdapter({ legacySecret, config, preserveJwtErrors=false, syntheticOnly=true }) {
  let nextKey, legacyBytes;
  try {
    need(typeof legacySecret==='string' && legacySecret.length>0 && legacySecret.length<=8192);
    legacyBytes=Buffer.from(legacySecret,'utf8');
    nextKey=parseFixtureConfig(config);
    need(!equalKey(legacyBytes,nextKey));
    // KeyObjects capture private bytes inside the synthetic fixture only.
    const legacy=crypto.createSecretKey(legacyBytes), next=crypto.createSecretKey(nextKey);
    const phase=config.phase,id=config.nextKeyId;
    const acceptsLegacy=phase!=='legacy-retired', signsLegacy=phase==='compatibility';
    function verifyAccess(token) {
      // Header is untrusted until verify. It selects exactly one approved
      // key; unknown/invalid kid never falls back to the legacy signer.
      need(typeof token==='string'&&token.length>0&&token.length<=64*1024);
      let header;
      try {
        const parts=token.split('.');
        need(parts.length===3&&parts.every(part=>/^[a-zA-Z0-9_-]+$/.test(part)));
        const raw=Buffer.from(parts[0],'base64url');
        need(raw.toString('base64url')===parts[0]);
        const serialized=new TextDecoder('utf-8',{fatal:true}).decode(raw);
        header=JSON.parse(serialized);
        // Every current access issuer uses jsonwebtoken's authored compact
        // header. Reject duplicate/ambiguous members and unsupported key URL
        // or critical-header semantics rather than interpret them.
        need(exact(header,own(header,'kid')?['alg','typ','kid']:['alg','typ'])
          &&JSON.stringify(header)===serialized&&header.alg==='HS256'&&header.typ==='JWT');
      } catch (_) {throw refuse();}
      let key;
      if (!own(header,'kid')) {need(acceptsLegacy);key=legacy;}
      else {need(typeof header.kid==='string'&&header.kid===id);key=next;}
      let decoded;
      try {decoded=jwt.verify(token,key,{algorithms:['HS256']});} catch (err) {if(preserveJwtErrors&&err instanceof jwt.JsonWebTokenError)throw err;throw refuse();}
      // The existing access-type validator retains its shared-secret
      // separation from refresh, MFA, passkey and internal access tokens.
      // All ordinary and impersonation access signers mint finite expiry.
      need(isAccessTokenPayload(decoded)&&Number.isSafeInteger(decoded.iat)&&Number.isSafeInteger(decoded.exp)
        &&decoded.iat>=0&&decoded.iat<=Math.floor(Date.now()/1000)&&decoded.exp>decoded.iat
        &&decoded.exp-decoded.iat<=accessTokenMaxSeconds(decoded));
      return decoded;
    }
    function signAccess(payload, expiresInSeconds) {
      // No caller-supplied header/algorithm, inherited properties or helper
      // claim can bypass the exact issuer's access-type checks.
      need(payload&&Object.getPrototypeOf(payload)===Object.prototype&&isAccessTokenPayload(payload)
        &&!['iat','exp','nbf'].some(k=>own(payload,k))
        &&Number.isSafeInteger(expiresInSeconds)&&expiresInSeconds>0&&expiresInSeconds<=accessTokenMaxSeconds(payload));
      try { return jwt.sign(payload,signsLegacy?legacy:next,{algorithm:'HS256',expiresIn:expiresInSeconds,
        ...(signsLegacy?{}:{keyid:id})}); } catch (_) {throw refuse();}
    }
    return Object.freeze({ signAccess, verifyAccess,
      metadata: Object.freeze({phase,nextKeyId:id,acceptsLegacyNoKid:acceptsLegacy,signsLegacyNoKid:signsLegacy,
        syntheticOnly,runtimeActivationAllowed:false}) });
  } finally { nextKey?.fill(0);legacyBytes?.fill(0); }
}

function fixtureAdapter({legacySecret,config}){return buildAdapter({legacySecret,config});}
module.exports=Object.freeze({SOURCE_ACCESS_SIGNING_ROTATION_ENABLED,SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED,SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED,readiness,createRuntimeAccessSigningAdapter,getRuntimeAccessSigningAdapter,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({fixtureAdapter,verifyTransition,retirementWindowFixture})}:{})});
