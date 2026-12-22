'use strict';
/**
 * Encryption remainder checkpoint gate (D-2501..D-2506): plate blind
 * index + signatures + birth year field encryption, JSONB per-value
 * gate, classifier type-proven operational guard, signed-URL ceiling,
 * log redaction, backup age-encryption fail-closed flags, and the
 * registry debt ratchet. No database: sweeper conversion is exercised
 * through its guarded-update contract in source assertions, matching
 * the prior checkpoint pattern.
 */
const fs = require('fs');
const path = require('path');
const {
  encryptPlate, decryptPlate, plateBlindIndex, serializeVehicle,
  encryptSignature, decryptSignature, serializeChangeOrder,
  encryptBirthYear, decryptBirthYear,
} = require('../security/phase2IdentityFields');
const {
  encryptJsonbPayload, decryptJsonbPayload, isEncryptedValue,
} = require('../security/jsonbEncryption');
const { classifyColumn } = require('../security/dataClassification');
const { summarizeRemainder } = require('../security/encryptionRemainder');
const { ENCRYPTED_COLUMNS } = require('../security/encryptedColumns');
const { redactPiiInString, isFinancialKey } = require('../utils/piiRedaction');

const ENV = {
  ENCRYPTION_KEY: 'b'.repeat(64),
  OXSTEED_BLIND_INDEX_KEY: 'a'.repeat(64),
};
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const readRoot = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

