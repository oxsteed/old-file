'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

/**
 * Disposable-DB behavior tests for the Item 750 snapshot approval workflow
 * (D-808/D-809/D-810).
 *
 * These run against the disposable `credit_statement_test` database only
 * (same convention as statementAdmin.db.test.js): real migrations, real
 * grant rows, real audit chain. They prove:
 *   (a) existing (pre-approval) snapshot rows read as pending;
 *   (b) approve records the approver and timestamp in the same transaction
 *       as the status change, and writes the admin audit row;
 *   (c) a second decision on a decided snapshot is 409, never a duplicate
 *       audit row;
 *   (d) rejection needs a reason and stores it;
 *   (e) an admin without manage_financials gets 403, an unknown id 404;
 *   (f) the credit archive list and detail surface the approval state.
 *
 * Run with e.g.
 *   STATEMENT_JOB_TEST_DATABASE_URL=<redacted>
 *     npx jest __tests__/statementSnapshotApproval.db.test.js
 * Without it, the DB describes skip (fail closed) instead of touching a DB.
 */

jest.unmock('pg');

const crypto = require('crypto');

const { disposableDatabaseOptIn, isDisposableDatabase, assertMigratedSchema } = require('./helpers/statementTestDatabase');
const RAW_URL = disposableDatabaseOptIn('STATEMENT_JOB_TEST_DATABASE_URL');
const DISPOSABLE_URL = RAW_URL;

const CAN_RUN_DB = isDisposableDatabase(DISPOSABLE_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable credit_statement_test database', () => {
  if (!CAN_RUN_DB) {
    // eslint-disable-next-line no-console
    console.log('statementSnapshotApproval DB tests skipped: set STATEMENT_JOB_TEST_DATABASE_URL to the disposable credit_statement_test database to run them');
  }
  expect(isDisposableDatabase('postgresql://postgres@127.0.0.1:54329/credit_statement_test?sslmode=disable')).toBe(true);
  expect(isDisposableDatabase('postgresql://testuser:testpass@localhost:5432/testdb')).toBe(false);
  expect(isDisposableDatabase(DISPOSABLE_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
process.env.DATABASE_URL = DISPOSABLE_URL;
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'error';
}

const pool = require('../db');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const tokenRevocationService = require('../services/tokenRevocationService');
const statementAdmin = require('../routes/statementAdmin');
const createStatementArchiveRouter = require('../routes/statementArchive');

const ADMIN_VIEWER = 'a0a0a0a0-0000-4000-8000-000000000001';
const ADMIN_APPROVER = 'a0a0a0a0-0000-4000-8000-000000000003';
const ADMIN_APPROVER_2 = 'a0a0a0a0-0000-4000-8000-000000000004';
const GRANTOR = 'a0a0a0a0-0000-4000-8000-000000000099';
const CUSTOMER_A = 'c0c0c0c0-0000-4000-8000-00000000000a';

const SNAPSHOT_A = 'd1d1d1d1-0000-4000-8000-000000000a01';
const SNAPSHOT_B = 'd1d1d1d1-0000-4000-8000-000000000a02';
const SNAPSHOT_C = 'd1d1d1d1-0000-4000-8000-000000000a03';
const SNAPSHOT_D = 'd1d1d1d1-0000-4000-8000-000000000a04';
const DOCUMENT_D = 'd2d2d2d2-0000-4000-8000-000000000a04';
// G14-B1 (D-843): snapshots E/F back the amendment-guard tests. E carries a
// live proposal; F carries a published version. DOCUMENT_F is the issued
// original the version references.
const SNAPSHOT_E = 'd1d1d1d1-0000-4000-8000-000000000a05';
const SNAPSHOT_F = 'd1d1d1d1-0000-4000-8000-000000000a06';
const DOCUMENT_F = 'd2d2d2d2-0000-4000-8000-000000000a06';
const PROPOSAL_E = 'e3e3e3e3-0000-4000-8000-000000000a05';
const PROPOSAL_F = 'e3e3e3e3-0000-4000-8000-000000000a06';
const VERSION_F = 'f4f4f4f4-0000-4000-8000-000000000a06';
const PROPOSAL_D = 'e3e3e3e3-0000-4000-8000-000000000a04';
const VERSION_D = 'f4f4f4f4-0000-4000-8000-000000000a04';
const HASH_64 = crypto.createHash('sha256').update('snapshot-750-fixture').digest('hex');
// verifyDocument requires document.contentHash === content_hash ===
// hashDocument(document): build the fixture body the same way the service
// hashes it (stable key-sorted JSON, contentHash excluded from the hash).
const DOC_BODY = { marker: 'snapshot-750-archive' };
function stableJson(value) {
  return Array.isArray(value) ? value.map(stableJson)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableJson(value[key])])) : value;
}
const DOC_HASH = crypto.createHash('sha256').update(JSON.stringify(stableJson(DOC_BODY))).digest('hex');
const DOC_JSON = JSON.stringify({ ...DOC_BODY, contentHash: DOC_HASH });

