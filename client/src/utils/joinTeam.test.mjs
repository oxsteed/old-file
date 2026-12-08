import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOIN_TEAM_OPEN_EVENT,
  JOIN_TEAM_PENDING_KEY,
  consumeJoinTeamAfterLogin,
  joinTeamLoginHref,
  requestJoinTeamDialog,
  stashJoinTeamAfterLogin,
} from './joinTeam.js';

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

function eventTarget() {
  const seen = [];
  return {
    seen,
    dispatchEvent: (event) => { seen.push(event.type); return true; },
  };
}

test('requestJoinTeamDialog dispatches the footer event', () => {
  const target = eventTarget();
  requestJoinTeamDialog(target);
  assert.deepEqual(target.seen, [JOIN_TEAM_OPEN_EVENT]);
  assert.equal(JOIN_TEAM_OPEN_EVENT, 'oxsteed:open-join-team');
});

test('stash/consume round-trips once, then clears', () => {
  const store = storage();
  assert.equal(consumeJoinTeamAfterLogin(store), false);
  stashJoinTeamAfterLogin(store);
  assert.equal(store.getItem(JOIN_TEAM_PENDING_KEY), '1');
  assert.equal(consumeJoinTeamAfterLogin(store), true);
  assert.equal(store.getItem(JOIN_TEAM_PENDING_KEY), null);
  assert.equal(consumeJoinTeamAfterLogin(store), false);
});

test('stash/consume never throw when storage is unavailable', () => {
  const broken = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('denied'); },
    removeItem: () => { throw new Error('denied'); },
  };
  assert.doesNotThrow(() => stashJoinTeamAfterLogin(broken));
  assert.equal(consumeJoinTeamAfterLogin(broken), false);
});

test('signed-out visitors return to the page they tapped from', () => {
  assert.equal(joinTeamLoginHref('/careers/employers?x=1'), '/login?next=%2Fcareers%2Femployers%3Fx%3D1');
  assert.equal(joinTeamLoginHref('/careers'), '/login?next=%2Fcareers');
});
