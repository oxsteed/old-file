const redis = require('../utils/redis');
const logger = require('../utils/logger');
const { createTtlCache } = require('../utils/processState');
const { STANDARD_ACCESS_MAX_SECONDS, IMPERSONATION_ACCESS_MAX_SECONDS } = require('../utils/accessTokenLifetime');

// Token revocation service for managing JWT blacklist
// When a user logs out or changes password, their tokens are revoked
// immediately, even if they haven't expired yet.
//
// Storage:
// - Redis (if available) for distributed deployments
// - In-memory TTL-bounded caches for single-instance deployments
//
// TTL: matches JWT expiry times (15m for access, 7d for refresh)

// V2-P1-06: the in-memory fallbacks are TTL-bounded via the shared
// process-state contract so entries expire exactly like their Redis EX
// counterparts instead of lingering until the size cap evicts them.
const tokenBlacklist = createTtlCache({ name: 'token-blacklist', ttlMs: 7 * 24 * 60 * 60 * 1000, maxEntries: 20000 });
// H18 fix: user-level revocation markers for the in-memory branch.
// revokeAllUserTokens records userId -> revokedAtMs here; isRevoked consults
// it with the same iat comparison as the Redis branch, so a revoked user's
// old tokens are rejected while tokens issued after the revocation (fresh
// login) keep working.
const userRevocationMarkers = createTtlCache({ name: 'user-revocation-markers', ttlMs: 7 * 24 * 60 * 60 * 1000, maxEntries: 10000 });

function revocationUnavailable(operation, cause) {
  const error = new Error(`Token revocation service unavailable during ${operation}`);
  error.code = 'token_revocation_unavailable';
  error.statusCode = 503;
  error.cause = cause;
  return error;
}

class TokenRevocationService {
  /**
   * Revoke an access token (15-minute TTL)
   */
  async revokeAccessToken(tokenId) {
    const ttl = STANDARD_ACCESS_MAX_SECONDS; // 15 minutes
    return this.revoke(tokenId, ttl, 'access');
  }

  // Session rows store the access-token identifier (SHA-256) rather than the
  // raw JWT. Keep a dedicated name so callers do not hash an already-hashed
  // value and accidentally leave the revoked session usable.
  async revokeAccessTokenId(tokenId) {
    const ttl = STANDARD_ACCESS_MAX_SECONDS;
    return this.revoke(tokenId, ttl, 'access');
  }

  /**
   * Revoke a refresh token (7-day TTL)
   */
  async revokeRefreshToken(tokenId) {
    const ttl = 7 * 24 * 60 * 60; // 7 days
    return this.revoke(tokenId, ttl, 'refresh');
  }

  /**
   * Revoke an impersonation session by JWT jti.
   *
   * Impersonation tokens deliberately skip the standard token blacklist in
   * the auth middleware (they are short-lived and tracked separately), so
   * ending a session must record the jti here; the middleware checks it
   * explicitly for impersonation tokens. TTL matches the 30-minute
   * impersonation JWT lifetime.
   */
  async revokeImpersonationSession(jti) {
    if (!jti) return;
    return this.revoke(`impersonation-jti:${jti}`, IMPERSONATION_ACCESS_MAX_SECONDS, 'impersonation');
  }

  /**
   * Check whether an impersonation session (JWT jti) was revoked via
   * endImpersonation. Only the per-jti entry is consulted here; the
   * target-user and impersonating-admin user-level markers are checked
   * separately by the auth middleware via isRevoked.
   */
  async isImpersonationSessionRevoked(jti) {
    if (!jti) return false;
    const tokenId = `impersonation-jti:${jti}`;
    try {
      if (redis) {
        return !!(await redis.get(`revoked:${tokenId}`));
      }
      return tokenBlacklist.get(tokenId) === true;
    } catch (err) {
      logger.error('Failed to check impersonation revocation', { error: err.message });
      throw revocationUnavailable('impersonation check', err);
    }
  }

