'use strict';

const jwt = require('jsonwebtoken');
const { appMode, isPracticeMode, normalizePracticeUrl } = require('../practice/runtime');
const {
  createHandoffSignature,
  verifyHandoffSignature,
  practiceEntryUrl,
  HANDOFF_TTL_MS,
} = require('../services/practiceHandoffService');
const {
  withPracticeWorld,
  currentPracticeContext,
  createPracticeRequestContext,
} = require('../practice/worldContext');
const { wrapPracticePool } = require('../practice/dbContext');
const { deletePracticeWorldRows } = require('../practice/cleanup');
const { ensurePracticeWorldIsolation } = require('../practice/worldIsolation');
const { getPracticeConfigurationErrors } = require('../utils/validateEnv');
const { prepareRuntimeSchema } = require('../scripts/prepare-runtime-schema.cjs');

const WORLD_A = '89abcdef-0123-4567-89ab-cdef01234567';
const WORLD_B = 'fedcba98-7654-4321-89ab-cdef01234567';
const HANDOFF_SECRET = 'practice-handoff-secret-value-with-32-bytes-minimum';

function createPracticeEnv(overrides = {}) {
  return {
    NODE_ENV: 'production',
    OXSTEED_APP_MODE: 'practice',
    PRACTICE_DEPLOYMENT: 'true',
    PRACTICE_MIGRATIONS_MANAGED: 'true',
    PRACTICE_DATABASE_NAME: 'practice_app',
    PRACTICE_APP_DB_ROLE: 'practice_app',
    DATABASE_URL: 'postgres://practice_app:synthetic@practice-db:5432/practice_app',
    REDIS_URL: 'redis://practice-redis:6379',
    JWT_SECRET: 'practice-jwt-secret-value-with-at-least-32-characters',
    ENCRYPTION_KEY: 'a'.repeat(64),
    SIGNED_URL_SECRET: 'practice-signed-url-secret',
    CAREERS_IP_PEPPER: 'practice-careers-pepper-value-with-32-bytes',
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'practice-credit-ledger-secret-value',
    PRACTICE_HANDOFF_SECRET: HANDOFF_SECRET,
    PRACTICE_APP_URL: 'https://practice.oxsteed.test',
    PRACTICE_PRODUCTION_API_URL: 'https://oxsteed.test',
    AWS_S3_BUCKET: 'oxsteed-practice-uploads',
    AWS_ACCESS_KEY_ID: 'practice-storage-access-key',
    AWS_SECRET_ACCESS_KEY: 'practice-storage-secret-key',
    CLAMAV_HOST: 'practice-clamav',
    FILE_SCAN_REQUIRE_MALWARE: 'true',
    FILE_SCAN_ALLOW_SKIP: 'false',
    MEDIA_CSAM_MODE: 'vendor',
    MEDIA_CSAM_CERTIFIED: 'true',
    MEDIA_CLOUDFLARE_HOST: 'media.practice.oxsteed.test',
    MEDIA_CLOUDFLARE_PUBLIC_BASE_URL: 'https://media.practice.oxsteed.test',
    CSAM_VENDOR: 'thorn',
    CSAM_THORN_API_KEY: 'practice-only-hash-screening-key',
    GROWTH_TRACKING_HARD_OFF: 'true',
    ...overrides,
  };
}

