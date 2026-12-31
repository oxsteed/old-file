'use strict';
/**
 * Encryption rotation sweeper against real PostgreSQL: migration table,
 * v1 -> v2 conversion on a scratch table, audit run row, zero-v1 proof.
 * Honors STATEMENT_TEST_DATABASE_URL end to end (disposable synthetic DB
 * opt-in only, same guard as totpReplayGuard.db.test.js).
 */
jest.unmock('pg');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const pool = require('../db');
const { decrypt, classifyCiphertext } = require('../utils/encryption');
const sweeper = require('../services/encryptionRotationSweeper');

const COLUMN = {
  table: 'public.encryption_rotation_test_users', column: 'totp_secret',
  purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'id',
};

function legacyV1(plaintext) {
  const key = Buffer.from(process.env.ENCRYPTION_KEY, 'hex');
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = cipher.update(plaintext, 'utf8', 'hex') + cipher.final('hex');
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ct}`;
}

test('encryption rotation DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('encryption rotation sweeper (real DB)', () => {
  const userId = crypto.randomUUID();

  beforeAll(async () => {
    const migration = fs.readFileSync(
      path.join(__dirname, '..', 'migrations', '20261217200000_encryption_rotation_runs.sql'), 'utf8');
    await pool.query(migration);
    await pool.query('DROP TABLE IF EXISTS encryption_rotation_test_users');
    await pool.query('CREATE TABLE encryption_rotation_test_users (id UUID PRIMARY KEY, totp_secret TEXT)');
    await pool.query('INSERT INTO encryption_rotation_test_users (id, totp_secret) VALUES ($1, $2)',
      [userId, legacyV1('DBSECRET')]);
  });

  afterAll(async () => {
    try { await pool.query('DROP TABLE IF EXISTS encryption_rotation_test_users'); }
    finally { await pool.end(); }
  });

  test('sweeps v1 to v2, records the run, and proves zero-v1', async () => {
    const dry = await sweeper.runEncryptionRotationSweep({
      db: pool, columns: [COLUMN], skipFingerprints: true, dryRun: true,
    });
    expect(dry.before.v1).toBe(1);
    expect(dry.zeroV1).toBe(false);

    const report = await sweeper.runEncryptionRotationSweep({
      db: pool, columns: [COLUMN], skipFingerprints: true,
    });
    expect(report.converted).toBe(1);
    expect(report.errors).toBe(0);
    expect(report.zeroV1).toBe(true);
    expect(report.runId).toBeTruthy();

    const { rows } = await pool.query(
      'SELECT totp_secret FROM encryption_rotation_test_users WHERE id = $1', [userId]);
    expect(classifyCiphertext(rows[0].totp_secret).format).toBe('v2');
    expect(decrypt(rows[0].totp_secret,
      { purpose: 'tokens', table: 'encryption_rotation_test_users', column: 'totp_secret', rowId: userId })).toBe('DBSECRET');

    const runs = await sweeper.recentRotationRuns(pool, 5);
    expect(runs.some((r) => String(r.id) === String(report.runId))).toBe(true);
  });
});
