'use strict';

// Security review F-16: every JWT this API mints shares one HMAC secret, so a
// verifier that only rejects a few known token kinds (MFA, refresh) accepts
// every other kind as a login. Access tokens therefore carry an explicit
// `typ: 'access'` claim, and every verifier admits a token ONLY when it has
// that type (an allow-list), never when it merely lacks a rejected marker.

const jwt = require('jsonwebtoken');
const {STANDARD_ACCESS_MAX_SECONDS}=require('./accessTokenLifetime');

const ACCESS_TOKEN_TYPE = 'access';
const PASSKEY_LOGIN_TOKEN_TYPE = 'passkey_login';
const PASSKEY_LOGIN_AUDIENCE = 'oxsteed:passkey-login';

// Markers of tokens that are never access tokens, even if a future signer
// copied `typ: 'access'` onto them by mistake.
function hasNonAccessMarker(decoded) {
  return decoded.isMfaToken === true
    || decoded.isPasskeyToken === true
    || decoded.isInternalAccessToken === true
    || decoded.type === 'refresh'
    || decoded.aud !== undefined;
}

/**
 * True only for a decoded access token minted by generateTokens (normal
 * sessions, which always carry a session id) or by the impersonation
 * exchange (which always carries the impersonation jti and admin id).
 */
function isAccessTokenPayload(decoded) {
  if (!decoded || typeof decoded !== 'object') return false;
  if (decoded.typ !== ACCESS_TOKEN_TYPE) return false;
  if (hasNonAccessMarker(decoded)) return false;
  if (decoded.id === undefined || decoded.id === null || decoded.id === '') return false;
  if (decoded.impersonation === true) {
    return typeof decoded.jti === 'string' && decoded.jti.length > 0
      && decoded.impersonated_by !== undefined && decoded.impersonated_by !== null;
  }
  return typeof decoded.sid === 'string' && decoded.sid.length > 0;
}

class AccessTokenTypeError extends jwt.JsonWebTokenError {
  constructor() {
    super('Token is not an access token');
    this.name = 'JsonWebTokenError';
    this.code = 'not_access_token';
  }
}

/**
 * Verify signature, algorithm and expiry, then require an access token.
 * Throws jwt errors (JsonWebTokenError / TokenExpiredError) on failure.
 */
// The legacy signature-only callers retain their existing type-specific
// rejection semantics while rotation is OFF. When ON, the strict adapter
// itself verifies access type, finite expiry and exactly selected kid.
function verifyAccessTokenSignature(token, secret) {
  const adapter=require('./accessSigningRotationPrep.cjs').getRuntimeAccessSigningAdapter(secret);
  return adapter?adapter.verifyAccess(token):jwt.verify(token,secret,{algorithms:['HS256']});
}
// Guest-capable money routes historically tolerate foreign/expired cookie
// artifacts. Once versioned access verification is active, a presented
// invalid or retired token must not silently become an anonymous payment.
function allowsLegacyGuestTokenFallback(secret) {
  try {
    return require('./accessSigningRotationPrep.cjs').getRuntimeAccessSigningAdapter(secret) === null;
  } catch {
    // Configuration drift/refusal is never guest authorization.
    return false;
  }
}
function durationSeconds(value) {
  if(Number.isSafeInteger(value)&&value>0)return value;
  const m=typeof value==='string'&&/^(\d+)(s|m|h|d)$/.exec(value);
  if(!m)return null;
  const seconds=Number(m[1])*({s:1,m:60,h:3600,d:86400}[m[2]]);
  return Number.isSafeInteger(seconds)&&seconds>0?seconds:null;
}
function assertAccessSigningRuntime(env=process.env){
  const adapter=require('./accessSigningRotationPrep.cjs').getRuntimeAccessSigningAdapter(env.JWT_SECRET,env);
  if(adapter){
    const duration=durationSeconds(env.JWT_EXPIRES_IN||'15m');
    if(!duration||duration>STANDARD_ACCESS_MAX_SECONDS)throw new jwt.JsonWebTokenError('Access signing expiry refused');
  }
}
function signAccessToken(payload,secret,options){
  const adapter=require('./accessSigningRotationPrep.cjs').getRuntimeAccessSigningAdapter(secret);
  if(!adapter)return jwt.sign(payload,secret,options);
  if(!options||Object.keys(options).length!==2||options.algorithm!=='HS256'||!Object.hasOwn(options,'expiresIn'))throw new jwt.JsonWebTokenError('Access signing options refused');
  return adapter.signAccess(payload,durationSeconds(options.expiresIn));
}
function verifyAccessToken(token, secret = process.env.JWT_SECRET) {
  if (!secret) throw new jwt.JsonWebTokenError('JWT secret is not configured');
  const decoded = verifyAccessTokenSignature(token,secret);
  if (!isAccessTokenPayload(decoded)) throw new AccessTokenTypeError();
  return decoded;
}

/** Non-throwing variant: the decoded access token, or null. */
function tryVerifyAccessToken(token, secret = process.env.JWT_SECRET) {
  if (!token || typeof token !== 'string') return null;
  try {
    return verifyAccessToken(token, secret);
  } catch {
    return null;
  }
}

module.exports = {
  ACCESS_TOKEN_TYPE,
  PASSKEY_LOGIN_TOKEN_TYPE,
  PASSKEY_LOGIN_AUDIENCE,
  AccessTokenTypeError,
  isAccessTokenPayload,
  assertAccessSigningRuntime,
  allowsLegacyGuestTokenFallback,
  signAccessToken,
  verifyAccessTokenSignature,
  verifyAccessToken,
  tryVerifyAccessToken,
};
