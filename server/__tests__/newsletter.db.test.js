'use strict';

// Footer newsletter subscribe/unsubscribe (D-1775..D-1778) against a real
// migrated disposable PostgreSQL: the real router (with its rate limiter)
// and the real controller against the real newsletter_subscribers table.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Test rows are tagged with a unique run id and deleted afterwards.

jest.unmock('pg');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('NEWSLETTER_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;

const describeDatabase = database ? describe : describe.skip;

const express = require('express');
const { hashBearerToken } = require('../security/bearerTokens');
const request = require('supertest');

jest.setTimeout(60000);

test('newsletter DB tests require an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('newsletter subscribe/unsubscribe (real DB)', () => {
  let pool;
  let app;
  const runId = `nl-${Date.now().toString(36)}`;
  let ipCounter = 0;

  // One fresh IP per request so the 10/hour newsletter limiter never trips
  // across the suite's subscribe calls.
  const freshIp = () => `10.0.0.${++ipCounter}`;
  const email = (tag) => `${runId}-${tag}@example.invalid`;

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.set('trust proxy', true);
    app.use(express.json());
    app.use('/api/newsletter', require('../routes/newsletter'));
  });

  afterAll(async () => {
    await pool.query('DELETE FROM newsletter_subscribers WHERE email LIKE $1', [`${runId}-%`]);
    await pool.end();
  });

  async function rowFor(emailAddress) {
    const { rows } = await pool.query(
      'SELECT email, locale, source, subscribed_at, unsubscribed_at, unsubscribe_token FROM newsletter_subscribers WHERE email = $1',
      [emailAddress],
    );
    return rows[0] || null;
  }

  test('rejects an invalid email with 400 and stores nothing', async () => {
    const res = await request(app)
      .post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: 'not-an-email', locale: 'en', source: 'footer' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
    expect(await rowFor('not-an-email')).toBeNull();
  });

  test('rejects a missing email with 400', async () => {
    const res = await request(app)
      .post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ locale: 'en', source: 'footer' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });

  test('subscribes a valid email and stores locale and source', async () => {
    const address = email('one');
    const res = await request(app)
      .post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address, locale: 'fr', source: 'footer' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const row = await rowFor(address);
    expect(row).toBeTruthy();
    expect(row.locale).toBe('fr');
    expect(row.source).toBe('footer');
    expect(row.unsubscribed_at).toBeNull();
    // D-2640: only the v1 bearer hash is stored, never a usable token.
    expect(row.unsubscribe_token).toMatch(/^v1\.[0-9a-f]{64}$/);
  });

  test('dedupes by email case-insensitively: a second subscribe keeps one row', async () => {
    const address = email('two');
    await request(app).post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address, locale: 'en', source: 'footer' });
    const res = await request(app).post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address.toUpperCase(), locale: 'es', source: 'footer' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const { rows } = await pool.query(
      'SELECT COUNT(*)::INT AS n FROM newsletter_subscribers WHERE email = $1', [address]);
    expect(rows[0].n).toBe(1);
    expect((await rowFor(address)).locale).toBe('es');
  });

  test('falls back to en for an unsupported locale instead of rejecting', async () => {
    const address = email('locale');
    const res = await request(app).post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address, locale: 'xx', source: 'footer' });
    expect(res.status).toBe(200);
    expect((await rowFor(address)).locale).toBe('en');
  });

  test('resubscribe reactivates an unsubscribed row', async () => {
    const address = email('three');
    await request(app).post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address, locale: 'en', source: 'footer' });
    const before = await rowFor(address);
    await pool.query(
      'UPDATE newsletter_subscribers SET unsubscribed_at = NOW() WHERE email = $1', [address]);
    const res = await request(app).post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address, locale: 'ht', source: 'footer' });
    expect(res.status).toBe(200);
    const after = await rowFor(address);
    expect(after.unsubscribed_at).toBeNull();
    expect(after.unsubscribe_token).toBe(before.unsubscribe_token);
    expect(new Date(after.subscribed_at) >= new Date(before.subscribed_at)).toBe(true);
  });

  test('unsubscribe with a valid token unsubscribes and returns a confirmation page', async () => {
    const address = email('four');
    await request(app).post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address, locale: 'en', source: 'footer' });
    const row = await rowFor(address);
    // D-2640: the stored hash itself is not a usable token.
    const replay = await request(app)
      .get('/api/newsletter/unsubscribe')
      .query({ token: row.unsubscribe_token });
    expect(replay.status).toBe(404);
    // Seed a known token's hash (the future email link carries the
    // plaintext) and present the plaintext.
    const knownToken = 'c'.repeat(64);
    await pool.query(
      'UPDATE newsletter_subscribers SET unsubscribe_token = $1 WHERE email = $2',
      [hashBearerToken(knownToken), address]);
    const res = await request(app)
      .get('/api/newsletter/unsubscribe')
      .query({ token: knownToken });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toMatch(/Unsubscribed/);
    expect((await rowFor(address)).unsubscribed_at).not.toBeNull();
  });

  test('unsubscribe is idempotent: a second hit on the same token still confirms', async () => {
    const address = email('five');
    await request(app).post('/api/newsletter/subscribe')
      .set('X-Forwarded-For', freshIp())
      .send({ email: address, locale: 'en', source: 'footer' });
    const knownToken = 'd'.repeat(64);
    await pool.query(
      'UPDATE newsletter_subscribers SET unsubscribe_token = $1 WHERE email = $2',
      [hashBearerToken(knownToken), address]);
    await request(app).get('/api/newsletter/unsubscribe').query({ token: knownToken });
    const res = await request(app)
      .get('/api/newsletter/unsubscribe')
      .query({ token: knownToken });
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/Unsubscribed/);
  });

  test('unsubscribe with an unknown token returns 404', async () => {
    const res = await request(app)
      .get('/api/newsletter/unsubscribe')
      .query({ token: '0'.repeat(64) });
    expect(res.status).toBe(404);
  });

  test('unsubscribe without a token returns 400', async () => {
    const res = await request(app).get('/api/newsletter/unsubscribe');
    expect(res.status).toBe(400);
  });
});
