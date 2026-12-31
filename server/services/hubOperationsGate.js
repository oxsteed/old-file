'use strict';

// The entrepreneur trial and operational pathways are deliberately disjoint.
// Never enable live Hub operations by toggling the isolated test trial. Every
// domain still verifies the authenticated actor, custody, restricted DB role,
// capability and settlement prerequisites before reading or writing.
function hubOperationsEnabled(env = process.env) {
  return env.OXSTEED_HUB_OPERATIONS_ENABLED === 'true' &&
    env.WMS_RUNTIME_ENABLED === 'true' && env.OXSTEED_HUB_TRIAL !== 'true';
}

function assertHubOperationsEnabled(env = process.env) {
  if (!hubOperationsEnabled(env)) {
    throw Object.assign(new Error('Hub operations are not available'), { status: 503, code: 'hub_operations_pending' });
  }
}

function requireHubOperations(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  try { assertHubOperationsEnabled(); }
  catch (_) { return res.status(503).json({ code: 'hub_operations_pending' }); }
  return next();
}

module.exports = { hubOperationsEnabled, assertHubOperationsEnabled, requireHubOperations };
