'use strict';

const jwt = require('jsonwebtoken');
const { isAccessTokenPayload } = require('../utils/accessToken');
const { isPracticeMode } = require('./runtime');

const { PRACTICE_PERSONAS, normalizeWorldId, currentPracticeContext, withPracticeWorld, withPracticeSystemContext } = require('./worldScope');

function isRefreshRoute(req) {
  return String(req?.path || '').endsWith('/auth/refresh')
    || String(req?.originalUrl || '').split('?')[0].endsWith('/auth/refresh');
}
function cookieToken(req, name) {
  const match = String(req?.headers?.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}
function requestTokens(req) {
  // The refresh handler uses the body token first and then the refresh
  // cookie. Bind the context to that exact credential, not a stale access
  // cookie from another selected persona.
  if (isRefreshRoute(req)) return [req?.body?.refreshToken || cookieToken(req, 'oxsteed_rt')].filter(Boolean);
  const access = cookieToken(req, 'oxsteed_access');
  const authorization = String(req?.headers?.authorization || '');
  return [access, authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : null].filter(Boolean);
}

function createPracticeRequestContext({ env = process.env } = {}) {
  return function practiceRequestContext(req, res, next) {
    if (!isPracticeMode(env)) return next();
    for (const token of requestTokens(req)) {
      let decoded;
      try {
        decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
      } catch {
        continue;
      }
      const isRefreshForRefreshEndpoint = decoded.type === 'refresh' && isRefreshRoute(req);
      if (isRefreshRoute(req) ? !isRefreshForRefreshEndpoint : !isAccessTokenPayload(decoded)) continue;
      if (decoded.impersonation === true || !PRACTICE_PERSONAS.includes(decoded.practice_persona)) {
        return res.status(401).json({ error: 'Practice sessions cannot use impersonation or admin identities.' });
      }

      const worldId = normalizeWorldId(decoded.practice_world_id);
      if (!worldId || typeof decoded.id !== 'string' || !decoded.id) {
        return res.status(401).json({ error: 'A practice session is required.', code: 'practice_world_required' });
      }
      req.practiceWorldId = worldId;
      req.practicePersona = decoded.practice_persona;
      req.practiceRefreshContext = isRefreshForRefreshEndpoint;
      return withPracticeWorld(worldId, next, req.practicePersona, { userId: decoded.id });
    }
    return next();
  };
}

function createPracticeWorldGuard({ pool, env = process.env } = {}) {
  if (!pool) throw new TypeError('Practice world guard requires a database pool');
  return async function practiceWorldGuard(req, res, next) {
    if (!isPracticeMode(env)) return next();
    const context = currentPracticeContext();
    if (!context?.worldId) return next();
    // Signature validation alone is insufficient for world-private routes.
    // Global identity parsing has already checked active/revoked status.
    // Refresh defers secret-hash verification to its own handler.
    if (!req.practiceRefreshContext && (req.user?.id !== context.userId
      || ['admin', 'super_admin', 'employee', 'support_agent'].includes(req.user?.role))) {
      return res.status(401).json({ error: 'practice_session_invalid' });
    }
    try {
      const { rows } = await pool.query(
        `UPDATE practice_worlds
            SET last_used_at = NOW()
          WHERE practice_world_id = $1 AND status = 'active'
            AND EXISTS (SELECT 1 FROM practice_world_personas p
              WHERE p.practice_world_id = $1 AND p.persona = $2 AND p.user_id = $3)
          RETURNING practice_world_id`,
        [context.worldId, context.persona, context.userId],
      );
      if (!rows[0]) {
        return res.status(410).json({ error: 'Practice world is no longer available.', code: 'practice_world_retired' });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  normalizeWorldId,
  currentPracticeContext,
  withPracticeWorld,
  withPracticeSystemContext,
  createPracticeRequestContext,
  createPracticeWorldGuard,
};
