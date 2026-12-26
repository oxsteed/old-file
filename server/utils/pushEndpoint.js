'use strict';

// A stored web-push endpoint is a URL the server POSTs to on every
// notification, so accepting arbitrary URLs turns subscribe into an
// authenticated SSRF primitive (Mobile/PWA audit HIGH2). Real push
// endpoints are https capability URLs on public push-service hosts.
// Reject anything else before it is stored: non-https, credentials,
// non-443 ports, IP literals in private/loopback/link-local/reserved
// ranges, and local/internal hostnames. (DNS rebinding to a public name
// remains a residual; the https + public-host + no-credentials shape is
// what every real push service issues.)
const net = require('net');

function isPrivateIp(host) {
  if (net.isIPv4(host)) {
    const [a, b] = host.split('.').map(Number);
    return a === 0 || a === 10 || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19))
      || a >= 224;
  }
  if (net.isIPv6(host)) {
    const h = host.toLowerCase();
    return h === '::1' || h === '::'
      || h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb')
      || h.startsWith('fc') || h.startsWith('fd')
      || h.startsWith('::ffff:127.') || h.startsWith('::ffff:10.') || h.startsWith('::ffff:192.168.');
  }
  return false;
}

function isValidPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length === 0 || endpoint.length > 2048) return false;
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== '443') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')
    || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return false;
  if (net.isIP(host)) return !isPrivateIp(host);
  // A public push host is a dotted DNS name, never a bare intranet label.
  return host.includes('.') && /^[a-z0-9.-]+$/.test(host) && !host.startsWith('.') && !host.includes('..');
}

// p256dh is a 65-byte uncompressed P-256 point, auth a 16-byte secret,
// both base64url in the PushSubscription JSON.
function isValidPushKeys(p256dh, auth) {
  const decoded = (v) => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(v)) return null;
    try { return Buffer.from(v, 'base64url'); } catch { return null; }
  };
  const p = decoded(p256dh);
  const a = decoded(auth);
  return Boolean(p && p.length === 65 && p[0] === 0x04 && a && a.length === 16);
}

module.exports = { isValidPushEndpoint, isValidPushKeys };
