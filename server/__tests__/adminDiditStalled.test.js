'use strict';

/**
 * G4R-A2: stalled Didit verifications are visible to ops. The list is
 * pending/in_review sessions past the threshold (48h default), oldest
 * first, with age and a verdict/match summary only. Sensitive identity
 * fields must never appear, even if a row somehow carries them.
 *
 * Unit/mock only: a fake queryable answers the two queries.
 */

jest.mock('../db', () => ({}));

const {
  DEFAULT_THRESHOLD_HOURS,
  listStalledDiditVerifications,
  serializeStalled,
} = require('../services/adminDiditStalledService');

const { userContactColumns } = require('../security/contactFields');
const SUBJECT_ID='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NOW = new Date('2026-12-12T12:00:00.000Z');

function stalledRow(overrides = {}) {
  return {
    id: SUBJECT_ID,
    ...userContactColumns(SUBJECT_ID,{email:'helper@example.invalid',phone:null}),
    email: 'retained-legacy@example.invalid',
    first_name: 'Stalled',
    last_name: 'Helper',
    role: 'helper',
    didit_status: 'in_review',
    didit_enforcement_required: true,
    started_at: '2026-12-09T12:00:00.000Z', // exactly 72h before NOW
    ...overrides,
  };
}

describe('G4R-A2 stalled Didit queue', () => {
  test('default threshold is 48 hours and is passed to both queries', async () => {
    const calls = [];
    const queryable = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('COUNT(*)')) return { rows: [{ total: 1 }] };
        return { rows: [stalledRow()] };
      },
    };
    const result = await listStalledDiditVerifications({ queryable, now: NOW });
    expect(DEFAULT_THRESHOLD_HOURS).toBe(48);
    expect(result.threshold_hours).toBe(48);
    expect(calls).toHaveLength(2);
    expect(calls[0].params[0]).toBe('48');
    expect(calls[1].params[0]).toBe('48');
    // Only started sessions count: pending/in_review with a session id.
    expect(calls[0].sql).toContain("u.didit_status IN ('pending', 'in_review')");
    expect(calls[0].sql).toContain('u.didit_session_id IS NOT NULL');
    expect(result.total).toBe(1);
    expect(result.verifications).toHaveLength(1);
    expect(result.verifications[0].age_hours).toBe(72);
    expect(result.verifications[0].email).toBe('helper@example.invalid');
    expect(result.verifications[0]).not.toHaveProperty('email_encrypted');
    expect(calls[0].sql).toContain('u.email_encrypted, u.email_blind_index');
    expect(result.verifications[0].verdict).toBe('in_review');
    expect(result.verifications[0].match_summary).toBeNull();
  });

  test('threshold, limit, and offset are clamped', async () => {
    const calls = [];
    const queryable = {
      query: async (sql, params) => {
        calls.push(params);
        return sql.includes('COUNT(*)') ? { rows: [{ total: 0 }] } : { rows: [] };
      },
    };
    const result = await listStalledDiditVerifications({
      thresholdHours: 99999, limit: 5000, offset: -3, queryable, now: NOW,
    });
    expect(result.threshold_hours).toBe(720);
    expect(result.limit).toBe(100);
    expect(result.offset).toBe(0);
    const fallback = await listStalledDiditVerifications({
      thresholdHours: 'soon', queryable, now: NOW,
    });
    expect(fallback.threshold_hours).toBe(48);
  });

  test('sensitive identity fields never appear in the serialized row', () => {
    const row = stalledRow({
      didit_identity_hash: 'hash-value',
      didit_session_id: 'session-value',
      didit_session_payload_ciphertext: 'ciphertext-value',
      document_number: 'DOC123456',
      national_id: 'NID123456',
      date_of_birth: '1990-01-01',
      address: '1 Private Street',
      document_image_url: 'https://example.invalid/doc.png',
      verified_name: 'Document Name',
      verified_dob: '1990-01-01',
      document_type: 'passport',
      didit_document_country: 'HT',
    });
    const serialized = serializeStalled(row, NOW);
    const keys = Object.keys(serialized);
    for (const forbidden of [
      'didit_identity_hash', 'didit_session_id', 'didit_session_payload_ciphertext',
      'document_number', 'national_id', 'date_of_birth', 'address',
      'document_image_url', 'verified_name', 'verified_dob', 'document_type',
      'didit_document_country',
    ]) {
      expect(keys).not.toContain(forbidden);
    }
    const text = JSON.stringify(serialized);
    for (const value of ['hash-value', 'session-value', 'DOC123456', 'NID123456', 'Private Street', 'doc.png']) {
      expect(text).not.toContain(value);
    }
    expect(keys.sort()).toEqual([
      'age_hours', 'didit_enforcement_required', 'didit_status', 'email',
      'first_name', 'last_name', 'match_summary', 'role', 'started_at',
      'user_id', 'verdict',
    ]);
  });

  test('route is mounted behind requireAdmin and the verify_users grant', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '../routes/admin.js'), 'utf8');
    expect(src).toContain(
      "router.get('/didit-stalled', requireAdmin, requirePermission('verify_users')",
    );
  });
});
