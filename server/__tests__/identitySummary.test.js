'use strict';

// Control-state slice 2 (D-1239/D-1240/D-1242): minimal-visibility Didit
// summary + in-house email-age flag. Fake client, no database.

const { getDiditSummary, getEmailAgeFlag, NOT_AVAILABLE } = require('../services/access/identitySummary');

const USER_ID = '33333333-3333-3333-3333-333333333333';
const FRESH = new Date().toISOString();
const STALE = '2020-01-01T00:00:00.000Z';

function fakeClient({ user, verification = null, duplicate = false, firstSeen = null } = {}) {
  return {
    query: jest.fn(async (sql, params) => {
      if (/FROM users WHERE id/.test(sql)) return { rows: [user] };
      if (/FROM identity_verifications/.test(sql)) return { rows: verification ? [verification] : [] };
      if (/didit_identity_hash = \$1 AND id != \$2/.test(sql)) return { rows: duplicate ? [{ id: 'other-user' }] : [] };
      if (/MIN\(created_at\) AS first_seen/.test(sql)) return { rows: [{ first_seen: firstSeen }] };
      throw new Error(`unexpected query: ${sql}`);
    }),
  };
}

const baseUser = {
  id: USER_ID,
  first_name: 'Ana',
  last_name: 'Reyes',
  didit_status: 'verified',
  didit_verified_at: FRESH,
  didit_identity_hash: 'abc123',
};

describe('getDiditSummary', () => {
  test('exposes only the allowed fields, never document data', async () => {
    const client = fakeClient({
      user: baseUser,
      verification: { verified_name: 'Ana Reyes', document_type: 'passport', status: 'verified', last_error: null },
    });
    const summary = await getDiditSummary(client, USER_ID);
    expect(summary).toEqual({
      userId: USER_ID,
      status: 'verified',
      verifiedAt: FRESH,
      freshness: 'fresh',
      nameMatchesAccount: true,
      documentType: 'passport',
      warnings: NOT_AVAILABLE,
      duplicate: false,
    });
    // Forbidden keys must never appear, whatever the stored rows hold.
    const keys = Object.keys(summary);
    for (const forbidden of [
      'document_number', 'documentNumber', 'national_id', 'nationalId',
      'address', 'image', 'images', 'portrait', 'payload', 'full_payload',
      'didit_payload', 'verified_name', 'verifiedName', 'date_of_birth', 'dob',
      'mrz', 'barcode', 'identity_hash', 'didit_identity_hash',
    ]) {
      expect(keys).not.toContain(forbidden);
    }
    expect(JSON.stringify(summary)).not.toMatch(/document_number|national|address|base64|data:image/i);
  });

  test('name match uses the login-signature normalization (case and whitespace)', async () => {
    const client = fakeClient({
      user: baseUser,
      verification: { verified_name: '  ANA   reyes ', document_type: 'passport', status: 'verified', last_error: null },
    });
    expect((await getDiditSummary(client, USER_ID)).nameMatchesAccount).toBe(true);
    const mismatch = fakeClient({
      user: baseUser,
      verification: { verified_name: 'Ana Smith', document_type: 'passport', status: 'verified', last_error: null },
    });
    expect((await getDiditSummary(mismatch, USER_ID)).nameMatchesAccount).toBe(false);
  });

  test('no verification row means name match and document type are not_available', async () => {
    const client = fakeClient({ user: { ...baseUser, didit_status: 'pending', didit_verified_at: null } });
    const summary = await getDiditSummary(client, USER_ID);
    expect(summary).toMatchObject({
      status: 'pending', verifiedAt: null, freshness: 'not_applicable',
      nameMatchesAccount: NOT_AVAILABLE, documentType: NOT_AVAILABLE, warnings: NOT_AVAILABLE,
    });
  });

  test('stale verification reports stale freshness', async () => {
    const client = fakeClient({
      user: { ...baseUser, didit_verified_at: STALE },
      verification: { verified_name: 'Ana Reyes', document_type: 'drivers_license', status: 'verified', last_error: null },
    });
    expect((await getDiditSummary(client, USER_ID)).freshness).toBe('stale');
  });

  test('duplicate hash used by another user raises the duplicate flag', async () => {
    const client = fakeClient({
      user: baseUser,
      verification: { verified_name: 'Ana Reyes', document_type: 'passport', status: 'verified', last_error: null },
      duplicate: true,
    });
    expect((await getDiditSummary(client, USER_ID)).duplicate).toBe(true);
  });

  test('a declined row surfaces its stored reason as the single warning', async () => {
    const client = fakeClient({
      user: { ...baseUser, didit_status: 'failed', didit_verified_at: null },
      verification: { verified_name: null, document_type: null, status: 'failed', last_error: 'Document expired' },
    });
    expect((await getDiditSummary(client, USER_ID)).warnings).toEqual([
      { code: 'verification_declined', description: 'Document expired' },
    ]);
  });

  test('unknown user returns null', async () => {
    const client = fakeClient({ user: undefined });
    client.query = jest.fn(async (sql) => {
      if (/FROM users WHERE id/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    expect(await getDiditSummary(client, USER_ID)).toBeNull();
  });
});

describe('getEmailAgeFlag', () => {
  const stubWhois = jest.fn(async () => new Date('2020-06-01T00:00:00.000Z'));

  test('first seen is the earliest in-house record; breach and disposable are not_available', async () => {
    const client = fakeClient({ user: baseUser, firstSeen: '2021-03-15T00:00:00.000Z' });
    const flag = await getEmailAgeFlag(client, 'Ana@Example.com', { whoisLookup: stubWhois });
    expect(flag.email).toBe('ana@example.com');
    expect(flag.firstSeenAt).toBe('2021-03-15T00:00:00.000Z');
    expect(flag.firstSeenDaysAgo).toBeGreaterThan(1000);
    expect(flag.breach).toBe(NOT_AVAILABLE);
    expect(flag.disposable).toBe(NOT_AVAILABLE);
    // example.com is a custom domain: WHOIS applies (stubbed to 2020-06-01).
    expect(typeof flag.domainAgeDays).toBe('number');
    expect(flag.domainAgeDays).toBeGreaterThan(1000);
  });

  test('free-provider domains return not_applicable for domain age and never call WHOIS', async () => {
    const client = fakeClient({ user: baseUser, firstSeen: '2024-01-01T00:00:00.000Z' });
    stubWhois.mockClear();
    const flag = await getEmailAgeFlag(client, 'ana@gmail.com', { whoisLookup: stubWhois });
    expect(flag.domain).toBe('gmail.com');
    expect(flag.domainAgeDays).toBe('not_applicable');
    expect(stubWhois).not.toHaveBeenCalled();
  });

  test('custom domains use WHOIS; a WHOIS failure returns not_available', async () => {
    const client = fakeClient({ user: baseUser, firstSeen: '2024-01-01T00:00:00.000Z' });
    const flag = await getEmailAgeFlag(client, 'ana@oxsteed.example', { whoisLookup: stubWhois });
    expect(typeof flag.domainAgeDays).toBe('number');
    expect(flag.domainAgeDays).toBeGreaterThan(1000);
    const failing = jest.fn(async () => null);
    const flag2 = await getEmailAgeFlag(client, 'ana@oxsteed.example', { whoisLookup: failing });
    expect(flag2.domainAgeDays).toBe(NOT_AVAILABLE);
  });
});
