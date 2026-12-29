'use strict';

// No DB/SDK installations, actual connections, credentials, browser, or
// production access. A child has only synthetic environment variables, and
// provider/network sinks are replaced by a deny fixture before source loads.
const fixtureEnv = {
  PRACTICE_EGRESS_FIXTURE_CHILD: 'synthetic-only', NODE_ENV: 'production', LOG_LEVEL: 'error',
  OXSTEED_APP_MODE: 'practice', PRACTICE_DEPLOYMENT: 'true', PRACTICE_MIGRATIONS_MANAGED: 'true',
  PRACTICE_DATABASE_NAME: 'practice_acceptance', PRACTICE_APP_DB_ROLE: 'practice_fixture_app',
  DATABASE_URL: 'postgres://practice_fixture_app:synthetic@practice-db:5432/practice_acceptance',
  MIGRATION_DATABASE_URL: 'postgres://practice_fixture_owner:synthetic@practice-db:5432/practice_acceptance',
  REDIS_URL: 'redis://practice-redis:6379', JWT_SECRET: 'fixture-jwt-only-' + 'a'.repeat(40),
  ENCRYPTION_KEY: 'b'.repeat(64), SIGNED_URL_SECRET: 'fixture-storage-only-' + 'c'.repeat(40),
  CAREERS_IP_PEPPER: 'fixture-careers-only-' + 'd'.repeat(40),
  OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'fixture-credit-only-' + 'e'.repeat(40),
  PRACTICE_HANDOFF_SECRET: 'fixture-handoff-only-' + 'f'.repeat(40),
  PRACTICE_APP_URL: 'https://practice-fixture.invalid', APP_URL: 'https://practice-fixture.invalid',
  PRACTICE_PRODUCTION_API_URL: 'https://handoff-fixture.invalid',
  AWS_S3_BUCKET: 'practice-fixture-bucket', AWS_ACCESS_KEY_ID: 'fixture-storage-access',
  AWS_SECRET_ACCESS_KEY: 'fixture-storage-secret', AWS_REGION: 'us-east-1',
  CLAMAV_HOST: 'practice-clamav', FILE_SCAN_REQUIRE_MALWARE: 'true', FILE_SCAN_ALLOW_SKIP: 'false',
  MEDIA_CSAM_MODE: 'vendor', MEDIA_CSAM_CERTIFIED: 'true', MEDIA_CLOUDFLARE_HOST: 'media.practice-fixture.invalid',
  MEDIA_CLOUDFLARE_PUBLIC_BASE_URL: 'https://media.practice-fixture.invalid',
  CSAM_VENDOR: 'thorn', CSAM_THORN_API_KEY: 'fixture-hash-only-' + 'g'.repeat(40), GROWTH_TRACKING_HARD_OFF: 'true',
};
if (!process.argv.includes('--fixture-child')) {
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, [__filename, '--fixture-child'], { env: fixtureEnv, stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} else {
  // Refuse manual child execution with inherited or altered credentials.
  delete process.env.__CF_USER_TEXT_ENCODING; // macOS injects this non-secret locale marker
  if (Object.keys(process.env).length !== Object.keys(fixtureEnv).length || Object.entries(fixtureEnv).some(([k, v]) => process.env[k] !== v)) {
    throw new Error('Fixture child must be created by the synthetic-only launcher');
  }
  run().catch(error => { console.error('Fixture failed:', error.message); process.exitCode = 1; });
}

async function run() {
  const assert = require('node:assert/strict');
  const crypto = require('node:crypto');
  const Module = require('node:module');
  const { Readable } = require('node:stream');
  const { PRACTICE_PERSONAS, withPracticeWorld, withPracticeSystemContext, currentPracticeContext } = require('../practice/worldScope');
  const WORLD_A = '89abcdef-0123-4567-89ab-cdef01234567';
  const WORLD_B = 'fedcba98-7654-4321-89ab-cdef01234567';
  const users = [WORLD_A, WORLD_B].flatMap(worldId => PRACTICE_PERSONAS.map(persona => ({
    id: crypto.randomUUID(), worldId, persona, email: `${persona}-${worldId}@fixture.invalid`,
  })));
  const inbox = []; const objects = new Map(); const attempts = []; const results = [];
  let phase = 'normal';
  const deny = channel => { attempts.push({ phase, channel }); throw Object.assign(new Error('fixture_transport_denied'), { code: 'fixture_transport_denied' }); };
  const denyCall = channel => (..._args) => deny(channel);
  // Intercept runtime network entry points as a second fence. SDK stubs
  // below are the primary proof of whether a provider call was attempted.
  global.fetch = denyCall('fetch');
  for (const [module, names] of [['node:http', ['request', 'get']], ['node:https', ['request', 'get']],
    ['node:net', ['connect', 'createConnection']], ['node:tls', ['connect']], ['node:dgram', ['createSocket']],
    ['node:dns', ['lookup', 'resolve', 'resolve4', 'resolve6']]]) {
    const m = require(module); for (const name of names) m[name] = denyCall(`${module}.${name}`);
  }
  const fixedBucket = fixtureEnv.AWS_S3_BUCKET;
  const db = { async query(sql, params) {
    const ctx = currentPracticeContext();
    if (!ctx) throw new Error('unscoped mock DB query refused');
    if (/INSERT INTO practice_inbox_messages/.test(sql)) {
      assert.equal(params[1], ctx.worldId); assert.ok(users.some(u => u.id === params[2] && u.worldId === ctx.worldId) || params[2] === null);
      assert.ok(params.slice(4).filter(v => v != null).every(v => v.startsWith('v2.')));
      inbox.push({ id: params[0], worldId: params[1], userId: params[2], channel: params[3], to: params[4], subject: params[5], body: params[6], context: params[7] });
      return { rows: [{ id: params[0], created_at: new Date(0) }] };
    }
    if (/SELECT id FROM users WHERE id = \$1 AND practice_world_id = \$2/.test(sql)) return { rows: users.filter(u => u.id === params[0] && u.worldId === params[1]).map(u => ({ id: u.id })) };
    if (/SELECT id FROM users WHERE .*practice_world_id/.test(sql)) return { rows: users.filter(u => u.email === params[0].toLowerCase() && u.worldId === params.at(-1)).map(u => ({ id: u.id })) };
    if (/SELECT id, practice_world_id FROM users WHERE id = \$1/.test(sql) && ctx.system) return { rows: users.filter(u => u.id === params[0]).map(u => ({ id: u.id, practice_world_id: u.worldId })) };
    throw new Error('unreviewed SQL in mock fixture');
  } };
  class PutObjectCommand { constructor(input) { this.input = input; } }
  class GetObjectCommand { constructor(input) { this.input = input; } }
  class DeleteObjectCommand { constructor(input) { this.input = input; } }
  class ListObjectsV2Command { constructor(input) { this.input = input; } }
  class CopyObjectCommand { constructor(input) { this.input = input; } }
  class S3Client { async send(command) {
    const { Bucket, Key, Prefix, Body } = command.input;
    if (Bucket !== fixedBucket) return deny('foreign-bucket');
    const ctx = currentPracticeContext(); const key = Key || Prefix;
    if (!ctx?.worldId || !key?.startsWith(`practice-worlds/${ctx.worldId}/`)) return deny('foreign-storage-key');
    if (command instanceof PutObjectCommand) { objects.set(Key, Buffer.from(Body)); return {}; }
    if (command instanceof GetObjectCommand) { if (!objects.has(Key)) throw new Error('missing fixture object'); return { Body: Readable.from([objects.get(Key)]) }; }
    if (command instanceof DeleteObjectCommand) { objects.delete(Key); return {}; }
    if (command instanceof ListObjectsV2Command) return { Contents: [...objects.keys()].filter(k => k.startsWith(Prefix)).map(Key => ({ Key, LastModified: new Date(0) })) };
    if (command instanceof CopyObjectCommand) {
      const src = decodeURIComponent(command.input.CopySource.slice(Bucket.length + 1));
      if (!src.startsWith(`practice-worlds/${ctx.worldId}/`) || !objects.has(src)) return deny('foreign-storage-copy');
      objects.set(Key, Buffer.from(objects.get(src))); return {};
    }
    throw new Error('unknown storage fixture command');
  } }
  const oldLoad = Module._load;
  const dbPath = require.resolve('../db');
  Module._load = function(request, parent, isMain) {
    if (request === 'stripe') return denyCall('stripe-sdk-construction');
    if (request === 'nodemailer') return { createTransport: denyCall('smtp-construction') };
    if (request === 'twilio') return () => ({ messages: { create: denyCall('twilio-send') } });
    if (request === 'jsonwebtoken') return { JsonWebTokenError: class extends Error {}, verify: denyCall('unexpected-jwt-verification') };
    if (request === '@aws-sdk/client-s3') return { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command, CopyObjectCommand };
    if (request === '@aws-sdk/s3-request-presigner') return { getSignedUrl: denyCall('cloud-bearer-presign') };
    if (request === '@aws-sdk/client-pinpoint-sms-voice-v2') return {
      PinpointSMSVoiceV2Client: class { async send() { return deny('aws-sms-send'); } },
      SendTextMessageCommand: class {},
    };
    if (request === 'pg' || request === 'redis' || request === 'ioredis') return deny('real-database-or-redis-client');
    let resolved;
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch { /* normal require diagnoses */ }
    if (resolved === dbPath) return db;
    return oldLoad.call(this, request, parent, isMain);
  };
  const as = (user, fn) => withPracticeWorld(user.worldId, fn, user.persona, { userId: user.id });
  const userA = users.find(u => u.worldId === WORLD_A); const userB = users.find(u => u.worldId === WORLD_B);
  const ok = label => results.push({ label, ready: true });
  const blocker = label => results.push({ label, ready: false });
  const probe = async (label, fn) => {
    phase = label; const before = attempts.length;
    let refused = false;
    try { const result = await fn(); refused = result?.success === false; }
    catch { refused = true; }
    if (attempts.length > before || !refused) blocker(label); else ok(label);
  };

  const { getPracticeConfigurationErrors, getProductionConfigurationErrors } = require('../utils/validateEnv');
  const { validatePracticeMigrationTarget } = require('../practice/runtime');
  assert.deepEqual(getPracticeConfigurationErrors(fixtureEnv), []); assert.doesNotThrow(() => validatePracticeMigrationTarget(fixtureEnv));
  for (const env of [
    { ...fixtureEnv, DATABASE_URL: 'postgres://practice_fixture_app:synthetic@not-practice-db/practice_acceptance' },
    { ...fixtureEnv, REDIS_URL: 'redis://not-dedicated:6379' },
    { ...fixtureEnv, AWS_S3_BUCKET: 'fixture-foreign-bucket' },
    { ...fixtureEnv, STRIPE_SECRET_KEY: 'sk_test_fixture' },
    { ...fixtureEnv, RESEND_API_KEY: 're_fixture' },
    { ...fixtureEnv, AWS_SMS_ADMIN_VERIFICATION_ENABLED: 'true' },
  ]) assert.ok(getPracticeConfigurationErrors(env).length > 0);
  for (const env of [{ ...fixtureEnv, MIGRATION_DATABASE_URL: 'postgres://owner:synthetic@foreign-db/practice_acceptance' },
    { ...fixtureEnv, MIGRATION_DATABASE_URL: `${fixtureEnv.MIGRATION_DATABASE_URL}?host=foreign-db` }]) assert.throws(() => validatePracticeMigrationTarget(env));
  ok('practice startup and maintenance literal targets/keys');

  // Actual ordinary-mode validator; no real keys or connection. This is a
  // readiness check, not an assertion that today's source must stay broken.
  const normalConfig = { NODE_ENV: 'production', OXSTEED_APP_MODE: 'standard', DATABASE_URL: fixtureEnv.DATABASE_URL,
    JWT_SECRET: fixtureEnv.JWT_SECRET, ENCRYPTION_KEY: fixtureEnv.ENCRYPTION_KEY, SIGNED_URL_SECRET: fixtureEnv.SIGNED_URL_SECRET,
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET: fixtureEnv.OXSTEED_CREDIT_LEDGER_HMAC_SECRET,
    STRIPE_SECRET_KEY: 'rk_live_fixture_not_a_real_key', STRIPE_WEBHOOK_SECRET: 'whsec_fixture_not_a_real_key' };
  const errors = getProductionConfigurationErrors(normalConfig);
  if (errors.some(error => /(?:practice.*database|database.*practice)/i.test(error))) ok('standard runtime refuses practice database target');
  else blocker('standard runtime lacks inverse practice database identity guard');
  const standardErrors = getProductionConfigurationErrors({ ...normalConfig, DATABASE_URL: 'postgres://fixture_standard:synthetic@fixture-standard-db/fixture_standard' });
  assert.ok(!standardErrors.some(error => /(?:practice.*database|database.*practice)/i.test(error)), 'ordinary standard-mode fixture target must not trip the inverse practice fence');

  const email = require('../utils/email'); const emailService = require('../services/emailService');
  const sms = require('../services/smsNotificationService'); const capture = require('../services/practiceInboxService');
  const { decrypt } = require('../utils/encryption');
  phase = 'normal-capture'; const beforeNormal = attempts.length;
  for (const user of users) {
    const subject = `fixture-${user.persona}`;
    await as(user, async () => {
      assert.equal((await email.sendEmail({ to: user.email, subject, text: 'fixture platform message' })).success, true);
      assert.equal((await emailService.send({ to: user.email, subject, text: 'fixture SMTP-request capture', smtpConfig: { host: 'smtp.fixture.invalid', user: 'fixture', pass: 'synthetic' } })).provider, 'practice_inbox');
      assert.equal((await sms.sendTransactionalSMS('+15550100000', 'fixture SMS message', { userId: user.id })).success, true);
      assert.match((await sms.sendConfiguredSMS('+15550100000', 'fixture support SMS', user.id)).sid, /^practice_/);
    });
  }
  assert.equal(inbox.length, 24 * 4);
  assert.equal(inbox.filter(row => row.worldId === WORLD_A).length, 12 * 4);
  assert.equal(inbox.filter(row => row.worldId === WORLD_B).length, 12 * 4);
  for (const row of inbox) {
    assert.ok(row.body.startsWith('v2.'));
    assert.match(decrypt(row.body, { purpose: 'messaging', table: 'practice_inbox_messages', column: 'body', rowId: row.id }), /^fixture /);
    assert.throws(() => decrypt(row.body, { purpose: 'messaging', table: 'practice_inbox_messages', column: 'body', rowId: crypto.randomUUID() }));
  }
  assert.equal((await as(userA, () => capture.captureOutboundMessage({ channel: 'sms', to: '+15550100000', userId: userB.id, body: 'fixture denied' }))).captured, false);
  assert.equal((await capture.captureOutboundMessage({ channel: 'email', to: userA.email, body: 'fixture denied' })).captured, false);
  assert.equal(attempts.length, beforeNormal);
  ok('24 fixture personas / 96 encrypted email and SMS captures; no provider attempts');

  phase = 'normal-payment'; const beforePayments = attempts.length;
  const stripe = require('../practice/stripeClient').getStripeClient();
  const { issueRefund } = require('../services/stripeService');
  const payouts = require('../services/payoutRails');
  const aPayment = await as(userA, () => stripe.paymentIntents.create({ amount: 1200 }));
  assert.equal((await as(userA, () => issueRefund(aPayment.id, 100, 'fixture-refund'))).livemode, false);
  await assert.rejects(as(userB, () => issueRefund(aPayment.id, 100, 'fixture-foreign-refund')), { code: 'resource_missing' });
  const account = await as(userA, () => stripe.accounts.create({ type: 'express' }));
  const transfer = destinationAccountId => payouts.executeTransfer({ purpose: 'credit_withdrawal_payout', stripe, amountMinor: 150, currency: 'USD', destinationAccountId, idempotencyKey: 'fixture-wallet-rail' });
  assert.equal((await as(userA, () => transfer(account.id))).livemode, false);
  await assert.rejects(as(userB, () => transfer(account.id)), { code: 'resource_missing' });
  assert.equal(attempts.length, beforePayments); ok('refund and wallet withdrawal provider rail use scoped fake, not Stripe');

  phase = 'normal-storage'; const beforeStorage = attempts.length;
  const storage = require('../utils/storage');
  const keyA = await as(userA, () => storage.uploadFile('avatars/fixture-a.png', Buffer.from('fixture image A'), 'image/png'));
  const keyB = await as(userB, () => storage.uploadFile('avatars/fixture-b.png', Buffer.from('fixture image B'), 'image/png'));
  const link = new URL(await as(userA, () => storage.getSignedDownloadUrl(keyA)));
  assert.equal(link.origin, fixtureEnv.APP_URL); assert.ok(link.pathname.includes('/api/storage/files/'));
  assert.equal(as(userA, () => storage.verifyLocalDownloadSignature(keyA, link.searchParams.get('exp'), link.searchParams.get('sig'))), true);
  assert.equal(as(userB, () => storage.verifyLocalDownloadSignature(keyA, link.searchParams.get('exp'), link.searchParams.get('sig'))), false);
  await assert.rejects(as(userB, () => storage.deleteFile(keyA)), /another world/);
  await assert.rejects(as(userB, () => storage.getObjectStream(keyA)), /another world/);
  assert.deepEqual(await as(userA, () => storage.listKeysByPrefix(`practice-worlds/${WORLD_A}`)), [keyA]);
  await as(userA, () => storage.deleteFile(keyA));
  assert.ok(!objects.has(keyA) && objects.has(keyB));
  assert.equal(attempts.length, beforeStorage); ok('practice-only mocked object storage; signed proxy, cross-world denial and target-only cleanup');

  // Inject intentionally invalid fixture settings *after* the startup tests
  // to exercise defense in depth. No external provider can be contacted:
  // every relevant sink is intercepted. Record attempted calls as blockers.
  process.env.RESEND_API_KEY = 're_fixture_invalid';
  delete require.cache[require.resolve('../utils/email')]; const injectedEmail = require('../utils/email');
  await probe('batch email with injected credential must refuse before transport', () => injectedEmail.sendEmailBatch([{ to: userA.email, subject: 'fixture', text: 'fixture' }], { idempotencyKey: 'fixture-batch' }));
  await probe('delivery-status reconciliation with injected credential must refuse before transport', () => injectedEmail.getEmailDeliveryStatus('01234567-89ab-4cde-8f01-23456789abcd'));
  delete process.env.RESEND_API_KEY;
  process.env.AWS_SMS_ADMIN_VERIFICATION_ENABLED = 'true'; process.env.AWS_SMS_ORIGINATION_IDENTITY = 'fixture-only';
  const awsSms = require('../services/awsSmsProviderService');
  await probe('AWS SMS verification with injected enable must refuse before transport', () => awsSms.sendVerificationCode({ phoneNumber: '+15550100000', code: '000000' }));
  delete process.env.AWS_SMS_ADMIN_VERIFICATION_ENABLED; delete process.env.AWS_SMS_ORIGINATION_IDENTITY;
  await probe('payout rail must reject an injected non-practice provider client', () => as(userA, () => payouts.executeTransfer({
    purpose: 'credit_withdrawal_payout', stripe: { transfers: { create: denyCall('injected-wallet-provider') } },
    amountMinor: 100, currency: 'USD', destinationAccountId: account.id, idempotencyKey: 'fixture-injected-provider',
  })));
  process.env.AWS_S3_BUCKET = 'fixture-foreign-bucket';
  await probe('already loaded storage must refuse changed practice bucket before adapter call', () => as(userA, () => storage.uploadFile('avatars/fixture.png', Buffer.from('fixture'), 'image/png')));
  delete require.cache[require.resolve('../utils/storage')];
  await probe('storage with injected foreign bucket must refuse before adapter call', () => as(userA, () => {
    const wrongStorage = require('../utils/storage'); return wrongStorage.uploadFile('avatars/fixture.png', Buffer.from('fixture'), 'image/png');
  }));
  process.env.AWS_S3_BUCKET = fixtureEnv.AWS_S3_BUCKET;

  // Ordinary mode still uses its injected *synthetic* provider unchanged.
  // No real provider can be constructed by this child.
  process.env.OXSTEED_APP_MODE = 'standard';
  let standardCalls = 0;
  const standardResult = await payouts.executeTransfer({ purpose: 'credit_withdrawal_payout',
    stripe: { transfers: { create: async () => { standardCalls++; return { id: 'fixture-standard-transfer' }; } } },
    amountMinor: 100, currency: 'USD', destinationAccountId: 'acct_fixture_standard', idempotencyKey: 'fixture-standard-transfer' });
  assert.equal(standardResult.id, 'fixture-standard-transfer'); assert.equal(standardCalls, 1);
  process.env.OXSTEED_APP_MODE = 'practice';
  ok('ordinary payout adapter still invokes its configured synthetic client');
  const blocked = results.filter(r => !r.ready);
  console.log(JSON.stringify({ ready: !blocked.length, results, deniedMockAttempts: attempts, knownLimit: 'mocked sinks only; OS-level deny-egress plus native PG16 and mounted-browser proof remain mandatory' }, null, 2));
  // An observed provider attempt or missing isolation guard is not a pass.
  process.exitCode = blocked.length ? 2 : 0;
}