function bearer(userId, role = 'admin') {
  return `Bearer ${jwt.sign({ id: userId, role, typ: 'access', sid: 'test-session' }, process.env.JWT_SECRET, { algorithm: 'HS256' })}`;
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin/statements', statementAdmin);
  app.use('/api/statement-archive', createStatementArchiveRouter());
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    res.status(err.statusCode || 500).json({ code: err.code || 'internal_error' });
  });
  return app;
}

async function seedSnapshot(id, issuanceKey, accountId = 4243, periodFrom = '2026-10-01', periodTo = '2026-10-31') {
  const { rows: [row] } = await pool.query(
    `INSERT INTO statement_snapshots
       (id, issuance_key, product, account_id, currency_code, period_from, period_to,
        cutoff_at, schema_version, row_count, total_credits_minor, total_debits_minor,
        opening_minor, closing_minor, source_hash, chunk_count, created_at)
     VALUES ($1, $2, 'oxsteed', $3, 'USD', $5, $6,
             '2026-10-31T23:59:59.000Z', 1, 3, 1000, 400, 5000, 5600, $4, 1, NOW())
     ON CONFLICT (issuance_key) DO NOTHING
     RETURNING *`,
    [id, issuanceKey, accountId, HASH_64, periodFrom, periodTo]);
  if (row) return row;
  const { rows: [existing] } = await pool.query(
    'SELECT * FROM statement_snapshots WHERE issuance_key = $1', [issuanceKey]);
  return existing;
}

