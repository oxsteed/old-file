'use strict';
/**
 * Rotation sweeper: v1 -> v2 conversion, idempotency, dry-run counts,
 * undecryptable rows left untouched, and the zero-v1 proof report.
 * Uses an in-memory fake DB speaking just the sweeper's SQL shapes.
 */
const crypto = require('crypto');
const { encrypt, decrypt, classifyCiphertext } = require('../utils/encryption');
const sweeper = require('../services/encryptionRotationSweeper');

const COLUMN = {
  table: 'public.users', column: 'totp_secret', purpose: 'tokens',
  pkColumns: ['id'], bindingColumn: 'id',
};
const CTX = (id) => ({ purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: id });

function legacyV1(plaintext) {
  const key = Buffer.from(process.env.ENCRYPTION_KEY, 'hex');
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = cipher.update(plaintext, 'utf8', 'hex') + cipher.final('hex');
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ct}`;
}

function fakeDb(rows) {
  const runs = [];
  return {
    rows, runs,
    async query(sql, params = []) {
      if (sql.includes('COUNT(*) FILTER')) {
        const activePrefix = `v2.${params[1]}.`;
        const count = (fn) => rows.filter((r) => r.totp_secret && fn(r.totp_secret)).length;
        return { rows: [{
          v1: count((v) => /^[0-9a-f]{32}:[0-9a-f]{32}:/.test(v)),
          active: count((v) => v.startsWith(activePrefix)),
          retired: count((v) => v.startsWith('v2.') && !v.startsWith(activePrefix)),
          unknown: count((v) => !v.startsWith('v2.') && !/^[0-9a-f]{32}:[0-9a-f]{32}:/.test(v)),
          total: count(() => true),
        }] };
      }
      if (sql.startsWith('SELECT') && sql.includes('FROM "public"."users"')) {
        const activePrefix = `v2.${params[1]}.`;
        const limit = params[2];
        return { rows: rows
          .filter((r) => r.totp_secret
            && (/^[0-9a-f]{32}:[0-9a-f]{32}:/.test(r.totp_secret)
              || (r.totp_secret.startsWith('v2.') && !r.totp_secret.startsWith(activePrefix))))
          .slice(0, limit)
          .map((r) => ({ ...r })) };
      }
      if (sql.startsWith('UPDATE "public"."users"')) {
        const [newValue, oldValue, id] = params;
        const row = rows.find((r) => r.id === id && r.totp_secret === oldValue);
        if (!row) return { rowCount: 0 };
        row.totp_secret = newValue;
        return { rowCount: 1 };
      }
      if (sql.includes('FROM credit_payout_destinations')) return { rows: [] };
      if (sql.includes('INSERT INTO encryption_rotation_runs')) {
        runs.push(params);
        return { rows: [{ id: runs.length, created_at: new Date() }] };
      }
      throw new Error(`fakeDb: unhandled SQL: ${sql.slice(0, 80)}`);
    },
  };
}

describe('encryption rotation sweeper', () => {
  test('converts v1 to active v2, proves zero-v1, and is idempotent', async () => {
    const rows = [
      { id: 'u1', totp_secret: legacyV1('SECRET1') },
      { id: 'u2', totp_secret: encrypt('SECRET2', CTX('u2')) },
      { id: 'u3', totp_secret: null },
    ];
    const db = fakeDb(rows);
    const report = await sweeper.runEncryptionRotationSweep({
      db, columns: [COLUMN], skipFingerprints: true, batchSize: 1, maxBatches: 10,
    });
    expect(report.evidenceMode).toBe('prefix-only');
    expect(report.converted).toBe(1);
    expect(report.errors).toBe(0);
    expect(report.zeroV1).toBe(true);
    expect(report.zeroRetired).toBe(true);
    expect(classifyCiphertext(rows[0].totp_secret).format).toBe('v2');
    expect(decrypt(rows[0].totp_secret, CTX('u1'))).toBe('SECRET1');
    expect(db.runs).toHaveLength(1);

    const again = await sweeper.runEncryptionRotationSweep({
      db, columns: [COLUMN], skipFingerprints: true,
    });
    expect(again.converted).toBe(0);
    expect(again.zeroV1).toBe(true);
  });

  test('dry-run counts without writing', async () => {
    const rows = [{ id: 'u1', totp_secret: legacyV1('SECRET1') }];
    const db = fakeDb(rows);
    const report = await sweeper.runEncryptionRotationSweep({
      db, columns: [COLUMN], skipFingerprints: true, dryRun: true,
    });
    expect(report.before.v1).toBe(1);
    expect(report.zeroV1).toBe(false);
    expect(classifyCiphertext(rows[0].totp_secret).format).toBe('v1');
    expect(db.runs).toHaveLength(0);
  });

  test('undecryptable blob is counted and left untouched, never nulled', async () => {
    const broken = `${'0'.repeat(32)}:${'0'.repeat(32)}:${'ab'.repeat(8)}`;
    const rows = [{ id: 'u1', totp_secret: broken }];
    const db = fakeDb(rows);
    const report = await sweeper.runEncryptionRotationSweep({
      db, columns: [COLUMN], skipFingerprints: true,
    });
    expect(report.errors).toBe(1);
    expect(report.converted).toBe(0);
    expect(rows[0].totp_secret).toBe(broken);
  });
});
