'use strict';
// D-2197: cursor-paged activity feed, one unread rule, money fields.

jest.unmock('pg'); jest.unmock('../db');
const express = require('express');
const request = require('supertest');

const raw = process.env.ACCESS_TEST_DATABASE_URL;
const describeDb = raw ? describe : describe.skip;

describeDb('Activity paged feed (D-2197)', () => {
  let pool;
  const query = (...a) => pool.query(...a);
  let userId;
  let app;
  beforeAll(async () => {
    const parsed = new URL(raw);
    if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) throw new Error('Disposable database required');
    process.env.DATABASE_URL = raw;
    pool = require('../db');
    ({ rows: [{ id: userId }] } = await pool.query(
      "INSERT INTO users(email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,'x','Feed','User','customer',TRUE,TRUE) RETURNING id",
      [`activity-feed-${Date.now()}@example.invalid`],
    ));
    for (let i = 0; i < 75; i += 1) {
      await pool.query(
        "INSERT INTO notifications(user_id,type,title,body,is_read,created_at) VALUES($1,'system',$2,$3,$4, NOW() - ($5 || ' minutes')::interval)",
        [userId, `Notice ${i}`, `body ${i}`, i % 3 === 0, String(i)],
      );
    }
    const ctrl = require('../controllers/mainAppController');
    app = express();
    app.use((req, _res, next) => { req.user = { id: userId }; next(); });
    app.get('/activity', ctrl.getActivityFeed);
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  });
  afterAll(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM notifications WHERE user_id=$1', [userId]);
    await pool.end();
  });

  test('pages past the old 60-event cap with no gaps or repeats', async () => {
    const seen = [];
    let cursor = null;
    for (let page = 0; page < 10; page += 1) {
      const res = await request(app).get('/activity').query({ paged: 1, filter: 'notifications', limit: 30, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      expect(res.body.contract.version).toBe('main-activity-v2');
      seen.push(...res.body.events.map((e) => e.title));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(75);
    expect(new Set(seen).size).toBe(75);
    expect(seen[0]).toBe('Notice 0');
    expect(seen[74]).toBe('Notice 74');
  });

  test('unread count uses the bell rule (is_read false) and rows carry no cursor field', async () => {
    const res = await request(app).get('/activity').query({ paged: 1, filter: 'notifications', limit: 5 });
    expect(res.body.unreadNotifications).toBe(50);
    expect(res.body.events.every((e) => e.isUnread === true || e.isUnread === false)).toBe(true);
    expect(res.body.events[0]).not.toHaveProperty('cursorAt');
    expect(res.body.events.filter((e) => e.isUnread).length).toBe(3);
  });

  test('search narrows the feed and a bad cursor or filter is refused', async () => {
    const s = await request(app).get('/activity').query({ paged: 1, filter: 'notifications', q: 'Notice 7' });
    expect(s.body.events.map((e) => e.title).sort()).toEqual(['Notice 7', 'Notice 70', 'Notice 71', 'Notice 72', 'Notice 73', 'Notice 74']);
    expect((await request(app).get('/activity').query({ paged: 1, cursor: 'zz' })).status).toBe(400);
    expect((await request(app).get('/activity').query({ paged: 1, filter: 'nope' })).status).toBe(400);
  });

  test('the legacy v1 response is unchanged without paged=1', async () => {
    const res = await request(app).get('/activity').query({ limit: 60 });
    expect(res.status).toBe(200);
    expect(res.body.contract.version).toBe('main-activity-v1');
  });

  test('cursor keeps microsecond precision so rows in the same millisecond are not skipped', async () => {
    const { rows: [{ id: microUser }] } = await pool.query(
      "INSERT INTO users(email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,'x','Micro','User','customer',TRUE,TRUE) RETURNING id",
      [`activity-micro-${Date.now()}@example.invalid`],
    );
    const stamps = [
      '2026-12-01 10:00:00.123900+00', '2026-12-01 10:00:00.123800+00', '2026-12-01 10:00:00.123700+00',
      '2026-12-01 10:00:00.123600+00', '2026-12-01 10:00:00.123500+00', '2026-12-01 10:00:00.123100+00',
      '2026-12-01 09:59:59.999900+00',
    ];
    for (let i = 0; i < stamps.length; i += 1) {
      await pool.query(
        "INSERT INTO notifications(user_id,type,title,body,is_read,created_at) VALUES($1,'system',$2,'b',FALSE,$3::timestamptz)",
        [microUser, `Micro ${i}`, stamps[i]],
      );
    }
    const microApp = express();
    microApp.use((req, _res, next) => { req.user = { id: microUser }; next(); });
    microApp.get('/activity', require('../controllers/mainAppController').getActivityFeed);
    const seen = [];
    let cursor = null;
    for (let page = 0; page < 10; page += 1) {
      const res = await request(microApp).get('/activity').query({ paged: 1, filter: 'notifications', limit: 2, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      seen.push(...res.body.events.map((e) => e.title));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual(stamps.map((_, i) => `Micro ${i}`));
    await pool.query('DELETE FROM notifications WHERE user_id=$1', [microUser]);
  });

});
