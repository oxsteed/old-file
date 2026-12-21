'use strict';

/**
 * server/utils/webhookUrlSafety.js
 *
 * SSRF guard for outbound business webhook targets. A webhook URL is only
 * accepted when it uses HTTPS and every IP the hostname resolves to is a
 * globally routable (public) address. Internal, loopback, link-local,
 * multicast, reserved, and documentation ranges are all denied, including
 * IPv4-mapped IPv6 forms.
 *
 * Used at registration time (businessIntegrationsController.createWebhook)
 * and re-checked at delivery time (opsActionsController.attemptWebhookRedelivery),
 * so DNS rebinding between registration and delivery cannot redirect a
 * webhook at internal infrastructure.
 *
 * DNS failures and timeouts are treated as unsafe (fail closed).
 */

const dns = require('dns').promises;
const https = require('https');
const net = require('net');
const logger = require('./logger');

const DNS_TIMEOUT_MS = 5000;

// ── IP helpers ─────────────────────────────────────────────────────────────

/**
 * Convert a dotted-quad IPv4 string to a 32-bit unsigned integer.
 * Returns null when the input is not a valid IPv4 address.
 */
function ipv4ToInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    n = n * 256 + octet;
  }
  return n >>> 0;
}

/**
 * Expand an IPv6 address (with optional embedded IPv4 tail) to a 128-bit
 * BigInt. Returns null when the input is not parseable.
 */