describe('vehicle plate encryption + blind index (spec 6.4 + 7)', () => {
  test('round-trips through v2 ciphertext bound to the owner', () => {
    const cols = encryptPlate(OWNER, 'HT-12345', ENV);
    expect(cols.plate_encrypted).toMatch(/^v2\.background-/);
    expect(cols.plate_encrypted).not.toContain('12345');
    expect(cols.plate_last4).toBe('2345');
    expect(decryptPlate({ owner_user_id: OWNER, ...cols }, ENV)).toBe('HT-12345');
    expect(() => decryptPlate({ owner_user_id: OTHER, ...cols }, ENV)).toThrow();
  });

  test('blind index matches across punctuation, blank stores nothing', () => {
    const cols = encryptPlate(OWNER, 'HT-12345', ENV);
    expect(cols.plate_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(plateBlindIndex('ht 12345', ENV)).toBe(cols.plate_blind_index);
    expect(plateBlindIndex('HT-99999', ENV)).not.toBe(cols.plate_blind_index);
    expect(encryptPlate(OWNER, '  ', ENV)).toEqual({
      plate_encrypted: null, plate_blind_index: null, plate_last4: null,
    });
    expect(decryptPlate({ plate: 'HT-12345' }, ENV)).toBe('HT-12345');
  });

  test('fails closed without keys or owner binding', () => {
    expect(() => encryptPlate(OWNER, 'HT-12345', {})).toThrow();
    expect(() => encryptPlate(null, 'HT-12345', ENV)).toThrow(/fail closed/);
  });

  test('serializer strips storage forms; ops gets last-4 only', () => {
    const cols = encryptPlate(OWNER, 'HT-12345', ENV);
    const row = { id: 7, owner_user_id: OWNER, label: 'Van', plate: null, ...cols };
    const ops = serializeVehicle(row, {}, ENV);
    expect(ops.plate).toBeNull();
    expect(ops.plate_last4).toBe('2345');
    expect(ops.plate_on_file).toBe(true);
    expect(ops).not.toHaveProperty('plate_encrypted');
    expect(ops).not.toHaveProperty('plate_blind_index');
    expect(serializeVehicle(row, { includePlate: true }, ENV).plate).toBe('HT-12345');
  });

  test('writers never populate plaintext plate or embed it in the label', () => {
    const src = read('controllers/localDeliveryController.js');
    expect(src).toContain('plate_encrypted, plate_blind_index, plate_last4');
    expect(src).not.toContain('text(req.body.plate, 32)].filter(Boolean)');
    expect(src).not.toMatch(/plate = \$12/);
  });
});

describe('drawn signatures + birth year (spec 6.1)', () => {
  test('signature round-trips per surface, transplant fails', () => {
    for (const kind of ['w9', 'agreement', 'proposer', 'decider']) {
      const enc = encryptSignature(kind, OWNER, 'data:image/png;base64,AAAA', ENV);
      expect(enc).toMatch(/^v2\./);
      const col = kind === 'proposer' ? 'proposer_signature_data_encrypted'
        : kind === 'decider' ? 'decider_signature_data_encrypted' : 'signature_data_encrypted';
      expect(decryptSignature(kind, OWNER, { [col]: enc }, ENV)).toBe('data:image/png;base64,AAAA');
      expect(() => decryptSignature(kind, OTHER, { [col]: enc }, ENV)).toThrow();
    }
    expect(() => encryptSignature('w9', OWNER, 'x', {})).toThrow();
    expect(encryptSignature('w9', OWNER, null, ENV)).toBeNull();
  });

  test('change-order serializer decrypts for parties, strips storage', () => {
    const row = {
      id: 'co1', agreement_id: OWNER,
      proposer_signature_data: null,
      proposer_signature_data_encrypted: encryptSignature('proposer', OWNER, 'sig-a', ENV),
      decider_signature_data: 'legacy-sig',
      decider_signature_data_encrypted: null,
    };
    const out = serializeChangeOrder(row, ENV);
    expect(out.proposer_signature_data).toBe('sig-a');
    expect(out.decider_signature_data).toBe('legacy-sig');
    expect(out).not.toHaveProperty('proposer_signature_data_encrypted');
    expect(out).not.toHaveProperty('decider_signature_data_encrypted');
  });

  test('birth year encrypts, validates, dual-reads legacy', () => {
    const enc = encryptBirthYear(OWNER, 1990, ENV);
    expect(enc).toMatch(/^v2\.identity-/);
    expect(decryptBirthYear({ user_id: OWNER, birth_year_encrypted: enc }, ENV)).toBe(1990);
    expect(decryptBirthYear({ user_id: OWNER, birth_year: 1985 }, ENV)).toBe(1985);
    expect(() => encryptBirthYear(OWNER, 1800, ENV)).toThrow(/fail closed/);
    expect(() => encryptBirthYear(OWNER, 1990, {})).toThrow();
  });

  test('signature/birth-year writers store NULL plaintext', () => {
    expect(read('controllers/workAgreementController.js')).toContain('signature_data, signature_data_encrypted');
    expect(read('controllers/helperRegistrationController.js')).toContain('signature_data_encrypted');
    expect(read('services/oxsteedVerifyService.js')).toContain('birth_year, birth_year_encrypted');
  });
});

describe('JSONB per-value encryption gate (spec 8)', () => {
  const ctx = {
    table: 'verify_audit_log', column: 'detail', rowId: OWNER,
    operationalKeys: ['enrolledVia', 'scopes'],
  };

  test('S2/S3 values encrypt per value and decrypt back', () => {
    const stored = encryptJsonbPayload(
      { name: 'Acme Tenant', enrolledVia: 'self', scopes: ['read', 'write'], count: 3 },
      ctx, ENV,
    );
    expect(isEncryptedValue(stored.name)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain('Acme Tenant');
    expect(stored.enrolledVia).toBe('self');
    expect(decryptJsonbPayload(stored, ctx, ENV)).toEqual({
      name: 'Acme Tenant', enrolledVia: 'self', scopes: ['read', 'write'], count: 3,
    });
  });

  test('S1 and unknown keys fail closed; transplant fails', () => {
    expect(() => encryptJsonbPayload({ api_key: 'x' }, ctx, ENV)).toThrow(/S1 secret/);
    expect(() => encryptJsonbPayload({ mystery_blob: 1 }, ctx, ENV)).toThrow(/unclassified/);
    const stored = encryptJsonbPayload({ name: 'Acme' }, ctx, ENV);
    expect(() => decryptJsonbPayload(stored, { ...ctx, rowId: OTHER }, ENV)).toThrow();
    expect(() => encryptJsonbPayload({ name: 'Acme' }, ctx, {})).toThrow();
  });

  test('verify audit writer is wired through the gate', () => {
    const src = read('services/oxsteedVerifyService.js');
    expect(src).toContain('encryptJsonbPayload(detail');
    expect(src).toContain('VERIFY_AUDIT_OPERATIONAL_KEYS');
  });
});

describe('registry debt reduction (D-2503)', () => {
  test('type-proven operational columns are O1, real values stay debt', () => {
    expect(classifyColumn('public.users', 'otp_last_sent_at', 'timestamp with time zone').class).toBe('O1');
    expect(classifyColumn('public.helper_profiles', 'is_background_checked', 'boolean').class).toBe('O1');
    expect(classifyColumn('public.restaurant_pos_approvals', 'approver_staff_pin_id', 'uuid').class).toBe('O1');
    expect(classifyColumn('public.delivery_telematics_connections', 'webhook_secret_ref', 'text').class).toBe('O1');
    expect(classifyColumn('public.users', 'email_verify_token', 'varchar (255)').class).toBe('S1');
    expect(classifyColumn('public.background_checks', 'checkr_report_id', 'text').protection).toBe('plaintext-debt');
    expect(classifyColumn('public.verify_identities', 'birth_year', 'smallint').protection).toBe('plaintext-debt');
  });

  test('debt ratchet: below the 5,748 baseline, encrypted columns grew', () => {
    const summary = summarizeRemainder();
    expect(summary.totals.plaintextDebtColumns).toBeLessThan(5748);
    expect(summary.totals.byProtection.encrypted).toBeGreaterThanOrEqual(33);
    expect(summary.totals.untaggedDebtColumns).toBe(0);
  });

  test('new encrypted columns are registered for rotation', () => {
    const keys = ENCRYPTED_COLUMNS.map((e) => `${e.table}.${e.column}`);
    for (const key of [
      'public.delivery_vehicles.plate_encrypted',
      'public.w9_records.signature_data_encrypted',
      'public.work_agreement_signatures.signature_data_encrypted',
      'public.work_agreement_change_orders.proposer_signature_data_encrypted',
      'public.work_agreement_change_orders.decider_signature_data_encrypted',
      'public.verify_identities.birth_year_encrypted',
    ]) expect(keys).toContain(key);
  });

  test('sweeper carries guarded identity surfaces with remaining counts', () => {
    const src = read('services/encryptionRotationSweeper.js');
    for (const surface of ['vehiclePlate', 'signatures', 'birthYear']) {
      expect(src).toContain(surface);
    }
    expect(src).toContain('plate = NULL');
    expect(src).toContain('birth_year = NULL');
  });
});

describe('uploads ceiling + log redaction (spec 11/12)', () => {
  test('signed URLs cap at 900s in the single storage home', () => {
    const src = read('utils/storage.js');
    expect(src).toContain('MAX_SIGNED_URL_SECONDS = 900');
    expect(src).not.toContain('expiresIn = 3600');
  });

  test('JWT-shaped strings and DSN passwords scrub from log strings', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart123';
    expect(redactPiiInString(`token ${jwt} end`)).toBe('token [jwt] end');
    expect(redactPiiInString('postgres://user:hunter2@host/db'))
      .toBe('postgres://user:[redacted]@host/db');
    expect(isFinancialKey('private_key')).toBe(true);
    expect(isFinancialKey('plate')).toBe(true);
  });
});

describe('backup encryption fail-closed flags (spec 10)', () => {
  test('backup script encrypts per artifact and refuses plaintext when required', () => {
    const src = readRoot('scripts/backup-coolify-production.sh');
    expect(src).toContain('BACKUP_AGE_RECIPIENT');
    expect(src).toContain('BACKUP_AGE_SECRETS_RECIPIENT');
    expect(src).toContain('refusing a plaintext snapshot');
    expect(src).toContain('BACKUP_REQUIRE_MIRROR');
    const monitor = readRoot('scripts/check-production-backup.sh');
    expect(monitor).toContain('oxsteed-db.dump.age');
    expect(monitor).toContain('BACKUP_REQUIRE_ENCRYPTION');
  });
});
