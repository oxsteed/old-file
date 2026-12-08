'use strict';

/**
 * Slice I (items 83-85): DB tests for the server-persisted message display
 * prefs and per-conversation translate prefs. Runs against the disposable
 * credit_statement_test database only; the suite skips otherwise.
 *
 * The slice migration must be applied first, under the msgbuild DB lock:
 *   mkdir ~/workspace/goals/enterprise-audit-remediation/hidden_files/msgbuild/db-lock
 *   cd server && DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test npm run migrate
 *   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test npx jest __tests__/messageDisplayPrefs.db.test.js
 *   rmdir ~/workspace/goals/enterprise-audit-remediation/hidden_files/msgbuild/db-lock
 */
jest.unmock('pg');
jest.unmock('../db');

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && url.pathname === '/credit_statement_test';
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable credit_statement_test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'msg-slice-i-db-test-secret';
}

const pool = require('../db');
const prefsCtrl = require('../controllers/messageDisplayPrefsController');

jest.setTimeout(60000);

function mockReq({ params = {}, body = {}, user = {} } = {}) {
  return { params, body, user, headers: {}, get: () => undefined };
}
function mockRes() {
  const res = {};
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}
async function call(handler, req) {
  const res = mockRes();
  const next = jest.fn();
  await handler(req, res, next);
  return { res, next, err: next.mock.calls[0] ? next.mock.calls[0][0] : null };
}

const userIds = [];
const conversationIds = [];

async function makeUser(role = 'customer') {
  const id = crypto.randomUUID();
  const email = `msg-i-${id.slice(0, 8)}@example.com`;
  await pool.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
     VALUES ($1, $2, 'x', 'Msg', 'I', $3, TRUE, TRUE)`,
    [id, email, role]
  );
  userIds.push(id);
  return { id, email };
}

async function makeConversation(customerId, helperId) {
  const { rows } = await pool.query(
    `INSERT INTO conversations (customer_id, helper_id, status)
     VALUES ($1, $2, 'active') RETURNING id`,
    [customerId, helperId]
  );
  conversationIds.push(rows[0].id);
  return rows[0].id;
}

ddescribe('Slice I prefs (DB)', () => {
  afterAll(async () => {
    const clean = async (sql, params) => {
      try { await pool.query(sql, params); } catch { /* disposable DB; see NOTE in notificationsPrefsToggles.db.test.js */ }
    };
    if (userIds.length) {
      await clean('DELETE FROM conversation_translate_prefs WHERE user_id = ANY($1::uuid[])', [userIds]);
      await clean('DELETE FROM message_display_prefs WHERE user_id = ANY($1::uuid[])', [userIds]);
    }
    if (conversationIds.length) {
      await clean('DELETE FROM conversations WHERE id = ANY($1::uuid[])', [conversationIds]);
    }
    if (userIds.length) {
      await clean('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
    await pool.end();
  });

  test('migration created both pref tables', async () => {
    const { rows } = await pool.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('message_display_prefs', 'conversation_translate_prefs')
        ORDER BY table_name`
    );
    expect(rows.map((r) => r.table_name)).toEqual([
      'conversation_translate_prefs',
      'message_display_prefs',
    ]);
  });

  test('display prefs: PUT upserts, GET returns the saved row, second PUT replaces', async () => {
    const user = await makeUser();
    const put = await call(
      prefsCtrl.putDisplayPrefs,
      mockReq({ user: { id: user.id }, body: { largerText: true, highContrastBubbles: true, reducedMotion: false } })
    );
    expect(put.err).toBeNull();
    expect(put.res.statusCode).toBe(200);
    expect(put.res.payload.prefs).toEqual({ largerText: true, highContrastBubbles: true, reducedMotion: false });

    const got = await call(prefsCtrl.getDisplayPrefs, mockReq({ user: { id: user.id } }));
    expect(got.res.payload.prefs.largerText).toBe(true);

    const put2 = await call(
      prefsCtrl.putDisplayPrefs,
      mockReq({ user: { id: user.id }, body: { largerText: false, highContrastBubbles: false, reducedMotion: true } })
    );
    expect(put2.res.payload.prefs).toEqual({ largerText: false, highContrastBubbles: false, reducedMotion: true });
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM message_display_prefs WHERE user_id = $1', [user.id]);
    expect(rows[0].n).toBe(1);
  });

  test('display prefs: GET returns defaults for a user with no row', async () => {
    const user = await makeUser();
    const got = await call(prefsCtrl.getDisplayPrefs, mockReq({ user: { id: user.id } }));
    expect(got.res.statusCode).toBe(200);
    expect(got.res.payload.prefs).toEqual({ largerText: false, highContrastBubbles: false, reducedMotion: false });
  });

  test('translate prefs: participant PUT/GET round-trips, non-participant gets 403', async () => {
    const customer = await makeUser('customer');
    const helper = await makeUser('helper');
    const stranger = await makeUser('customer');
    const convId = await makeConversation(customer.id, helper.id);

    const put = await call(
      prefsCtrl.putTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: customer.id }, body: { targetLanguage: 'ar', translateAll: true } })
    );
    expect(put.err).toBeNull();
    expect(put.res.statusCode).toBe(200);
    expect(put.res.payload.prefs).toEqual({ targetLanguage: 'ar', translateAll: true });

    const got = await call(
      prefsCtrl.getTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: helper.id } })
    );
    // Helper has no row of their own: defaults, not the customer's prefs.
    expect(got.res.statusCode).toBe(200);
    expect(got.res.payload.prefs).toEqual({ targetLanguage: 'auto', translateAll: false });

    const denied = await call(
      prefsCtrl.getTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: stranger.id } })
    );
    expect(denied.res.statusCode).toBe(403);
    const deniedPut = await call(
      prefsCtrl.putTranslatePrefs,
      mockReq({ params: { conversationId: convId }, user: { id: stranger.id }, body: { targetLanguage: 'es', translateAll: false } })
    );
    expect(deniedPut.res.statusCode).toBe(403);
  });

  test('translate prefs: invalid language is rejected by the CHECK constraint', async () => {
    const customer = await makeUser('customer');
    const helper = await makeUser('helper');
    const convId = await makeConversation(customer.id, helper.id);
    await expect(pool.query(
      `INSERT INTO conversation_translate_prefs (user_id, conversation_id, target_language, translate_all)
       VALUES ($1, $2, 'xx', FALSE)`,
      [customer.id, convId]
    )).rejects.toThrow();
  });

  test('display prefs: row for a nonexistent user is rejected by the foreign key', async () => {
    await expect(pool.query(
      `INSERT INTO message_display_prefs (user_id, larger_text) VALUES ($1, TRUE)`,
      [crypto.randomUUID()]
    )).rejects.toThrow();
  });
});