function ipv6ToBigInt(ip) {
  const clean = String(ip).split('%')[0].toLowerCase();
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const parseHalf = (half) => {
    if (half === '' || half === undefined) return [];
    const out = [];
    for (const group of half.split(':')) {
      if (group.includes('.')) {
        // Embedded IPv4 tail occupies the final two 16-bit groups.
        const n = ipv4ToInt(group);
        if (n === null) return null;
        out.push((n >>> 16) & 0xffff, n & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
        out.push(parseInt(group, 16));
      }
    }
    return out;
  };
  const left = parseHalf(halves[0]);
  const right = halves.length === 2 ? parseHalf(halves[1]) : [];
  if (left === null || right === null) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const groups = [...left, ...Array(missing).fill(0), ...right];
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
}

function inCidr4(ipInt, base, prefixLen) {
  const baseInt = ipv4ToInt(base);
  const shift = 32 - prefixLen;
  return (ipInt >>> shift) === (baseInt >>> shift);
}

function inCidr6(addr, base, prefixLen) {
  const baseInt = ipv6ToBigInt(base);
  if (baseInt === null) return false;
  const shift = BigInt(128 - prefixLen);
  return (addr >> shift) === (baseInt >> shift);
}

// IPv4 ranges that are never valid public webhook targets.
const DENIED_V4 = [
  ['0.0.0.0', 8],        // "this host on this network" (includes 0.0.0.0)
  ['10.0.0.0', 8],       // private
  ['172.16.0.0', 12],    // private
  ['192.168.0.0', 16],   // private
  ['127.0.0.0', 8],      // loopback
  ['169.254.0.0', 16],   // link-local (includes cloud metadata endpoints)
  ['224.0.0.0', 4],      // multicast
  ['240.0.0.0', 4],      // reserved
  ['192.0.2.0', 24],     // documentation (TEST-NET-1)
  ['198.51.100.0', 24],  // documentation (TEST-NET-2)
  ['203.0.113.0', 24],   // documentation (TEST-NET-3)
  ['100.64.0.0', 10],    // carrier-grade NAT
  ['198.18.0.0', 15],    // benchmarking
  ['192.0.0.0', 24],     // IETF protocol assignments (incl. NAT64/DNS64)
  ['192.88.99.0', 24],   // deprecated 6to4 relay anycast
];

// IPv6 ranges that are never valid public webhook targets.
const DENIED_V6 = [
  ['::1', 128],          // loopback
  ['::', 128],           // unspecified
  ['fe80::', 10],        // link-local
  ['ff00::', 8],         // multicast
  ['2001:db8::', 32],    // documentation
  ['fc00::', 7],         // unique local (private)
  ['64:ff9b::', 96],     // NAT64 well-known prefix (embeds IPv4)
  ['64:ff9b:1::', 48],   // NAT64 local-use prefix (embeds IPv4)
  ['2002::', 16],        // 6to4 (embeds IPv4)
  ['2001::', 32],        // Teredo (embeds IPv4)
  ['2001:2::', 48],      // benchmarking
  ['2001:10::', 28],     // ORCHID (deprecated)
  ['2001:20::', 28],     // ORCHIDv2
  ['100::', 64],         // discard-only
  ['5f00::', 16],        // SRv6 SIDs
  ['fec0::', 10],        // site-local (deprecated)
];

// IPv4-mapped IPv6 prefix ::ffff:0:0/96 — unwrap and check the inner IPv4.
const V4_MAPPED_RE = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * True when the address is globally routable (safe as a webhook target).
 * Unparseable input is treated as NOT public (fail closed).
 *
 * @param {string} ip
 * @returns {boolean}
 */
function isPublicIp(ip) {
  const raw = String(ip || '').trim();
  if (!raw) return false;

  const mapped = raw.match(V4_MAPPED_RE);
  if (mapped) return isPublicIp(mapped[1]);

  const family = net.isIP(raw);
  if (family === 4) {
    const n = ipv4ToInt(raw);
    if (n === null) return false;
    return !DENIED_V4.some(([base, len]) => inCidr4(n, base, len));
  }
  if (family === 6) {
    const addr = ipv6ToBigInt(raw);
    if (addr === null) return false;
    // IPv4-mapped (::ffff:0:0/96) and IPv4-translated (::ffff:0:0:0/96)
    // forms are judged by the embedded IPv4, whatever spelling DNS used
    // (::ffff:127.0.0.1 and ::ffff:7f00:1 are the same loopback).
    const high = addr >> 32n;
    if (high === 0xffffn || high === 0xffff0000n) {
      const v4 = Number(addr & 0xffffffffn);
      const dotted = [24, 16, 8, 0].map((s) => (v4 >>> s) & 0xff).join('.');
      return isPublicIp(dotted);
    }
    return !DENIED_V6.some(([base, len]) => inCidr6(addr, base, len));
  }
  return false;
}

// ── DNS resolution ─────────────────────────────────────────────────────────

/**
 * Resolve a hostname to every IP address dns.lookup returns (A and AAAA).
 * Literal IP hostnames resolve to themselves. Rejects on DNS failure or
 * timeout; callers must treat rejection as unsafe (fail closed).
 *
 * @param {string} hostname
 * @returns {Promise<string[]>} resolved IP address strings
 */
async function resolvePublicIps(hostname) {
  const lookup = dns.lookup(hostname, { all: true });
  const timeout = new Promise((_, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('DNS lookup timed out'));
    }, DNS_TIMEOUT_MS);
    timer.unref();
  });
  const results = await Promise.race([lookup, timeout]);
  if (!Array.isArray(results) || results.length === 0) {
    throw new Error('DNS lookup returned no addresses');
  }
  return results.map((entry) => entry.address).filter(Boolean);
}

/**
 * Validate that a webhook URL is safe to call: HTTPS scheme and every
 * resolved IP address publicly routable.
 *
 * @param {string} url
 * @returns {Promise<{ok: true, ips: string[]} | {ok: false, reason: string, ip?: string}>}
 */
async function assertPublicWebhookTarget(url) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'https_required' };
  }
  if (!parsed.hostname) {
    return { ok: false, reason: 'missing_hostname' };
  }

  let ips;
  try {
    ips = await resolvePublicIps(parsed.hostname);
  } catch (err) {
    logger.warn('Webhook URL DNS resolution failed', {
      hostname: parsed.hostname,
      error: err && err.message,
    });
    return { ok: false, reason: 'dns_resolution_failed' };
  }
  if (ips.length === 0) {
    return { ok: false, reason: 'dns_no_addresses' };
  }

  for (const ip of ips) {
    if (!isPublicIp(ip)) {
      logger.warn('Webhook URL resolves to non-public IP', {
        hostname: parsed.hostname,
        ip,
      });
      return { ok: false, reason: 'non_public_ip', ip };
    }
  }
  return { ok: true, ips };
}

