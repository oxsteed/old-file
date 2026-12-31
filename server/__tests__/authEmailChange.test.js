'use strict';

/**
 * Dec 2 audit batch (C9): the A4 email-change flow (D-1100) had no test at
 * all — neither the 24-hour copy, nor the one-token-at-a-time confirm
 * flow, nor the client route the mailed links point at.
 *
 * - The 24h copy is pinned behaviorally through the REAL sendPasswordResetEmail
 *   (B7 pattern: requireActual + a stubbed Resend API key + a fetch capture),
 *   in all five shipped locales.
 * - The confirm flow is pinned by calling confirmEmailChange directly with
 *   the mocked pool: one side confirms and waits, both sides apply, an
 *   unknown token 401s.
 * - The mailed links point at /confirm-email-change, which is pinned as a
 *   real route in client/src/App.jsx (same source-pin pattern as
 *   authLoginContract.test.js).
 */

process.env.RESEND_API_KEY = 're_test_key_for_email_change_tests';

const crypto = require('crypto');
const fs = require('fs');
const bcrypt = require('bcrypt');
const { mockQuery, resetMocks } = require('./setup');
const { sendPasswordResetEmail } = require('../utils/email');
const { sendPasswordResetEmail: realSendPasswordResetEmail } = jest.requireActual('../utils/email');
const { confirmEmailChange, changeEmail } = require('../controllers/authController');

const USER_ROW = {
  id: 'user-1',
  email: 'old@example.invalid',
  pending_email: 'new@example.invalid',
  email_change_old_confirmed_at: null,
  email_change_new_confirmed_at: null,
};

function response() {
  return { json: jest.fn(), status: jest.fn().mockReturnThis() };
}

describe('email-change 24h copy (Dec 2 C9, A4)', () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 're_123' }) });
    global.fetch = fetchMock;
  });

  afterEach(() => {
    delete global.fetch;
  });

  // The shipped-locale bodies, copied from server/utils/email.js
  // (email_change_confirmation). The regression was a "1 hour" window in
  // the copy while the tokens live 24 hours.
  test.each([
    ['en', 'The link expires in 24 hours.'],
    ['es', 'Este enlace caduca en 24 horas.'],
    ['fr', 'Ce lien expire dans 24 heures.'],
    ['ht', 'Lyen an ekspire nan 24 èdtan.'],
    ['ar', 'تنتهي صلاحية هذا الرابط خلال 24 ساعة.'],
  ])('the %s mail says 24 hours, never 1 hour', async (language, sentence) => {
    await realSendPasswordResetEmail('old@example.invalid', {
      type: 'email_change_confirmation',
      token: 'tok-1',
      newEmail: 'new@example.invalid',
      actionUrl: 'https://oxsteed.com/confirm-email-change?token=tok-1&type=old',
    }, language);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.html).toContain(sentence);
    expect(body.text).toContain('24');
    expect(body.html).not.toMatch(/1 hour|1 heure|1 hora|1 èdtan|1 ساعة/);
    expect(body.html).toContain('https://oxsteed.com/confirm-email-change?token=tok-1&amp;type=old');
  });
});

describe('email-change confirm flow (Dec 2 C9, A4/D-1100)', () => {
  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
    sendPasswordResetEmail.mockReset().mockResolvedValue({success:true,id:'synthetic-accepted'});
  });

  function mockUserRow(row) {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('FROM users') && q.includes('FOR UPDATE')) return { rows: [row] };
      return { rows: [], rowCount: 0 };
    });
  }

  test('one side confirms and waits for the other; the email does not change yet', async () => {
    mockUserRow(USER_ROW);
    const res = response();
    const next = jest.fn();
    await confirmEmailChange(
      { user: { id: 'user-1' }, body: { token: 'old-token-1', type: 'old' }, ip: '127.0.0.1' },
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      emailChanged: false,
      confirmed: 'old',
      awaiting: 'new',
    }));
    // D-2640: the presented token matches by dual-read candidates:
    // v1 bearer hash first, legacy bare SHA-256 still accepted.
    const selectCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FOR UPDATE'));
    expect(selectCall[1][1][0]).toMatch(/^v1\.[a-f0-9]{64}$/);
    expect(selectCall[1][1]).toContain(crypto.createHash('sha256').update('old-token-1').digest('hex'));
    // Only the one side is recorded; the apply UPDATE never runs.
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('SET email_change_old_confirmed_at = NOW()'))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('SET email = $1'))).toBe(false);
  });

  test('both tokens together apply the change and clear the pending state', async () => {
    mockUserRow({ ...USER_ROW, email_change_old_confirmed_at: new Date().toISOString() });
    const res = response();
    const next = jest.fn();
    await confirmEmailChange(
      { user: { id: 'user-1' }, body: { oldToken: 'old-token-1', newToken: 'new-token-1' }, ip: '127.0.0.1' },
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      emailChanged: true,
      email: 'new@example.invalid',
    }));
    const applyCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('SET email = $1'));
    expect(applyCall).toBeDefined();
    expect(applyCall[1][0]).toBe('new@example.invalid');
    expect(applyCall[0]).toContain('pending_email = NULL');
    expect(applyCall[0]).toContain('email_change_old_token = NULL');
    expect(applyCall[0]).toContain('email_change_new_token = NULL');
  });

  test('an unknown or expired token 401s without touching the account', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FOR UPDATE')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });
    const res = response();
    const next = jest.fn();
    await confirmEmailChange(
      { user: { id: 'user-1' }, body: { token: 'nope', type: 'new' }, ip: '127.0.0.1' },
      res,
      next,
    );

    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401, code: 'invalid_tokens' }));
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('SET email = $1'))).toBe(false);
  });

  test('requesting a change mails both addresses with links to the real route', async () => {
    const passwordHash = await bcrypt.hash('SecurePass123!', 4);
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('SELECT id, email, password_hash')) {
        return { rows: [{ id: 'user-1', email: 'old@example.invalid', password_hash: passwordHash, preferred_language: 'en' }] };
      }
      if (q.includes('SELECT id FROM users WHERE email')) return { rows: [] };
      if (q.includes('SET pending_email = $1')) return {rows:[{id:'user-1'}]};
      return { rows: [], rowCount: 0 };
    });
    const res = response();
    const next = jest.fn();
    await changeEmail(
      { user: { id: 'user-1' }, body: { newEmail: 'New@Example.Invalid', password: 'SecurePass123!' }, ip: '127.0.0.1' },
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ pendingEmail: 'new@example.invalid' }));
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(2);
    const calls = sendPasswordResetEmail.mock.calls;
    expect(calls[0][0]).toBe('old@example.invalid');
    expect(calls[0][1]).toMatchObject({ type: 'email_change_confirmation' });
    expect(calls[0][1].actionUrl).toMatch(/^https:\/\/oxsteed\.com\/confirm-email-change\?token=[0-9a-f]{64}&type=old$/);
    expect(calls[1][0]).toBe('new@example.invalid');
    expect(calls[1][1].actionUrl).toMatch(/^https:\/\/oxsteed\.com\/confirm-email-change\?token=[0-9a-f]{64}&type=new$/);
  });

  test('the mailed /confirm-email-change route is a real client route', () => {
    const appJsx = fs.readFileSync(require.resolve('../../client/src/App.jsx'), 'utf8');
    expect(appJsx).toContain('ConfirmEmailChangePage');
    expect(appJsx).toMatch(/path="\/confirm-email-change"/);
  });
});

