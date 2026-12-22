'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const jwt = require('jsonwebtoken');
const { isAccessTokenPayload } = require('../utils/accessToken');
const { isPracticeMode } = require('./runtime');

const contextStorage = new AsyncLocalStorage();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeWorldId(value) {
  const worldId = String(value || '').trim();
  return UUID_PATTERN.test(worldId) ? worldId.toLowerCase() : null;
}

function currentPracticeContext() {
  return contextStorage.getStore() || null;
}

function withPracticeWorld(worldId, callback, persona = null) {
  const normalizedWorldId = normalizeWorldId(worldId);
  if (!normalizedWorldId) throw new TypeError('A valid practice world ID is required');
  return contextStorage.run({ worldId: normalizedWorldId, persona, system: false }, callback);
}

function withPracticeSystemContext(callback) {
  return contextStorage.run({ worldId: null, system: true }, callback);
}

function requestTokens(req) {
  const tokens = [];
  const header = String(req?.headers?.cookie || '');
  const match = header.match(/(?:^|;\s*)oxsteed_access=([^;]+)/);
  if (match) {
    try { tokens.push(decodeURIComponent(match[1])); } catch { tokens.push(match[1]); }
  }
  const authorization = String(req?.headers?.authorization || '');
  if (authorization.startsWith('Bearer ')) tokens.push(authorization.slice(7).trim());
  const isRefreshRoute = String(req?.path || '').endsWith('/auth/refresh')
    || String(req?.originalUrl || '').split('?')[0].endsWith('/auth/refresh');
  if (isRefreshRoute) {
    const refreshMatch = header.match(/(?:^|;\s*)oxsteed_rt=([^;]+)/);
    if (refreshMatch) {
      try { tokens.push(decodeURIComponent(refreshMatch[1])); } catch { tokens.push(refreshMatch[1]); }
    }
    if (typeof req?.body?.refreshToken === 'string') tokens.push(req.body.refreshToken);
  }
  return tokens.filter(Boolean);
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
      const isAccess = isAccessTokenPayload(decoded);
      const isRefreshForRefreshEndpoint = decoded.type === 'refresh'
        && (String(req?.path || '').endsWith('/auth/refresh')
          || String(req?.originalUrl || '').split('?')[0].endsWith('/auth/refresh'));
      if (!isAccess && !isRefreshForRefreshEndpoint) continue;
      if (decoded.impersonation === true || decoded.practice_persona === 'admin') {
        return res.status(401).json({ error: 'Practice sessions cannot use impersonation or admin identities.' });
      }

      const worldId = normalizeWorldId(decoded.practice_world_id);
      if (!worldId) {
        return res.status(401).json({ error: 'A practice session is required.', code: 'practice_world_required' });
      }
      req.practiceWorldId = worldId;
      req.practicePersona = decoded.practice_persona || null;
      return withPracticeWorld(worldId, next, req.practicePersona);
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
    try {
      const { rows } = await pool.query(
        `UPDATE practice_worlds
            SET last_used_at = NOW()
          WHERE practice_world_id = $1 AND status = 'active'
          RETURNING practice_world_id`,
        [context.worldId],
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