  /**
   * Revoke all tokens for a user (e.g., on password change)
   */
  async revokeAllUserTokens(userId) {
    try {
      if (redis) {
        // Use a user-level revocation key
        const key = `revoked:user:${userId}`;
        const timestamp = Date.now();
        await redis.set(key, timestamp, 'EX', 7 * 24 * 60 * 60); // 7 days
        logger.info('Revoked all user tokens', { userId });
      } else {
        // In-memory fallback: record the user-level revocation timestamp so
        // isRevoked's in-memory branch can honor it (previously it stored a
        // marker string that nothing ever read).
        userRevocationMarkers.set(String(userId), Date.now());
        logger.info('Revoked all user tokens (in-memory)', { userId });
      }
    } catch (err) {
      logger.error('Failed to revoke user tokens', { userId, error: err.message });
      // A failed revocation is security-critical. Callers must not continue
      // with a password change, account deletion, or successful logout while
      // previously issued tokens may still be active.
      throw revocationUnavailable('user-token revocation', err);
    }
  }

  /**
   * Check if a token is revoked.
   *
   * @param {string} tokenId   SHA-256 of the raw token.
   * @param {number|string} userId
   * @param {number} [tokenIat] JWT `iat` claim (seconds). If provided, the
   *   user-level revocation marker only applies to tokens issued BEFORE the
   *   revocation timestamp. Without this, a single logout would lock the user
   *   out for the full user-revocation TTL (7 days) even after a fresh login.
   */
  async isRevoked(tokenId, userId, tokenIat) {
    try {
      if (redis) {
        const [revokedToken, revokedUser] = await Promise.all([
          redis.get(`revoked:${tokenId}`),
          redis.get(`revoked:user:${userId}`),
        ]);
        if (revokedToken) return true;
        if (revokedUser) {
          const revokedAtMs = Number(revokedUser);
          if (!Number.isFinite(revokedAtMs)) return true;
          if (typeof tokenIat !== 'number') return true;
          // iat is seconds; revokedAt is ms. Reject only tokens issued at or
          // before the revocation moment.
          return tokenIat * 1000 <= revokedAtMs;
        }
        return false;
      } else {
        if (tokenBlacklist.get(tokenId) === true) return true;
        // H18: honor user-level revocation in the in-memory branch, mirroring
        // the Redis branch semantics. Tokens issued at or before the
        // revocation moment are rejected; newer tokens (fresh login) pass.
        const revokedAtMs = userRevocationMarkers.get(String(userId));
        if (revokedAtMs == null) return false;
        if (typeof tokenIat !== 'number') return true;
        return tokenIat * 1000 <= revokedAtMs;
      }
    } catch (err) {
      logger.error('Failed to check token revocation', { tokenId, error: err.message });
      // Fail closed: an unavailable blacklist must never be treated as an
      // empty blacklist. Authentication middleware converts this to a 503 so
      // clients can retry without receiving a misleading 401.
      throw revocationUnavailable('token check', err);
    }
  }

  /**
   * Internal revoke function
   */
  async revoke(tokenId, ttlSeconds, tokenType) {
    try {
      if (redis) {
        const key = `revoked:${tokenId}`;
        await redis.set(key, tokenType, 'EX', ttlSeconds);
        logger.debug('Token revoked', { tokenId, tokenType, ttl: ttlSeconds });
      } else {
        // In-memory fallback: TTL matches the token lifetime so the entry
        // expires exactly like its Redis EX counterpart.
        tokenBlacklist.set(tokenId, true, ttlSeconds * 1000);
        logger.debug('Token revoked (in-memory)', { tokenId, tokenType });
      }
    } catch (err) {
      logger.error('Failed to revoke token', { tokenId, error: err.message });
      throw revocationUnavailable('token revocation', err);
    }
  }
}

module.exports = new TokenRevocationService();