ddescribe('statement snapshot approval on the disposable database', () => {
  let snapA; let snapB; let snapC; let snapD;

  beforeAll(async () => {
    tokenRevocationService.isRevoked.mockResolvedValue(false);

    await assertMigratedSchema(pool);
    for (const [id, role] of [
      [ADMIN_VIEWER, 'admin'],
      [ADMIN_APPROVER, 'admin'],
      [ADMIN_APPROVER_2, 'super_admin'],
      [GRANTOR, 'super_admin'],
      [CUSTOMER_A, 'customer'],
    ]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
         VALUES ($1, $2, 'synthetic-unusable-hash', 'Stmt', 'Fixture', $3, TRUE, TRUE, TRUE, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET totp_enabled = TRUE, role = EXCLUDED.role, email=EXCLUDED.email, phone=EXCLUDED.phone, email_encrypted=EXCLUDED.email_encrypted, email_blind_index=EXCLUDED.email_blind_index, phone_encrypted=EXCLUDED.phone_encrypted, phone_blind_index=EXCLUDED.phone_blind_index`, [id, `${id}@example.invalid`, role, ...fixtureContactParams(id,`${id}@example.invalid`)]);
    }

    await pool.query('DELETE FROM admin_permission_grants WHERE grantee_id = ANY($1)',
      [[ADMIN_VIEWER, ADMIN_APPROVER, ADMIN_APPROVER_2]]);
    const grant = async (grantee, permissions) => {
      await pool.query(
        `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
         VALUES ($1, $2, $3::jsonb, NOW() + interval '1 day')`, [GRANTOR, grantee, JSON.stringify(permissions)]);
    };
    await grant(ADMIN_VIEWER, ['view_financials']);
    await grant(ADMIN_APPROVER, ['view_financials', 'manage_financials']);
    await grant(ADMIN_APPROVER_2, ['view_financials', 'manage_financials']);

    // Three pending snapshots, one per decision path. Keys are unique to
    // this suite (account 4243, October 2026) so other suites sharing the
    // disposable DB never collide.
    snapA = await seedSnapshot(SNAPSHOT_A,
      `stmt:v1:oxsteed:4243:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`);
    snapB = await seedSnapshot(SNAPSHOT_B,
      `stmt:v1:oxsteed:4244:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`, 4244);
    snapC = await seedSnapshot(SNAPSHOT_C,
      `stmt:v1:oxsteed:4245:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`, 4245);
    // Snapshot D backs the archive test: its issued original is seeded with
    // the correct content hash from the start (issued documents are
    // immutable, so a wrong-hash row can never be repaired in place).
    snapD = await seedSnapshot(SNAPSHOT_D,
      `stmt:v1:oxsteed:4246:USD:2026-11-01:2026-11-30:${CUSTOMER_A}`, 4246, '2026-11-01', '2026-11-30');
    // G14-B1 (D-843): snapshots E/F back the amendment-guard tests.
    const snapE = await seedSnapshot(SNAPSHOT_E,
      `stmt:v1:oxsteed:4247:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`, 4247);
    const snapF = await seedSnapshot(SNAPSHOT_F,
      `stmt:v1:oxsteed:4248:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`, 4248);
    // Reset any decision a previous run of this suite recorded, so reruns
    // are idempotent. The approval columns are plain data (no immutability
    // trigger), unlike issued documents. created_at is refreshed too: the
    // admin list orders newest first and pages at 50, and a full-suite run
    // leaves hundreds of pending snapshots behind, so fixtures created in
    // an earlier run would otherwise fall off page 1.
    await pool.query(
      `UPDATE statement_snapshots
          SET approval_status = 'pending', decided_by = NULL, decided_at = NULL,
              decision_reason = NULL, created_at = NOW()
        WHERE id = ANY($1)`,
      [[snapA.id, snapB.id, snapC.id, snapD.id, snapE.id, snapF.id]]);
    // The G14-B1 tests seed amendment proposals/versions with
    // ON CONFLICT DO NOTHING, so a previous run's published version for
    // D would still supersede it here and (g)'s approve would 409.
    // Reset the amendment rows for the suite's issuance keys too. The
    // versions table is immutable by trigger, so the cleanup disables
    // that one trigger, deletes, and re-enables it — test-only DDL on
    // the disposable DB; the trigger is never left disabled.
    await pool.query(`ALTER TABLE statement_amendment_versions DISABLE TRIGGER statement_amendment_versions_immutable`);
    try {
      await pool.query(
        `DELETE FROM statement_amendment_versions
          WHERE proposal_id IN (
            SELECT id FROM statement_amendment_proposals
            WHERE issuance_key = ANY($1))`,
        [[`stmt:v1:oxsteed:4246:USD:2026-11-01:2026-11-30:${CUSTOMER_A}`,
          `stmt:v1:oxsteed:4247:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`,
          `stmt:v1:oxsteed:4248:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`]]);
      await pool.query(
        `DELETE FROM statement_amendment_proposals WHERE issuance_key = ANY($1)`,
        [[`stmt:v1:oxsteed:4246:USD:2026-11-01:2026-11-30:${CUSTOMER_A}`,
          `stmt:v1:oxsteed:4247:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`,
          `stmt:v1:oxsteed:4248:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`]]);
    } finally {
      await pool.query(`ALTER TABLE statement_amendment_versions ENABLE TRIGGER statement_amendment_versions_immutable`);
    }

    // The issued original behind snapshot D, so the archive list/detail can
    // surface its approval state.
    await pool.query(
      `INSERT INTO credit_statement_documents
         (id, customer_id, product, account_id, currency_code, period_from, period_to,
          generated_at, document, content_hash)
       VALUES ($1, $2, 'oxsteed', 4246, 'USD', '2026-11-01', '2026-11-30',
               NOW(), $3::jsonb, $4)
       ON CONFLICT (customer_id, product, account_id, currency_code, period_from, period_to)
       DO NOTHING`,
      [DOCUMENT_D, CUSTOMER_A, DOC_JSON, DOC_HASH]);
    // G14-B1 (D-843): the issued original behind snapshot F, so a published
    // version can reference it.
    await pool.query(
      `INSERT INTO credit_statement_documents
         (id, customer_id, product, account_id, currency_code, period_from, period_to,
          generated_at, document, content_hash)
       VALUES ($1, $2, 'oxsteed', 4248, 'USD', '2026-10-01', '2026-10-31',
               NOW(), $3::jsonb, $4)
       ON CONFLICT (customer_id, product, account_id, currency_code, period_from, period_to)
       DO NOTHING`,
      [DOCUMENT_F, CUSTOMER_A, DOC_JSON, DOC_HASH]);
  }, 60000);

  afterAll(async () => {
    await pool.end();
  });

  test('(a) existing rows read as pending in the admin list', async () => {
    const res = await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?limit=200')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(200);
    const found = (res.body.items || []).filter((item) => [SNAPSHOT_A, SNAPSHOT_B, SNAPSHOT_C].includes(item.id));
    expect(found).toHaveLength(3);
    for (const item of found) {
      expect(item.approval.status).toBe('pending');
      expect(item.approval.decidedBy).toBeNull();
      expect(item.approval.decidedAt).toBeNull();
    }
  });

  test('(b) approve records approver and timestamp, plus the audit row', async () => {
    const res = await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_A}/approve`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({ reason: 'numbers reconcile' })
      .expect(200);
    expect(res.body.snapshot.approval.status).toBe('approved');
    expect(res.body.snapshot.approval.decidedBy).toBe(ADMIN_APPROVER);
    expect(res.body.snapshot.approval.decidedAt).toBeTruthy();
    expect(res.body.snapshot.approval.decisionReason).toBe('numbers reconcile');

    const { rows } = await pool.query(
      'SELECT approval_status, decided_by, decided_at FROM statement_snapshots WHERE id = $1', [SNAPSHOT_A]);
    expect(rows[0].approval_status).toBe('approved');
    expect(rows[0].decided_by).toBe(ADMIN_APPROVER);
    expect(rows[0].decided_at).toBeTruthy();

    const { rows: audit } = await pool.query(
      "SELECT action, target_id FROM admin_audit_log WHERE action = 'statement.snapshot.approved' AND target_id = $1",
      [SNAPSHOT_A]);
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });

  test('(c) a second decision on a decided snapshot is 409, with no duplicate audit row', async () => {
    const before = await pool.query(
      "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE action = 'statement.snapshot.approved' AND target_id = $1",
      [SNAPSHOT_A]);
    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_A}/approve`)
      .set('Authorization', bearer(ADMIN_APPROVER_2))
      .send({})
      .expect(409);
    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_A}/reject`)
      .set('Authorization', bearer(ADMIN_APPROVER_2))
      .send({ reason: 'too late' })
      .expect(409);
    const after = await pool.query(
      "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE action = 'statement.snapshot.approved' AND target_id = $1",
      [SNAPSHOT_A]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  test('(d) rejection needs a reason and stores it', async () => {
    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_B}/reject`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({})
      .expect(400);
    const res = await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_B}/reject`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({ reason: 'closing does not reconcile' })
      .expect(200);
    expect(res.body.snapshot.approval.status).toBe('rejected');
    expect(res.body.snapshot.approval.decidedBy).toBe(ADMIN_APPROVER);
    expect(res.body.snapshot.approval.decisionReason).toBe('closing does not reconcile');
  });

  test('(e) admission: view-only admin gets 403, unknown id 404, bad id 400', async () => {
    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_C}/approve`)
      .set('Authorization', bearer(ADMIN_VIEWER))
      .send({})
      .expect(403);
    await request(buildApp())
      .post('/api/admin/statements/ops/snapshots/11111111-1111-4111-8111-111111111111/approve')
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({})
      .expect(404);
    await request(buildApp())
      .post('/api/admin/statements/ops/snapshots/not-a-uuid/approve')
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({})
      .expect(400);
    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_C}/approve`)
      .send({})
      .expect(401);
  });

  test('(f) list filters by status', async () => {
    const approved = await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?status=approved&limit=200')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(200);
    expect(approved.body.items.map((item) => item.id)).toContain(SNAPSHOT_A);
    expect(approved.body.items.map((item) => item.id)).not.toContain(SNAPSHOT_C);
    const rejected = await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?status=rejected&limit=200')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(200);
    expect(rejected.body.items.map((item) => item.id)).toContain(SNAPSHOT_B);
    const pending = await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?status=pending&limit=200')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(200);
    expect(pending.body.items.map((item) => item.id)).toContain(SNAPSHOT_C);
    expect(pending.body.items.map((item) => item.id)).not.toContain(SNAPSHOT_A);
    await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?status=nope')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(400);
  });

  test('(g) the credit archive list and detail surface the approval state', async () => {
    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_D}/approve`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({})
      .expect(200);
    const list = await request(buildApp())
      .get('/api/statement-archive/archive?product=oxsteed&accountId=4246')
      .set('Authorization', bearer(CUSTOMER_A, 'customer'))
      .expect(200);
    const item = (list.body.items || []).find((entry) => entry.id === DOCUMENT_D);
    expect(item).toBeTruthy();
    expect(item.snapshotApproval.status).toBe('approved');
    expect(item.snapshotApproval.decidedBy).toBe(ADMIN_APPROVER);

    const detail = await request(buildApp())
      .get(`/api/statement-archive/archive/${DOCUMENT_D}`)
      .set('Authorization', bearer(CUSTOMER_A, 'customer'))
      .expect(200);
    expect(detail.body.document.snapshotApproval.status).toBe('approved');
  });

  test('(h) G14-B1: approve with a live amendment proposal is 409, no audit row', async () => {
    await pool.query(
      `INSERT INTO statement_amendment_proposals
         (id, issuance_key, product, account_id, currency_code, period_from, period_to,
          document_id, reason, status, proposed_by, proposed_at)
       VALUES ($1, $2, 'oxsteed', 4247, 'USD', '2026-10-01', '2026-10-31',
               NULL, 'fixture correction in flight', 'proposed', $3, NOW())
       ON CONFLICT (id) DO NOTHING`,
      [PROPOSAL_E, `stmt:v1:oxsteed:4247:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`, ADMIN_APPROVER]);
    const res = await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_E}/approve`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({})
      .expect(409);
    expect(res.body.code).toBe('statement_snapshot_amendment_pending');
    const { rows } = await pool.query(
      'SELECT approval_status FROM statement_snapshots WHERE id = $1', [SNAPSHOT_E]);
    expect(rows[0].approval_status).toBe('pending');
    const { rows: audit } = await pool.query(
      "SELECT action FROM admin_audit_log WHERE action LIKE 'statement.snapshot.%' AND target_id = $1",
      [SNAPSHOT_E]);
    expect(audit).toHaveLength(0);
    // The admin list carries the pending-amendment context for the row.
    const list = await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?status=pending&limit=200')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(200);
    const row = (list.body.items || []).find((item) => item.id === SNAPSHOT_E);
    expect(row).toBeTruthy();
    expect(row.amendment.pending).toBe(true);
    expect(row.amendment.superseded).toBe(false);
    expect(row.approval.amendmentPending).toBe(true);
  });

  test('(i) G14-B1: approve after a published amendment version is 409', async () => {
    await pool.query(
      `INSERT INTO statement_amendment_proposals
         (id, issuance_key, product, account_id, currency_code, period_from, period_to,
          document_id, reason, status, proposed_by, proposed_at, decided_by, decided_at)
       VALUES ($1, $2, 'oxsteed', 4248, 'USD', '2026-10-01', '2026-10-31',
               $3, 'fixture correction published', 'approved', $4, NOW(), $5, NOW())
       ON CONFLICT (id) DO NOTHING`,
      [PROPOSAL_F, `stmt:v1:oxsteed:4248:USD:2026-10-01:2026-10-31:${CUSTOMER_A}`,
        DOCUMENT_F, ADMIN_APPROVER, ADMIN_APPROVER_2]);
    await pool.query(
      `INSERT INTO statement_amendment_versions
         (id, original_document_id, proposal_id, revision_number, amendment_type, presentation,
          document, content_hash, prior_version_closing_minor, revised_closing_minor,
          continuity_status, created_at)
       VALUES ($1, $2, $3, 1, 'clerical', 'restated', '{}'::jsonb, $4, 5600, 5500, 'continuous', NOW())
       ON CONFLICT (id) DO NOTHING`,
      [VERSION_F, DOCUMENT_F, PROPOSAL_F, HASH_64]);
    const res = await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_F}/approve`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({})
      .expect(409);
    expect(res.body.code).toBe('statement_snapshot_superseded');
    const { rows } = await pool.query(
      'SELECT approval_status FROM statement_snapshots WHERE id = $1', [SNAPSHOT_F]);
    expect(rows[0].approval_status).toBe('pending');
    const { rows: audit } = await pool.query(
      "SELECT action FROM admin_audit_log WHERE action LIKE 'statement.snapshot.%' AND target_id = $1",
      [SNAPSHOT_F]);
    expect(audit).toHaveLength(0);
  });

  test('(j) G14-B1: an approved snapshot superseded after approval surfaces as superseded', async () => {
    // Snapshot D was approved in (g); publish a version for its issuance
    // afterwards. The archive pill payload and the admin list must both say
    // the attestation no longer covers the current numbers.
    await pool.query(
      `INSERT INTO statement_amendment_proposals
         (id, issuance_key, product, account_id, currency_code, period_from, period_to,
          document_id, reason, status, proposed_by, proposed_at, decided_by, decided_at)
       VALUES ($1, $2, 'oxsteed', 4246, 'USD', '2026-11-01', '2026-11-30',
               $3, 'fixture correction published after approval', 'approved', $4, NOW(), $5, NOW())
       ON CONFLICT (id) DO NOTHING`,
      [PROPOSAL_D, `stmt:v1:oxsteed:4246:USD:2026-11-01:2026-11-30:${CUSTOMER_A}`,
        DOCUMENT_D, ADMIN_APPROVER, ADMIN_APPROVER_2]);
    await pool.query(
      `INSERT INTO statement_amendment_versions
         (id, original_document_id, proposal_id, revision_number, amendment_type, presentation,
          document, content_hash, prior_version_closing_minor, revised_closing_minor,
          continuity_status, created_at)
       VALUES ($1, $2, $3, 1, 'clerical', 'restated', '{}'::jsonb, $4, 5600, 5500, 'continuous', NOW())
       ON CONFLICT (id) DO NOTHING`,
      [VERSION_D, DOCUMENT_D, PROPOSAL_D, HASH_64]);
    const list = await request(buildApp())
      .get('/api/statement-archive/archive?product=oxsteed&accountId=4246')
      .set('Authorization', bearer(CUSTOMER_A, 'customer'))
      .expect(200);
    const item = (list.body.items || []).find((entry) => entry.id === DOCUMENT_D);
    expect(item).toBeTruthy();
    expect(item.snapshotApproval.status).toBe('approved');
    expect(item.snapshotApproval.superseded).toBe(true);
    const adminList = await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?status=approved&limit=200')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(200);
    const row = (adminList.body.items || []).find((entry) => entry.id === SNAPSHOT_D);
    expect(row).toBeTruthy();
    expect(row.amendment.superseded).toBe(true);
    expect(row.approval.superseded).toBe(true);
  });

  test('(k) G14-B5: the decider reads as a name, not a bare UUID, in the decide response, the admin list, and the archive', async () => {
    // Snapshot C is still pending: approve it as the second approver.
    const decided = await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${SNAPSHOT_C}/approve`)
      .set('Authorization', bearer(ADMIN_APPROVER_2))
      .send({})
      .expect(200);
    expect(decided.body.snapshot.approval.status).toBe('approved');
    expect(decided.body.snapshot.approval.decidedBy).toBe(ADMIN_APPROVER_2);
    expect(decided.body.snapshot.approval.decidedByName).toBe('Stmt Fixture');
    // The admin list names the decider of the snapshot approved in (b).
    const adminList = await request(buildApp())
      .get('/api/admin/statements/ops/snapshots?status=approved&limit=200')
      .set('Authorization', bearer(ADMIN_VIEWER))
      .expect(200);
    const approvedA = (adminList.body.items || []).find((item) => item.id === SNAPSHOT_A);
    expect(approvedA).toBeTruthy();
    expect(approvedA.approval.decidedBy).toBe(ADMIN_APPROVER);
    expect(approvedA.approval.decidedByName).toBe('Stmt Fixture');
    // The archive item approved in (g) names its decider too.
    const list = await request(buildApp())
      .get('/api/statement-archive/archive?product=oxsteed&accountId=4246')
      .set('Authorization', bearer(CUSTOMER_A, 'customer'))
      .expect(200);
    const item = (list.body.items || []).find((entry) => entry.id === DOCUMENT_D);
    expect(item).toBeTruthy();
    expect(item.snapshotApproval.decidedBy).toBe(ADMIN_APPROVER);
    expect(item.snapshotApproval.decidedByName).toBe('Stmt Fixture');
  });

  test('(l) G14-B12: a snapshot decision notifies the snapshot\'s account owner, approved and rejected', async () => {
    // A real account owner: a fresh user with a customer_wallet account,
    // so the decision resolves the owner from snapshot.account_id.
    const ownerId = crypto.randomUUID();
    const ownerEmail = `${ownerId}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled,
                          email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'synthetic-unusable-hash', 'Snap', 'Owner', 'customer', TRUE, TRUE, TRUE, $3, $4, $5, $6)`,
      [ownerId, ownerEmail, ...fixtureContactParams(ownerId, ownerEmail)],
    );
    const { rows: [account] } = await pool.query(
      `INSERT INTO oxsteed_credit_accounts (account_type, customer_id, currency_code)
       VALUES ('customer_wallet', $1, 'USD') RETURNING id`,
      [ownerId],
    );
    const accountId = Number(account.id);
    const snapApproved = await seedSnapshot(crypto.randomUUID(),
      `stmt:v1:oxsteed:${accountId}:USD:2026-10-01:2026-10-31:${ownerId}`, accountId);
    const snapRejected = await seedSnapshot(crypto.randomUUID(),
      `stmt:v1:oxsteed:${accountId}:USD:2026-11-01:2026-11-30:${ownerId}`, accountId, '2026-11-01', '2026-11-30');

    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${snapApproved.id}/approve`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({})
      .expect(200);
    const { rows: [approvedNote] } = await pool.query(
      `SELECT title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'statement_snapshot_decided'
        ORDER BY created_at DESC LIMIT 1`,
      [ownerId],
    );
    expect(approvedNote).toBeTruthy();
    expect(approvedNote.title).toBeTruthy();
    expect(approvedNote.body).toMatch(/approved/);
    expect(approvedNote.data.decision).toBe('approved');
    expect(approvedNote.data.params.decision).toBe('approved');
    expect(approvedNote.data.issuanceKey).toBe(snapApproved.issuance_key);

    await request(buildApp())
      .post(`/api/admin/statements/ops/snapshots/${snapRejected.id}/reject`)
      .set('Authorization', bearer(ADMIN_APPROVER))
      .send({ reason: 'numbers do not reconcile' })
      .expect(200);
    const { rows: [rejectedNote] } = await pool.query(
      `SELECT title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'statement_snapshot_decided'
        ORDER BY created_at DESC LIMIT 1`,
      [ownerId],
    );
    expect(rejectedNote).toBeTruthy();
    expect(rejectedNote.body).toMatch(/declined/);
    expect(rejectedNote.data.decision).toBe('rejected');
    expect(rejectedNote.data.params.decision).toBe('denied');

    // The fixture customer owns no resolvable account, so the decisions
    // on the suite's other snapshots notify nobody.
    const { rows: [strangerCount] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM notifications
        WHERE user_id = $1 AND type = 'statement_snapshot_decided'`,
      [CUSTOMER_A],
    );
    expect(strangerCount.n).toBe(0);
  });
});
