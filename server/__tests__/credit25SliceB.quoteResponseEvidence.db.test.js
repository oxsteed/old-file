'use strict';

// Slice B item 13 (BO-17): a public quote response records who answered,
// when, from which IP (hashed), and which terms they saw (hashed); the
// business is audited and notified; the public page renders the quote in
// the business's currency.
//
// Repro: against the pre-fix code the respond POST with no responder name
// succeeds and records nothing, and the public view returns no currency.

const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/credit_statement_test') {
    throw new Error('Quote response DB tests require the loopback credit_statement_test database');
  }
  process.env.DATABASE_URL = raw;
}
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const db = require('../db');

const router = require('../routes/businessFinance');
const describeDb = raw ? describe : describe.skip;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

describeDb('Slice B item 13: quote responses carry proof', () => {
  let app;
  const owner = crypto.randomUUID();
  let businessId;
  let token;

  beforeAll(async () => {
    app = express();
    app.use(express.json());
    app.use('/api/businesses', router);
    app.use(require('../middleware/errorHandler').errorHandler);

    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'Quote', 'Fixture', 'customer', TRUE, TRUE)`,
      [owner, `quote-owner-${owner}@example.invalid`],
    );
    ({ rows: [{ id: businessId }] } = await db.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active, currency_code)
       VALUES ($1, 'Quote Fixture Biz', FALSE, TRUE, 'EUR') RETURNING id`,
      [owner],
    ));
  });

  beforeEach(async () => {
    token = crypto.randomBytes(16).toString('hex');
    await db.query(
      `INSERT INTO business_quotes (business_id, client_name, client_email, title, line_items,
            subtotal_cents, tax_rate, total_cents, status, valid_until, token, standard_terms,currency_code)
       VALUES ($1, 'Dana Client', 'dana@example.invalid', 'Fixture quote', '[]',
            10000, 0, 10000, 'sent', CURRENT_DATE + INTERVAL '30 days', $2, 'Standard terms v1.',public.business_quote_currency_snapshot($1::integer,NULL))`,
      [businessId, token],
    );
  });

  afterEach(async () => {
    await db.query('DELETE FROM business_quotes WHERE business_id = $1', [businessId]);
    await db.query('DELETE FROM business_audit_log WHERE business_id = $1', [businessId]);
    await db.query("DELETE FROM notifications WHERE user_id = $1 AND type LIKE 'business_quote_%'", [owner]);
  });

  afterAll(async () => {
    await db.query('DELETE FROM businesses WHERE id = $1', [businessId]);
    await db.end();
  });

  test('BO-17: the public view returns the business currency', async () => {
    const res = await request(app).get(`/api/businesses/quotes/view/${token}`).expect(200);
    expect(res.body.currency_code).toBe('EUR');
  });

  test('BO-17: responding without a typed name is refused', async () => {
    const res = await request(app)
      .post(`/api/businesses/quotes/view/${token}/respond`)
      .send({ response: 'approved' });
    expect(res.status).toBe(400);
    const { rows: [row] } = await db.query('SELECT status FROM business_quotes WHERE token = $1', [token]);
    expect(row.status).toBe('sent');
  });

  test('BO-17: an acceptance records evidence, an audit row, and notifies the owner', async () => {
    const res = await request(app)
      .post(`/api/businesses/quotes/view/${token}/respond`)
      .set('X-Forwarded-For', '203.0.113.7')
      .send({ response: 'approved', responderName: 'Dana Client' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('approved');
    expect(res.body.response_by_name).toBe('Dana Client');
    expect(res.body.responded_at).toBeTruthy();
    expect(res.body.response_ip_hash).toBe(sha256('203.0.113.7'));
    expect(res.body.terms_hash).toBe(sha256('Standard terms v1.'));

    const { rows: [row] } = await db.query(
      'SELECT response_by_name, responded_at, response_ip_hash, terms_hash FROM business_quotes WHERE token = $1',
      [token],
    );
    expect(row.response_by_name).toBe('Dana Client');
    expect(row.responded_at).toBeTruthy();

    const { rows: audits } = await db.query(
      `SELECT action, target_type, target_id, before_state, after_state, metadata, ip_address
         FROM business_audit_log WHERE business_id = $1 AND action = 'business.quote.approved'`,
      [businessId],
    );
    expect(audits).toHaveLength(1);
    expect(audits[0].target_type).toBe('business_quotes');
    expect(audits[0].before_state).toMatchObject({ status: 'sent' });
    expect(audits[0].after_state.status).toBe('approved');
    expect(audits[0].after_state.respondedBy).toBe('Dana Client');
    expect(audits[0].metadata.ipHash).toBe(sha256('203.0.113.7'));
    expect(audits[0].ip_address).toBe('203.0.113.7');

    // The owner notice is fire-and-forget after the response commits,
    // so poll for the row instead of assuming it landed already.
    const poll = async (sql, params) => {
      for (let i = 0; i < 50; i++) {
        const { rows } = await db.query(sql, params);
        if (rows.length) return rows;
        await new Promise(r => setTimeout(r, 100));
      }
      return [];
    };
    const notes = await poll(
      `SELECT type, data FROM notifications WHERE user_id = $1 AND type = 'business_quote_accepted'`,
      [owner],
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].data.responderName).toBe('Dana Client');
    expect(notes[0].data.quote_id).toBeTruthy();
  });

  test('BO-17: a decline is recorded the same way', async () => {
    const res = await request(app)
      .post(`/api/businesses/quotes/view/${token}/respond`)
      .send({ response: 'declined', responder_name: 'Dana Client' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('declined');
    expect(res.body.response_by_name).toBe('Dana Client');
    const { rows: audits } = await db.query(
      `SELECT action FROM business_audit_log WHERE business_id = $1 AND action = 'business.quote.declined'`,
      [businessId],
    );
    expect(audits).toHaveLength(1);
    const poll = async (sql, params) => {
      for (let i = 0; i < 50; i++) {
        const { rows } = await db.query(sql, params);
        if (rows.length) return rows;
        await new Promise(r => setTimeout(r, 100));
      }
      return [];
    };
    const notes = await poll(
      `SELECT type FROM notifications WHERE user_id = $1 AND type = 'business_quote_declined'`,
      [owner],
    );
    expect(notes).toHaveLength(1);
  });
});
