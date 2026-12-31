'use strict';
/**
 * Encryption users contact leg 1 gate (spec 6.2/7, D-3100..D-3104):
 * writer-complete dual-write. userContactColumns() is the single
 * writer path for users.email / users.phone; plaintext stays for
 * dual-read, ciphertext (contact DEK, AAD bound to users.id) and
 * blind indexes are born in the same statement, the sweeper backfills
 * legacy rows, and erasure nulls ciphertext and indexes. The writer
 * scan below is the regression gate: a new users contact writer that
 * bypasses the helper fails this suite.
 */
const fs = require('fs');
const path = require('path');
const {
  generateUserId, userContactColumns, decryptUserContact,
} = require('../security/contactFields');
const { classifyColumn } = require('../security/dataClassification');
const { ENCRYPTED_COLUMNS } = require('../security/encryptedColumns');
const sweeper = require('../services/encryptionRotationSweeper');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('userContactColumns helper (D-3100/D-3104)', () => {
  test('dual-write columns: normalized plaintext, v2 ciphertext, blind indexes', () => {
    const id = generateUserId();
    const cols = userContactColumns(id, { email: ' Alice@Example.com ', phone: ' +1 555 0100 ' });
    expect(cols.id).toBe(id);
    expect(cols.email).toBe('alice@example.com');
    expect(cols.phone).toBe('+1 555 0100');
    expect(cols.email_encrypted).toMatch(/^v2\.contact-/);
    expect(cols.phone_encrypted).toMatch(/^v2\.contact-/);
    expect(cols.email_encrypted).not.toContain('alice@example.com');
    expect(cols.email_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(cols.phone_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(decryptUserContact({ id, ...cols })).toEqual({
      email: 'alice@example.com', phone: '+1 555 0100',
    });
  });

  test('partial writes only return the fields being written', () => {
    const id = generateUserId();
    const emailOnly = userContactColumns(id, { email: 'a@example.com' });
    expect(emailOnly).not.toHaveProperty('phone');
    expect(emailOnly).not.toHaveProperty('phone_encrypted');
    const phoneOnly = userContactColumns(id, { phone: null });
    expect(phoneOnly).toEqual({
      id, phone: null, phone_encrypted: null, phone_blind_index: null,
    });
  });

  test('AAD binds ciphertext to the user id and column', () => {
    const id = generateUserId();
    const cols = userContactColumns(id, { email: 'a@example.com', phone: '+15550100' });
    expect(() => decryptUserContact({
      id: generateUserId(), email_encrypted: cols.email_encrypted,
    })).toThrow();
    expect(() => decryptUserContact({
      id, phone_encrypted: cols.email_encrypted,
    })).toThrow();
  });

  test('fail closed: no keyring, no plaintext-only write, named error', () => {
    const id = generateUserId();
    let err;
    try {
      userContactColumns(id, { email: 'a@example.com' }, {});
    } catch (e) { err = e; }
    expect(err).toBeTruthy();
    expect(err.code).toBe('user_contact_encryption_unavailable');
    expect(err.message).toMatch(/fail closed, refusing plaintext-only write/);
    // Clearing a value needs no key and never throws.
    expect(userContactColumns(id, { phone: '' }, {}).phone_encrypted).toBeNull();
    // A non-empty value without the binding id also fails closed.
    expect(() => userContactColumns(null, { email: 'a@example.com' }))
      .toThrow(/user_contact_encryption_unavailable|fail closed/);
  });

  test('dual-read: legacy plaintext fallback, ciphertext wins, bad ciphertext throws', () => {
    const id = generateUserId();
    expect(decryptUserContact({ id, email: 'Legacy@Example.com', phone: '555' }))
      .toEqual({ email: 'legacy@example.com', phone: '555' });
    const cols = userContactColumns(id, { email: 'new@example.com' });
    expect(decryptUserContact({ id, email: 'stale@example.com', ...cols }).email)
      .toBe('new@example.com');
    expect(() => decryptUserContact({ id, email_encrypted: 'v2.contact-bootstrap-1.bad.bad.bad' }))
      .toThrow();
  });
});

describe('migration and registry (D-3100/D-3102)', () => {
  test('migration adds ciphertext columns, active-row unique email blind index, backfills nothing', () => {
    const sql = read('migrations/20261223093000_encryption_users_contact_leg1.sql');
    for (const needle of [
      'ADD COLUMN IF NOT EXISTS email_encrypted TEXT',
      'ADD COLUMN IF NOT EXISTS phone_encrypted TEXT',
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_blind_index_active',
      'WHERE email_blind_index IS NOT NULL AND deleted_at IS NULL',
    ]) expect(sql).toContain(needle);
    expect(sql).not.toMatch(/UPDATE\s+public\./i);
    expect(sql).not.toMatch(/DROP COLUMN/i);
  });

  test('registry: contact ciphertext remains encrypted and plaintext stays named debt', () => {
    for (const column of ['email_encrypted', 'phone_encrypted']) {
      const c = classifyColumn('public.users', column, 'text');
      expect(c.class).toBe('S1'); // registry convention for v2 ciphertext columns
      expect(c.protection).toBe('encrypted');
    }
    for (const column of ['email', 'phone']) {
      const c = classifyColumn('public.users', column, 'varchar');
      expect(c.protection).toBe('plaintext-debt');
      expect(c.note).toMatch(/D-3100/);
    }
    const registry = JSON.parse(read('security/dataClassificationRegistry.json'));
    expect(registry.header.summary.byProtection.encrypted).toBeGreaterThanOrEqual(166); // historical reviewed protection floor
    expect(registry.header.summary.byProtection.encrypted).toBe(Object.values(registry.tables).flatMap(Object.values).filter(entry=>entry[1]==='encrypted').length);
    for (const [table,column,classification] of [
      ['public.business_lead_notes','note_ciphertext','S1'],
      ['public.break_types','break_name_ciphertext','S3'],
      ['public.support_shift_break_completions','result_ciphertext','S3'],
      ['public.support_channel_deliveries','outbound_subject_ciphertext','S3'],
    ]) expect(registry.tables[table][column].slice(0,2)).toEqual([classification,'encrypted']);
    for (const [table,column,classification] of [
      ['public.practice_worlds','display_name','S3'], ['public.practice_inbox_messages','to_address','S2'],
      ['public.practice_inbox_messages','subject','S2'], ['public.practice_inbox_messages','body','S2'],
      ['public.practice_inbox_messages','context','S2'],
    ]) expect(registry.tables[table][column].slice(0,2)).toEqual([classification,'encrypted']);
    expect(registry.header.summary.byProtection['plaintext-debt']).toBe(5600); // 5599 + explicitly reviewed private verified DOB debt
    const registered = ENCRYPTED_COLUMNS
      .filter((e) => e.table === 'public.users')
      .map((e) => e.column);
    expect(registered).toEqual(expect.arrayContaining(['email_encrypted', 'phone_encrypted']));
    for (const entry of ENCRYPTED_COLUMNS.filter(
      (e) => e.table === 'public.users'
        && ['email_encrypted', 'phone_encrypted'].includes(e.column),
    )) {
      expect(entry.purpose).toBe('contact');
      expect(entry.bindingColumn).toBe('id');
    }
  });
});

describe('sweeper backfill registration (D-3100/D-3103)', () => {
  test('backfills missing ciphertext and indexes through the helper, skips deleted rows', async () => {
    const userId = generateUserId();
    let pending = [{ id: userId, email: 'Legacy@Example.com', phone: '+15550100' }];
    const updates = [];
    const db = {
      query: jest.fn(async (sql, params = []) => {
        const text = String(sql);
        if (text.includes('AS ccpa')) {
          return {
            rows: [{
              ccpa: 0, push: 0, integrations: 0, webhooks: 0, business_ein: 0,
              vehicle_plate: 0, signatures: 0, birth_year: 0, bearer_tokens: 0,
              contact_blind_indexes: 0, contact_encryption: 0,
              user_contact_blind_indexes: pending.length,
            }],
          };
        }
        if (text.includes('AS remaining')) return { rows: [{ remaining: 0 }] };
        if (/FROM users WHERE/.test(text)) {
          expect(text).toMatch(/deleted_at IS NULL/);
          expect(text).toMatch(/email_encrypted IS NULL/);
          expect(text).toMatch(/phone_encrypted IS NULL/);
          return { rows: pending };
        }
        if (/UPDATE users/.test(text)) {
          updates.push({ text, params });
          pending = [];
          return { rows: [], rowCount: 1 };
        }
        if (/^\s*(DELETE|UPDATE)/.test(text)) return { rows: [], rowCount: 0 };
        return { rows: [] };
      }),
    };
    const report = await sweeper._internals.sweepPlaintextSecrets(db, {
      batchSize: 10, maxBatches: 5, delayMs: 0, dryRun: false,
    });
    expect(report.surfaces.userContactBlindIndexes.converted).toBe(1);
    expect(report.surfaces.userContactBlindIndexes.errors).toBe(0);
    expect(report.surfaces.userContactBlindIndexes.remainingPlaintext).toBe(0);
    expect(updates).toHaveLength(1);
    const [emailEnc, emailBlind, phoneEnc, phoneBlind, id] = updates[0].params;
    expect(id).toBe(userId);
    expect(emailEnc).toMatch(/^v2\.contact-/);
    expect(phoneEnc).toMatch(/^v2\.contact-/);
    expect(emailBlind).toMatch(/^[a-f0-9]{64}$/);
    expect(phoneBlind).toMatch(/^[a-f0-9]{64}$/);
    expect(decryptUserContact({
      id, email_encrypted: emailEnc, phone_encrypted: phoneEnc,
    })).toEqual({ email: 'legacy@example.com', phone: '+15550100' });
    // Guarded on the exact plaintext read and active-row predicate.
    expect(updates[0].text).toMatch(/email IS NOT DISTINCT FROM/);
    expect(updates[0].text).toMatch(/deleted_at IS NULL/);
  });
});

/**
 * Writer-coverage gate. Runtime code only: tests, rehearsal scripts
 * (synthetic fixtures) and migrations are out of scope by name.
 */
const ERASURE_FILES = new Set([
  'jobs/scheduledDeletionJob.js',
  'services/privacyRetentionService.js',
  'routes/privacy.js',
]);
const SWEEPER_FILE = 'services/encryptionRotationSweeper.js';

function runtimeFiles() {
  const root = path.join(__dirname, '..');
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full);
      if (entry.isDirectory()) {
        if (['__tests__', 'scripts', 'migrations', 'node_modules'].includes(entry.name)) continue;
        walk(full);
      } else if (entry.name.endsWith('.js')) {
        out.push(rel);
      }
    }
  };
  walk(root);
  return out;
}

