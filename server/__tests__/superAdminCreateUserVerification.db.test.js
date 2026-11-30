'use strict';

/**
 * Create User in-person verification (ADM-176 follow-up, 2026-11-30).
 *
 * The Create User form used to send email_verified / is_verified /
 * background_check_passed, but createUserFull never read them and hardcoded
 * all three false, so ticked boxes silently did nothing. The form now sends
 * an in_person_verification attestation instead: a type counts only when
 * the creating admin attests in person, with the ID shown. Each attested
 * type gets a row in user_verification_records in the same transaction as
 * the user insert, and only then is the matching flag set true.
 *
 * Also covers the legacy backfill: users whose flags were set before this
 * system existed get one legacy record per true flag, with no verifier,
 * date, or ID invented; re-running the backfill inserts zero new rows.
 *
 * Runs against the real migrated statement test database. Created user rows
 * are left in place (migration 514 blocks user deletion); owned rows
 * (verification records, helper profiles, audit rows) are cleaned up.
 */

const crypto = require('crypto');

const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn();
if (database) {
  process.env.DATABASE_URL = database;
}
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const db = require('../db');
const { createUserFull } = require('../controllers/superAdminUserController');
const { runBackfill, LEGACY_NOTE } = require('../scripts/backfillUserVerificationRecords.cjs');

jest.setTimeout(120000);

const describeDb = database ? describe : describe.skip;

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnThis();
  res.json = jest.fn().mockReturnThis();
  return res;
}

function baseBody(email) {
  return {
    email,
    password: 'correct-horse-battery',
    first_name: 'In',
    last_name: 'Person',
    country: 'US',
    account_type: 'customer',
  };
}