describe('practice runtime and handoff security', () => {
  test('practice-linked display names are encrypted and bound to the world UUID', () => {
    const { encrypt, decrypt } = require('../utils/encryption');
    const context = { purpose: 'identity', table: 'practice_worlds', column: 'display_name', rowId: WORLD_A };
    const ciphertext = encrypt('Practice account owner', context);
    expect(ciphertext).not.toContain('Practice account owner');
    expect(decrypt(ciphertext, context)).toBe('Practice account owner');
    expect(() => decrypt(ciphertext, { ...context, rowId: WORLD_B })).toThrow();
  });

  test('practice URLs require a clean HTTPS origin', () => {
    expect(appMode({ OXSTEED_APP_MODE: 'practice' })).toBe('practice');
    expect(isPracticeMode({ OXSTEED_APP_MODE: 'practice' })).toBe(true);
    expect(normalizePracticeUrl('https://practice.oxsteed.test', 'practice').host)
      .toBe('practice.oxsteed.test');
    expect(() => normalizePracticeUrl('http://practice.oxsteed.test', 'practice')).toThrow(/HTTPS/);
    expect(() => normalizePracticeUrl('https://user:pass@practice.oxsteed.test', 'practice')).toThrow(/credentials/);
  });

  test('handoff signatures are short-lived and bound to the configured practice host', () => {
    const code = 'A'.repeat(43);
    const timestamp = Date.now();
    const signature = createHandoffSignature({
      secret: HANDOFF_SECRET,
      code,
      host: 'practice.oxsteed.test',
      timestamp,
    });
    expect(HANDOFF_TTL_MS).toBe(60_000);
    expect(verifyHandoffSignature({
      secret: HANDOFF_SECRET, code, host: 'PRACTICE.OXSTEED.TEST',
      expectedHost: 'practice.oxsteed.test', timestamp, signature, now: timestamp,
    })).toBe(true);
    expect(verifyHandoffSignature({
      secret: HANDOFF_SECRET, code, host: 'evil.oxsteed.test',
      expectedHost: 'practice.oxsteed.test', timestamp, signature, now: timestamp,
    })).toBe(false);
    expect(verifyHandoffSignature({
      secret: HANDOFF_SECRET, code, host: 'practice.oxsteed.test',
      expectedHost: 'practice.oxsteed.test', timestamp: timestamp - 31_000,
      signature, now: timestamp,
    })).toBe(false);
    expect(verifyHandoffSignature({
      secret: HANDOFF_SECRET, code: `${code}x`, host: 'practice.oxsteed.test',
      expectedHost: 'practice.oxsteed.test', timestamp, signature, now: timestamp,
    })).toBe(false);
  });

  test('puts the single-use code in a fragment that never reaches the document request URL', () => {
    const code = 'A'.repeat(43);
    const target = new URL(practiceEntryUrl('https://practice.oxsteed.test', code));
    expect(target.pathname).toBe('/practice/enter');
    expect(target.search).toBe('');
    expect(new URLSearchParams(target.hash.slice(1)).get('code')).toBe(code);
  });
});

