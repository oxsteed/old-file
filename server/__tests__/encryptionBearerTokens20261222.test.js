'use strict';
/**
 * Encryption usable-secrets slice gate (D-2640..D-2643): bearer-token
 * hashing home, low-entropy HMAC, pending contact blind indexes,
 * writing style-guide JSONB encryption, sweeper surfaces, registry
 * ratchet, and five-locale admin/learner copy. No database: sweeper
 * conversion is exercised through its guarded-update contract in
 * source assertions, matching the prior checkpoint pattern.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  issueBearerToken, hashBearerToken, bearerTokenCandidates,
  isStoredBearerHash, hashLowEntropyCode, lowEntropyCodeCandidates,
  BEARER_TOKEN_SURFACES,
} = require('../security/bearerTokens');
const { classifyColumn } = require('../security/dataClassification');
const { summarizeRemainder } = require('../security/encryptionRemainder');
const { serializeLink } = require('../services/learnerPortfolio');
const { serializeResultLink } = require('../services/learnerTransition');
const { createStore } = require('../services/writingAssistantStore');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const readRoot = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

describe('bearer token home (D-2640)', () => {
  test('issues 256-bit plaintext once, stores only the v1 hash', () => {
    const { token, stored } = issueBearerToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(stored).toMatch(/^v1\.[a-f0-9]{64}$/);
    expect(stored).not.toContain(token);
    expect(hashBearerToken(token)).toBe(stored);
    expect(isStoredBearerHash(stored)).toBe(true);
    expect(isStoredBearerHash(token)).toBe(false);
    expect(issueBearerToken().token).not.toBe(token);
  });

  test('candidates dual-read v1, legacy bare SHA-256, and legacy plaintext', () => {
    const { token, stored } = issueBearerToken();
    const bare = crypto.createHash('sha256').update(token).digest('hex');
    expect(bearerTokenCandidates(token)).toEqual([stored, bare, token]);
    // A leaked stored hash can never be replayed as the token.
    expect(bearerTokenCandidates(stored)).toEqual([]);
    expect(bearerTokenCandidates(token, { legacyPlaintext: false })).toEqual([stored, bare]);
    expect(bearerTokenCandidates('')).toEqual([]);
    expect(bearerTokenCandidates(null)).toEqual([]);
    expect(() => hashBearerToken('')).toThrow(/fail closed/);
  });

  test('every swept surface writer stores the hash, never plaintext', () => {
    const writers = {
      'controllers/authController.js': ['storedToken, normalized.email', 'email_blind_index = $19'],
      'controllers/helperRegistrationController.js': ['storedToken,', "blindIndex('contact-email'"],
      'models/userModel.js': ['storedVerifyToken,', 'bearerTokenCandidates(token)'],
      'controllers/vortexController.js': ['storedToken, role, expiresAt', 'NULL AS token'],
      'controllers/emailPreferencesController.js': ['[userId, storedToken, category]'],
      'controllers/newsletterController.js': ['issueBearerToken().stored'],
      'controllers/learnerPortfolioController.js': ['storedToken, JSON.stringify(selection)'],
      'services/learnerTransition.js': ['learnerId, storedToken,'],
    };
    for (const [file, needles] of Object.entries(writers)) {
      const src = read(file);
      for (const needle of needles) expect(src).toContain(needle);
    }
    // Resume cannot hand back a hash: it rotates under OTP proof.
    expect(read('controllers/authController.js')).toContain('token: rotated.token');
    expect(read('controllers/authController.js')).not.toContain('token: pending.token');
  });

  test('learner serializers show the token once, then tokenOnFile only', () => {
    const row = {
      id: 1, portfolio_id: 2, application_id: 3, token: hashBearerToken('a'.repeat(64)),
      items: {}, expires_at: null, revoked_at: null, created_at: null,
    };
    expect(serializeLink(row).token).toBeNull();
    expect(serializeLink(row).tokenOnFile).toBe(true);
    expect(serializeLink(row, 'plain').token).toBe('plain');
    expect(serializeResultLink(row).token).toBeNull();
    expect(serializeResultLink(row, 'plain').token).toBe('plain');
    expect(JSON.stringify(serializeLink(row))).not.toContain(row.token);
  });
});

describe('low-entropy codes (D-2641)', () => {
  test('HMAC under a server secret, fail closed without one', () => {
    const env = { OTP_HMAC_SECRET: 'test-secret' };
    const stored = hashLowEntropyCode('123456', env);
    expect(stored).toMatch(/^v1\.[a-f0-9]{64}$/);
    expect(stored).not.toContain(crypto.createHash('sha256').update('123456').digest('hex'));
    expect(lowEntropyCodeCandidates('123456', env)).toContain(stored);
    expect(() => hashLowEntropyCode('123456', {})).toThrow(/fail closed/);
    const sms = read('services/smsNotificationService.js');
    expect(sms).toContain('hashLowEntropyCode(otp)');
    expect(sms).toContain('lowEntropyCodeCandidates(otp)');
    expect(sms).not.toContain("createHash('sha256').update(otp)");
  });
});

describe('contact blind indexes + JSONB terms (D-2642, D-2643)', () => {
  test('pending blind-index columns classify hashed, email stays debt', () => {
    expect(classifyColumn('public.pending_registrations', 'email_blind_index', 'text').protection).toBe('hashed');
    expect(classifyColumn('public.pending_registrations', 'phone_blind_index', 'text').protection).toBe('hashed');
    expect(classifyColumn('public.users', 'email', 'varchar (255)').protection).toBe('plaintext-debt');
    const auth = read('controllers/authController.js');
    expect(auth).toContain('email_blind_index = $2 OR email = $1');
  });

  test('style-guide terms encrypt at rest and decrypt for the owner', async () => {
    const rows = new Map();
    const db = {
      query: async (sql, params) => {
        if (sql.includes('INSERT INTO writing_style_guides')) {
          const [userId, termsJson, tone] = params;
          rows.set(userId, {
            id: 1, user_id: userId, business_id: null,
            terms: JSON.parse(termsJson), tone, updated_at: null,
          });
          return { rows: [rows.get(userId)] };
        }
        if (sql.includes('FROM writing_style_guides')) {
          const row = rows.get(params[0]);
          return { rows: row ? [row] : [] };
        }
        throw new Error(`unexpected query: ${sql}`);
      },
    };
    const store = createStore(db);
    const saved = await store.saveStyleGuide('user-1', {
      terms: [{ avoid: 'cheap', use: 'affordable' }], tone: null,
    });
    expect(saved.terms).toEqual([{ avoid: 'cheap', use: 'affordable' }]);
    expect(JSON.stringify(rows.get('user-1').terms)).not.toContain('cheap');
    expect(JSON.stringify(rows.get('user-1').terms)).toContain('$encJson');
    const loaded = await store.getStyleGuide('user-1');
    expect(loaded.terms).toEqual([{ avoid: 'cheap', use: 'affordable' }]);
    // Legacy plaintext arrays dual-read.
    rows.set('user-2', {
      id: 2, user_id: 'user-2', business_id: null,
      terms: [{ avoid: 'old', use: 'new' }], tone: null, updated_at: null,
    });
    expect((await store.getStyleGuide('user-2')).terms).toEqual([{ avoid: 'old', use: 'new' }]);
  });
});

describe('sweeper, migration, registry ratchet', () => {
  test('sweeper converts bearer plaintext and backfills blind indexes guarded', () => {
    const src = read('services/encryptionRotationSweeper.js');
    for (const needle of [
      'BEARER_TOKEN_SURFACES', 'hashBearerToken(String(row.value))',
      'bearerTokens', 'contactBlindIndexes',
      "blindIndex('contact-email', 'email', row.email)",
      'remainingPlaintext = counts.rows[0].bearer_tokens',
    ]) expect(src).toContain(needle);
    expect(BEARER_TOKEN_SURFACES).toHaveLength(16); // +4 read-back (D-2820), +5 booking/chat (D-2860/D-2861)
  });

  test('migration widens token columns and adds blind indexes', () => {
    const sql = read('migrations/20261222220000_encryption_bearer_token_hashing.sql');
    for (const needle of [
      'pending_registrations\n  ALTER COLUMN token TYPE VARCHAR(80)',
      'business_invite_tokens\n  ALTER COLUMN token TYPE VARCHAR(80)',
      'sms_opt_in_tokens\n  ALTER COLUMN token TYPE VARCHAR(80)',
      'email_blind_index TEXT', 'phone_blind_index TEXT',
      "conrelid = 'public.pending_registrations'::regclass",
    ]) expect(sql).toContain(needle);
  });

  test('registry debt fell and usable-secret debt shrank honestly', () => {
    const summary = summarizeRemainder();
    expect(summary.totals.plaintextDebtColumns).toBeLessThan(5630);
    expect(summary.totals.byProtection.hashed).toBeGreaterThanOrEqual(243);
    expect(summary.totals.untaggedDebtColumns).toBe(0);
    const usable = summary.phases.find((p) => p.id === 'phase2-usable-secrets');
    expect(usable.debtColumns).toBeLessThan(53);
    for (const [table, column] of [
      ['public.pending_registrations', 'token'],
      ['public.users', 'reset_token'],
      ['public.users', 'otp_code'],
      ['public.sessions', 'refresh_token'],
      ['public.learner_portfolio_links', 'token'],
    ]) {
      expect(classifyColumn(table, column, 'text').protection).toBe('hashed');
    }
  });

  test('admin and learner copy exists in all five locales', () => {
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(readRoot(`client/src/locales/${locale}.json`));
      expect(catalog['wsReliability.encryption.bearerTokensRemaining']).toBeTruthy();
      expect(catalog['wsReliability.encryption.contactBlindIndexesRemaining']).toBeTruthy();
      expect(catalog.learn.recordExperience.linkShownOnce).toBeTruthy();
      expect(catalog.learn.transitionToWork.resultLinkShownOnce).toBeTruthy();
    }
    const reliability = readRoot('client/src/admin/pages/super/workspaces/ReliabilityPage.jsx');
    expect(reliability).toContain('bearerTokensRemaining');
    expect(reliability).toContain('contactBlindIndexesRemaining');
  });
});
