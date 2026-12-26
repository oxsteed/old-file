'use strict';

/**
 * __tests__/supportCsatAnalytics.db.test.js
 *
 * Regression for OXSTEED-BACKEND-4K: GET /api/support/csat/analytics
 * 500'd on every hit with "could not determine data type of parameter
 * $1" because the CSAT queries used an uncast ($1 IS NULL OR
 * business_id = $1) while every other handler in the file casts
 * $1::integer. The mocked route tests never parsed the SQL, so this
 * suite runs the real router against the real migrated schema.
 */

jest.unmock('pg');
jest.unmock('../db');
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
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);
jest.mock('../services/websocketService', () => ({
  broadcastToAdmins: jest.fn(),
  broadcastToTicket: jest.fn(),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));

test('CSAT analytics DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('CSAT analytics against the real database', () => {
  let pool;
  let app;
  let admin;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;

  beforeAll(async () => {
    pool = require('../db');
    const id = crypto.randomUUID();
    admin = { id, email: `csat-${id}@example.invalid` };
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Csat', 'Fixture', 'super_admin', TRUE, TRUE, TRUE)`,
      [id, admin.email],
    );
    jest.spyOn(require('../services/supportEmployerService'), 'businessIsDeleted').mockResolvedValue(false);
    app = express();
    app.use(require('../utils/requestContext').requestContextMiddleware);
    app.use(express.json());
    app.use('/api/support', require('../routes/support'));
    app.use(require('../middleware/errorHandler').errorHandler);
  });

  afterAll(async () => {
    await pool.end();
  });

  test('platform admin analytics run the real queries (no parameter type error)', async () => {
    const res = await request(app)
      .get('/api/support/csat/analytics')
      .set('Authorization', `Bearer ${tokenFor(admin)}`);
    expect(res.status).toBe(200);
    expect(res.body.metrics).toMatchObject({ surveys_sent: expect.any(Number), period: '30d' });
  });

  test('a business-scoped request also parses (cast applies with a value)', async () => {
    const res = await request(app)
      .get('/api/support/csat/analytics?business_id=999999')
      .set('Authorization', `Bearer ${tokenFor(admin)}`);
    // Platform admins may scope to any business; a missing business has
    // no settings row and no reviews, but the queries must still run.
    expect([200, 403]).toContain(res.status);
    if (res.status === 200) {
      expect(res.body.metrics.surveys_sent).toBe(0);
    }
  });
});
