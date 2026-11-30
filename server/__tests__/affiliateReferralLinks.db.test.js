'use strict';

// Group 15 Slice 6b (D-817..D-821): real-database execution test for
// partner-managed referral links — per-program links with campaign
// labels (756/757), owner + public attribution preview (758), link
// archive/restore (759). The signup carry (D-822) is covered in
// affiliateReferralSignup.db.test.js; the referral terms display (760)
// is covered by the preview payloads here and the dashboard keys.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Controllers are invoked directly (no HTTP, no capability
// middleware), the same pattern as affiliateProgramEnrollment.db.test.js;
// the route wiring (requireAuth + requireHelperCapability) is covered by
// the route file sharing the affiliate router with the existing endpoints.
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
  listReferralLinks,
  createReferralLink,
  renameReferralLink,
  archiveReferralLink,
  restoreReferralLink,
  previewReferralLink,
  previewReferralLinkPublic,
} = require('../controllers/affiliatePayoutsController');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate referral links DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('partner referral links against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');

  beforeAll(async () => {
    // G15-A1 (D-898): enrollment needs an admin-configured rate;
    // seed the payable types' rates before any makeProgram runs.
    await pool.query(
      `INSERT INTO affiliate_program_rate_configs (program_type, commission_rate) VALUES ('custom', 5), ('home_depot', 7.5)
       ON CONFLICT (program_type) DO UPDATE SET commission_rate = EXCLUDED.commission_rate`
    );
  });

  afterAll(async () => {
    await pool.query(
      `DELETE FROM affiliate_referral_links
        WHERE owner_id IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`affreflink-${tag}-%`]
    );
    await pool.query(
      `DELETE FROM affiliate_programs
        WHERE helper_id IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`affreflink-${tag}-%`]
    );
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
    const label = `affreflink-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Reflink', 'helper', true, true, $3, $4, $5, $6)
       RETURNING id, referral_code`,
      [id, `${label}@example.test`, w9, diditStatus, diditVerifiedAt, crypto.randomBytes(6).toString('hex')]
    );
    return u;
  }

  async function makeReadyUser() {
    const user = await makeUser({ w9: true, diditStatus: 'verified', diditVerifiedAt: new Date() });
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       VALUES ($1, $2, true, true)`,
      [user.id, `acct_synth_${tag}_${crypto.randomBytes(4).toString('hex')}`]
    );
    return user;
  }

  async function makeProgram(userId, programType = 'custom') {
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        body: {
          program_type: programType, commission_rate: 7.5,
          termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
        },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    return res.body.data;
  }

  async function makeLink(userId, programId, label = 'summer-2026') {
    const res = makeRes();
    await createReferralLink(
      { user: { id: userId }, params: { programId }, body: { label } },
      res
    );
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  test('create mints a 12-char code and a signup URL carrying ref and aff', async () => {
    const user = await makeUser();
    const program = await makeProgram(user.id);
    const link = await makeLink(user.id, program.id, 'launch-week');
    expect(link.code).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(link.label).toBe('launch-week');
    expect(link.status).toBe('active');
    expect(link.url).toContain(`/join?mode=helper&ref=${user.referral_code}&aff=${link.code}`);
  });

  test('create refuses a missing or over-long label and creates nothing', async () => {
    const user = await makeUser();
    const program = await makeProgram(user.id);
    for (const bad of ['', '   ', 'x'.repeat(81), 42, null]) {
      const res = makeRes();
      await createReferralLink(
        { user: { id: user.id }, params: { programId: program.id }, body: { label: bad } },
        res
      );
      expect(res.statusCode).toBe(400);
    }
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM affiliate_referral_links WHERE affiliate_program_id = $1',
      [program.id]
    );
    expect(rows[0].n).toBe(0);
  });

  test('create refuses a duplicate label on the same program but allows it on another', async () => {
    const user = await makeUser();
    const first = await makeProgram(user.id, 'custom');
        // G15-A2 (D-899): marketplace_products is no longer enrollable;
    // home_depot is the other payable type for the cross-program case.
    const second = await makeProgram(user.id, 'home_depot');
    await makeLink(user.id, first.id, 'holiday-push');
    const dup = makeRes();
    await createReferralLink(
      { user: { id: user.id }, params: { programId: first.id }, body: { label: 'holiday-push' } },
      dup
    );
    expect(dup.statusCode).toBe(409);
    const other = await makeLink(user.id, second.id, 'holiday-push');
    expect(other.label).toBe('holiday-push');
  });

  test('create and list refuse another owner with a 404 that reveals nothing', async () => {
    const owner = await makeUser();
    const stranger = await makeUser();
    const program = await makeProgram(owner.id);
    const createRes = makeRes();
    await createReferralLink(
      { user: { id: stranger.id }, params: { programId: program.id }, body: { label: 'sneaky' } },
      createRes
    );
    expect(createRes.statusCode).toBe(404);
    const listRes = makeRes();
    await listReferralLinks(
      { user: { id: stranger.id }, params: { programId: program.id }, query: {} },
      listRes
    );
    expect(listRes.statusCode).toBe(404);
  });

  test('list hides archived links unless includeArchived is set', async () => {
    const user = await makeUser();
    const program = await makeProgram(user.id);
    const a = await makeLink(user.id, program.id, 'active-one');
    const b = await makeLink(user.id, program.id, 'soon-archived');
    const archived = makeRes();
    await archiveReferralLink(
      { user: { id: user.id }, params: { programId: program.id, linkId: b.id } },
      archived
    );
    expect(archived.statusCode).toBe(200);
    expect(archived.body.data.status).toBe('archived');
    expect(archived.body.data.archivedAt).toBeTruthy();

    const activeOnly = makeRes();
    await listReferralLinks(
      { user: { id: user.id }, params: { programId: program.id }, query: {} },
      activeOnly
    );
    expect(activeOnly.body.data.map((l) => l.id)).toEqual([a.id]);

    const withArchived = makeRes();
    await listReferralLinks(
      { user: { id: user.id }, params: { programId: program.id }, query: { includeArchived: '1' } },
      withArchived
    );
    expect(withArchived.body.data.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
  });

  test('archive is idempotent and restore brings the link back', async () => {
    const user = await makeUser();
    const program = await makeProgram(user.id);
    const link = await makeLink(user.id, program.id, 'toggle-me');
    const first = makeRes();
    await archiveReferralLink(
      { user: { id: user.id }, params: { programId: program.id, linkId: link.id } },
      first
    );
    expect(first.statusCode).toBe(200);
    const second = makeRes();
    await archiveReferralLink(
      { user: { id: user.id }, params: { programId: program.id, linkId: link.id } },
      second
    );
    expect(second.statusCode).toBe(200);
    expect(second.body.data.status).toBe('archived');
    const restored = makeRes();
    await restoreReferralLink(
      { user: { id: user.id }, params: { programId: program.id, linkId: link.id } },
      restored
    );
    expect(restored.statusCode).toBe(200);
    expect(restored.body.data.status).toBe('active');
    expect(restored.body.data.archivedAt).toBeNull();
  });

  test('rename updates the label and refuses a clash', async () => {
    const user = await makeUser();
    const program = await makeProgram(user.id);
    const a = await makeLink(user.id, program.id, 'before');
    await makeLink(user.id, program.id, 'taken');
    const renamed = makeRes();
    await renameReferralLink(
      { user: { id: user.id }, params: { programId: program.id, linkId: a.id }, body: { label: 'after' } },
      renamed
    );
    expect(renamed.statusCode).toBe(200);
    expect(renamed.body.data.label).toBe('after');
    const clash = makeRes();
    await renameReferralLink(
      { user: { id: user.id }, params: { programId: program.id, linkId: a.id }, body: { label: 'taken' } },
      clash
    );
    expect(clash.statusCode).toBe(409);
  });

  test('owner preview says a ready program attributes and a provisioning one does not', async () => {
    const readyUser = await makeReadyUser();
    const readyProgram = await makeProgram(readyUser.id);
    const readyLink = await makeLink(readyUser.id, readyProgram.id, 'ready-link');
    const readyRes = makeRes();
    await previewReferralLink(
      { user: { id: readyUser.id }, params: { programId: readyProgram.id, linkId: readyLink.id } },
      readyRes
    );
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.body.data.attributes).toBe(true);
    expect(readyRes.body.data.program).toMatchObject({
      programType: 'custom',
      // G15-A1 (D-898): the stored rate is the admin-configured 5% for
      // custom, not the 7.5% the enrollment body carried.
      commissionRate: '5.00',
      provisioningStatus: 'ready',
    });
    expect(readyRes.body.data.program.termsReceipt).toMatchObject({ version: PARTNER_PROGRAM_TERMS_VERSION });
    expect(readyRes.body.data.attributions).toEqual({ pending: 0, confirmed: 0, reversed: 0, total: 0 });

    const coldUser = await makeUser();
    const coldProgram = await makeProgram(coldUser.id);
    const coldLink = await makeLink(coldUser.id, coldProgram.id, 'cold-link');
    const coldRes = makeRes();
    await previewReferralLink(
      { user: { id: coldUser.id }, params: { programId: coldProgram.id, linkId: coldLink.id } },
      coldRes
    );
    expect(coldRes.statusCode).toBe(200);
    expect(coldRes.body.data.attributes).toBe(false);
    expect(coldRes.body.data.program.provisioningStatus).toBe('provisioning');
  });

  test('public preview returns only public fields and 404s unknown, archived, and malformed codes', async () => {
    const user = await makeUser();
    const program = await makeProgram(user.id);
    const link = await makeLink(user.id, program.id, 'public-one');
    const ok = makeRes();
    await previewReferralLinkPublic({ query: { code: link.code } }, ok);
    expect(ok.statusCode).toBe(200);
    expect(ok.body.data).toMatchObject({
      referrerFirstName: 'Synthetic',
      programType: 'custom',
      termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
    });
    expect(ok.body.data).not.toHaveProperty('referrerId');
    expect(ok.body.data).not.toHaveProperty('ownerId');

    const archived = makeRes();
    await archiveReferralLink(
      { user: { id: user.id }, params: { programId: program.id, linkId: link.id } },
      archived
    );
    const gone = makeRes();
    await previewReferralLinkPublic({ query: { code: link.code } }, gone);
    expect(gone.statusCode).toBe(404);

    for (const bad of ['doesnotexist12', 'short', 'bad code!!!!', '']) {
      const res = makeRes();
      await previewReferralLinkPublic({ query: { code: bad } }, res);
      expect(res.statusCode).toBe(404);
    }
  });
});
