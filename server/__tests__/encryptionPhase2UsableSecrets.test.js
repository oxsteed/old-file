'use strict';
/**
 * Encryption Phase 2 checkpoint 2A (spec 6.5): usable secrets.
 * Proves AAD-bound encryption for CCPA content and push tokens,
 * dual-read of legacy plaintext, the plaintext sweeper converting
 * every legacy surface with a zero-plaintext proof, and the
 * never-stored gate for Stripe client secrets.
 */
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'a'.repeat(64);

const fs = require('fs');
const path = require('path');
const {
  encryptCcpaContent, decryptCcpaContent,
  hashPushToken, encryptPushToken, resolvePushToken,
} = require('../security/usableSecrets');
const sweeper = require('../services/encryptionRotationSweeper');

describe('usable secret field encryption', () => {
  test('CCPA content encrypts under exports purpose and round-trips', () => {
    const content = JSON.stringify({ profile: { email: 'user@example.com' } });
    const stored = encryptCcpaContent(content, 'user-1');
    expect(stored).toMatch(/^v2\.exports-/);
    expect(stored).not.toContain('user@example.com');
    expect(decryptCcpaContent(stored, 'user-1')).toBe(content);
  });

  test('CCPA ciphertext transplanted to another user fails closed', () => {
    const stored = encryptCcpaContent('{"a":1}', 'user-1');
    expect(() => decryptCcpaContent(stored, 'user-2')).toThrow();
  });

  test('malformed encrypted CCPA content must never fall through to legacy plaintext', () => {
    const content = '{"syntheticFixture":true}';
    const parts = encryptCcpaContent(content, 'user-1').split('.');
    parts[4] = Buffer.from(parts[4], 'base64url').subarray(0, 12).toString('base64url');
    expect(() => decryptCcpaContent(parts.join('.'), 'user-1')).toThrow(/Invalid v2 ciphertext format/);
    expect(() => decryptCcpaContent('v2.invalid', 'user-1')).toThrow(/Invalid v2 ciphertext format/);
    expect(decryptCcpaContent(content, 'user-1')).toBe(content);
  });

  test('legacy plaintext CCPA content dual-reads until swept', () => {
    expect(decryptCcpaContent('{"a":1}', 'user-1')).toBe('{"a":1}');
  });

  test('push token encrypts bound to owner; hash is stable for dedupe', () => {
    const stored = encryptPushToken('device-token-123', 'user-1');
    expect(stored).toMatch(/^v2\.tokens-/);
    expect(stored).not.toContain('device-token-123');
    expect(resolvePushToken({ token_encrypted: stored, user_id: 'user-1' })).toBe('device-token-123');
    expect(() => resolvePushToken({ token_encrypted: stored, user_id: 'user-2' })).toThrow();
    expect(hashPushToken('device-token-123')).toMatch(/^[a-f0-9]{64}$/);
    expect(hashPushToken('device-token-123')).toBe(hashPushToken('device-token-123'));
  });

  test('legacy plaintext push token dual-reads; empty row resolves null', () => {
    expect(resolvePushToken({ token: 'legacy', user_id: 'user-1' })).toBe('legacy');
    expect(resolvePushToken({ user_id: 'user-1' })).toBeNull();
  });
});

