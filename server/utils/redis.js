/**
 * Shared Redis client for OxSteed server.
 *
 * Exports a single ioredis instance (or null when REDIS_URL is not set).
 * Import this everywhere Redis is needed - rateLimiter, helperContext, threadMemory -
 * so the process holds only one TCP connection to the Redis server.
 *
 * Usage:
 *   const redis = require('../utils/redis');
 *   if (redis) await redis.get('key');  // always guard with null check
 */

const logger = require('./logger');
const { getRedisTlsOptions } = require('./redisConfig');

let client = null;

if (process.env.REDIS_URL) {
  try {
    const Redis = require('ioredis');
    client = new Redis(process.env.REDIS_URL, {
      ...getRedisTlsOptions(process.env.REDIS_URL, process.env.NODE_ENV),
      maxRetriesPerRequest: 3,
      enableOfflineQueue: true,
      lazyConnect: true,
      retryStrategy(times) {
        // Redis is a required shared dependency for production Credit. Keep
        // retrying with a bounded delay so a restart recovers the singleton.
        return Math.min(Math.max(times * 200, 200), 5000);
      },
    });
    client.connect()
      .then(() => logger.info('Redis: connected'))
      .catch(err => logger.warn('Redis: connect pending after failure', { message: err.message }));
    client.on('error', err => logger.warn('Redis: error', { message: err.message }));
  } catch (err) {
    // TLS posture refusals (D-2451) must be loud: silently disabling Redis
    // would hide a plaintext/verification misconfiguration.
    logger.error('Redis: initialization failed - Redis features disabled', { message: err.message });
    client = null;
  }
} else {
  logger.info('Redis: REDIS_URL not set - Redis features disabled (in-memory rate limiting only)');
}

module.exports = client;
