'use strict';

// Email-audit batch B6 (D-1013): optional per-admin session allow-list.
// An empty list means no restriction. Once entries exist, login and
// refresh must match them (enforced in authController via
// checkAdminSessionAllowlist). Entry types:
// - ip: a single IP address (v4 or v6, exact match)
// - cidr: an IPv4 CIDR range (e.g. 203.0.113.0/24)
// - device: a SHA-256 user-agent fingerprint; value 'current' stores the
//   fingerprint of the device making the request.
// Super-admins manage any admin's list; an admin manages their own.

const pool = require('../db');
const { deviceFingerprint } = require('../utils/adminSessionPolicy');
const { logAdminAction } = require('../services/auditService');
const { isAdminRole } = require('../utils/adminSessionPolicy');

function isValidIp(value) {
  if (typeof value !== 'string') return false;
  const v4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(value);
  if (v4) return true;
  // IPv6: at least one colon, hex groups and colons only.
  return /^[0-9a-fA-F:]+$/.test(value) && value.includes(':') && value.length <= 45;
}

function isValidCidr(value) {
  if (typeof value !== 'string' || !value.includes('/')) return false;
  const [base, bitsRaw] = value.split('/');
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const v4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(base);
  return v4;
}

async function resolveStaffTarget(req, res) {
  const { rows } = await pool.query('SELECT id, role FROM users WHERE id = $1 AND deleted_at IS NULL', [req.params.id]);
  const target = rows[0];
  if (!target) {
    res.status(404).json({ error: 'User not found', code: 'user_not_found' });
    return null;
  }
  if (!isAdminRole(target.role)) {
    res.status(400).json({ error: 'Session allow-lists only apply to admin accounts', code: 'not_staff' });
    return null;
  }
  return target;
}

async function listAllowlist(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT id, entry_type, value, label, created_by, created_at
         FROM admin_session_allowlist WHERE user_id = $1 ORDER BY created_at ASC`,
      [req.params.id],
    );
    res.json({ success: true, entries: rows });
  } catch (err) { next(err); }
}

async function listOwnAllowlist(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT id, entry_type, value, label, created_by, created_at
         FROM admin_session_allowlist WHERE user_id = $1 ORDER BY created_at ASC`,
      [req.user.id],
    );
    res.json({ success: true, entries: rows });
  } catch (err) { next(err); }
}

async function addAllowlistEntry(req, res, next, targetId) {
  try {
    const entryType = String(req.body?.entry_type || '').trim();
    let value = String(req.body?.value || '').trim();
    const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 120) : null;
    if (!['ip', 'cidr', 'device'].includes(entryType)) {
      return res.status(400).json({ error: 'entry_type must be ip, cidr, or device', code: 'invalid_entry_type' });
    }
    if (entryType === 'ip' && !isValidIp(value)) {
      return res.status(400).json({ error: 'value must be a valid IP address', code: 'invalid_ip' });
    }
    if (entryType === 'cidr' && !isValidCidr(value)) {
      return res.status(400).json({ error: 'value must be a valid IPv4 CIDR range', code: 'invalid_cidr' });
    }
    if (entryType === 'device') {
      if (value === 'current' || value === '') {
        const fp = deviceFingerprint(req);
        if (!fp) return res.status(400).json({ error: 'No device fingerprint available for this request', code: 'no_device' });
        value = fp;
      } else if (!/^[0-9a-f]{64}$/.test(value)) {
        return res.status(400).json({ error: 'device value must be a SHA-256 fingerprint or "current"', code: 'invalid_device' });
      }
    }
    const { rows } = await pool.query(
      `INSERT INTO admin_session_allowlist (user_id, entry_type, value, label, created_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, entry_type, value) DO NOTHING
       RETURNING id, entry_type, value, label, created_by, created_at`,
      [targetId, entryType, value, label || null, req.user.id],
    );
    const entry = rows[0] || (await pool.query(
      'SELECT id, entry_type, value, label, created_by, created_at FROM admin_session_allowlist WHERE user_id = $1 AND entry_type = $2 AND value = $3',
      [targetId, entryType, value],
    )).rows[0];
    await logAdminAction({
      adminId: req.user.id,
      action: 'admin_session_allowlist_added',
      targetType: 'admin_session_allowlist',
      targetKey: String(targetId),
      description: `Added ${entryType} allow-list entry for admin ${targetId}`,
    }).catch(() => {});
    res.status(201).json({ success: true, entry });
  } catch (err) { next(err); }
}

async function addAllowlistEntryForStaff(req, res, next) {
  const target = await resolveStaffTarget(req, res);
  if (!target) return;
  return addAllowlistEntry(req, res, next, target.id);
}

async function addOwnAllowlistEntry(req, res, next) {
  return addAllowlistEntry(req, res, next, req.user.id);
}

async function removeAllowlistEntry(req, res, next, targetId) {
  try {
    const { rows } = await pool.query(
      'DELETE FROM admin_session_allowlist WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.entryId, targetId],
    );
    if (!rows.length) return res.status(404).json({ error: 'Allow-list entry not found', code: 'entry_not_found' });
    await logAdminAction({
      adminId: req.user.id,
      action: 'admin_session_allowlist_removed',
      targetType: 'admin_session_allowlist',
      targetKey: String(targetId),
      description: `Removed allow-list entry ${req.params.entryId} for admin ${targetId}`,
    }).catch(() => {});
    res.json({ success: true });
  } catch (err) { next(err); }
}

async function removeAllowlistEntryForStaff(req, res, next) {
  const target = await resolveStaffTarget(req, res);
  if (!target) return;
  return removeAllowlistEntry(req, res, next, target.id);
}

async function removeOwnAllowlistEntry(req, res, next) {
  return removeAllowlistEntry(req, res, next, req.user.id);
}

module.exports = {
  listAllowlist,
  listOwnAllowlist,
  addAllowlistEntryForStaff,
  addOwnAllowlistEntry,
  removeAllowlistEntryForStaff,
  removeOwnAllowlistEntry,
};
