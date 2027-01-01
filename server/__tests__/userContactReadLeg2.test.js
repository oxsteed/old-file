'use strict';

const { userContactRead, adminAuthContactRead, adminProfileContactRead, adminDiditStalledContactRead, selfProfileContactRead, primarySessionContactRead, verificationResendContactRead, recoveryContactRead, sharedAuthContactRead, primarySessionUserProjection, createUserContactReader, authUserProjection } = require('../security/userContactRead');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { auditUserContactRows } = require('../security/userContactReadAudit');
const env = { ENCRYPTION_KEY: 'a'.repeat(64), OXSTEED_BLIND_INDEX_KEY: 'b'.repeat(64) };
const otherKey = { ...env, OXSTEED_BLIND_INDEX_KEY: 'c'.repeat(64) };
const strict = createUserContactReader({ encrypted: true, env });
const makeRow = (contact = {}) => ({ ...userContactColumns(generateUserId(), { email: 'contact@example.test', phone: '+1 555 0100', ...contact }, env), deleted_at: null });

test('aggregate gate stays off and primary session cohort is immutable', () => {
  expect(require('../security/userContactReadActivation')).toEqual({ encryptedReads: false, primarySessionReads: true, recoveryReads: true, sharedAuthReads: false, verificationResendReads: true, userPasskeyChallengeBinding: false, userPasskeyPostVerifyCommit: false, adminAuthReads: true, adminProfileReads: true, adminDiditStalledReads: true, selfProfileContactWrites: true, adminMessageRecipientReads: false, adminPermissionGrantReads: false });
  process.env.OXSTEED_USERS_CONTACT_ENCRYPTED_READS = 'true';
  expect(userContactRead.encrypted).toBe(false);
  expect(authUserProjection()).toBe('*');
  expect(primarySessionContactRead.encrypted).toBe(true);
  expect(verificationResendContactRead.encrypted).toBe(true);
  expect(recoveryContactRead.encrypted).toBe(true);
  expect(sharedAuthContactRead.encrypted).toBe(false);
  expect(adminAuthContactRead.encrypted).toBe(true);
  expect(adminProfileContactRead.encrypted).toBe(true);
  expect(adminDiditStalledContactRead.encrypted).toBe(true);
  expect(selfProfileContactRead.encrypted).toBe(true);
  expect(primarySessionUserProjection()).toContain('email_encrypted, email_blind_index');
  expect(primarySessionUserProjection()).not.toBe('*');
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

test('joined owners have explicit distinct AAD binding, LEFT JOIN null, deleted redaction and no alias leakage', () => {
  const customer = makeRow();
  const helper = makeRow({ email: 'helper@example.test' });
  const specs = [{ alias: 'c', prefix: 'customer', fields: { email: 'customer_email' } }, { alias: 'h', prefix: 'helper', fields: { email: 'helper_email', phone: 'helper_phone' }, deleted: 'null' }];
  expect(strict.projectJoined(specs)).toContain('c.id AS __uc_customer_id, c.deleted_at AS __uc_customer_deleted_at, c.email_encrypted AS __uc_customer_email_encrypted');
  expect(strict.projectJoined(specs)).toContain('h.phone_blind_index AS __uc_helper_phone_blind_index');
  expect(userContactRead.projectJoined(specs)).toBe('c.email AS customer_email, h.email AS helper_email, h.phone AS helper_phone');
  const fixture = { id: 'job-fixture', __uc_customer_id: customer.id, __uc_customer_deleted_at: null, __uc_customer_email_encrypted: customer.email_encrypted, __uc_customer_email_blind_index: customer.email_blind_index, __uc_helper_id: helper.id, __uc_helper_deleted_at: null, __uc_helper_email_encrypted: helper.email_encrypted, __uc_helper_email_blind_index: helper.email_blind_index, __uc_helper_phone_encrypted: helper.phone_encrypted, __uc_helper_phone_blind_index: helper.phone_blind_index };
  expect(strict.hydrateJoined(fixture, specs)).toEqual({ id: 'job-fixture', customer_email: customer.email, helper_email: helper.email, helper_phone: helper.phone });
  expect(() => strict.hydrateJoined({ ...fixture, __uc_helper_id: customer.id }, specs)).toThrow('User contact read unavailable');
  expect(() => strict.hydrateJoined(fixture, specs.slice(0, 1))).toThrow('User contact read unavailable');
  expect(strict.hydrateJoined({ ...fixture, __uc_helper_id:null, __uc_helper_email_encrypted:null, __uc_helper_email_blind_index:null, __uc_helper_phone_encrypted:null, __uc_helper_phone_blind_index:null }, specs)).toEqual({ id: 'job-fixture', customer_email: customer.email, helper_email:null, helper_phone:null });
  expect(strict.hydrateJoined({ ...fixture, __uc_helper_deleted_at:'2026-12-01' }, specs)).toEqual({ id: 'job-fixture', customer_email: customer.email, helper_email:null, helper_phone:null });
});

test('approved strict contact search accepts complete email or phone only, never partial substrings, offset bindings exact', () => {
  const row = makeRow();
  expect(strict.exactSearch(' CONTACT@example.test ', { alias:'u', param:4 })).toEqual({ clauses:['(u.email_blind_index = $4 AND u.deleted_at IS NULL)'],params:[row.email_blind_index] });
  expect(strict.exactSearch('+1 555 0100', { alias:'u',param:2 })).toEqual({clauses:['(u.phone_blind_index = $2 AND u.deleted_at IS NULL)'],params:[row.phone_blind_index]});
  for(const input of ['contact','@example.test','contact@','555','Alice 123','abc']) expect(strict.exactSearch(input)).toEqual({clauses:[],params:[]});
});
