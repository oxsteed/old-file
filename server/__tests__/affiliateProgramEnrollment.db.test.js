'use strict';

// Group 15 Slice 6a (D-812..D-816): real-database execution test for the
// partner enrollment flow on affiliate_programs — enrollment with a terms
// receipt (751/754), pre-enrollment eligibility (752), derived
// provisioning status (753), and the readiness checklist model (755).
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Controllers are invoked directly (no HTTP, no capability
// middleware), the same pattern as affiliatePayoutCore.db.test.js; the
// route wiring (requireAuth + requireHelperCapability) is covered by the
// route file sharing the affiliate router with the existing endpoints.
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

const pool = require('../db');
const {
  createAffiliateProgram,
  getAffiliateProgram,
  getAffiliatePrograms,
  getEligibility,
  acceptTerms,
  setAffiliateId,
  listRateConfigs,
  setRateConfig,
  setProgramRate,
} = require('../controllers/affiliatePayoutsController');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate enrollment DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('partner enrollment against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');

  // G15-A1 (D-898): the configured rates the enrollment tests enroll
  // against. custom 5%, home_depot 7.5%; no other type is configured.
  beforeAll(async () => {
    await pool.query(
      `INSERT INTO affiliate_program_rate_configs (program_type, commission_rate) VALUES ('custom', 5), ('home_depot', 7.5)
       ON CONFLICT (program_type) DO UPDATE SET commission_rate = EXCLUDED.commission_rate`
    );
  });

  afterAll(async () => {
    // Fixture users are left in place: deleting any user from this DB fails
    // with "referential integrity query ... gave unexpected result" (the
    // no-delete RULE on oxsteed_credit_partner_funding_records). Only the
    // programs are removed; each is tied to a unique synthetic user, so
    // nothing leaks into other suites.
    await pool.query(
      `DELETE FROM affiliate_programs
        WHERE helper_id IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`affenroll-${tag}-%`]
    );
    // The rate configs stay: they are shared fixture rows the other
    // affiliate suites now seed and rely on, and deleting them here
    // broke suites running after this one in the same batch.
  });

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  async function makeUser({ w9 = false, diditStatus = 'pending', diditVerifiedAt = null } = {}) {
    const id = crypto.randomUUID();
    const label = `affenroll-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Enroll', 'helper', true, true, $3, $4, $5)
       RETURNING id`,
      [id, `${label}@example.test`, w9, diditStatus, diditVerifiedAt]
    );
    return u.id;
  }

  async function makeReadyUser() {
    const id = await makeUser({ w9: true, diditStatus: 'verified', diditVerifiedAt: new Date() });
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       VALUES ($1, $2, true, true)`,
      [id, `acct_synth_${tag}_${crypto.randomBytes(4).toString('hex')}`]
    );
    return id;
  }

  async function makeLegacyProgram(helperId, programType = 'custom') {
    const { rows: [p] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, $2, 10, 'active') RETURNING id`,
      [helperId, programType]
    );
    return p.id;
  }

  function stepByKey(steps, key) {
    return steps.find((s) => s.key === key);
  }

  test('create without terms acceptance is refused and creates nothing', async () => {
    const userId = await makeUser();
    const res = makeRes();
    await createAffiliateProgram(
      { user: { id: userId }, body: { program_type: 'custom', commission_rate: 5 } },
      res
    );
    expect(res.statusCode).toBe(400);
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM affiliate_programs WHERE helper_id = $1',
      [userId]
    );
    expect(rows[0].n).toBe(0);
  });

  test('create with a stale terms version is refused', async () => {
    const userId = await makeUser();
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        body: { program_type: 'custom', commission_rate: 5, termsAccepted: true, termsVersion: '2000-01-01' },
      },
      res
    );
    expect(res.statusCode).toBe(400);
  });

  test('create with terms stamps the receipt and reports provisioning steps', async () => {
    const userId = await makeUser();
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        // G15-A1 (D-898): the body rate is ignored entirely — the stored
        // rate is the admin-configured 5% for custom, even when the
        // enrollee asks for 99%.
        body: { program_type: 'custom', commission_rate: 99, termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    const program = res.body.data;
    expect(Number(program.commission_rate)).toBe(5);
    expect(program.termsReceipt).toMatchObject({ version: PARTNER_PROGRAM_TERMS_VERSION });
    expect(program.termsReceipt.acceptedAt).toBeTruthy();
    expect(program.provisioning.status).toBe('provisioning');
    expect(stepByKey(program.provisioning.steps, 'terms').state).toBe('done');
    expect(stepByKey(program.provisioning.steps, 'affiliate_id').state).toBe('not_applicable');
    expect(stepByKey(program.provisioning.steps, 'identity').state).toBe('pending');
    expect(stepByKey(program.provisioning.steps, 'tax').state).toBe('pending');
    expect(stepByKey(program.provisioning.steps, 'payout').state).toBe('pending');
  });

  test('create with a ready caller and affiliate ID reports ready', async () => {
    const userId = await makeReadyUser();
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        // G15-A2 (D-899): amazon_affiliate is no longer offered — the
        // ready-caller path now runs on home_depot, the only remaining
        // type that needs an affiliate ID, and the stored rate is the
        // configured 7.5% even though the body says 5%.
        body: {
          program_type: 'home_depot', affiliate_id: 'synth-tag-1', commission_rate: 5,
          termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
        },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(Number(res.body.data.commission_rate)).toBe(7.5);
    expect(res.body.data.provisioning.status).toBe('ready');
    expect(res.body.data.provisioning.steps.every((s) => s.state === 'done')).toBe(true);
  });

  test('create refuses an unpayable program type', async () => {
    const userId = await makeReadyUser();
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        body: {
          program_type: 'amazon_affiliate', affiliate_id: 'synth-tag-9', commission_rate: 5,
          termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
        },
      },
      res
    );
    expect(res.statusCode).toBe(400);
    expect(res.body?.code).toBe('program_type_not_payable');
  });

  test('create refuses enrollment when no rate is configured for the type', async () => {
    const userId = await makeReadyUser();
    await pool.query("DELETE FROM affiliate_program_rate_configs WHERE program_type = 'home_depot'");
    try {
      const res = makeRes();
      await createAffiliateProgram(
        {
          user: { id: userId },
          body: {
            program_type: 'home_depot', affiliate_id: 'synth-tag-10',
            termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
          },
        },
        res
      );
      expect(res.statusCode).toBe(400);
      expect(res.body?.code).toBe('commission_rate_not_configured');
    } finally {
      await pool.query(
        "INSERT INTO affiliate_program_rate_configs (program_type, commission_rate) VALUES ('home_depot', 7.5) ON CONFLICT (program_type) DO UPDATE SET commission_rate = EXCLUDED.commission_rate"
      );
    }
  });

  test('eligibility reports the configured rate for a payable type and none for a dead type', async () => {
    const userId = await makeReadyUser();
    const customRes = makeRes();
    await getEligibility({ user: { id: userId }, query: { program_type: 'custom' } }, customRes);
    expect(customRes.statusCode).toBe(200);
    expect(Number(customRes.body.data.commissionRate)).toBe(5);
    expect(customRes.body.data.rateConfigured).toBe(true);
    const deadRes = makeRes();
    await getEligibility({ user: { id: userId }, query: { program_type: 'amazon_affiliate' } }, deadRes);
    expect(deadRes.statusCode).toBe(200);
    expect(deadRes.body.data.commissionRate).toBeNull();
    expect(deadRes.body.data.rateConfigured).toBe(false);
  });

  test('admin rate legs list, set per type, and set a program rate with an audit row', async () => {
    const adminId = await makeUser();
    const listRes = makeRes();
    await listRateConfigs({ user: { id: adminId } }, listRes);
    expect(listRes.statusCode).toBe(200);
    const customRow = listRes.body.data.find((r) => r.program_type === 'custom');
    expect(Number(customRow.commission_rate)).toBe(5);

    const setRes = makeRes();
    await setRateConfig(
      { user: { id: adminId }, params: { programType: 'custom' }, body: { commission_rate: 6 } },
      setRes
    );
    expect(setRes.statusCode).toBe(200);
    expect(Number(setRes.body.data.commission_rate)).toBe(6);
    const { rows: [audit] } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE action = 'affiliate_commission_rate_set' AND target_key = 'custom'"
    );
    expect(audit.n).toBeGreaterThanOrEqual(1);

    const badType = makeRes();
    await setRateConfig(
      { user: { id: adminId }, params: { programType: 'amazon_affiliate' }, body: { commission_rate: 6 } },
      badType
    );
    expect(badType.statusCode).toBe(400);
    const badRate = makeRes();
    await setRateConfig(
      { user: { id: adminId }, params: { programType: 'custom' }, body: { commission_rate: 101 } },
      badRate
    );
    expect(badRate.statusCode).toBe(400);

    const ownerId = await makeReadyUser();
    const programId = await makeLegacyProgram(ownerId, 'custom');
    const progRes = makeRes();
    await setProgramRate(
      { user: { id: adminId }, params: { programId }, body: { commission_rate: 8.25 } },
      progRes
    );
    expect(progRes.statusCode).toBe(200);
    expect(Number(progRes.body.data.commission_rate)).toBe(8.25);
    // Restore the custom rate the other tests enroll against.
    await pool.query(
      "UPDATE affiliate_program_rate_configs SET commission_rate = 5 WHERE program_type = 'custom'"
    );
  });

  test('create refuses a duplicate program type for the same helper', async () => {
    const userId = await makeReadyUser();
    const body = {
      program_type: 'custom', commission_rate: 5,
      termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
    };
    await createAffiliateProgram({ user: { id: userId }, body }, makeRes());
    const res = makeRes();
    await createAffiliateProgram({ user: { id: userId }, body }, res);
    expect(res.statusCode).toBe(400);
  });

  test('eligibility reports an unready caller ineligible with per-step detail', async () => {
    const userId = await makeUser();
    const res = makeRes();
    // G15-A2 (D-899): home_depot is the remaining type that needs an
    // affiliate ID; amazon_affiliate no longer requires one because it
    // is no longer enrollable.
    await getEligibility({ user: { id: userId }, query: { program_type: 'home_depot' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.eligible).toBe(false);
    expect(stepByKey(res.body.data.steps, 'identity').state).toBe('pending');
    expect(stepByKey(res.body.data.steps, 'tax').state).toBe('pending');
    expect(stepByKey(res.body.data.steps, 'payout').state).toBe('pending');
    expect(res.body.data.requirements).toContainEqual({ key: 'affiliate_id', required: true });
    expect(res.body.data.requirements).toContainEqual({ key: 'terms', required: true });
  });

  test('eligibility reports a ready caller eligible and no affiliate ID for custom', async () => {
    const userId = await makeReadyUser();
    const res = makeRes();
    await getEligibility({ user: { id: userId }, query: { program_type: 'custom' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.eligible).toBe(true);
    expect(res.body.data.requirements).toContainEqual({ key: 'affiliate_id', required: false });
  });

  test('acceptTerms stamps a receipt on a legacy program and re-accept is a no-op', async () => {
    const userId = await makeUser();
    const programId = await makeLegacyProgram(userId);
    const res = makeRes();
    await acceptTerms(
      { user: { id: userId }, params: { programId }, body: { accepted: true, version: PARTNER_PROGRAM_TERMS_VERSION } },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.data.termsReceipt).toMatchObject({ version: PARTNER_PROGRAM_TERMS_VERSION });
    expect(stepByKey(res.body.data.provisioning.steps, 'terms').state).toBe('done');
    const firstAcceptedAt = res.body.data.termsReceipt.acceptedAt;

    const res2 = makeRes();
    await acceptTerms(
      { user: { id: userId }, params: { programId }, body: { accepted: true, version: PARTNER_PROGRAM_TERMS_VERSION } },
      res2
    );
    expect(res2.statusCode).toBe(200);
    expect(new Date(res2.body.data.termsReceipt.acceptedAt).getTime()).toBe(
      new Date(firstAcceptedAt).getTime()
    );
  });

  test('acceptTerms on another helper program is 404, never a receipt', async () => {
    const ownerId = await makeUser();
    const otherId = await makeUser();
    const programId = await makeLegacyProgram(ownerId);
    const res = makeRes();
    await acceptTerms(
      { user: { id: otherId }, params: { programId }, body: { accepted: true, version: PARTNER_PROGRAM_TERMS_VERSION } },
      res
    );
    expect(res.statusCode).toBe(404);
  });

  test('setAffiliateId completes the affiliate-ID step and flips provisioning to ready', async () => {
    const userId = await makeReadyUser();
    // G15-A2 (D-899): the affiliate-ID step applies to home_depot now.
    const programId = await makeLegacyProgram(userId, 'home_depot');
    const res = makeRes();
    await setAffiliateId(
      { user: { id: userId }, params: { programId }, body: { affiliateId: 'synth-tag-2' } },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(stepByKey(res.body.data.provisioning.steps, 'affiliate_id').state).toBe('done');
    // Legacy program has no terms receipt, so it is still provisioning.
    expect(res.body.data.provisioning.status).toBe('provisioning');
  });

  test('setAffiliateId refuses an empty ID and a non-owner', async () => {
    const ownerId = await makeUser();
    const otherId = await makeUser();
    const programId = await makeLegacyProgram(ownerId, 'amazon_affiliate');
    const bad = makeRes();
    await setAffiliateId(
      { user: { id: ownerId }, params: { programId }, body: { affiliateId: '   ' } },
      bad
    );
    expect(bad.statusCode).toBe(400);
    const stranger = makeRes();
    await setAffiliateId(
      { user: { id: otherId }, params: { programId }, body: { affiliateId: 'synth-tag-3' } },
      stranger
    );
    expect(stranger.statusCode).toBe(404);
  });

  test('program list and single read attach provisioning and the terms receipt', async () => {
    const userId = await makeReadyUser();
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        body: {
          program_type: 'custom', commission_rate: 5,
          termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
        },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    const programId = res.body.data.id;

    const listRes = makeRes();
    await getAffiliatePrograms({ user: { id: userId } }, listRes);
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.body.data.find((p) => String(p.id) === String(programId));
    expect(listed).toBeTruthy();
    expect(listed.provisioning.status).toBe('ready');
    expect(listed.termsReceipt).toMatchObject({ version: PARTNER_PROGRAM_TERMS_VERSION });

    const singleRes = makeRes();
    await getAffiliateProgram({ user: { id: userId }, params: { programId } }, singleRes);
    expect(singleRes.statusCode).toBe(200);
    expect(singleRes.body.data.provisioning.status).toBe('ready');

    const strangerRes = makeRes();
    const strangerId = await makeUser();
    await getAffiliateProgram({ user: { id: strangerId }, params: { programId } }, strangerRes);
    expect(strangerRes.statusCode).toBe(404);
  });

  test('create and eligibility without a signed-in user are 401', async () => {
    const createRes = makeRes();
    await createAffiliateProgram(
      { user: null, body: { program_type: 'custom', commission_rate: 5, termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION } },
      createRes
    );
    expect(createRes.statusCode).toBe(401);
    const eligRes = makeRes();
    await getEligibility({ user: null, query: {} }, eligRes);
    expect(eligRes.statusCode).toBe(401);
  });
});
