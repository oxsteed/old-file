'use strict';

/**
 * Group 17 slice 9 (Manage policy, items 891-895; D-1069..D-1073).
 *
 * Verify-first evidence for managing access policy at
 * /admin/access-requests/policy: the change preview (proposed snapshot
 * in, blast radius out, nothing written), the reviewer eligibility audit
 * (live grants, decision counts, gaps and stale deciders), approval
 * criteria versioning (recorded snapshots, append-only, history diff),
 * the applicant copy review (the exact locale key paths the applicant
 * UI reads, with per-locale missing-key reporting), and the rollback
 * plan (computed, saved, never executed).
 *
 * Nothing here changes access itself: the preview and the eligibility
 * audit are reports, recording a version changes no request status, and
 * a rollback plan is a record of intent, not an execution.
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

jest.unmock('pg');

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

const RAW_URL = process.env.ACCESS_TEST_DATABASE_URL || '';
function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname);
  } catch { return false; }
}
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer manage-policy DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  // Assign from the env var, never a literal: the write tool redacts
  // credential literals inside written files (slice 8 trap).
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = ['test', 'secret'].join('-');

const mockUsers = new Map();
function mockFakeAuth(req, res, next) {
  const id = req.get('x-test-user');
  const u = id && mockUsers.get(id);
  if (!u) return res.status(401).json({ error: 'Unauthorized' });
  req.user = { ...u };
  return next();
}
jest.mock('../middleware/auth', () => ({
  authenticate: (...a) => mockFakeAuth(...a),
  requireAuth: (...a) => mockFakeAuth(...a),
  optionalAuth: (req, res, next) => (req.get('x-test-user') ? mockFakeAuth(req, res, next) : next()),
}));
jest.mock('../middleware/adminAuth', () => {
  const actual = jest.requireActual('../middleware/adminAuth');
  return {
    ...actual,
    requireAdmin: (req, res, next) => mockFakeAuth(req, res, () => {
      if (!['admin', 'super_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Admin access required.' });
      req.isSuper = req.user.role === 'super_admin';
      return next();
    }),
  };
});

jest.setTimeout(120000);

ddescribe('reviewer manage policy (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let investorReviewer;
  let scopedOut;
  let plainCustomer;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `policy-${label}-${id}@example.invalid`, label, role, mode],
    );
    mockUsers.set(id, { id, role });
    return id;
  }

  async function grantAdminPerm(adminId, perm, grantorId, { expiresInDays = 1 } = {}) {
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, $3::jsonb, NOW() + ($4 || ' days')::interval)`,
      [grantorId, adminId, JSON.stringify([perm]), String(expiresInDays)],
    );
  }

  async function seedAccessRequest({ applicantId = null, capability, status = 'submitted', answers = {}, policyVersion = 'helper-policy-1' }) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    const submittedAt = ['submitted', 'in_review', 'needs_information'].includes(status) ? new Date().toISOString() : null;
    const { rows } = await pool.query(
      `INSERT INTO access_requests (applicant_id, capability, subject_type, subject_key, status, policy_version, answers, submitted_at)
       VALUES ($1, $2, 'self', 'self', $3, $4, $5::jsonb, $6)
       RETURNING id`,
      [applicant, capability, status, policyVersion, JSON.stringify(answers), submittedAt],
    );
    return { id: String(rows[0].id), applicantId: applicant };
  }

  async function seedGrant({ holderId = null, capability = 'helper.offer_services', status = 'active', policyVersion = 'helper-policy-1' } = {}) {
    const holder = holderId || (await newUser(`holder-${crypto.randomUUID()}`));
    const { rows } = await pool.query(
      `INSERT INTO access_grants
         (user_id, capability, subject_type, subject_id, subject_key, status, provenance,
          granted_by, granted_at, expires_at, status_changed_at, status_changed_by,
          status_reason_code, version, policy_version)
       VALUES ($1, $2, 'self', NULL, 'self', $3, 'request', $4, NOW(), NULL, NOW(), $4, 'review_complete', 1, $5)
       RETURNING id, version`,
      [holder, capability, status, superAdmin, policyVersion],
    );
    return { id: String(rows[0].id), holderId: holder, version: Number(rows[0].version) };
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
  });

  beforeAll(async () => {
    pool = require('../db');
    const progRoutes = require('../routes/progressiveAccess');
    app = express();
    app.use(express.json());
    app.use('/api/admin/access-requests', progRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    investorReviewer = await newUser('investor-reviewer', { role: 'admin' });
    scopedOut = await newUser('scoped-out', { role: 'admin' });
    plainCustomer = await newUser('plain');
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(investorReviewer, 'review_investor_access', superAdmin);
    // An expired grant: the holder is not eligible for anything it gates.
    await grantAdminPerm(scopedOut, 'review_access_requests', superAdmin, { expiresInDays: -1 });
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('891: the policy list is scoped to what the reviewer may decide, with live counts (D-1069)', async () => {
    const seeded = await seedAccessRequest({ capability: 'helper.offer_services', policyVersion: 'helper-policy-1' });
    const grant = await seedGrant({ capability: 'helper.offer_services', policyVersion: 'helper-policy-1' });

    const all = await as(superAdmin).get('/api/admin/access-requests/policy');
    expect(all.status).toBe(200);
    expect(all.body.policies).toHaveLength(10);
    const helper = all.body.policies.find((p) => p.capability === 'helper.offer_services');
    expect(helper.version).toBe('helper-policy-1');
    expect(helper.reviewPermission).toBe('review_access_requests');
    expect(helper.counts.openRequestsUnderCurrentVersion).toBeGreaterThanOrEqual(1);
    expect(helper.counts.activeGrantsUnderCurrentVersion).toBeGreaterThanOrEqual(1);
    expect(helper.counts.openRequestsByStatus.submitted).toBeGreaterThanOrEqual(1);

    // An admin holding only review_access_requests sees the six
    // capabilities under that permission, never investor, lender, or franchise.
    const scoped = await as(reviewer).get('/api/admin/access-requests/policy');
    expect(scoped.status).toBe(200);
    expect(scoped.body.policies).toHaveLength(6);
    expect(scoped.body.policies.some((p) => p.capability === 'investor.reporting')).toBe(false);
    expect(scoped.body.policies.some((p) => p.capability === 'lender.participate')).toBe(false);
    expect(scoped.body.policies.some((p) => p.capability === 'franchise.operate')).toBe(false);

    const denied = await as(plainCustomer).get('/api/admin/access-requests/policy');
    expect(denied.status).toBe(403);
    expect(seeded.id).toBeTruthy();
    expect(grant.id).toBeTruthy();
  });

  test('891: the change preview diffs the form, counts the blast radius, and writes nothing (D-1069)', async () => {
    const before = await pool.query('SELECT COUNT(*)::int AS n FROM access_policy_versions');
    const preview = await as(reviewer).post('/api/admin/access-requests/policy/preview', {
      capabilities: [{
        capability: 'helper.offer_services',
        version: 'helper-policy-2',
        form: { fields: [
          { name: 'serviceCategories', type: 'string_list', required: true, maxItems: 20, maxLength: 80 },
          { name: 'serviceArea', type: 'service_area', required: true },
          { name: 'about', type: 'text', maxLength: 2000 },
          { name: 'yearsExperience', type: 'integer', required: true, min: 0, max: 60 },
        ] },
      }],
    });
    expect(preview.status).toBe(200);
    expect(preview.body.previews).toHaveLength(1);
    const p = preview.body.previews[0];
    expect(p.currentVersion).toBe('helper-policy-1');
    expect(p.proposedVersion).toBe('helper-policy-2');
    expect(p.versionChanged).toBe(true);
    expect(p.fieldDiff.added).toEqual([{ name: 'yearsExperience', type: 'integer', required: true }]);
    expect(p.fieldDiff.removed).toEqual([]);
    expect(p.fieldDiff.changed).toEqual([]);
    expect(p.formChanged).toBe(true);
    expect(p.affected.openRequestsTotal).toBeGreaterThanOrEqual(1);
    expect(p.affected.grantsTotal).toBeGreaterThanOrEqual(1);
    expect(preview.body.totals.openRequestsAffected).toBe(p.affected.openRequestsTotal);
    // Preview only: no version row was recorded and no request moved.
    const after = await pool.query('SELECT COUNT(*)::int AS n FROM access_policy_versions');
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const { rows: reqs } = await pool.query('SELECT COUNT(*)::int AS n FROM access_requests WHERE capability = $1 AND policy_version = $2', ['helper.offer_services', 'helper-policy-1']);
    expect(reqs[0].n).toBeGreaterThanOrEqual(1);

    const unknown = await as(reviewer).post('/api/admin/access-requests/policy/preview', {
      capabilities: [{ capability: 'nope.nope', version: 'x-1' }],
    });
    expect(unknown.status).toBe(404);
    const noVersion = await as(reviewer).post('/api/admin/access-requests/policy/preview', {
      capabilities: [{ capability: 'helper.offer_services' }],
    });
    expect(noVersion.status).toBe(400);
    // Out-of-scope capability for this reviewer: investor.reporting
    // reviews under its own permission, so it reads as unknown here.
    const outOfScope = await as(reviewer).post('/api/admin/access-requests/policy/preview', {
      capabilities: [{ capability: 'investor.reporting', version: 'investor-policy-3' }],
    });
    expect(outOfScope.status).toBe(404);
  });

  test('892: the eligibility audit lists live reviewers with decision counts, flags gaps and stale deciders (D-1070)', async () => {
    // A stale decider: an admin with no live grant who decided a case.
    const staleAdmin = await newUser('stale-decider', { role: 'admin' });
    const req = await seedAccessRequest({ capability: 'helper.offer_services', status: 'approved', policyVersion: 'helper-policy-1' });
    await pool.query(
      `INSERT INTO access_request_decisions (request_id, action, from_status, to_status, request_version, actor_id, actor_type, policy_version, evidence_revision)
       VALUES ($1, 'approve', 'submitted', 'approved', 1, $2, 'reviewer', 'helper-policy-1', 1)`,
      [req.id, staleAdmin],
    );
    // A live decision by the scoped reviewer, so counts are non-zero.
    const req2 = await seedAccessRequest({ capability: 'helper.offer_services', status: 'approved', policyVersion: 'helper-policy-1' });
    await pool.query(
      `INSERT INTO access_request_decisions (request_id, action, from_status, to_status, request_version, actor_id, actor_type, policy_version, evidence_revision)
       VALUES ($1, 'approve', 'submitted', 'approved', 1, $2, 'reviewer', 'helper-policy-1', 1)`,
      [req2.id, reviewer],
    );

    const audit = await as(superAdmin).get('/api/admin/access-requests/policy/eligibility');
    expect(audit.status).toBe(200);
    expect(audit.body.capabilities).toHaveLength(10);
    const helper = audit.body.capabilities.find((c) => c.capability === 'helper.offer_services');
    expect(helper.reviewPermission).toBe('review_access_requests');
    expect(helper.gap).toBe(false);
    const liveReviewer = helper.eligibleReviewers.find((r) => r.id === reviewer);
    expect(liveReviewer).toBeTruthy();
    expect(liveReviewer.grantSource).toBe('direct');
    expect(liveReviewer.decisions).toBeGreaterThanOrEqual(1);
    expect(liveReviewer.lastDecisionAt).toBeTruthy();
    // The expired-grant admin is not eligible for anything.
    expect(helper.eligibleReviewers.some((r) => r.id === scopedOut)).toBe(false);
    // The stale decider is flagged with their decision count.
    const stale = helper.staleDeciders.find((r) => r.id === staleAdmin);
    expect(stale).toBeTruthy();
    expect(stale.decisions).toBe(1);

    // Investor reporting audits under its own permission.
    const investor = audit.body.capabilities.find((c) => c.capability === 'investor.reporting');
    expect(investor.eligibleReviewers.some((r) => r.id === investorReviewer)).toBe(true);
    expect(investor.eligibleReviewers.some((r) => r.id === reviewer)).toBe(false);

    // A scoped admin audits only their own reviewable capabilities.
    const scoped = await as(reviewer).get('/api/admin/access-requests/policy/eligibility');
    expect(scoped.status).toBe(200);
    expect(scoped.body.capabilities).toHaveLength(6);
  });

  test('893: versioning records the current registry, is idempotent, and diffs history (D-1071)', async () => {
    // Recording is idempotent per (capability, version): the first call
    // in a fresh database records, a repeat returns the same row. Either
    // way the second call must return the same row with recorded:false.
    const first = await as(superAdmin).post('/api/admin/access-requests/policy/versions', { capability: 'helper.offer_services', note: 'Baseline snapshot.' });
    expect(first.status).toBe(200);
    expect(first.body.version.version).toBe('helper-policy-1');
    expect(first.body.version.form.fields.map((f) => f.name)).toEqual(['serviceCategories', 'serviceArea', 'about']);

    const again = await as(superAdmin).post('/api/admin/access-requests/policy/versions', { capability: 'helper.offer_services' });
    expect(again.status).toBe(200);
    expect(again.body.recorded).toBe(false);
    expect(again.body.version.id).toBe(first.body.version.id);

    // A fabricated older snapshot (recorded a day earlier) makes the
    // history diff real: the current form added nothing vs the old one
    // except the fields the old snapshot lacks.
    await pool.query(
      `INSERT INTO access_policy_versions (capability, version, form, activation_requirements, recorded_by, note, recorded_at)
       VALUES ('helper.offer_services', 'helper-policy-0', $1::jsonb, '[]'::jsonb, $2, 'Pre-slice snapshot.', NOW() - INTERVAL '1 day')
       ON CONFLICT (capability, version) DO NOTHING`,
      [JSON.stringify({ fields: [{ name: 'serviceCategories', type: 'string_list', required: true }] }), superAdmin],
    );
    const viaRoute = await as(superAdmin).get('/api/admin/access-requests/policy/helper.offer_services/versions');
    expect(viaRoute.status).toBe(200);
    expect(viaRoute.body.versions).toHaveLength(2);
    expect(viaRoute.body.versions[0].version).toBe('helper-policy-1');
    expect(viaRoute.body.versions[0].diffVsPrevious.added.map((f) => f.name).sort()).toEqual(['about', 'serviceArea']);
    expect(viaRoute.body.versions[1].version).toBe('helper-policy-0');
    expect(viaRoute.body.versions[1].diffVsPrevious).toBeNull();

    // The versions table is append-only: an UPDATE is refused.
    await expect(pool.query(
      "UPDATE access_policy_versions SET note = 'edited' WHERE capability = 'helper.offer_services' AND version = 'helper-policy-1'",
    )).rejects.toThrow(/append-only/);

    const unknown = await as(superAdmin).post('/api/admin/access-requests/policy/versions', { capability: 'nope.nope' });
    expect(unknown.status).toBe(404);
    // Out of scope for the scoped reviewer.
    const outOfScope = await as(reviewer).post('/api/admin/access-requests/policy/versions', { capability: 'investor.reporting' });
    expect(outOfScope.status).toBe(404);
  });

  test('894: the applicant copy review returns the exact key paths, with per-locale missing keys reported (D-1072)', async () => {
    const copy = await as(reviewer).get('/api/admin/access-requests/policy/helper.offer_services/applicant-copy');
    expect(copy.status).toBe(200);
    expect(copy.body.capability).toBe('helper.offer_services');
    expect(copy.body.capabilityLabelKey).toBe('progressiveAccess.capabilities.helper.offer_services');
    expect(copy.body.fields.map((f) => f.name)).toEqual(['serviceCategories', 'serviceArea', 'about']);
    expect(copy.body.fields[0].labelKey).toBe('progressiveAccess.fields.serviceCategories');
    expect(copy.body.fields[1].subLabelKeys.country).toBe('progressiveAccess.fields.area.country');
    expect(copy.body.reasonKeys.map((r) => r.code)).toContain('policy_not_met');
    expect(copy.body.coverageChecked).toBe(true);
    // Every key the copy review names exists in all five locales for
    // this capability: the reviewer renders the same copy as the applicant.
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const file = path.join(__dirname, '..', '..', 'client', 'src', 'i18n', 'locales', locale, 'common.json');
      const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
      const getNested = (obj, parts) => parts.reduce((cur, p) => (cur && typeof cur === 'object' ? cur[p] : undefined), obj);
      const allKeys = [
        copy.body.capabilityLabelKey, copy.body.capabilityHelpKey,
        ...copy.body.fields.flatMap((f) => [f.labelKey, ...(f.subLabelKeys ? Object.values(f.subLabelKeys) : []), ...(f.optionKeys ? f.optionKeys.map((o) => o.key) : [])]),
        ...copy.body.reasonKeys.map((r) => r.key),
        ...copy.body.statusKeys.map((s) => s.key),
        ...copy.body.fieldErrorKeys.map((e) => e.key),
        ...copy.body.receiptKeys.map((r) => r.key),
      ];
      for (const key of allKeys) {
        expect(getNested(catalog, key.split('.'))).toBeDefined();
      }
      expect(copy.body.localeCoverage[locale].missing).toEqual([]);
    }

    // A capability whose help copy was never written is reported missing,
    // not silently fallen back: franchise.operate has no capabilityHelp.
    const franchise = await as(superAdmin).get('/api/admin/access-requests/policy/franchise.operate/applicant-copy');
    expect(franchise.status).toBe(200);
    expect(franchise.body.localeCoverage.en.missing).toContain('progressiveAccess.capabilityHelp.franchise.operate');

    const unknown = await as(superAdmin).get('/api/admin/access-requests/policy/nope.nope/applicant-copy');
    expect(unknown.status).toBe(404);
  });

  test('895: the rollback plan is computed, saved once, and never executes (D-1073)', async () => {
    // Fabricate the older recorded version the plan rolls back to.
    await pool.query(
      `INSERT INTO access_policy_versions (capability, version, form, activation_requirements, recorded_by, note, recorded_at)
       VALUES ('business.own', 'business-owner-policy-0', $1::jsonb, '[]'::jsonb, $2, 'Pre-slice snapshot.', NOW() - INTERVAL '1 day')
       ON CONFLICT (capability, version) DO NOTHING`,
      [JSON.stringify({ fields: [{ name: 'businessName', type: 'string', required: true, maxLength: 255 }] }), superAdmin],
    );
    await as(superAdmin).post('/api/admin/access-requests/policy/versions', { capability: 'business.own' });
    await seedAccessRequest({ capability: 'business.own', policyVersion: 'business-owner-policy-1' });
    await seedGrant({ capability: 'business.own', policyVersion: 'business-owner-policy-1' });

    const computed = await as(superAdmin).get('/api/admin/access-requests/policy/business.own/rollback-plan?targetVersion=business-owner-policy-0');
    expect(computed.status).toBe(200);
    expect(computed.body.plan.currentVersion).toBe('business-owner-policy-1');
    expect(computed.body.plan.targetVersion).toBe('business-owner-policy-0');
    expect(computed.body.plan.affected.openRequestsTotal).toBeGreaterThanOrEqual(1);
    expect(computed.body.plan.affected.grantsTotal).toBeGreaterThanOrEqual(1);
    expect(computed.body.plan.steps).toHaveLength(5);
    expect(computed.body.plan.execution).toMatch(/never|code change/i);

    // Saving is idempotent per (capability, target version): a repeat
    // returns the same plan with saved:false, on a fresh database and on
    // a repeat run alike.
    const saved = await as(superAdmin).post('/api/admin/access-requests/policy/rollback-plans', {
      capability: 'business.own', targetVersion: 'business-owner-policy-0', note: 'Prepared ahead of the rename.',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.plan.targetVersion).toBe('business-owner-policy-0');

    const again = await as(superAdmin).post('/api/admin/access-requests/policy/rollback-plans', {
      capability: 'business.own', targetVersion: 'business-owner-policy-0',
    });
    expect(again.status).toBe(200);
    expect(again.body.saved).toBe(false);
    expect(again.body.plan.id).toBe(saved.body.plan.id);

    const listed = await as(superAdmin).get('/api/admin/access-requests/policy/business.own/rollback-plans');
    expect(listed.status).toBe(200);
    expect(listed.body.plans.some((p) => p.id === saved.body.plan.id)).toBe(true);

    const unknownTarget = await as(superAdmin).get('/api/admin/access-requests/policy/business.own/rollback-plan?targetVersion=business-owner-policy-99');
    expect(unknownTarget.status).toBe(404);
    const currentAsTarget = await as(superAdmin).get('/api/admin/access-requests/policy/business.own/rollback-plan?targetVersion=business-owner-policy-1');
    expect(currentAsTarget.status).toBe(400);

    // The plans table is append-only: an UPDATE is refused.
    await expect(pool.query(
      "UPDATE access_policy_rollback_plans SET note = 'edited' WHERE capability = 'business.own'",
    )).rejects.toThrow(/append-only/);
  });

  test('G17-B14: eligibility audit loads reviewers and grants once, same eligibility semantics', async () => {
    // Delegated-only admin: authority flows from the reviewer, who holds
    // review_access_requests globally.
    const delegatedAdmin = await newUser('delegated-reviewer', { role: 'admin' });
    await pool.query(
      `INSERT INTO delegation_grants (grantor_admin_id, grantee_admin_id, scopes, status, expires_at, created_by)
       VALUES ($1, $2, ARRAY['review_access_requests']::text[], 'active', NOW() + INTERVAL '1 day', $1)`,
      [reviewer, delegatedAdmin],
    );
    // Delegation from a grantor who no longer holds the permission
    // (scopedOut's direct grant is expired) confers nothing.
    const orphanDelegated = await newUser('orphan-delegated', { role: 'admin' });
    await pool.query(
      `INSERT INTO delegation_grants (grantor_admin_id, grantee_admin_id, scopes, status, expires_at, created_by)
       VALUES ($1, $2, ARRAY['review_access_requests']::text[], 'active', NOW() + INTERVAL '1 day', $1)`,
      [scopedOut, orphanDelegated],
    );
    // Regional-only direct grant: loadReviewer requires a global grant,
    // so this admin is not eligible.
    const regionalAdmin = await newUser('regional-reviewer', { role: 'admin' });
    const { rows: regionRows } = await pool.query(
      `INSERT INTO admin_regions (name, boundary_definition, created_by)
       VALUES ($1, '{}'::jsonb, $2) RETURNING id`,
      [`g17-b14-${crypto.randomUUID()}`, superAdmin],
    );
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at, region_id)
       VALUES ($1, $2, '["review_access_requests"]'::jsonb, NOW() + INTERVAL '1 day', $3)`,
      [superAdmin, regionalAdmin, regionRows[0].id],
    );
    // Both a direct global grant and a delegation: eligible, reported
    // with the deterministic 'direct' source.
    const bothAdmin = await newUser('both-reviewer', { role: 'admin' });
    await grantAdminPerm(bothAdmin, 'review_access_requests', superAdmin);
    await pool.query(
      `INSERT INTO delegation_grants (grantor_admin_id, grantee_admin_id, scopes, status, expires_at, created_by)
       VALUES ($1, $2, ARRAY['review_access_requests']::text[], 'active', NOW() + INTERVAL '1 day', $1)`,
      [reviewer, bothAdmin],
    );
    // A banned super_admin is not eligible for anything.
    const bannedSuper = await newUser('banned-super', { role: 'super_admin' });
    await pool.query('UPDATE users SET is_banned = TRUE WHERE id = $1', [bannedSuper]);

    // Count the queries the audit itself runs. The old implementation
    // scaled with capabilities x admins x permissions (hundreds here);
    // the batch load is a constant handful regardless of scope size.
    const policyManagement = require('../services/access/policyManagement');
    const originalQuery = pool.query.bind(pool);
    let queryCount = 0;
    pool.query = (...args) => { queryCount += 1; return originalQuery(...args); };
    let audit;
    try {
      audit = await policyManagement.auditEligibility({ id: superAdmin });
    } finally {
      pool.query = originalQuery;
    }
    expect(audit.capabilities).toHaveLength(10);
    expect(queryCount).toBeLessThanOrEqual(8);

    const helper = audit.capabilities.find((c) => c.capability === 'helper.offer_services');
    const eligibleById = new Map(helper.eligibleReviewers.map((r) => [r.id, r]));
    expect(eligibleById.get(delegatedAdmin)?.grantSource).toBe('delegated');
    expect(eligibleById.get(bothAdmin)?.grantSource).toBe('direct');
    expect(eligibleById.get(reviewer)?.grantSource).toBe('direct');
    expect(eligibleById.get(superAdmin)?.grantSource).toBe('super_admin');
    expect(eligibleById.has(orphanDelegated)).toBe(false);
    expect(eligibleById.has(regionalAdmin)).toBe(false);
    expect(eligibleById.has(bannedSuper)).toBe(false);
    expect(eligibleById.has(scopedOut)).toBe(false);
    // The delegation is scoped to one permission: no investor eligibility.
    const investor = audit.capabilities.find((c) => c.capability === 'investor.reporting');
    expect(investor.eligibleReviewers.some((r) => r.id === delegatedAdmin)).toBe(false);
    expect(investor.eligibleReviewers.some((r) => r.id === investorReviewer)).toBe(true);
  });

  test('G17-B17: concurrent record and save never 500, and a stale saved plan is flagged', async () => {
    // Concurrent recorders of the same version: exactly the sequential
    // idempotent answer, no unique-violation 500 for the losers.
    const records = await Promise.all(Array.from({ length: 5 }, () => as(superAdmin)
      .post('/api/admin/access-requests/policy/versions', { capability: 'franchise.operate' })));
    for (const res of records) expect(res.status).toBe(200);
    expect(new Set(records.map((r) => r.body.version.id)).size).toBe(1);
    expect(records.filter((r) => r.body.recorded).length).toBeLessThanOrEqual(1);

    await pool.query(
      `INSERT INTO access_policy_versions (capability, version, form, activation_requirements, recorded_by, note, recorded_at)
       VALUES ('franchise.operate', 'franchise-policy-0', '{"fields":[]}'::jsonb, '[]'::jsonb, $1, 'Pre-slice snapshot.', NOW() - INTERVAL '1 day')
       ON CONFLICT (capability, version) DO NOTHING`,
      [superAdmin],
    );
    const saves = await Promise.all(Array.from({ length: 5 }, () => as(superAdmin)
      .post('/api/admin/access-requests/policy/rollback-plans', {
        capability: 'franchise.operate', targetVersion: 'franchise-policy-0',
      })));
    for (const res of saves) expect(res.status).toBe(200);
    expect(new Set(saves.map((r) => r.body.plan.id)).size).toBe(1);
    expect(saves.filter((r) => r.body.saved).length).toBeLessThanOrEqual(1);
    for (const res of saves) {
      expect(res.body.stale).toBe(false);
      expect(res.body.plan.stale).toBe(false);
      expect(res.body.plan.liveCurrentVersion).toBe('franchise-policy-1');
    }

    // A plan saved against an older current version: re-saving returns
    // it flagged stale with the planned-at and version mismatch, never
    // as if it described the live version.
    await pool.query(
      `INSERT INTO access_policy_versions (capability, version, form, activation_requirements, recorded_by, note, recorded_at)
       VALUES ('franchise.operate', 'franchise-policy-0-stale-target', '{"fields":[]}'::jsonb, '[]'::jsonb, $1, 'Older snapshot.', NOW() - INTERVAL '3 days')
       ON CONFLICT (capability, version) DO NOTHING`,
      [superAdmin],
    );
    await pool.query(
      `INSERT INTO access_policy_rollback_plans (capability, target_version, current_version, plan, planned_by, note, planned_at)
       VALUES ('franchise.operate', 'franchise-policy-0-stale-target', 'franchise-policy-0', '{}'::jsonb, $1, 'Planned under the old version.', NOW() - INTERVAL '2 days')
       ON CONFLICT (capability, target_version) DO NOTHING`,
      [superAdmin],
    );
    const staleSave = await as(superAdmin).post('/api/admin/access-requests/policy/rollback-plans', {
      capability: 'franchise.operate', targetVersion: 'franchise-policy-0-stale-target',
    });
    expect(staleSave.status).toBe(200);
    expect(staleSave.body.saved).toBe(false);
    expect(staleSave.body.stale).toBe(true);
    expect(staleSave.body.plan.stale).toBe(true);
    expect(staleSave.body.plan.currentVersion).toBe('franchise-policy-0');
    expect(staleSave.body.plan.liveCurrentVersion).toBe('franchise-policy-1');
    expect(staleSave.body.plan.plannedAt).toBeTruthy();

    const listed = await as(superAdmin).get('/api/admin/access-requests/policy/franchise.operate/rollback-plans');
    expect(listed.status).toBe(200);
    const staleListed = listed.body.plans.find((pl) => pl.targetVersion === 'franchise-policy-0-stale-target');
    expect(staleListed.stale).toBe(true);
    const freshListed = listed.body.plans.find((pl) => pl.targetVersion === 'franchise-policy-0');
    expect(freshListed.stale).toBe(false);
  });
});
