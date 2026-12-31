'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 5 (G16-A5, item 804): prerequisites admin UI —
// server contract.
//
// The admin prerequisites API already existed, but no admin page
// called it. The editor in LearnMentorsAdmin.jsx calls these three
// routes through the real router (authenticate + requireAdmin +
// requirePermission('moderate_content')); this suite pins that
// exact contract end to end: list, add (including the idempotent
// duplicate and the cycle refusal the editor surfaces), and remove.
//
// Explicit opt-in to a disposable synthetic database; never load
// .env. The real learn router is mounted (supertest + real auth
// tokens). The gate accepts the shared test database and the
// per-slice disposable databases (credit_statement_test_g16_*).
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && /^\/credit_statement_test/.test(u.pathname);
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

// Real seeded plumbing guides (migration 627).
const FAUCET = 'fix-leaky-faucet';
const DRAIN = 'unclog-drain';
const TOILET = 'fix-running-toilet';

test('learner prerequisites admin DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('prerequisites admin API through the real router', () => {
  let pool;
  let app;
  let adminUser;
  let learnerUser;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn-g16s5-prereq-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    adminUser = await makeUser('Admin', 'super_admin');
    learnerUser = await makeUser('Learner');
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(
      `DELETE FROM learn_guide_prerequisites WHERE guide_id IN ($1, $2, $3)`,
      [FAUCET, DRAIN, TOILET],
    );
    await pool.end();
  });

  test('G16-A5: the editor round-trips list, add, duplicate, cycle refusal, and remove', async () => {
    // A non-admin cannot reach the editor endpoints at all.
    const gated = await auth(
      request(app).get(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      learnerUser,
    );
    expect(gated.status).toBe(403);

    // The editor starts from an empty list.
    const empty = await auth(
      request(app).get(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      adminUser,
    );
    expect(empty.status).toBe(200);
    expect(empty.body.guideId).toBe(TOILET);
    expect(empty.body.prerequisites).toEqual([]);

    // Add faucet, then drain, as prerequisites of the toilet guide.
    const added = await auth(
      request(app).post(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      adminUser,
    ).send({ prerequisite_guide_id: FAUCET });
    expect(added.status).toBe(201);
    expect(added.body.prerequisite.prerequisiteGuideId).toBe(FAUCET);
    const addedDrain = await auth(
      request(app).post(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      adminUser,
    ).send({ prerequisite_guide_id: DRAIN });
    expect(addedDrain.status).toBe(201);

    // The list the editor renders shows both, with titles.
    const listed = await auth(
      request(app).get(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      adminUser,
    );
    expect(listed.status).toBe(200);
    expect(listed.body.prerequisites.map((p) => p.id)).toEqual([FAUCET, DRAIN]);
    expect(listed.body.prerequisites.every((p) => typeof p.title === 'string' && p.title.length > 0)).toBe(true);

    // A duplicate add is an idempotent 200, not an error row.
    const dup = await auth(
      request(app).post(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      adminUser,
    ).send({ prerequisite_guide_id: FAUCET });
    expect(dup.status).toBe(200);
    expect(dup.body.alreadyExists).toBe(true);

    // The reverse edge would close a cycle; the editor surfaces this
    // 409 text instead of adding it.
    const cycle = await auth(
      request(app).post(`/api/learn/admin/guides/${FAUCET}/prerequisites`),
      adminUser,
    ).send({ prerequisite_guide_id: TOILET });
    expect(cycle.status).toBe(409);
    expect(cycle.body.code).toBe('prerequisite_cycle');

    // Remove one relation; the other stays.
    const removed = await auth(
      request(app).delete(`/api/learn/admin/guides/${TOILET}/prerequisites/${DRAIN}`),
      adminUser,
    );
    expect(removed.status).toBe(200);
    const after = await auth(
      request(app).get(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      adminUser,
    );
    expect(after.body.prerequisites.map((p) => p.id)).toEqual([FAUCET]);

    // Removing a relation that is not there is a 404.
    const missing = await auth(
      request(app).delete(`/api/learn/admin/guides/${TOILET}/prerequisites/${DRAIN}`),
      adminUser,
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('prerequisite_not_found');

    // Clean up the remaining relation so the suite leaves no rows.
    const removedLast = await auth(
      request(app).delete(`/api/learn/admin/guides/${TOILET}/prerequisites/${FAUCET}`),
      adminUser,
    );
    expect(removedLast.status).toBe(200);
  });

  test('A17: a concurrent unpublish cannot gain a prerequisite edge', async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const guideId = `a17-guide-${suffix}`;
    const prereqId = `a17-prereq-${suffix}`;
    await pool.query(
      `INSERT INTO learn_guides (id, title, category, status) VALUES
         ($1, 'A17 guide', 'test', 'published'),
         ($2, 'A17 prerequisite', 'test', 'published')`,
      [guideId, prereqId],
    );
    const unpublisher = await pool.connect();
    try {
      // Unpublish the prerequisite in an open transaction: the row lock
      // is held and the draft status is not yet visible to readers.
      await unpublisher.query('BEGIN');
      await unpublisher.query(
        `UPDATE learn_guides SET status = 'draft' WHERE id = $1`,
        [prereqId],
      );
      const addPromise = auth(
        request(app).post(`/api/learn/admin/guides/${guideId}/prerequisites`),
        adminUser,
      ).send({ prerequisite_guide_id: prereqId });
      // Give the add time to reach the share lock, then commit the
      // unpublish. The add must then refuse instead of inserting an
      // edge to a draft guide.
      await new Promise((resolve) => { setTimeout(resolve, 500); });
      await unpublisher.query('COMMIT');
      const added = await addPromise;
      expect(added.status).toBe(400);
      const { rows } = await pool.query(
        `SELECT 1 FROM learn_guide_prerequisites WHERE guide_id = $1 AND prerequisite_guide_id = $2`,
        [guideId, prereqId],
      );
      expect(rows).toEqual([]);
    } finally {
      await unpublisher.query('ROLLBACK').catch(() => {});
      unpublisher.release();
      await pool.query(
        `DELETE FROM learn_guide_prerequisites WHERE guide_id = $1`,
        [guideId],
      );
      await pool.query(`DELETE FROM learn_guides WHERE id IN ($1, $2)`, [guideId, prereqId]);
    }
  });
});
