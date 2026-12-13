import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isStaffSessionRequired,
  staffSessionErrorCode,
  withStaffPinRetry,
} from '../src/utils/cashierStaffPin.js';

// D-2094: cashier actions refused with a staff-session 401 prompt
// for the PIN once and retry once; nothing loops and a cancelled
// prompt surfaces the original refusal.

const staff401 = () => ({
  response: { status: 401, data: { code: 'credit_kiosk_staff_session_required' } },
});

test('staff-session 401 is recognized in both error shapes', () => {
  assert.equal(isStaffSessionRequired(staff401()), true);
  assert.equal(isStaffSessionRequired({
    response: { status: 401, data: { error: { code: 'credit_kiosk_staff_session_required' } } },
  }), true);
  assert.equal(isStaffSessionRequired({ response: { status: 401, data: { code: 'invalid_pin' } } }), false);
  assert.equal(isStaffSessionRequired({ response: { status: 403, data: { code: 'credit_kiosk_staff_session_required' } } }), false);
  assert.equal(isStaffSessionRequired(new Error('network')), false);
  assert.equal(staffSessionErrorCode({ response: { data: { code: 'pin_locked' } } }), 'pin_locked');
});

test('success on the first attempt never prompts', async () => {
  let prompts = 0;
  const result = await withStaffPinRetry(
    async (token) => `done:${token}`,
    async () => { prompts += 1; return 'fresh'; },
    'current',
  );
  assert.equal(result, 'done:current');
  assert.equal(prompts, 0);
});

test('staff-session 401 prompts once and retries once with the fresh token', async () => {
  const seen = [];
  let prompts = 0;
  const result = await withStaffPinRetry(
    async (token) => {
      seen.push(token);
      if (token !== 'fresh') throw staff401();
      return 'done';
    },
    async () => { prompts += 1; return 'fresh'; },
    'stale',
  );
  assert.equal(result, 'done');
  assert.deepEqual(seen, ['stale', 'fresh']);
  assert.equal(prompts, 1);
});

test('cancelled prompt rethrows the original 401 without retrying', async () => {
  let attempts = 0;
  await assert.rejects(
    withStaffPinRetry(
      async () => { attempts += 1; throw staff401(); },
      async () => null,
      'stale',
    ),
    (err) => isStaffSessionRequired(err),
  );
  assert.equal(attempts, 1);
});

test('a second 401 after the retry propagates, no loop', async () => {
  let attempts = 0;
  let prompts = 0;
  await assert.rejects(
    withStaffPinRetry(
      async () => { attempts += 1; throw staff401(); },
      async () => { prompts += 1; return 'fresh'; },
      'stale',
    ),
    (err) => isStaffSessionRequired(err),
  );
  assert.equal(attempts, 2);
  assert.equal(prompts, 1);
});

test('non-staff errors never prompt', async () => {
  let prompts = 0;
  const failure = { response: { status: 500, data: { code: 'boom' } } };
  await assert.rejects(
    withStaffPinRetry(
      async () => { throw failure; },
      async () => { prompts += 1; return 'fresh'; },
      'current',
    ),
    (err) => err === failure,
  );
  assert.equal(prompts, 0);
});