const MAX_WEBHOOK_RESPONSE_BYTES = 64 * 1024;
const MAX_WEBHOOK_REQUEST_BYTES = 1024 * 1024;

// Headers a webhook owner may never set: Host would retarget the request
// at a different vhost than the validated URL, and Content-Length /
// Transfer-Encoding / Connection are framing owned by the HTTP client.
const FORBIDDEN_WEBHOOK_HEADERS = new Set([
  'host', 'content-length', 'transfer-encoding', 'connection',
]);

function sanitizeWebhookHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers || {})) {
    if (FORBIDDEN_WEBHOOK_HEADERS.has(String(name).toLowerCase())) continue;
    out[name] = value;
  }
  return out;
}

/**
 * POST a webhook body over HTTPS with DNS answers pinned to the validated
 * public IPs from assertPublicWebhookTarget (D-2419). Redirects are
 * refused, the response body is capped, and timeoutMs is a total deadline
 * (connect + TLS + response), not a socket-inactivity timeout a slow-drip
 * endpoint could reset forever.
 *
 * @returns {Promise<{ status: number|null, bodyText: string, truncated: boolean }>}
 */
function postWebhookWithPinnedIps(url, { headers, body, ips, timeoutMs = 30000 }) {
  const parsed = new URL(String(url));
  if (parsed.protocol !== 'https:') {
    return Promise.reject(new Error('webhook_https_required'));
  }
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8');
  if (payload.length > MAX_WEBHOOK_REQUEST_BYTES) {
    return Promise.reject(new Error('webhook_payload_too_large'));
  }
  const families = (ips || [])
    .filter((address) => net.isIP(address))
    .map((address) => ({ address, family: net.isIP(address) }));
  if (!families.length) {
    return Promise.reject(new Error('No pinned webhook target addresses'));
  }
  // Defense in depth: never connect to an address the safety check would
  // have denied, even if a caller passes unvalidated IPs.
  if (families.some(({ address }) => !isPublicIp(address))) {
    return Promise.reject(new Error('non_public_ip'));
  }
  const safeHeaders = sanitizeWebhookHeaders(headers);
  safeHeaders['Content-Length'] = String(payload.length);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (error) reject(error);
      else resolve(result);
    };
    const lookup = (hostname, options, callback) => {
      const list = families.map((entry) => ({ address: entry.address, family: entry.family }));
      if (options && options.all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    };
    const req = https.request(
      parsed,
      {
        method: 'POST',
        lookup,
        servername: net.isIP(parsed.hostname) ? undefined : parsed.hostname,
        headers: safeHeaders,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          finish(new Error('webhook_redirect_refused'));
          req.destroy();
          return;
        }
        const chunks = [];
        let received = 0;
        let truncated = false;
        res.on('data', (chunk) => {
          if (truncated) return;
          received += chunk.length;
          if (received > MAX_WEBHOOK_RESPONSE_BYTES) {
            truncated = true;
            const keep = chunk.length - (received - MAX_WEBHOOK_RESPONSE_BYTES);
            if (keep > 0) chunks.push(chunk.subarray(0, keep));
            // Cap reached: the status and the retained prefix are all the
            // delivery log keeps, so stop reading instead of buffering an
            // unbounded body from an untrusted endpoint.
            finish(null, {
              status: res.statusCode,
              bodyText: Buffer.concat(chunks).toString('utf8'),
              truncated: true,
            });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => finish(null, {
          status: res.statusCode,
          bodyText: Buffer.concat(chunks).toString('utf8'),
          truncated,
        }));
        res.on('error', (err) => finish(err));
      },
    );
    const deadline = setTimeout(() => {
      finish(new Error('webhook_timeout'));
      req.destroy(new Error('webhook_timeout'));
    }, Math.max(1, timeoutMs));
    if (deadline.unref) deadline.unref();
    req.on('error', (err) => finish(err));
    req.end(payload);
  });
}

module.exports = {
  DNS_TIMEOUT_MS,
  MAX_WEBHOOK_RESPONSE_BYTES,
  MAX_WEBHOOK_REQUEST_BYTES,
  isPublicIp,
  resolvePublicIps,
  assertPublicWebhookTarget,
  postWebhookWithPinnedIps,
  sanitizeWebhookHeaders,
};
