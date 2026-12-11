'use strict';

/**
 * Group 17 low-severity slice S2 (2026-12-11 audit), unit half:
 * G17-A7 age/priority survive a resubmission, G17-B5 own grants expose
 * effective expiry, G17-B11 private-note optimistic concurrency SQL.
 * The HTTP/DB half lives in reviewerGroup17LowS2.db.test.js.
 */

const triage = require('../services/access/triage');
const access = require('../services/access/accessService');
const privateNotes = require('../services/access/privateNotes');

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY);

describe('G17-A7: age and priority run from the earlier of created_at/submitted_at', () => {
  test('a resubmission (fresh submitted_at) does not reset an old case', () => {
    const row = {
      status: 'submitted', capability: 'helper.offer_services',
      created_at: ago(40), submitted_at: new Date(),
    };
    expect(triage.accessPriority(row)).toEqual({ level: 'urgent', reason: 'waiting_30_days' });
    expect(triage.ageSeconds(triage.caseAgeStart(row))).toBeGreaterThan(39 * 86400);
  });

  test('a case submitted 8 days ago escalates even if created later on paper', () => {
    const row = {
      status: 'in_review', capability: 'helper.offer_services',
      created_at: new Date(), submitted_at: ago(8),
    };
    expect(triage.accessPriority(row)).toEqual({ level: 'high', reason: 'waiting_7_days' });
  });

  test('a fresh case stays standard and needs_information never escalates', () => {
    expect(triage.accessPriority({
      status: 'submitted', capability: 'helper.offer_services',
      created_at: ago(1), submitted_at: ago(1),
    })).toEqual({ level: 'standard', reason: 'standard' });
    expect(triage.accessPriority({
      status: 'needs_information', capability: 'helper.offer_services',
      created_at: ago(60), submitted_at: new Date(),
    })).toEqual({ level: 'waiting', reason: 'needs_information' });
  });

  test('caseAgeStart tolerates missing stamps', () => {
    expect(triage.caseAgeStart(null)).toBeNull();
    expect(triage.caseAgeStart({})).toBeNull();
    expect(triage.caseAgeStart({ submitted_at: ago(2) }).getTime())
      .toBeLessThanOrEqual(Date.now() - 2 * DAY + 1000);
  });
});

describe('G17-B5: listOwnGrants exposes expires_at and the effective status', () => {
  test('a past-expiry stored-active grant reads expired, never active', async () => {
    const queries = [];
    const db = {
      query: async (sql) => {
        queries.push(sql);
        return {
          rows: [
            { id: 1, capability: 'helper.offer_services', status: 'active', expires_at: ago(1) },
            { id: 2, capability: 'tool_owner.list_equipment', status: 'active', expires_at: new Date(Date.now() + DAY) },
            { id: 3, capability: 'investor.reporting', status: 'suspended', expires_at: ago(2) },
            { id: 4, capability: 'franchise.operate', status: 'revoked', expires_at: ago(3) },
            { id: 5, capability: 'customer', status: 'expired', expires_at: ago(4) },
            { id: 6, capability: 'helper.offer_services', status: 'active', expires_at: null },
          ],
        };
      },
    };
    const grants = await access.listOwnGrants('user-1', db);
    expect(queries[0]).toContain('expires_at');
    const byId = Object.fromEntries(grants.map((g) => [g.id, g]));
    expect(byId['1']).toMatchObject({ status: 'active', effective_status: 'expired', expired: true });
    expect(byId['1'].expires_at).toBeTruthy();
    expect(byId['2']).toMatchObject({ effective_status: 'active', expired: false });
    expect(byId['3']).toMatchObject({ effective_status: 'expired', expired: true });
    expect(byId['4']).toMatchObject({ effective_status: 'revoked', expired: false });
    expect(byId['5']).toMatchObject({ effective_status: 'expired', expired: true });
    expect(byId['6']).toMatchObject({ effective_status: 'active', expired: false });
  });
});

describe('G17-B11: private-note saves are compare-and-swap on the note version', () => {
  const noteRow = (overrides = {}) => ({
    note: 'saved note', updated_by: 'reviewer-1',
    updated_at: new Date(), created_at: new Date(), version: 3, ...overrides,
  });

  test('a guarded update names the expected version and bumps it', async () => {
    const calls = [];
    const db = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return { rows: [noteRow({ note: 'new note', version: 4 })] };
      },
    };
    const saved = await privateNotes.saveNote('access', '42', 'reviewer-2', 'new note', db, { expectedVersion: 3 });
    expect(saved).toMatchObject({ note: 'new note', version: 4 });
    expect(calls[0].sql).toContain('version = $5');
    expect(calls[0].sql).toContain('version = version + 1');
    expect(calls[0].params).toEqual(['access', '42', 'new note', 'reviewer-2', 3]);
  });

  test('a stale version 409s with the current note instead of overwriting', async () => {
    const db = {
      query: async (sql) => (/^UPDATE/.test(sql.trim())
        ? { rows: [] }
        : { rows: [noteRow()] }),
    };
    await expect(privateNotes.saveNote('access', '42', 'reviewer-2', 'clobber', db, { expectedVersion: 2 }))
      .rejects.toMatchObject({
        statusCode: 409, code: 'private_note_conflict',
        current: { note: 'saved note', version: 3 },
      });
  });

  test('creating over a note saved in the meantime 409s', async () => {
    const db = {
      query: async (sql) => (/INSERT/.test(sql) ? { rows: [] } : { rows: [noteRow()] }),
    };
    await expect(privateNotes.saveNote('access', '42', 'reviewer-2', 'first?', db, { expectedVersion: null }))
      .rejects.toMatchObject({ statusCode: 409, code: 'private_note_conflict' });
  });

  test('clearing with a stale version 409s and deletes nothing', async () => {
    const calls = [];
    const db = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return /DELETE/.test(sql) ? { rows: [] } : { rows: [noteRow()] };
      },
    };
    await expect(privateNotes.saveNote('access', '42', 'reviewer-2', '   ', db, { expectedVersion: 1 }))
      .rejects.toMatchObject({ statusCode: 409, code: 'private_note_conflict' });
    expect(calls[0].sql).toContain('version = $3');
  });

  test('an invalid expectedVersion is a 400, and the legacy path still bumps the version', async () => {
    await expect(privateNotes.saveNote('access', '42', 'r', 'x', { query: async () => ({ rows: [] }) }, { expectedVersion: '3' }))
      .rejects.toMatchObject({ statusCode: 400, code: 'validation_failed' });
    const calls = [];
    const db = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return { rows: [noteRow({ version: 4 })] };
      },
    };
    const saved = await privateNotes.saveNote('provisioning', 'case-1', 'r', 'legacy', db);
    expect(saved.version).toBe(4);
    expect(calls[0].sql).toContain('version = review_case_private_notes.version + 1');
  });
});
