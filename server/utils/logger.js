/**
 * server/utils/logger.js
 *
 * Lightweight structured logger.
 *
 * In production: emits newline-delimited JSON (NDJSON) - parseable by log
 * aggregators (Datadog, Logtail, Papertrail, etc.).
 *
 * In development: pretty-prints colored output to the console.
 *
 * Usage:
 *   const logger = require('../utils/logger');
 *   logger.info('User registered', { userId: 42 });
 *   logger.warn('Slow query', { ms: 850 });
 *   logger.error('DB connection failed', err);
 */

'use strict';

const { redactPiiInString, isFinancialKey } = require('./piiRedaction');
const { redactPath } = require('./sensitiveUrl');

const IS_PROD = process.env.NODE_ENV === 'production';

// ANSI color codes (dev only)
const C = {
  reset:  '\x1b[0m',
  gray:   '\x1b[90m',
  cyan:   '\x1b[36m',
  yellow: '\x1b[33m',
  red:    '\x1b[31m',
  bold:   '\x1b[1m',
};

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const LEVEL_LABEL = { 10: 'DEBUG', 20: 'INFO', 30: 'WARN', 40: 'ERROR' };
const LEVEL_COLOR = { 10: C.gray, 20: C.cyan, 30: C.yellow, 40: C.red };

const MIN_LEVEL = LEVELS[process.env.LOG_LEVEL] ?? (IS_PROD ? LEVELS.info : LEVELS.debug);

/**
 * FIX #7: Sanitize sensitive data from logs to prevent credential leakage.
 * Redacts passwords, tokens, API keys, and other secrets.
 */
function sanitizeMeta(obj) {
  if (obj === null || obj === undefined) return obj;
  // Security review F-05: emails, phone numbers and card/account-length
  // digit runs are masked in every logged string.
  if (typeof obj === 'string') return redactPiiInString(obj);
  if (typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj;

  const sensitiveKeys = [
    'password', 'password_hash', 'passwordHash',
    'token', 'tokens', 'accessToken', 'refreshToken', 'mfaToken',
    'secret', 'api_key', 'apiKey', 'stripe_secret', 'stripeSecret',
    'authorization', 'auth', 'credential', 'credentials',
    'jwt', 'session', 'cookie', 'cookies',
    'otp', 'otp_code', 'totp_secret', 'backup_codes',
    'totp', 'query_norm', 'props',
    'stepupcode', 'mfacode', 'currentpin', 'activationcode', 'code_hash', 'binding_hash', 'pin_hash', 'pin_salt',
    'didit_token', 'checkr_token', 'twilio_token',
    'aws_secret', 'redis_url', 'database_url',
    'private_key', 'pepper', 'webhook', 'dsn', 'signature_data', 'blind_index'
  ];

  // Deep clone and redact
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeMeta(item));
  }

  const sanitized = {};
  for (const [key, value] of Object.entries(obj)) {
    const keyLower = key.toLowerCase();
    if (keyLower === 'pin' || isFinancialKey(keyLower) || sensitiveKeys.some(sensitive => keyLower.includes(sensitive))) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null && !(value instanceof Date)) {
      sanitized[key] = sanitizeMeta(value);
    } else if (typeof value === 'string') {
      sanitized[key] = redactPiiInString(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

/**
 * Serialize an error to a plain object so it appears in JSON output.
 */
function serializeError(err) {
  if (!err || typeof err !== 'object') return err;
  return {
    message: redactPiiInString(err.message),
    name:    err.name,
    stack:   IS_PROD ? undefined : err.stack,
    code:    err.code,
    status:  err.status || err.statusCode,
  };
}

function log(level, message, meta) {
  if (level < MIN_LEVEL) return;

  const ts = new Date().toISOString();
  message = typeof message === 'string' ? redactPiiInString(message) : message;

  if (IS_PROD) {
    // Structured JSON for log aggregation
    const entry = {
      ts,
      level: LEVEL_LABEL[level],
      msg:   message,
    };
    if (meta !== undefined) {
      if (meta instanceof Error) {
        entry.err = serializeError(meta);
      } else if (meta && typeof meta === 'object') {
        // FIX #7: Sanitize meta to prevent credential leakage
        Object.assign(entry, sanitizeMeta(meta));
      } else {
        entry.meta = sanitizeMeta(meta);
      }
    }
    // Use stdout for info/debug, stderr for warn/error
    const stream = level >= LEVELS.warn ? process.stderr : process.stdout;
    stream.write(JSON.stringify(entry) + '\n');
  } else {
    // Pretty dev output
    const label = LEVEL_LABEL[level].padEnd(5);
    const color = LEVEL_COLOR[level] || '';
    let line = `${C.gray}${ts}${C.reset} ${color}${C.bold}${label}${C.reset} ${message}`;
    if (meta !== undefined) {
      if (meta instanceof Error) {
        line += `\n  ${C.red}${meta.stack || meta.message}${C.reset}`;
      } else if (meta && typeof meta === 'object') {
        try {
          line += `  ${C.gray}${JSON.stringify(sanitizeMeta(meta))}${C.reset}`;
        } catch {
          line += `  [unstringifiable object]`;
        }
      } else {
        line += `  ${C.gray}${sanitizeMeta(meta)}${C.reset}`;
      }
    }
    const stream = level >= LEVELS.warn ? process.stderr : process.stdout;
    stream.write(line + '\n');
  }
}

const logger = {
  debug: (msg, meta) => log(LEVELS.debug, msg, meta),
  info:  (msg, meta) => log(LEVELS.info,  msg, meta),
  warn:  (msg, meta) => log(LEVELS.warn,  msg, meta),
  error: (msg, meta) => log(LEVELS.error, msg, meta),

  /**
   * Returns an Express request-logging middleware.
   * Logs method, path, status, response time, and correlation ID for tracing.
   */
  requestMiddleware() {
    return (req, res, next) => {
      const start = Date.now();
      res.on('finish', () => {
        const ms    = Date.now() - start;
        const level = res.statusCode >= 500 ? LEVELS.error
                    : res.statusCode >= 400 ? LEVELS.warn
                    : LEVELS.info;
        // Security review F-05: capability tokens in the path (invoice,
        // tracking, unsubscribe, offer links...) and query strings are
        // never logged.
        log(level, `${req.method} ${redactPath(req.originalUrl || req.path)}`, {
          status: res.statusCode,
          ms,
          ip: req.ip,
          correlationId: req.correlationId,
        });
      });
      next();
    };
  },
};

module.exports = logger;
module.exports._sanitizeMeta = sanitizeMeta;
