'use strict';

const jwt = require('jsonwebtoken');

// Clinical data is deliberately independent from the general launch-gate
// override and legacy default-ON flags. Only a literal operator setting in
// standard mode can permit access after the separate readiness review.
function clinicRuntimeEnabled(env = process.env) {
  return env.OXSTEED_CLINIC_RUNTIME_ENABLED === 'true'
    && String(env.OXSTEED_APP_MODE || 'standard').trim().toLowerCase() === 'standard';
}

function noClinicCache(req, res, next) {
  res.set('Cache-Control','private, no-store');
  return next();
}

function requireClinicRuntime(req, res, next) {
  if (!clinicRuntimeEnabled()) return res.status(503).json({ code:'clinic_unavailable' });
  return next();
}

// The default-branch auth middleware does not yet understand PR1252's
// practice credential. Deny its actual world/persona markers as an
// additional negative check after authentication; a decoded claim never
// grants access. Check both accepted credential locations, like the
// impersonation deny gate. Practice deployment itself is denied above.
function practiceCredential(token) {
  if (typeof token !== 'string' || !token) return false;
  try {
    const payload = jwt.decode(token);
    return payload && typeof payload === 'object'
      && (Object.hasOwn(payload,'practice_world_id') || Object.hasOwn(payload,'practice_persona'));
  } catch { return false; }
}
function rejectClinicPracticeSession(req, res, next) {
  const auth=req.headers?.authorization;
  const cookie=req.headers?.cookie;
  const tokens = [];
  if (typeof auth==='string' && /^Bearer /i.test(auth)) tokens.push(auth.slice(7));
  if (typeof cookie==='string') {
    for (const match of cookie.matchAll(/(?:^|;\s*)oxsteed_access=([^;]+)/g)) {
      try { tokens.push(decodeURIComponent(match[1])); } catch { tokens.push(match[1]); }
    }
  }
  if (req.user?.practice_world_id != null || req.user?.practice_persona != null
    || tokens.some(practiceCredential)) {
    return res.status(403).json({code:'clinic_session_unavailable'});
  }
  return next();
}

function clinicAvailability(req,res,next) {
  // The off-state reveals no identity, clinic or patient data and performs
  // no authentication or clinic query. The on-state is authenticated below.
  if (!clinicRuntimeEnabled()) return res.json({available:false,provisioningAvailable:false});
  return next();
}
function availableToSession(req,res) {
  return res.json({available:clinicRuntimeEnabled(),provisioningAvailable:false});
}

// Do not revive the previous any-authenticated-user clinic creation path
// just because an operator turns on the runtime. A separate reviewed
// clinic/facility provisioning and ownership approval policy is required.
function clinicProvisioningUnavailable(req,res) {
  return res.status(503).json({code:'clinic_provisioning_unavailable'});
}

module.exports={clinicRuntimeEnabled,noClinicCache,requireClinicRuntime,
  rejectClinicPracticeSession,clinicAvailability,availableToSession,clinicProvisioningUnavailable};