describeDb('createUserFull in-person verification', () => {
  let adminId;
  const createdUserIds = [];

  beforeAll(async () => {
    adminId = crypto.randomUUID();
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, country)
       VALUES ($1, $2, 'synthetic-unusable', 'Super', 'Admin', 'super_admin', 'US')`,
      [adminId, `ip-admin-${adminId}@example.invalid`]
    );
    createdUserIds.push(adminId);
  });

  afterAll(async () => {
    await db.query('DELETE FROM user_verification_records WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    await db.query('DELETE FROM helper_profiles WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    // admin_user_action_log is append-only (a trigger rejects DELETEs);
    // its rows for synthetic users stay, as with other suites.
    // Pool stays open: the backfill block below still needs it.
  });

  async function create(body) {
    const req = { user: { id: adminId, role: 'super_admin' }, body, ip: '127.0.0.1' };
    const res = mockRes();
    await createUserFull(req, res);
    return res;
  }

  async function userFlags(email) {
    const { rows } = await db.query(
      'SELECT id, email_verified, is_verified, background_check_passed FROM users WHERE email = $1',
      [email]
    );
    return rows[0];
  }

  async function records(userId) {
    const { rows } = await db.query(
      `SELECT verification_type, method, verified_by, verified_at, id_document_type, note
         FROM user_verification_records WHERE user_id = $1 ORDER BY verification_type`,
      [userId]
    );
    return rows;
  }

  test('no attestation: the account is born unverified with no records', async () => {
    const email = `ip-none-${crypto.randomUUID()}@example.invalid`;
    const res = await create(baseBody(email));
    expect(res.status).toHaveBeenCalledWith(201);
    const user = await userFlags(email);
    createdUserIds.push(user.id);
    expect(user).toMatchObject({ email_verified: false, is_verified: false, background_check_passed: false });
    expect(await records(user.id)).toEqual([]);
  });

  test('top-level flags are ignored: ticking them does nothing', async () => {
    const email = `ip-toplevel-${crypto.randomUUID()}@example.invalid`;
    const res = await create({
      ...baseBody(email),
      email_verified: true,
      is_verified: true,
      background_check_passed: true,
    });
    expect(res.status).toHaveBeenCalledWith(201);
    const user = await userFlags(email);
    createdUserIds.push(user.id);
    expect(user).toMatchObject({ email_verified: false, is_verified: false, background_check_passed: false });
    expect(await records(user.id)).toEqual([]);
  });

  test('one attested type sets only its flag, with a full record', async () => {
    const email = `ip-one-${crypto.randomUUID()}@example.invalid`;
    const res = await create({
      ...baseBody(email),
      in_person_verification: {
        identity: { verified: true, id_document_type: 'passport', note: 'Checked at the front desk' },
      },
    });
    expect(res.status).toHaveBeenCalledWith(201);
    const user = await userFlags(email);
    createdUserIds.push(user.id);
    expect(user).toMatchObject({ email_verified: false, is_verified: true, background_check_passed: false });
    const rows = await records(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      verification_type: 'identity',
      method: 'in_person',
      verified_by: adminId,
      id_document_type: 'passport',
      note: 'Checked at the front desk',
    });
    expect(rows[0].verified_at).not.toBeNull();
  });

  test('all three attested: all flags true, three records', async () => {
    const email = `ip-all-${crypto.randomUUID()}@example.invalid`;
    const res = await create({
      ...baseBody(email),
      in_person_verification: {
        email: { verified: true, id_document_type: 'drivers_license' },
        identity: { verified: true, id_document_type: 'national_id' },
        background_check: { verified: true, id_document_type: 'other', note: 'Called the reference' },
      },
    });
    expect(res.status).toHaveBeenCalledWith(201);
    const user = await userFlags(email);
    createdUserIds.push(user.id);
    expect(user).toMatchObject({ email_verified: true, is_verified: true, background_check_passed: true });
    const rows = await records(user.id);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.verification_type)).toEqual(['background_check', 'email', 'identity']);
    expect(rows.every((r) => r.method === 'in_person' && r.verified_by === adminId)).toBe(true);
  });

  test('attestation without the ID shown is rejected and creates nobody', async () => {
    const email = `ip-noid-${crypto.randomUUID()}@example.invalid`;
    const res = await create({
      ...baseBody(email),
      in_person_verification: {
        email: { verified: true },
      },
    });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      fields: expect.objectContaining({ 'in_person_verification.email': expect.any(String) }),
    }));
    expect(await userFlags(email)).toBeUndefined();
  });

  test('attestation with an unknown ID type or a note over 500 chars is rejected', async () => {
    const email = `ip-badtype-${crypto.randomUUID()}@example.invalid`;
    const badType = await create({
      ...baseBody(email),
      in_person_verification: {
        identity: { verified: true, id_document_type: 'library_card' },
      },
    });
    expect(badType.status).toHaveBeenCalledWith(400);
    expect(await userFlags(email)).toBeUndefined();

    const longNote = await create({
      ...baseBody(`ip-longnote-${crypto.randomUUID()}@example.invalid`),
      in_person_verification: {
        identity: { verified: true, id_document_type: 'passport', note: 'x'.repeat(501) },
      },
    });
    expect(longNote.status).toHaveBeenCalledWith(400);
  });
});

describeDb('user_verification_records legacy backfill', () => {
  const flaggedUserIds = [];

  async function seedUser(flags) {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, country,
                          email_verified, is_verified, background_check_passed)
       VALUES ($1, $2, 'synthetic-unusable', 'Legacy', 'User', 'customer', 'US', $3, $4, $5)`,
      [id, `ip-legacy-${id}@example.invalid`, !!flags.email, !!flags.identity, !!flags.background_check]
    );
    flaggedUserIds.push(id);
    return id;
  }

  afterAll(async () => {
    await db.query('DELETE FROM user_verification_records WHERE user_id = ANY($1::uuid[])', [flaggedUserIds]);
    await db.end();
  });

  test('backfill carries flags over as legacy rows and is idempotent', async () => {
    const twoFlags = await seedUser({ email: true, identity: true });
    const oneFlag = await seedUser({ background_check: true });
    await seedUser({});

    const dry = await runBackfill({ pool: db, mode: 'dry_run' });
    expect(dry.flags).toBeGreaterThanOrEqual(3);
    expect(dry.inserted).toBe(0);

    const first = await runBackfill({ pool: db, mode: 'apply' });
    // At least the three seeded flags; the shared DB may hold other
    // flagged users from earlier suites, which also get carried over.
    expect(first.inserted).toBeGreaterThanOrEqual(3);

    const { rows } = await db.query(
      `SELECT verification_type, method, verified_by, verified_at, id_document_type, note
         FROM user_verification_records
        WHERE user_id IN ($1, $2) ORDER BY user_id, verification_type`,
      [twoFlags, oneFlag]
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({
        method: 'legacy_backfill',
        verified_by: null,
        verified_at: null,
        id_document_type: null,
        note: LEGACY_NOTE,
      });
    }
    expect(rows.map((r) => r.verification_type).sort()).toEqual(['background_check', 'email', 'identity']);

    const second = await runBackfill({ pool: db, mode: 'apply' });
    expect(second.inserted).toBe(0);
  });
});
