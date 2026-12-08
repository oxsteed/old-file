// Slice F (message-page items 53, 55, 57): pure client-side trust helpers.
// Dependency-free ESM so the repo's node --test convention can cover it
// directly (see msgTrustUtils.test.mjs). No user-visible strings live here;
// components own all copy through the msgTrust locale namespace.

const LINK_RE = /https?:\/\/[^\s]+|www\.[^\s]+/i;

const PAYMENT_REQUEST_RES = [
  /\bpay\s*(me|now|via|through|with)\b/i,
  /\bsend\s+(money|payment|cash|funds)\b/i,
  /\bwire\s+transfer\b/i,
  /\bwestern\s+union\b/i,
  /\bgift\s*card\b/i,
  /\bcash\s*app\b/i,
  /\bvenmo\b/i,
  /\bzelle\b/i,
  /\bbank\s+transfer\b/i,
  /\boutside\s+oxsteed\b/i,
  /\bpay\s+outside\b/i,
];

export function containsLink(text) {
  return LINK_RE.test(String(text || ''));
}

export function containsPaymentRequest(text) {
  const value = String(text || '');
  return PAYMENT_REQUEST_RES.some((re) => re.test(value));
}

// Item 53: a scam/phishing risk is a link or payment request coming from a
// counterpart who is not identity-verified. Verified senders are trusted;
// the banner never fires for them. This is a warning heuristic only.
export function isScamRisk(text, isVerified) {
  if (isVerified) return false;
  return containsLink(text) || containsPaymentRequest(text);
}

// Item 57: off-platform contact details in a draft.
const PHONE_RE = /(?:\+?1[\s().-]?)?(?:\(?\d{3}\)?[\s().-]?){2}\d{4}/g;
const STREET_SUFFIX = '(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|place|pl|way|highway|hwy)';
const ADDRESS_RE = new RegExp(
  `\\b\\d{1,6}\\s+[A-Za-z0-9.'-]+(?:\\s+[A-Za-z0-9.'-]+){0,3}\\s+${STREET_SUFFIX}\\b(?:\\s*,?\\s*(?:apt|apartment|suite|unit|#)\\s*\\w+)?`,
  'gi',
);

export function detectContactDetails(text) {
  const value = String(text || '');
  const phoneMatches = [];
  let match;
  PHONE_RE.lastIndex = 0;
  while ((match = PHONE_RE.exec(value)) !== null) {
    const digits = match[0].replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) phoneMatches.push(match[0]);
  }
  ADDRESS_RE.lastIndex = 0;
  const addressMatches = [];
  while ((match = ADDRESS_RE.exec(value)) !== null) {
    addressMatches.push(match[0]);
  }
  return {
    phone: phoneMatches.length > 0,
    address: addressMatches.length > 0,
    phoneMatches,
    addressMatches,
    hasContactDetails: phoneMatches.length > 0 || addressMatches.length > 0,
  };
}

// Item 57 "keep it in OxSteed": strip the detected phone/address spans and
// tidy the leftover whitespace, keeping the rest of the message intact.
export function stripContactDetails(text) {
  let value = String(text || '');
  PHONE_RE.lastIndex = 0;
  value = value.replace(PHONE_RE, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15 ? '' : m;
  });
  ADDRESS_RE.lastIndex = 0;
  value = value.replace(ADDRESS_RE, '');
  return value.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

// Item 55: a message is hidden when the content filter is on and any muted
// word appears as a substring (case-insensitive).
export function containsMutedWord(text, words) {
  const value = String(text || '').toLowerCase();
  return (words || []).some((word) => {
    const clean = String(word || '').trim().toLowerCase();
    return clean.length > 0 && value.includes(clean);
  });
}

export function countHiddenMessages(messages, words, enabled) {
  if (!enabled || !words || words.length === 0) return 0;
  return (messages || []).filter((msg) => containsMutedWord(msg?.content || '', words)).length;
}
