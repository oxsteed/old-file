'use strict';

// Email-audit batch B6 (D-1013): admin session hardening policy.
//
// Admin (admin / super_admin) sessions are shorter-lived than customer
// sessions: a 12-hour refresh window with a 12-hour absolute family
// deadline (remember-me never extends an admin session), and a refresh
// refused after ADMIN_IDLE_TIMEOUT_MINUTES (default 30) without activity.
// Admins may also opt into an IP/CIDR/device allow-list: an empty list
// means no restriction; once entries exist, login and refresh must match.

const crypto = require('crypto');

const ADMIN_ROLES = new Set(['admin', 'super_admin']);

function isAdminRole(role) {
  return ADMIN_ROLES.has(role);
}

function adminRefreshExpiresIn() {
  return process.env.ADMIN_REFRESH_EXPIRES_IN || '12h';
}

// Admin refresh window in milliseconds. ADMIN_REFRESH_EXPIRES_IN accepts
// the same units jsonwebtoken accepts (s/m/h/d); parse the common ones.
function adminRefreshWindowMs() {
  const raw = String(adminRefreshExpiresIn()).trim().toLowerCase();
  const m = raw.match(/^(\d+(?:\.\d+)?)\s*([smhd])$/);
  if (!m) return 12 * 60 * 60 * 1000;
  const n = Number(m[1]);
  const unit = { s: 1000, m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 }[m[2]];
  return Math.max(60 * 1000, Math.floor(n * unit));
}

function adminIdleTimeoutMinutes() {
  const n = Number(process.env.ADMIN_IDLE_TIMEOUT_MINUTES || 30);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

function requestIp(req) {
  const forwarded = (req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req?.socket?.remoteAddress || req?.ip || null;
}

function deviceFingerprint(req) {
  const ua = req?.headers?.['user-agent'];
  if (typeof ua !== 'string' || !ua) return null;
  return crypto.createHash('sha256').update(ua).digest('hex');
}

function ipv4ToInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const v = Number(part);
    if (v < 0 || v > 255) return null;
    n = (n << 8) + v;
  }
  return n >>> 0;
}

function ipMatchesEntry(ip, entry) {
  if (!ip || !entry) return false;
  const value = String(entry).trim();
  if (!value.includes('/')) return String(ip).toLowerCase() === value.toLowerCase();
  const [base, bitsRaw] = value.split('/');
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const baseInt = ipv4ToInt(base);
  const ipInt = ipv4ToInt(ip);
  if (baseInt === null || ipInt === null) return false;
  if (bits === 0) return true;
  const mask = bits === 32 ? 0xffffffff : ((0xffffffff << (32 - bits)) >>> 0);
  return (baseInt & mask) === (ipInt & mask);
}

// Returns { allowed: true } or { allowed: false, reason }.
// Empty allow-list = no restriction. IP/CIDR entries gate the request IP
// (only when such entries exist); device entries gate the user-agent
// fingerprint (only when such entries exist).
async function checkAdminSessionAllowlist(pool, userId, req) {
  const { rows } = await pool.query(
    'SELECT entry_type, value FROM admin_session_allowlist WHERE user_id = $1',
    [userId],
  );
  if (!rows.length) return { allowed: true };
  const ipEntries = rows.filter((r) => r.entry_type === 'ip' || r.entry_type === 'cidr').map((r) => r.value);
  const deviceEntries = rows.filter((r) => r.entry_type === 'device').map((r) => r.value);
  if (ipEntries.length) {
    const ip = requestIp(req);
    if (!ipEntries.some((entry) => ipMatchesEntry(ip, entry))) {
      return { allowed: false, reason: 'ip_not_allowed' };
    }
  }
  if (deviceEntries.length) {
    const fp = deviceFingerprint(req);
    if (!fp || !deviceEntries.includes(fp)) {
      return { allowed: false, reason: 'device_not_allowed' };
    }
  }
  return { allowed: true };
}

module.exports = {
  ADMIN_ROLES,
  isAdminRole,
  adminRefreshExpiresIn,
  adminRefreshWindowMs,
  adminIdleTimeoutMinutes,
  requestIp,
  deviceFingerprint,
  ipMatchesEntry,
  checkAdminSessionAllowlist,
};
