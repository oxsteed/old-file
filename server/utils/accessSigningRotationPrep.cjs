'use strict';

// Inert source-only preparation. The live signer/verifiers and every
// JWT_SECRET-derived non-JWT key remain unchanged. No environment flag can
// activate a source-disabled adapter, and no private configuration is read.
const SOURCE_ACCESS_SIGNING_ROTATION_ENABLED = false;
const VERIFY_FLAG = 'OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED';
const SIGN_FLAG = 'OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED';
const jwt = require('jsonwebtoken'), crypto = require('node:crypto');
const { isAccessTokenPayload } = require('./accessToken');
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

function readiness(env = {}) {
  // Only the named switches are examined; never read a JWT or key value.
  const verifyRequested = flag(env[VERIFY_FLAG]), signRequested = flag(env[SIGN_FLAG]);
  return Object.freeze({ sourceEnabled: SOURCE_ACCESS_SIGNING_ROTATION_ENABLED, verifyRequested, signRequested,
    verificationEnabled: false, signingEnabled: false, runtimeActivationAllowed: false });
}
function createRuntimeAccessSigningAdapter() {
  // Deliberately refuse before accessing any provided argument or env.
  throw refuse();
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

function fixtureAdapter({ legacySecret, config }) {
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
      try {decoded=jwt.verify(token,key,{algorithms:['HS256']});} catch (_) {throw refuse();}
      // The existing access-type validator retains its shared-secret
      // separation from refresh, MFA, passkey and internal access tokens.
      // All ordinary and impersonation access signers mint finite expiry.
      need(isAccessTokenPayload(decoded)&&Number.isSafeInteger(decoded.iat)&&Number.isSafeInteger(decoded.exp)
        &&decoded.exp>decoded.iat);
      return decoded;
    }
    function signAccess(payload, expiresInSeconds) {
      // No caller-supplied header/algorithm, inherited properties or helper
      // claim can bypass the exact issuer's access-type checks.
      need(payload&&Object.getPrototypeOf(payload)===Object.prototype&&isAccessTokenPayload(payload)
        &&!['iat','exp','nbf'].some(k=>own(payload,k))
        &&Number.isSafeInteger(expiresInSeconds)&&expiresInSeconds>0&&expiresInSeconds<=30*86400);
      try { return jwt.sign(payload,signsLegacy?legacy:next,{algorithm:'HS256',expiresIn:expiresInSeconds,
        ...(signsLegacy?{}:{keyid:id})}); } catch (_) {throw refuse();}
    }
    return Object.freeze({ signAccess, verifyAccess,
      metadata: Object.freeze({phase,nextKeyId:id,acceptsLegacyNoKid:acceptsLegacy,signsLegacyNoKid:signsLegacy,
        syntheticOnly:true,runtimeActivationAllowed:false}) });
  } finally { nextKey?.fill(0);legacyBytes?.fill(0); }
}

module.exports=Object.freeze({SOURCE_ACCESS_SIGNING_ROTATION_ENABLED,readiness,createRuntimeAccessSigningAdapter,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({fixtureAdapter,verifyTransition})}:{})});
