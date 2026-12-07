'use strict';

// Slice F (items 57, 60): redaction helpers for support transcripts.
// Phone numbers, emails, street addresses and long digit runs (cards and
// payment numbers) are replaced with neutral placeholders before a
// transcript is stored or served, so a shared link never carries them.

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// North-American style numbers plus international + prefix; require at
// least 7 digits so short numbers (room numbers, quantities) survive.
const PHONE_RE = /(?:\+?\d[\d\s().-]{5,}\d)/g;
const STREET_SUFFIX = '(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|place|pl|way|road|highway|hwy)';
const ADDRESS_RE = new RegExp(
  `\\b\\d{1,6}\\s+[A-Za-z0-9.'-]+(?:\\s+[A-Za-z0-9.'-]+){0,3}\\s+${STREET_SUFFIX}\\b(?:\\s*,?\\s*(?:apt|apartment|suite|unit|#)\\s*\\w+)?`,
  'gi',
);
// 13-19 digit runs, allowing spaces or dashes between groups (card numbers).
const LONG_DIGITS_RE = /\b(?:\d[ -]?){13,19}\b/g;
// Payment-app handles and account-ish tokens are left alone; only the
// patterns above are sensitive. URLs are kept (they are usually OxSteed
// links); credential-bearing URLs are stripped to their host.
const URL_WITH_AUTH_RE = /([a-z][a-z0-9+.-]*:\/\/[^/\s:]+):[^/\s@]+@([^\s]+)/gi;

function hasPhoneLikeDigits(text) {
  if (!text) return false;
  const digits = String(text).replace(/\D/g, '');
  return digits.length >= 7 && PHONE_RE.test(String(text));
}

function redactTranscriptText(text) {
  let out = String(text == null ? '' : text);
  out = out.replace(URL_WITH_AUTH_RE, '$1:***@$2');
  out = out.replace(EMAIL_RE, '[email removed]');
  out = out.replace(ADDRESS_RE, '[address removed]');
  out = out.replace(LONG_DIGITS_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 13 ? '[payment details removed]' : match;
  });
  out = out.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    // Keep short digit groups that are not phone-like (times, quantities).
    if (digits.length < 7) return match;
    return '[phone removed]';
  });
  return out;
}

// Redact one stored message row for a transcript line. The sender name is
// kept (support needs to know who said what); the content is redacted.
function redactTranscriptLine({ senderName, createdAt, content }) {
  const when = createdAt ? new Date(createdAt).toISOString() : '';
  return `[${when}] ${senderName || 'Unknown'}: ${redactTranscriptText(content || '')}`;
}

module.exports = {
  redactTranscriptText,
  redactTranscriptLine,
  hasPhoneLikeDigits,
};
