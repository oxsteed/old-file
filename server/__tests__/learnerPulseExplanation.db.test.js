'use strict';

// Group 16 Slice 5 (G16-B10, item 832): Pulse XP total must agree
// between the explanation and the milestone dashboard.
//
// `loadPulseExplanation` summed only the newest 100 XP events
// (LIMIT 100) while the milestone dashboard uses an uncapped
// SUM(xp_awarded), so a learner with more than 100 XP events saw
// two different totals. This suite pins the fix: with 150 events
// the explanation total equals the dashboard total.
//
// Explicit opt-in to a disposable synthetic database; never load
// .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerPlanGrowth.db.test.js. The
// gate accepts the shared test database and the per-slice
// disposable databases (credit_statement_test_g16_*), so the suite
// runs both in CI and in an isolated slice worktree.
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

test('learner pulse explanation DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('pulse XP total agrees between explanation and dashboard', () => {
  let pool;
  let app;
  let learnerUser;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Test', 'Fixture', 'customer', TRUE, TRUE, TRUE)`,
      [id, `learn-g16s5-pulse-${id}@example.invalid`],
    );
    learnerUser = { id, email: `learn-g16s5-pulse-${id}@example.invalid` };
    // 150 XP events at 10 XP each: past the old LIMIT 100 cap.
    const values = [];
    const params = [];
    for (let i = 0; i < 150; i += 1) {
      const base = i * 3 + 1;
      params.push(`($${base}, 'learn_guide_completion', 'learn', $${base + 1}, 10, $${base + 2})`);
      values.push(learnerUser.id, `pulse-guide-${i}`, JSON.stringify({ guide_id: `pulse-guide-${i}`, difficulty: 'Easy' }));
    }
    await pool.query(
      `INSERT INTO pulse_score_events (user_id, event_type, source, source_id, xp_awarded, metadata)
       VALUES ${params.join(', ')}`,
      values,
    );
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DELETE FROM pulse_score_events WHERE user_id = $1`, [learnerUser.id]);
    await pool.end();
  });

  test('G16-B10: with >100 XP events the explanation total equals the uncapped dashboard total', async () => {
    const explanation = await auth(request(app).get('/api/learn/learner/growth/pulse-score'), learnerUser);
    expect(explanation.status).toBe(200);
    expect(explanation.body.xp.total).toBe(1500);
    expect(explanation.body.xp.eventCount).toBe(150);
    // The event list stays capped at the newest 100 for display; only
    // the totals must be uncapped.
    expect(explanation.body.xp.events).toHaveLength(100);

    const milestones = await auth(request(app).get('/api/learn/learner/growth/milestones'), learnerUser);
    expect(milestones.status).toBe(200);
    expect(milestones.body.summary.totalXp).toBe(1500);
    expect(explanation.body.xp.total).toBe(milestones.body.summary.totalXp);
  });
});
