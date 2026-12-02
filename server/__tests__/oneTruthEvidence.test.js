'use strict';

// Email-audit batch A6 (D-1005): One Truth evidence matches must come from
// raw values, and analyst emails must be masked.
//
// The drawer used to compare displayed strings. For analysts the display
// values are masked placeholders, so every masked pair "matched": two
// different IPs both render '***.***.***.***', two different Didit hashes
// both render 'Present', two different user agents both '[redacted]'.
// These are pure-function unit tests (no DB) over the controller helpers.
const { _test } = require('../controllers/oneTruthController');
const { maskPII, maskEmailAddress, evidenceMatchesFor } = _test;

describe('A6: analyst email masking', () => {
  test('maskEmailAddress keeps the first character and the domain', () => {
    expect(maskEmailAddress('jane@example.com')).toBe('j***@example.com');
    expect(maskEmailAddress('a@b.co')).toBe('a***@b.co');
  });

  test('maskEmailAddress redacts malformed addresses', () => {
    expect(maskEmailAddress('not-an-email')).toBe('[redacted]');
    expect(maskEmailAddress('')).toBeNull();
    expect(maskEmailAddress(null)).toBeNull();
  });

  test('maskPII masks the email alongside the other fields', () => {
    const [masked] = maskPII([{
      email: 'jane@example.com',
      phone: '+15551234567',
      phone_number: '+15557654321',
      last_login_ip: '203.0.113.7',
      last_known_ip_hash: 'hash-ip',
      didit_identity_hash: 'hash-didit',
      terms_acceptance_ua: 'Mozilla/5.0',
    }]);
    expect(masked.email).toBe('j***@example.com');
    expect(masked.phone).toBe('***4567');
    expect(masked.last_login_ip).toBe('***.***.***.***');
    expect(masked.didit_identity_hash).toBe('[redacted]');
    expect(masked.terms_acceptance_ua).toBe('[redacted]');
  });
});

describe('A6: evidence matches compare raw values', () => {
  const baseA = {
    first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com',
    phone: '+1 555-123-4567', phone_number: null,
    last_login_ip: '203.0.113.7', terms_acceptance_ua: 'Mozilla/5.0 (X)',
    identity_verified: true, didit_identity_hash: 'didit-hash-a',
    referral_code: 'REF1', referred_by: null,
    created_at: '2026-01-15T10:00:00.000Z',
    city: 'Columbus', state: 'OH', country: 'US',
    business_count: 2, ops: { jobsPosted: 3, jobsWorked: 1 },
    // C2 (D-1019): the Credit rows compare the attached summaries; the
    // identical pair shares one account and one card last-4.
    credit: { accounts: [{ accountId: 'acc-1' }], cardLast4s: ['4242'] },
  };
  const sameAsA = { ...baseA };
  const differentHashes = { ...baseA, didit_identity_hash: 'didit-hash-b' };
  const noDidit = { ...baseA, didit_identity_hash: null };
  const differentIp = { ...baseA, last_login_ip: '198.51.100.9' };
  const differentUa = { ...baseA, terms_acceptance_ua: 'Mozilla/5.0 (Y)' };
  const unverified = { ...baseA, identity_verified: false };
  const differentPhone = { ...baseA, phone: '+1 555-999-8888' };

  test('identical users match on every row', () => {
    const matches = evidenceMatchesFor(baseA, sameAsA);
    for (const [key, value] of Object.entries(matches)) {
      expect(value).toBe(true);
      expect(key).toMatch(/^adminOneTruthEvidence/);
    }
  });

  test('different Didit hashes are NOT a Didit match even though both are present', () => {
    const matches = evidenceMatchesFor(baseA, differentHashes);
    expect(matches.adminOneTruthEvidenceDidit).toBe(false);
    // Everything else still matches.
    expect(matches.adminOneTruthEvidenceLastIp).toBe(true);
    expect(matches.adminOneTruthEvidenceDevice).toBe(true);
  });

  test('a missing Didit hash on one side is NOT a match', () => {
    expect(evidenceMatchesFor(baseA, noDidit).adminOneTruthEvidenceDidit).toBe(false);
    expect(evidenceMatchesFor(noDidit, noDidit).adminOneTruthEvidenceDidit).toBe(false);
  });

  test('different IPs and user agents are NOT matches (the masked placeholders would have matched)', () => {
    const matches = evidenceMatchesFor(baseA, differentIp);
    expect(matches.adminOneTruthEvidenceLastIp).toBe(false);
    expect(evidenceMatchesFor(baseA, differentUa).adminOneTruthEvidenceDevice).toBe(false);
    // The masked displays are identical strings; the raw comparison is not.
    const [maskedA] = maskPII([baseA]);
    const [maskedB] = maskPII([differentIp]);
    expect(maskedA.last_login_ip).toBe(maskedB.last_login_ip);
    expect(evidenceMatchesFor(baseA, differentIp).adminOneTruthEvidenceLastIp).toBe(false);
  });

  test('two unverified users are NOT an identity match', () => {
    expect(evidenceMatchesFor(unverified, unverified).adminOneTruthEvidenceIdentity).toBe(false);
    expect(evidenceMatchesFor(baseA, baseA).adminOneTruthEvidenceIdentity).toBe(true);
    expect(evidenceMatchesFor(baseA, unverified).adminOneTruthEvidenceIdentity).toBe(false);
  });

  test('phone matches compare digits, not formatting', () => {
    expect(
      evidenceMatchesFor(baseA, { ...baseA, phone: '15551234567' }).adminOneTruthEvidencePhone,
    ).toBe(true);
    expect(evidenceMatchesFor(baseA, differentPhone).adminOneTruthEvidencePhone).toBe(false);
  });
});
