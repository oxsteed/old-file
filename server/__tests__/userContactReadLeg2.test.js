'use strict';

const { userContactRead, createUserContactReader, authUserProjection } = require('../security/userContactRead');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { auditUserContactRows } = require('../security/userContactReadAudit');
const env = { ENCRYPTION_KEY: 'a'.repeat(64), OXSTEED_BLIND_INDEX_KEY: 'b'.repeat(64) };
const otherKey = { ...env, OXSTEED_BLIND_INDEX_KEY: 'c'.repeat(64) };
const strict = createUserContactReader({ encrypted: true, env });
const makeRow = (contact = {}) => ({ ...userContactColumns(generateUserId(), { email: 'contact@example.test', phone: '+1 555 0100', ...contact }, env), deleted_at: null });

test('production gate is hard disabled and ignores environment flags', () => {
  expect(require('../security/userContactReadActivation')).toEqual({ encryptedReads: false });
  process.env.OXSTEED_USERS_CONTACT_ENCRYPTED_READS = 'true';
  expect(userContactRead.encrypted).toBe(false);
  expect(authUserProjection()).toBe('*');
  delete process.env.OXSTEED_USERS_CONTACT_ENCRYPTED_READS;
});

test('strict projection and equality use only encrypted/index columns, reject unreviewed selectors', () => {
  expect(strict.project(['email', 'phone'], 'u')).toBe('u.email_encrypted, u.email_blind_index, u.phone_encrypted, u.phone_blind_index');
  expect(strict.emailLookup(' CONTACT@example.test ', { alias: 'u', legacyDual: true })).toEqual({
    where: 'u.email_blind_index = $1 AND u.deleted_at IS NULL', params: [makeRow().email_blind_index],
  });
  expect(() => strict.project(['email'], 'u; malicious')).toThrow('User contact read unavailable');
  expect(() => strict.project(['password_hash'])).toThrow('User contact read unavailable');
});

test('strict contact returned only from authenticated bound v2 and correct HMAC, no metadata', () => {
  const row = makeRow();
  expect(strict.hydrate({ ...row, email: 'stale@example.test', phone: 'not-the-phone' }, ['email', 'phone'])).toEqual({
    id: row.id, email: 'contact@example.test', phone: '+1 555 0100', deleted_at: null,
  });
  expect(strict.hydrate(makeRow({ phone: null }), ['phone']).phone).toBeNull();
  for (const changed of [
    { id: generateUserId() }, { email_encrypted: null }, { email_encrypted: 'bad' },
    { email_encrypted: row.phone_encrypted }, { email_blind_index: 'wrong' },
    { email_encrypted: undefined }, { email_blind_index: undefined },
    { email_encrypted: null, email_blind_index: null },
  ]) expect(() => strict.hydrate({ ...row, ...changed }, ['email'])).toThrow('User contact read unavailable');
  expect(() => strict.hydrate(row, ['email'], { matchedEmail: 'other@example.test' })).toThrow('User contact read unavailable');
  const changedKey = createUserContactReader({ encrypted: true, env: otherKey });
  expect(() => changedKey.hydrate(row, ['email'])).toThrow('User contact read unavailable');
  const missingKey = createUserContactReader({ encrypted: true, env: {} });
  expect(() => missingKey.hydrate(row, ['email'])).toThrow('User contact read unavailable');
});

test('canonical phone is only used for SMS if it matches actual last-verified number', () => {
  expect(strict.verifiedSmsTarget({ phone: '+1 555 0100', phone_verified: true, phone_number: '+15550100' })).toBe('+1 555 0100');
  for (const phone_number of [null, '+15550101', '15550100']) expect(strict.verifiedSmsTarget({ phone: '+1 555 0100', phone_verified: true, phone_number })).toBeNull();
  expect(strict.verifiedSmsTarget({ phone: '+1 555 0100', phone_verified: false, phone_number: '+15550100' })).toBeNull();
});

test('integrity count detects corrupt and transplanted v2, non-null stale HMAC after rotation and plaintext drift; no row data returned', () => {
  const row = makeRow();
  const rotated = auditUserContactRows([row], otherKey);
  expect(rotated.email.indexMismatch).toBe(1);
  expect(rotated.phone.indexMismatch).toBe(1);
  expect(rotated.email.missingCipherOrIndex).toBe(0);
  const report = auditUserContactRows([
    row, { ...row, id: generateUserId() }, { ...row, email: 'different@example.test' },
    { ...row, email_encrypted: null }, { ...row, phone: null }, { ...row, deleted_at: new Date() },
  ], env);
  expect(report.activeRows).toBe(5);
  expect(report.skippedDeleted).toBe(1);
  expect(report.email.corrupt).toBe(1);
  expect(report.email.plaintextMismatch).toBe(1);
  expect(report.email.missingCipherOrIndex).toBe(1);
  expect(report.phone.inconsistentNull).toBe(1);
  expect(JSON.stringify(report)).not.toContain(row.id);
  expect(JSON.stringify(report)).not.toContain(row.email);
  expect(JSON.stringify(report)).not.toContain(row.email_blind_index);
});
