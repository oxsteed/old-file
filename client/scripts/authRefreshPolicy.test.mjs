import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientRefreshFailure, isDefinitiveSessionFailure } from '../src/api/authRefreshPolicy.js';

function responseError(status, code) {
  return { response: { status, data: code ? { code } : {} } };
}

test('preserves sessions for infrastructure and rate-limit refresh failures', () => {
  assert.equal(isTransientRefreshFailure(), true);
  assert.equal(isTransientRefreshFailure(new Error('network unavailable')), true);
  assert.equal(isTransientRefreshFailure(responseError(408)), true);
  assert.equal(isTransientRefreshFailure(responseError(429, 'rate_limited')), true);
  assert.equal(isTransientRefreshFailure(responseError(500)), true);
  assert.equal(isTransientRefreshFailure(responseError(503)), true);
});

test('D-2762: unknown and gate failures never clear a session', () => {
  for (const err of [
    responseError(400),
    responseError(401),
    responseError(403),
    responseError(403, 'csrf_missing'),
    responseError(403, 'csrf_invalid'),
    responseError(403, 'country_blocked'),
    responseError(404),
    responseError(409, 'state_conflict'),
  ]) {
    assert.equal(isDefinitiveSessionFailure(err), false);
    assert.equal(isTransientRefreshFailure(err), true);
  }
});

test('clears sessions only for definitive session-dead codes', () => {
  for (const code of ['no_token', 'token_expired', 'token_reuse', 'idle_timeout', 'user_not_found', 'account_suspended']) {
    assert.equal(isDefinitiveSessionFailure(responseError(401, code)), true, code);
    assert.equal(isTransientRefreshFailure(responseError(401, code)), false, code);
  }
});
