'use strict';

// Email-audit batch B1 (D-1008) + B2 (D-1009): One Truth discovers all
// eight declared duplicate signals and merges every signal for one pair
// into a single scored card.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
jest.unmock('pg');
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
const crypto = require('crypto');

jest.setTimeout(60000);

test('One Truth duplicate signals DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('One Truth duplicate signal discovery', () => {
  let pool;
  let u1;
  let u2;
  let u3;

  async function makeUser(firstName, lastName, fields) {
    const id = crypto.randomUUID();
    const email = `b1sig-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          phone, phone_number, last_login_ip, last_known_ip_hash, terms_acceptance_ua, referred_by)
       VALUES ($1, $2, 'x', $3, $4, 'customer', TRUE, TRUE,
               $5, $6, $7, $8, $9, $10)`,
      [id, email, firstName, lastName,
       fields.phone ?? null, fields.phone_number ?? null,
       fields.last_login_ip ?? null, fields.last_known_ip_hash ?? null,
       fields.terms_acceptance_ua ?? null, fields.referred_by ?? null],
    );
    return { id, email };
  }

  beforeAll(async () => {
    pool = require('../db');
    const referrer = await makeUser('Ref', 'Errer', {});
    // u1 and u2 share everything: phone in two formats (B2 normalization),
    // IP, IP hash, name, device terms, referrer, creation day, and a
    // Didit identity hash on identity_verifications rows.
    u1 = await makeUser('Jane', 'Doe', {
      phone: '+1 555-111-2222',
      last_login_ip: '203.0.113.7',
      last_known_ip_hash: 'ip-hash-shared',
      terms_acceptance_ua: 'B1TestAgent/1.0 (unique-ua-a)',
      referred_by: referrer.id,
    });
    u2 = await makeUser('Jane', 'Doe', {
      phone_number: '15551112222',
      last_login_ip: '203.0.113.7',
      last_known_ip_hash: 'ip-hash-shared',
      terms_acceptance_ua: 'B1TestAgent/1.0 (unique-ua-a)',
      referred_by: referrer.id,
    });
    // u3 shares only the phone digits with u1/u2 (and the creation day,
    // which every seed shares). Different name, IP, and no Didit row.
    u3 = await makeUser('Other', 'Person', { phone: '+1 (555) 111-2222' });
    // Same verified Didit person behind both accounts. The hash columns
    // are unique per row, so they cannot be the group key; person_public_id
    // is the shared key (see the discovery query's comment). The person id
    // must exist in entity_ids (FK).
    await pool.query(
      `INSERT INTO entity_ids (public_id, entity_type, entity_key)
       VALUES ('b1-person-shared', 'person', $1) ON CONFLICT (public_id) DO NOTHING`,
      [`b1-person-${u1.id}`],
    );
    for (const u of [u1, u2]) {
      await pool.query(
        `INSERT INTO identity_verifications (user_id, provider, provider_session_id, provider_identity_hash, person_public_id, status)
         VALUES ($1, 'didit', $2, $3, 'b1-person-shared', 'verified')`,
        [u.id, `b1-session-${u.id}`, `b1-hash-${u.id}`],
      );
    }
  });

  test('all shared signals merge into one card with the summed score', async () => {
    const { _buildSuspectPairsIndexed } = require('../controllers/oneTruthController');
    const pairs = await _buildSuspectPairsIndexed(
      pool, [u1.id, u2.id, u3.id], { withGroups: false },
    );
    const byKey = new Map(pairs.map((p) => [`${p.userA.id}:${p.userB.id}`, p]));
    const pair12 = byKey.get(`${u1.id}:${u2.id}`) || byKey.get(`${u2.id}:${u1.id}`);
    expect(pair12).toBeDefined();
    expect(pair12.signals.map((s) => s.type).sort()).toEqual([
      'close_created', 'same_device_terms', 'same_didit_hash', 'same_ip',
      'same_ip_hash', 'same_name', 'same_phone', 'same_referral',
    ]);
    // 3 + 3 + 2 + 1 + 2 + 4 + 1 + 1 = 17.
    expect(pair12.score).toBe(17);
    const pair13 = byKey.get(`${u1.id}:${u3.id}`) || byKey.get(`${u3.id}:${u1.id}`);
    expect(pair13).toBeDefined();
    expect(pair13.signals.map((s) => s.type).sort()).toEqual(['close_created', 'same_phone']);
    expect(pair13.score).toBe(4);
    // Linear comparison: no u2-u3 card (both link to the u1 reference).
    expect(byKey.has(`${u2.id}:${u3.id}`) || byKey.has(`${u3.id}:${u2.id}`)).toBe(false);
    expect(pairs).toHaveLength(2);
  });
});
