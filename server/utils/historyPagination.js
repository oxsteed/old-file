'use strict';
const crypto = require('crypto');
const AppError = require('./appError');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BIGINT = /^[1-9][0-9]{0,18}$/;
const invalid = () => new AppError('Invalid history cursor. Refresh the list and try again.', 400, 'invalid_history_cursor');

function scopeFor(...values) {
  return crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex');
}
function isTimestamp(value) {
  // PostgreSQL text preserves sub-millisecond precision across a cursor.
  if (value === '-infinity') return true;
  if (typeof value !== 'string' || value.length > 64) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31,30,31,30,31,31,30,31,30,31];
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month-1] &&
    hour < 24 && minute < 60 && second < 60;
}
function isOrderId(value) {
  return typeof value === 'string' && BIGINT.test(value) && BigInt(value) <= 9223372036854775807n;
}
function encodeCursor(cursor) {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}
function decodeCursor(raw, scope, kind) {
  if (raw == null) return null;
  try {
    if (typeof raw !== 'string' || raw.length > 7000 || !/^[A-Za-z0-9_-]+$/.test(raw)) throw invalid();
    const data = JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
    if (!data || data.kind !== kind || data.scope !== scope) throw invalid();
    if (kind === 'orders') {
      if (!isTimestamp(data.at) || !isOrderId(data.id)) throw invalid();
      return { kind, scope, at:data.at, id:data.id };
    }
    if (kind !== 'conversations' || !isTimestamp(data.snapshot) || data.snapshot === '-infinity' ||
      !Array.isArray(data.initialIds) || data.initialIds.length < 1 || data.initialIds.length > 100 ||
      data.initialIds.some(id => typeof id !== 'string' || !UUID.test(id)) ||
      new Set(data.initialIds).size !== data.initialIds.length ||
      ((data.at !== null || data.id !== null) && (!isTimestamp(data.at) || typeof data.id !== 'string' || !UUID.test(data.id)))) throw invalid();
    return { kind, scope, snapshot:data.snapshot, initialIds:data.initialIds, at:data.at, id:data.id };
  } catch { throw invalid(); }
}
module.exports={scopeFor,encodeCursor,decodeCursor};