test('email-change retries issue both fresh links and reset both confirmations, with honest provider result', async () => {
  resetMocks();
  const passwordHash = await bcrypt.hash('SecurePass123!', 4);
  let persisted={pending_email:'new@example.invalid',email_change_old_confirmed_at:new Date(),email_change_new_confirmed_at:null};
  mockQuery.mockImplementation(async sql => {
    if (sql.includes('SELECT id, email, password_hash')) return {rows:[{id:'user-1',email:'old@example.invalid',password_hash:passwordHash}]};
    if (sql.includes('SET pending_email = $1')) {
      expect(sql).toContain('email_change_old_confirmed_at = NULL');
      expect(sql).toContain('email_change_new_confirmed_at = NULL');
      expect(sql).not.toContain('THEN email_change_old_confirmed_at');
      persisted={...persisted,email_change_old_confirmed_at:null,email_change_new_confirmed_at:null};
      return {rows:[{id:'user-1'}]};
    }
    return {rows:[]};
  });
  sendPasswordResetEmail.mockReset().mockResolvedValueOnce({success:true}).mockResolvedValueOnce({success:false});
  const input={user:{id:'user-1'},body:{newEmail:'new@example.invalid',password:'SecurePass123!'}};
  const res=response(),next=jest.fn();
  await changeEmail(input,res,next);
  expect(next).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'email_change_delivery_failed',oldDelivered:true,newDelivered:false}));
  expect(sendPasswordResetEmail).toHaveBeenCalledTimes(2);
  expect(sendPasswordResetEmail.mock.calls.map(call=>call[0])).toEqual(['old@example.invalid','new@example.invalid']);
  expect(persisted.email_change_old_confirmed_at).toBeNull();
  expect(persisted.email_change_new_confirmed_at).toBeNull();
  const first=mockQuery.mock.calls.find(([sql])=>sql.includes('SET pending_email = $1'))[1];
  sendPasswordResetEmail.mockReset().mockResolvedValue({success:true});
  const retry=response();
  await changeEmail(input,retry,next);
  expect(retry.json).toHaveBeenCalledWith(expect.objectContaining({pendingEmail:'new@example.invalid'}));
  expect(sendPasswordResetEmail).toHaveBeenCalledTimes(2);
  const second=mockQuery.mock.calls.filter(([sql])=>sql.includes('SET pending_email = $1')).at(-1)[1];
  expect(second[1]).not.toBe(first[1]);expect(second[2]).not.toBe(first[2]);
});

test('email-change invalid provider response or failed persisted ceremony never claims both links sent',async()=>{
  resetMocks();
  const passwordHash=await bcrypt.hash('SecurePass123!',4);
  const input={user:{id:'user-1'},body:{newEmail:'new@example.invalid',password:'SecurePass123!'}};
  let exists=true;
  mockQuery.mockImplementation(async sql=>{
    if(sql.includes('SELECT id, email, password_hash'))return {rows:[{id:'user-1',email:'old@example.invalid',password_hash:passwordHash}]};
    if(sql.includes('SET pending_email = $1'))return {rows:exists?[{id:'user-1'}]:[]};
    return {rows:[]};
  });
  sendPasswordResetEmail.mockReset().mockResolvedValueOnce({}).mockResolvedValueOnce({success:true});
  const next=jest.fn(),res=response();
  await changeEmail(input,res,next);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({oldDelivered:false,newDelivered:true}));
  expect(next).not.toHaveBeenCalled();
  exists=false;sendPasswordResetEmail.mockClear();
  const missing=response();
  await changeEmail(input,missing,next);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({statusCode:409,code:'email_change_state_conflict'}));
  expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  expect(missing.json).not.toHaveBeenCalled();
});
