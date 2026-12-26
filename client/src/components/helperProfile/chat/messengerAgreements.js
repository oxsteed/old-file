/**
 * Agreement markers for messenger.
 * Runtime marker fields: agreement id, none (D-2861: no token in new
 * markers; legacy markers still parse), status, version, encoded title.
 */

export const AGREEMENT_STATUSES = [
  'draft',
  'shared',
  'acknowledged',
  'accepted',
  'declined',
  'superseded',
];

export function encodeAgreementTitle(title) {
  return encodeURIComponent(String(title || 'Agreement').trim().slice(0, 120));
}

export function decodeAgreementTitle(enc) {
  try {
    return decodeURIComponent(String(enc || ''));
  } catch {
    return String(enc || '');
  }
}

export function buildAgreementMarker(opts = {}) {
  const id = opts.id != null ? String(opts.id).trim() : '';
  if (!id) return '';
  const token = 'none'; // D-2861: never embed a usable token
  const status = AGREEMENT_STATUSES.includes(String(opts.status || '').toLowerCase())
    ? String(opts.status).toLowerCase()
    : 'shared';
  const version = Math.max(1, parseInt(opts.version, 10) || 1);
  const title = encodeAgreementTitle(opts.title);
  return `[agreement:${id}|${token}|${status}|v${version}|${title}]`;
}

export function parseAgreementMarker(text) {
  const match = String(text || '').match(
    /\[agreement:([^|\]]+)\|([^|\]]*)\|([^|\]]+)\|v?(\d+)\|([^|\]]*)\]/i,
  );
  if (!match) return null;
  return {
    id: match[1],
    token: match[2] === 'none' ? '' : match[2],
    status: String(match[3] || 'shared').toLowerCase(),
    version: parseInt(match[4], 10) || 1,
    title: decodeAgreementTitle(match[5]),
    raw: match[0],
  };
}

export function stripAgreementMarkers(text) {
  return String(text || '')
    .replace(/\[agreement:[^\]]+\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function canCustomerRespondToAgreement(agreement, { isAuthenticated = false, guestVerified = false } = {}) {
  if (!agreement) return { ok: false, reason: 'missing' };
  const status = String(agreement.status || '').toLowerCase();
  if (status === 'superseded' || agreement.superseded_at) return { ok: false, reason: 'superseded' };
  if (status === 'accepted') return { ok: false, reason: 'already_accepted' };
  if (status === 'declined') {
    // A declined agreement is not a dead end: the customer may change their
    // mind and accept (or acknowledge), which clears a required-before-schedule
    // gate. Declining again is not offered.
    if (!isAuthenticated && !guestVerified) return { ok: false, reason: 'verify_required' };
    if (agreement.can_change_response === false) return { ok: false, reason: 'blocked' };
    return { ok: true, changeResponse: true };
  }
  if (!['shared', 'acknowledged'].includes(status)) return { ok: false, reason: status };
  if (!isAuthenticated && !guestVerified) return { ok: false, reason: 'verify_required' };
  if (agreement.can_respond === false) return { ok: false, reason: 'blocked' };
  return { ok: true };
}