describe('practice world request context', () => {
  test('captures only encrypted email and SMS content in the matching world inbox', async () => {
    const pool = require('../db');
    const { decrypt } = require('../utils/encryption');
    const { captureOutboundMessage } = require('../services/practiceInboxService');
    const previousMode = process.env.OXSTEED_APP_MODE;
    process.env.OXSTEED_APP_MODE = 'practice';
    pool.query.mockReset();
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 'practice-user-a' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'message-a', created_at: new Date('2026-12-22T12:00:00Z') }] });
    try {
      await expect(withPracticeWorld(WORLD_A, () => captureOutboundMessage({
        channel: 'email', to: 'practice@example.invalid', subject: 'Hello',
        body: '<p>Practice message</p>', userId: 'practice-user-a', context: { source: 'test' },
      }))).resolves.toMatchObject({ captured: true, id: 'message-a' });
      const [, params] = pool.query.mock.calls[1];
      expect(params[4]).not.toContain('practice@example.invalid');
      expect(params[5]).not.toContain('Hello');
      expect(params[6]).not.toContain('Practice message');
      expect(params[7]).not.toContain('source');
      const id = params[0];
      expect(decrypt(params[4], { purpose: 'contact', table: 'practice_inbox_messages', column: 'to_address', rowId: id }))
        .toBe('practice@example.invalid');
      expect(decrypt(params[6], { purpose: 'messaging', table: 'practice_inbox_messages', column: 'body', rowId: id }))
        .toBe('Practice message');
    } finally {
      pool.query.mockReset();
      if (previousMode == null) delete process.env.OXSTEED_APP_MODE;
      else process.env.OXSTEED_APP_MODE = previousMode;
    }
  });

  test('requires a world claim and rejects admin or impersonation tokens', () => {
    const env = { OXSTEED_APP_MODE: 'practice', JWT_SECRET: 'test-secret' };
    const middleware = createPracticeRequestContext({ env });
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const noWorld = jwt.sign({ id: 'user-a', typ: 'access', sid: 'session-a' }, env.JWT_SECRET);
    const noWorldNext = jest.fn();
    middleware({ path: '/api/users/me', originalUrl: '/api/users/me', headers: { authorization: `Bearer ${noWorld}` } }, response, noWorldNext);
    expect(response.status).toHaveBeenCalledWith(401);
    expect(noWorldNext).not.toHaveBeenCalled();

    const admin = jwt.sign({
      id: 'admin', typ: 'access', sid: 'session-admin', practice_world_id: WORLD_A, practice_persona: 'admin',
    }, env.JWT_SECRET);
    middleware({ path: '/api/users/me', originalUrl: '/api/users/me', headers: { authorization: `Bearer ${admin}` } }, response, jest.fn());
    expect(response.status).toHaveBeenLastCalledWith(401);

    const valid = jwt.sign({
      id: 'customer-a', typ: 'access', sid: 'session-customer', practice_world_id: WORLD_A,
      practice_persona: 'customer',
    }, env.JWT_SECRET);
    const next = jest.fn(() => expect(currentPracticeContext()).toMatchObject({ worldId: WORLD_A, persona: 'customer' }));
    middleware({ path: '/api/users/me', originalUrl: '/api/users/me', headers: { authorization: `Bearer ${valid}` } }, response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(currentPracticeContext()).toBeNull();
  });

  test('wraps pool queries in transaction-local context and rejects caller-managed context changes', async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        calls.push({ sql: String(sql), params });
        if (String(sql).includes('FROM practice_worlds')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      }),
      release: jest.fn(),
    };
    const pool = { query: jest.fn(), connect: jest.fn(async () => client) };
    wrapPracticePool(pool, { currentContext: currentPracticeContext });

    await withPracticeWorld(WORLD_A, () => pool.query('SELECT id FROM jobs WHERE id = $1', ['job-a']));
    const contextBinding = calls.find((call) => call.sql.includes('set_config($1, $2, true)'));
    expect(contextBinding.params).toEqual(['app.practice_world_id', WORLD_A]);
    expect(calls.some((call) => call.sql.includes('pg_advisory_xact_lock_shared'))).toBe(true);
    expect(calls.some((call) => call.sql.includes('status = \'active\''))).toBe(true);
    expect(calls.at(-1).sql).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);

    await expect(withPracticeWorld(WORLD_B, () => pool.query(
      "SELECT set_config('app.practice_world_id', '', true)",
    ))).rejects.toMatchObject({ code: 'PRACTICE_CONTEXT_MANAGED' });
    expect(currentPracticeContext()).toBeNull();
  });

  test('practice storage refuses foreign and encrypted shadow downloads in the actual signing helper', async () => {
    const storage = require('../utils/storage');
    const previousMode = process.env.OXSTEED_APP_MODE;
    process.env.OXSTEED_APP_MODE = 'practice';
    try {
      const encrypted = `practice-worlds/${WORLD_A}/private/encrypted-career-resumes/sample.enc`;
      await expect(withPracticeWorld(WORLD_A, () => storage.getSignedDownloadUrl(encrypted))).rejects.toThrow(/authenticated download/);
      await expect(withPracticeWorld(WORLD_B, () => storage.getSignedDownloadUrl(encrypted))).rejects.toThrow(/another world/);
      expect(withPracticeWorld(WORLD_A, () => storage.isPublicKeyAllowed(`practice-worlds/${WORLD_A}/avatars/sample.png`))).toBe(true);
      expect(withPracticeWorld(WORLD_B, () => storage.isPublicKeyAllowed(`practice-worlds/${WORLD_A}/avatars/sample.png`))).toBe(false);
      expect(storage.isPublicKeyAllowed(`practice-worlds/${WORLD_A}/avatars/sample.png`)).toBe(false);
    } finally {
      if (previousMode == null) delete process.env.OXSTEED_APP_MODE;
      else process.env.OXSTEED_APP_MODE = previousMode;
    }
  });

  test('practice upload keys are scoped to the selected world', () => {
    const { scopePracticeObjectKey } = require('../utils/storage');
    const previousMode = process.env.OXSTEED_APP_MODE;
    process.env.OXSTEED_APP_MODE = 'practice';
    try {
      expect(() => scopePracticeObjectKey('avatar.png')).toThrow(/world-scoped key/);
      expect(withPracticeWorld(WORLD_A, () => scopePracticeObjectKey('avatar.png')))
        .toBe(`practice-worlds/${WORLD_A}/avatar.png`);
      expect(() => withPracticeWorld(WORLD_A, () => scopePracticeObjectKey(`practice-worlds/${WORLD_B}/avatar.png`)))
        .toThrow(/belongs to another world/);
    } finally {
      if (previousMode == null) delete process.env.OXSTEED_APP_MODE;
      else process.env.OXSTEED_APP_MODE = previousMode;
    }
  });
});