describe('plaintext sweeper (zero-plaintext proof)', () => {
  function fakeDb() {
    const state = {
      ccpa: [
        { id: 'e1', user_id: 'user-1', content: '{"profile":{}}', old: false },
        { id: 'e2', user_id: 'user-1', content: '{"old":true}', old: true },
      ],
      push: [{ id: 'p1', user_id: 'user-1', token: 'push-plain', token_encrypted: null, token_hash: null }],
      integrations: [{ id: 'i1', business_id: 9, auth_token: 'oauth-plain', auth_refresh_token: null }],
      businesses: [{ id: 42, ein: '12-3456789', ein_encrypted: null, ein_blind_index: null, ein_last4: null }],
      webhooks: [
        { id: 'w1', webhook_secret: 'whsec_legacy', webhook_secret_encrypted: null },
        { id: 'w2', webhook_secret: 'whsec_redundant', webhook_secret_encrypted: 'v2.existing' },
      ],
      // D-2640 bearer surfaces + D-2642 contact blind indexes.
      pending: [{ id: 'pr1', token: 'a'.repeat(64), email: 'a@example.com', phone: '+15551234567', email_blind_index: null, phone_blind_index: null }],
      learnerLinks: [{ id: 'll1', token: 'b'.repeat(64) }],
    };
    const query = jest.fn(async (sql, params = []) => {
      const text = String(sql);
      if (text.startsWith('DELETE FROM ccpa_data_exports')) {
        const before = state.ccpa.length;
        state.ccpa = state.ccpa.filter((r) => !r.old);
        return { rows: [], rowCount: before - state.ccpa.length };
      }
      if (text.includes('FROM ccpa_data_exports') && text.includes('content NOT LIKE')) {
        if (text.includes('COUNT')) return { rows: [{
          ccpa: 0, push: 0, integrations: 0, webhooks: 0, business_ein: 0,
          vehicle_plate: 0, signatures: 0, birth_year: 0,
          bearer_tokens: [...state.pending, ...state.learnerLinks]
            .filter((r) => r.token && !r.token.startsWith('v1.')).length,
          contact_blind_indexes: state.pending
            .filter((r) => !r.email_blind_index || !r.phone_blind_index).length,
          contact_encryption: 0, user_contact_blind_indexes: 0,
        }] };
        return { rows: state.ccpa.filter((r) => !r.content.startsWith('v2.')) };
      }
      if (text.startsWith('UPDATE ccpa_data_exports')) {
        const row = state.ccpa.find((r) => r.id === params[1] && r.content === params[2]);
        if (!row) return { rows: [], rowCount: 0 };
        row.content = params[0];
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM mobile_push_tokens')) {
        return { rows: state.push.filter((r) => r.token !== null) };
      }
      if (text.startsWith('UPDATE mobile_push_tokens')) {
        const row = state.push.find((r) => r.id === params[2] && r.token === params[3]);
        if (!row) return { rows: [], rowCount: 0 };
        [row.token_encrypted, row.token_hash] = [params[0], params[1]];
        row.token = null;
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM business_integrations')) {
        const column = text.includes('auth_refresh_token" AS value') ? 'auth_refresh_token' : 'auth_token';
        return {
          rows: state.integrations
            .filter((r) => r[column] && !r[column].startsWith('v2.'))
            .map((r) => ({ id: r.id, business_id: r.business_id, value: r[column] })),
        };
      }
      if (text.startsWith('UPDATE business_integrations')) {
        const column = text.includes('auth_refresh_token') ? 'auth_refresh_token' : 'auth_token';
        const row = state.integrations.find((r) => r.id === params[1] && r[column] === params[2]);
        if (!row) return { rows: [], rowCount: 0 };
        row[column] = params[0];
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM business_webhooks')) {
        return { rows: state.webhooks.filter((r) => r.webhook_secret) };
      }
      if (text.startsWith('UPDATE business_webhooks')) {
        const row = state.webhooks.find((r) => r.id === params[3] && r.webhook_secret === params[4]);
        if (!row) return { rows: [], rowCount: 0 };
        row.webhook_secret_encrypted = params[0];
        row.webhook_secret = null;
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM businesses')) {
        return { rows: state.businesses.filter((r) => r.ein) };
      }
      if (text.startsWith('UPDATE businesses')) {
        const row = state.businesses.find((r) => r.id === params[3] && r.ein === params[4]);
        if (!row) return { rows: [], rowCount: 0 };
        [row.ein_encrypted, row.ein_blind_index, row.ein_last4] = [params[0], params[1], params[2]];
        row.ein = null;
        return { rows: [], rowCount: 1 };
      }
      // D-2640 bearer-token surfaces (quoted identifiers).
      if (text.includes('AS pk') && text.includes('"pending_registrations"')) {
        return { rows: state.pending.filter((r) => !r.token.startsWith('v1.')).map((r) => ({ pk: r.id, value: r.token })) };
      }
      if (text.includes('AS pk') && text.includes('"learner_portfolio_links"')) {
        return { rows: state.learnerLinks.filter((r) => !r.token.startsWith('v1.')).map((r) => ({ pk: r.id, value: r.token })) };
      }
      if (text.includes('AS pk')) return { rows: [] };
      if (text.startsWith('UPDATE "pending_registrations"') || text.startsWith('UPDATE "learner_portfolio_links"')) {
        const rows = text.includes('pending_registrations') ? state.pending : state.learnerLinks;
        const row = rows.find((r) => r.id === params[1] && r.token === params[2]);
        if (!row) return { rows: [], rowCount: 0 };
        row.token = params[0];
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM pending_registrations WHERE email_blind_index IS NULL')) {
        return { rows: state.pending.filter((r) => !r.email_blind_index || !r.phone_blind_index) };
      }
      if (text.startsWith('UPDATE pending_registrations')) {
        const row = state.pending.find((r) => r.id === params[2] && r.email === params[3]);
        if (!row) return { rows: [], rowCount: 0 };
        [row.email_blind_index, row.phone_blind_index] = [params[0], params[1]];
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('AS remaining')) return { rows: [{ remaining: 0 }] }; // D-2863 per-surface proof
      // D-2862 contact surfaces: no legacy rows in this fixture.
      if (/FROM (booking_link_update_emails|booking_link_deliveries|users)/.test(text)) {
        return { rows: [] };
      }
      // D-2501 identity surfaces: no legacy rows in this fixture.
      if (/FROM (delivery_vehicles|w9_records|work_agreement_signatures|work_agreement_change_orders|verify_identities)/.test(text)) {
        return { rows: [] };
      }
      throw new Error(`unexpected query: ${text.slice(0, 80)}`);
    });
    return { state, query };
  }

  test('converts every legacy surface, deletes expired exports, proves zero plaintext', async () => {
    const db = fakeDb();
    const report = await sweeper._internals.sweepPlaintextSecrets(db, {
      batchSize: 10, maxBatches: 5, delayMs: 0, dryRun: false,
    });
    expect(report.errors).toBe(0);
    expect(report.zeroPlaintext).toBe(true);
    expect(report.surfaces.ccpaExports).toMatchObject({ converted: 1, deletedExpired: 1 });
    expect(report.surfaces.pushTokens.converted).toBe(1);
    expect(report.surfaces.integrationTokens.converted).toBe(1);
    expect(report.surfaces.webhookSecrets.converted).toBe(2);
    expect(report.surfaces.businessEin.converted).toBe(1);
    expect(report.surfaces.bearerTokens.converted).toBe(2);
    expect(report.surfaces.contactBlindIndexes.converted).toBe(1);
    expect(db.state.pending[0].token).toMatch(/^v1\.[a-f0-9]{64}$/);
    expect(db.state.pending[0].email_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(db.state.learnerLinks[0].token).toMatch(/^v1\.[a-f0-9]{64}$/);
    expect(db.state.businesses[0].ein).toBeNull();
    expect(db.state.businesses[0].ein_encrypted).toMatch(/^v2\.tax-/);
    expect(db.state.businesses[0].ein_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(db.state.businesses[0].ein_last4).toBe('6789');

    expect(db.state.ccpa).toHaveLength(1);
    expect(db.state.ccpa[0].content).toMatch(/^v2\.exports-/);
    expect(decryptCcpaContent(db.state.ccpa[0].content, 'user-1')).toBe('{"profile":{}}');
    expect(db.state.push[0].token).toBeNull();
    expect(resolvePushToken(db.state.push[0])).toBe('push-plain');
    expect(db.state.push[0].token_hash).toBe(hashPushToken('push-plain'));
    expect(db.state.integrations[0].auth_token).toMatch(/^v2\.tokens-/);
    expect(db.state.webhooks.every((w) => w.webhook_secret === null)).toBe(true);
    expect(db.state.webhooks[0].webhook_secret_encrypted).toMatch(/^v2\.tokens-/);
  });

  test('dry run counts without writing', async () => {
    const db = fakeDb();
    db.query.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('COUNT(*) FILTER')) return { rows: [{ expired: 1, plaintext: 1 }] };
      if (text.includes('FROM mobile_push_tokens')) return { rows: db.state.push };
      if (text.includes('FROM business_integrations')) {
        return { rows: text.includes('auth_refresh_token" AS value') ? [] : [{ id: 'i1' }] };
      }
      if (text.includes('FROM business_webhooks')) return { rows: db.state.webhooks };
      if (text.includes('FROM businesses')) return { rows: db.state.businesses };
      if (/FROM (delivery_vehicles|w9_records|work_agreement_signatures|work_agreement_change_orders|verify_identities)/.test(text)) {
        return { rows: [] };
      }
      if (/FROM (booking_link_update_emails|booking_link_deliveries|users)/.test(text)) return { rows: [] };
      if (text.includes('AS pk') && text.includes('"pending_registrations"')) return { rows: [{ pk: 'pr1', value: 'a'.repeat(64) }] };
      if (text.includes('AS pk') && text.includes('"learner_portfolio_links"')) return { rows: [{ pk: 'll1', value: 'b'.repeat(64) }] };
      if (text.includes('AS pk')) return { rows: [] };
      if (text.includes('FROM pending_registrations WHERE email_blind_index IS NULL')) return { rows: [{ id: 'pr1' }] };
      throw new Error(`unexpected query: ${text.slice(0, 80)}`);
    });
    const report = await sweeper._internals.sweepPlaintextSecrets(db, {
      batchSize: 10, maxBatches: 5, delayMs: 0, dryRun: true,
    });
    expect(report.converted).toBe(9);
    expect(report.surfaces.ccpaExports.deletedExpired).toBe(1);
    expect(db.state.push[0].token).toBe('push-plain');
  });
});

describe('never-stored client secrets gate', () => {
  test('no server writer persists a Stripe client secret column', () => {
    const roots = ['controllers', 'services', 'jobs', 'routes'];
    const offenders = [];
    for (const root of roots) {
      const dir = path.join(__dirname, '..', root);
      for (const file of fs.readdirSync(dir, { recursive: true })) {
        if (!String(file).endsWith('.js')) continue;
        const text = fs.readFileSync(path.join(dir, file), 'utf8');
        // A write names the column in an INSERT column list or SET clause
        // with a bound value; CHECK/NULL assignments are the enforcement.
        if (/(client_secret|stripe_client_secret)\s*=\s*\$\d/.test(text)
          || /INSERT INTO (marketplace_transactions|logistics_payment_attempts)[\s\S]{0,300}(client_secret|stripe_client_secret)/.test(text)) {
          offenders.push(`${root}/${file}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