function contactWriterFiles() {
  const writers = [];
  for (const rel of runtimeFiles()) {
    const src = read(rel);
    const statements = [...src.matchAll(/INSERT INTO (?:public\.)?users\b|UPDATE (?:public\.)?users\b/gi)];
    if (!statements.length) continue;
    let contact = false;
    for (const match of statements) {
      const chunk = src.slice(match.index, match.index + 2000);
      if (/^INSERT/i.test(match[0])) {
        const cols = chunk.slice(chunk.indexOf('('), chunk.indexOf(')'));
        if (/\b(email|phone)\b/.test(cols)) contact = true;
      } else {
        const head = chunk.split(/\bWHERE\b/i)[0];
        if (/\b(email|phone|phone_number|phone_e164)\s*=/.test(head)) contact = true;
      }
    }
    // Dynamic SET builders whose field list names email/phone.
    if (/allowed\s*=\s*\['email', 'phone'/.test(src)
      || (/EDITABLE_FIELDS/.test(src) && /key: 'email'/.test(src) && /key: 'phone'/.test(src))
      || /baseSets/.test(src) && /'phone\s*= NULL'/.test(src)) {
      contact = true;
    }
    if (contact) writers.push(rel);
  }
  return writers.sort();
}

describe('writer-coverage gate (D-3100)', () => {
  test('every users email/phone writer goes through userContactColumns or erasure nulling', () => {
    const writers = contactWriterFiles();
    // Exact inventory: a new contact writer file must be classified
    // here and routed through the helper before it can land.
    expect(writers).toEqual([
      'controllers/adminSelfSettingsController.js',
      'controllers/agentOnboardingController.js',
      'controllers/authController.js',
      'controllers/helperRegistrationController.js',
      'controllers/mobileController.js',
      'controllers/superAdminController.js',
      'controllers/superAdminUserController.js',
      'jobs/scheduledDeletionJob.js',
      'models/userModel.js',
      'routes/privacy.js',
      'security/userContactRestoration.js',
      'services/adminAccountRequestService.js',
      'services/adminPhoneVerificationService.js',
      'services/creditStationsService.js',
      'services/investorInvitationService.js',
      'services/lender/inviteService.js',
      'services/practiceWorldService.js',
      'services/privacyRetentionService.js',
      'services/smsNotificationService.js',
    ]);
    for (const rel of writers) {
      const src = read(rel);
      if (ERASURE_FILES.has(rel)) {
        // D-3103: erasure nulls ciphertext and blind indexes.
        for (const needle of [
          'email_encrypted = NULL', 'email_blind_index = NULL',
          'phone_encrypted = NULL', 'phone_blind_index = NULL',
        ]) expect(src).toContain(needle);
      } else {
        expect(src).toContain('userContactColumns(');
      }
      // The blind-index-only writer path is retired.
      expect(src).not.toContain('userContactBlindIndexes(');
    }
    // The sweeper is the backfill writer and uses the same helper.
    expect(read(SWEEPER_FILE)).toContain('userContactColumns(row.id');
  });

  test('literal statements carry ciphertext and blind index beside plaintext', () => {
    const offenders = [];
    for (const rel of contactWriterFiles()) {
      if (ERASURE_FILES.has(rel)) continue;
      const src = read(rel);
      for (const match of src.matchAll(/INSERT INTO (?:public\.)?users\b|UPDATE (?:public\.)?users\b/gi)) {
        const chunk = src.slice(match.index, match.index + 2000);
        const head = /^INSERT/i.test(match[0])
          ? chunk.slice(chunk.indexOf('('), chunk.indexOf(')'))
          : chunk.split(/\bWHERE\b/i)[0];
        const erasure = /CONCAT\('deleted_'/.test(head);
        if (/\bemail\b/.test(head) && !erasure
          && !(/email_encrypted/.test(head) && /email_blind_index/.test(head))) {
          offenders.push(`${rel}: email without email_encrypted/email_blind_index`);
        }
        if (/\b(phone|phone_number)\b/.test(head) && !erasure
          && !(/phone_encrypted/.test(head) && /phone_blind_index/.test(head))) {
          offenders.push(`${rel}: phone without phone_encrypted/phone_blind_index`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test('dynamic writers expand contact fields through the helper', () => {
    // Admin profile edit (allowed-field builder).
    const superAdmin = read('controllers/superAdminController.js');
    expect(superAdmin).toContain('userContactColumns(userId, contactInput)');
    expect(superAdmin).toContain('email_encrypted = $');
    expect(superAdmin).toContain('phone_encrypted = $');
    // Full user edit (EDITABLE_FIELDS builder).
    const superAdminUser = read('controllers/superAdminUserController.js');
    expect(superAdminUser).toContain('userContactColumns(userId, { [f.key]: writeVal })');
    expect(superAdminUser).toContain('${f.key}_encrypted = $');
    expect(superAdminUser).toContain('${f.key}_blind_index = $');
    // Self-service profile phone (COALESCE fragments).
    const auth = read('controllers/authController.js');
    expect(auth).toContain('phone_encrypted = CASE WHEN $1::text IS NULL');
    expect(auth).toContain('phone_blind_index = CASE WHEN $1::text IS NULL');
  });

  test('gate scanner flags a planted plaintext-only writer', () => {
    const planted = "await db.query(`UPDATE users SET email = $1 WHERE id = $2`, [email, id]);";
    const head = planted.split(/\bWHERE\b/i)[0];
    const flagged = /\bemail\b/.test(head)
      && !(/email_encrypted/.test(head) && /email_blind_index/.test(head));
    expect(flagged).toBe(true);
  });
});