describe('practice startup and migration boundaries', () => {
  test('accepts isolated practice resources and rejects provider or collection leakage', () => {
    expect(getPracticeConfigurationErrors(createPracticeEnv())).toEqual([]);
    expect(getPracticeConfigurationErrors(createPracticeEnv({ STRIPE_SECRET_KEY: 'sk_live_secret' })))
      .toContain('STRIPE_SECRET_KEY must be unset in practice mode; use internal payment simulation');
    expect(getPracticeConfigurationErrors(createPracticeEnv({ STRIPE_SECRET_KEY: 'sk_test_synthetic' })))
      .toContain('STRIPE_SECRET_KEY must be unset in practice mode; use internal payment simulation');
    expect(getPracticeConfigurationErrors(createPracticeEnv({ STRIPE_WEBHOOK_SECRET: 'whsec_live_secret' })))
      .toContain('STRIPE_WEBHOOK_SECRET is not allowed in practice mode; use simulated payment completion');
    expect(getPracticeConfigurationErrors(createPracticeEnv({
      REDIS_URL: 'redis://production-redis:6379', GROWTH_TRACKING_HARD_OFF: 'false',
    }))).toEqual(expect.arrayContaining([
      'Practice REDIS_URL must use a dedicated practice Redis host',
      'GROWTH_TRACKING_HARD_OFF=true is required in practice mode',
    ]));
  });

  test('practice app verifies schema while the dedicated migration service applies it', async () => {
    const verify = jest.fn(async () => ({ verified: true }));
    const migrate = jest.fn(async () => ({ migrated: true }));
    const env = createPracticeEnv({ OXSTEED_RUNTIME_ROLE: 'combined', OXSTEED_MANAGED_WORKER: 'false' });
    await expect(prepareRuntimeSchema({ env, verify, migrate })).resolves.toEqual({ verified: true });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(migrate).not.toHaveBeenCalled();

    await expect(prepareRuntimeSchema({ env: { ...env, PRACTICE_MIGRATIONS_MANAGED: 'false' }, verify, migrate }))
      .resolves.toEqual({ migrated: true });
    expect(migrate).toHaveBeenCalledTimes(1);
  });

  test('isolation setup refuses an application role that bypasses RLS and emits restrictive policies', async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        const text = String(sql);
        calls.push(text);
        if (text.includes('FROM pg_roles') && params?.[0] === 'practice_app') {
          return { rows: [{ rolname: 'practice_app', rolsuper: false, rolbypassrls: false }] };
        }
        if (text.includes('AS role_name')) {
          return { rows: [{ role_name: 'practice_migrator', rolsuper: true, rolbypassrls: true }] };
        }
        if (text.includes('current_database()')) return { rows: [{ database_name: 'practice_app' }] };
        if (text.includes('can_assume_migration_role')) return { rows: [{ can_assume_migration_role: false }] };
        if (text.includes('AS owns_relations')) return { rows: [{ owns_relations: false }] };
        if (text === 'SHOW server_version_num') return { rows: [{ server_version_num: '160000' }] };
        if (text.includes('FILTER (WHERE c.relkind')) return { rows: [{ table_count: 1, view_count: 0 }] };
        return { rows: [], rowCount: 1 };
      }),
      release: jest.fn(),
    };
    const pool = { connect: jest.fn(async () => client) };
    const env = { OXSTEED_APP_MODE: 'practice', PRACTICE_DATABASE_NAME: 'practice_app', PRACTICE_APP_DB_ROLE: 'practice_app' };
    await ensurePracticeWorldIsolation(pool, { env });
    const policySql = calls.find((sql) => sql.includes('CREATE POLICY') && sql.includes('AS RESTRICTIVE'));
    expect(policySql).toContain('AS RESTRICTIVE FOR SELECT');
    expect(calls.some((sql) => sql.includes('SECURITY DEFINER'))).toBe(true);
    expect(calls.some((sql) => sql.includes('ALTER FUNCTION public.oxsteed_practice_guard_foreign_keys() OWNER TO CURRENT_USER'))).toBe(true);

    const bypassClient = {
      ...client,
      query: jest.fn(async (sql, params) => {
        if (String(sql).includes('FROM pg_roles') && params?.[0] === 'practice_app') {
          return { rows: [{ rolname: 'practice_app', rolsuper: false, rolbypassrls: true }] };
        }
        return client.query(sql, params);
      }),
    };
    await expect(ensurePracticeWorldIsolation({ connect: async () => bypassClient }, { env }))
      .rejects.toThrow(/must exist and must not bypass row security/);
  });
});

