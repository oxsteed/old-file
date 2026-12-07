import test from 'node:test';
import assert from 'node:assert/strict';
import { lenderAccessFromProjection, lenderNavLinks } from './lender.js';

// #69 (D-1560): a closed Lender is absent; the server sends no lender flag
// to anyone who cannot use it, so the client must treat a missing key as
// "not enabled" and only render Not Found once the projection has settled.

test('no lender key in the projection means not enabled, and unsettled', () => {
  const access = lenderAccessFromProjection({ status: 'loading', personal: [] });
  assert.equal(access.lenderEnabled, false);
  assert.equal(access.canParticipate, false);
  assert.equal(access.settled, false);
});

test('lender: { enabled: true } plus the participate capability enables it', () => {
  const access = lenderAccessFromProjection({
    status: 'ready',
    lender: { enabled: true },
    personal: ['lender.participate'],
  });
  assert.equal(access.lenderEnabled, true);
  assert.equal(access.canParticipate, true);
  assert.equal(access.settled, true);
});

test('enabled without the participate capability is still closed', () => {
  const access = lenderAccessFromProjection({
    status: 'ready',
    lender: { enabled: true },
    personal: [],
  });
  assert.equal(access.lenderEnabled, true);
  assert.equal(access.canParticipate, false);
  assert.equal(access.settled, true);
});

test('legacy flag shapes are ignored: lenderEnabled/lenderPilot never enable', () => {
  const access = lenderAccessFromProjection({
    status: 'ready',
    lender: { lenderEnabled: true, lenderPilot: true },
    personal: ['lender.participate'],
  });
  assert.equal(access.lenderEnabled, false);
  assert.equal(access.settled, true);
});

test('settled states include failure and restricted snapshots (no flash of the page)', () => {
  for (const status of ['ready', 'refreshing', 'temporary_failure', 'restricted', 'unauthenticated', 'rollback']) {
    assert.equal(lenderAccessFromProjection({ status, personal: [] }).settled, true, status);
  }
  assert.equal(lenderAccessFromProjection({ status: 'loading', personal: [] }).settled, false);
});

test('nav links appear only for someone who can participate', () => {
  assert.deepEqual(lenderNavLinks({ status: 'ready', lender: { enabled: true }, personal: ['lender.participate'] }), [
    { id: 'lender', to: '/lender/dashboard', labelKey: 'nav.lender', primary: false },
  ]);
  assert.deepEqual(lenderNavLinks({ status: 'ready', personal: ['lender.participate'] }), []);
  assert.deepEqual(lenderNavLinks({ status: 'ready', lender: { enabled: true }, personal: [] }), []);
});
