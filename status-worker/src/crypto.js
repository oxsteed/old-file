// WebCrypto only, zero dependencies. Subscriber PII is born encrypted:
// AES-256-GCM with AAD bound to purpose, HMAC blind index for lookup,
// tokens stored hashed. Keys arrive as Worker secrets, never in repo.
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64url(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(str.length / 4) * 4, '=');
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function importKey(secret, usages) {
  const raw = secret.length >= 43 ? unb64url(secret) : enc.encode(secret.padEnd(32, '0').slice(0, 32));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, usages);
}

export async function encryptPII(secret, plaintext, aad) {
  if (!secret) throw new Error('STATUS_PII_KEY secret is not configured');
  const key = await importKey(secret, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(plaintext));
  return `v1.${b64url(iv)}.${b64url(ct)}`;
}

export async function decryptPII(secret, stored, aad) {
  const [, iv, ct] = String(stored).split('.');
  const key = await importKey(secret, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64url(iv), additionalData: enc.encode(aad) }, key, unb64url(ct));
  return dec.decode(pt);
}

export async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const blindIndex = (secret, value) => hmacHex(secret, `blind:${String(value).trim().toLowerCase()}`);
export const hashToken = (token) => hmacHex('oxsteed-status-token', token);

export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function signWebhook(secret, body, timestamp) {
  return `t=${timestamp},v1=${await hmacHex(secret, `${timestamp}.${body}`)}`;
}

export function timingSafeEqual(a, b) {
  const x = enc.encode(String(a)); const y = enc.encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}
