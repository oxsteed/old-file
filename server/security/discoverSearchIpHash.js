'use strict';

/**
 * Bounded Phase 4 checkpoint: only Discover analytics IP pseudonyms.
 * The deployed writer still uses the existing digest until a reviewed
 * source cutover. Other security/audit correlations are NOT migrated.
 */
const crypto = require('node:crypto');
const { isIP } = require('node:net');
const { hashIP } = require('../utils/encryption');

const DISCOVER_IP_HMAC_ENABLED = false;
const KEY_ID_PATTERN = /^[a-z][a-z0-9-]{0,16}$/;
const KEY_PATTERN = /^[0-9a-f]{64}$/i;
const DOMAIN = 'oxsteed-ip-hmac|h1|discover-search|';

function canonicalIp(ip) {
  if (ip === null || ip === undefined || ip === '') return null;
  if (typeof ip !== 'string' || ip.includes('%') || ip.length > 45) {
    throw new Error('Invalid Discover IP observation');
  }
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6) throw new Error('Invalid Discover IP observation');
  // WHATWG URL serializes a syntactically verified IPv6 literal canonically.
  // No network request or DNS lookup is involved.
  const normalized = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
  // Mapped IPv4 in either dotted or hexadecimal IPv6 syntax is the same
  // observation as the actual IPv4 address. Never treat arbitrary IPv6
  // addresses ending in dotted IPv4 as mapped.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (mapped) {
    const hi = parseInt(mapped[1], 16), lo = parseInt(mapped[2], 16);
    return [hi >>> 8, hi & 255, lo >>> 8, lo & 255].join('.');
  }
  return normalized;
}

function dedicatedConfig(env) {
  const raw = env.OXSTEED_IP_HMAC_KEY;
  const keyId = env.OXSTEED_IP_HMAC_KEY_ID;
  if (typeof raw !== 'string' || !KEY_PATTERN.test(raw) ||
      typeof keyId !== 'string' || !KEY_ID_PATTERN.test(keyId)) {
    throw new Error('Discover IP HMAC requires dedicated key configuration');
  }
  const key = Buffer.from(raw, 'hex');
  // Avoid accepting known other 32-byte key material in this dedicated role.
  // There is never a fallback to another configured key.
  for (const name of ['ENCRYPTION_KEY', 'OXSTEED_KEK', 'OXSTEED_BLIND_INDEX_KEY', 'OXSTEED_TIN_HMAC_KEY',
    'GROWTH_SUBJECT_PEPPER', 'CAREERS_IP_PEPPER', 'IP_HASH_SALT', 'JWT_SECRET']) {
    const other = env[name];
    if (typeof other === 'string' && KEY_PATTERN.test(other.trim()) &&
        key.equals(Buffer.from(other.trim(), 'hex'))) {
      throw new Error('Discover IP HMAC requires dedicated key configuration');
    }
  }
  return { key, keyId };
}

function hmacDiscoverSearchIp(ip, env) {
  // Validate configuration even for absent IP, rather than claiming the
  // enabled writer is healthy while misconfigured. No legacy fallback.
  const { key, keyId } = dedicatedConfig(env);
  const normalized = canonicalIp(ip);
  if (normalized === null) return null;
  const digest = crypto.createHmac('sha256', key)
    .update(DOMAIN + keyId + '|' + normalized, 'utf8').digest('base64url');
  return 'h1.' + keyId + '.' + digest;
}

function discoverSearchIpHash(ip) {
  if (!DISCOVER_IP_HMAC_ENABLED) return hashIP(ip);
  return hmacDiscoverSearchIp(ip, process.env);
}

module.exports = { discoverSearchIpHash, _test: { hmacDiscoverSearchIp, canonicalIp } };