describe('practice world purge trigger handling', () => {
  const cleanupEnv = createPracticeEnv({ MIGRATION_DATABASE_URL: 'postgres://practice_migrator:synthetic@practice-db:5432/practice_app' });
  test('temporarily disables triggers and restores always and replica modes after deletion', async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        const text = String(sql);
        calls.push(text);
        if (text.includes('FROM pg_roles r WHERE rolname = current_user') || text.includes('FROM pg_roles r WHERE r.rolname = current_user')) return { rows: [{ database_name: 'practice_app', role_name: 'practice_migrator', rolsuper: true }] };
        if (text.includes("status = 'deleted'")) return { rows: [{ practice_world_id: WORLD_A }] };
        if (text.includes("t.tgenabled = 'D'")) return { rows: [] };
        if (text.includes('t.tgenabled IN')) {
          return { rows: [
            { tgname: 'always_trigger', tgenabled: 'A', schema_name: 'public', relation_name: 'sample_rows' },
            { tgname: 'replica_trigger', tgenabled: 'R', schema_name: 'public', relation_name: 'sample_rows' },
          ] };
        }
        if (text.includes('c.oid::text AS relation_oid')) {
          return { rows: [{ relation_oid: '42', schema_name: 'public', relation_name: 'sample_rows' }] };
        }
        if (text.startsWith('DELETE FROM')) return { rows: [], rowCount: 3 };
        return { rows: [], rowCount: 1 };
      }),
    };
    const result = await deletePracticeWorldRows(client, WORLD_A, { env: cleanupEnv });
    expect(result).toEqual({ rowCount: 3 });
    const disableIndex = calls.findIndex((sql) => sql.includes('DISABLE TRIGGER ALL'));
    const deleteIndex = calls.findIndex((sql) => sql.startsWith('DELETE FROM'));
    const enableAllIndex = calls.findIndex((sql) => sql.includes('ENABLE TRIGGER ALL'));
    expect(disableIndex).toBeLessThan(deleteIndex);
    expect(deleteIndex).toBeLessThan(enableAllIndex);
    expect(calls).toContain('ALTER TABLE "public"."sample_rows" ENABLE ALWAYS TRIGGER "always_trigger"');
    expect(calls).toContain('ALTER TABLE "public"."sample_rows" ENABLE REPLICA TRIGGER "replica_trigger"');
  });

  test('refuses a purge when any world table already has a disabled trigger', async () => {
    const client = {
      query: jest.fn(async (sql) => {
        const text = String(sql);
        if (text.includes('FROM pg_roles r WHERE r.rolname = current_user')) return { rows: [{ database_name: 'practice_app', role_name: 'practice_migrator', rolsuper: true }] };
        if (text.includes("status = 'deleted'")) return { rows: [{ practice_world_id: WORLD_A }] };
        if (text.includes('c.oid::text AS relation_oid')) {
          return { rows: [{ relation_oid: '42', schema_name: 'public', relation_name: 'sample_rows' }] };
        }
        if (text.includes("t.tgenabled = 'D'")) return { rows: [{ tgname: 'disabled_trigger' }] };
        return { rows: [] };
      }),
    };
    await expect(deletePracticeWorldRows(client, WORLD_A, { env: cleanupEnv })).rejects.toMatchObject({ code: 'PRACTICE_PURGE_TRIGGER_STATE' });
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes('DISABLE TRIGGER ALL'))).toBe(false);
  });
});
