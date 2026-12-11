'use strict';

// D-1934: a grant supersedes any open draft for the same user, capability
// and subject key. The helper runs inside the grant's transaction and only
// ever touches drafts; submitted, in-review, and needs-information requests
// stay for the reviewer.

const assert = require('node:assert/strict');
const { withdrawOpenDraftsForGrant } = require('../services/access/grantReconciliation');

function fakeClient(drafts) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM access_requests/.test(sql)) return { rows: drafts };
      return { rows: [], rowCount: 1 };
    },
  };
}

const draft = (overrides = {}) => ({
  id: 7,
  applicant_id: '33333333-3333-3333-3333-333333333333',
  capability: 'helper.offer_services',
  subject_key: 'self',
  status: 'draft',
  version: 2,
  policy_version: 'helper-policy-1',
  evidence_revision: 1,
  ...overrides,
});

test('withdraws open drafts for the same capability with a decision row', async () => {
  const client = fakeClient([draft(), draft({ id: 8, version: 1 })]);
  const n = await withdrawOpenDraftsForGrant(client, {
    userId: '33333333-3333-3333-3333-333333333333',
    capability: 'helper.offer_services',
    subjectKey: 'self',
    grantId: 42,
  });
  assert.equal(n, 2);

  const select = client.calls[0];
  assert.match(select.sql, /status = 'draft'/);
  assert.deepEqual(select.params, ['33333333-3333-3333-3333-333333333333', 'helper.offer_services', 'self']);

  const decision = client.calls.find((c) => /INSERT INTO access_request_decisions/.test(c.sql));
  assert.ok(decision, 'writes a decision row');
  // Action, statuses, actor and reason are SQL literals; only the ids and
  // versions ride as params.
  assert.match(decision.sql, /'withdraw'/);
  assert.match(decision.sql, /'draft', 'withdrawn'/);
  assert.match(decision.sql, /'system'/);
  assert.match(decision.sql, /'superseded_by_grant'/);
  assert.equal(decision.params[0], 7);
  assert.equal(decision.params[1], 3); // row.version + 1
  assert.equal(decision.params[2], 'helper-policy-1');
  assert.equal(decision.params[3], 1);
  assert.match(decision.params[4], /grant 42/);

  const update = client.calls.find((c) => /UPDATE access_requests/.test(c.sql));
  assert.ok(update, 'withdraws the request row');
  assert.match(update.sql, /status = 'withdrawn'/);
  assert.match(update.sql, /version = version \+ 1/);
});

test('no drafts means no writes', async () => {
  const client = fakeClient([]);
  const n = await withdrawOpenDraftsForGrant(client, {
    userId: '33333333-3333-3333-3333-333333333333',
    capability: 'helper.offer_services',
  });
  assert.equal(n, 0);
  assert.equal(client.calls.length, 1);
});

test('defaults to the self subject key and tolerates a missing grant id', async () => {
  const client = fakeClient([draft()]);
  await withdrawOpenDraftsForGrant(client, {
    userId: '33333333-3333-3333-3333-333333333333',
    capability: 'helper.offer_services',
  });
  assert.equal(client.calls[0].params[2], 'self');
  const decision = client.calls.find((c) => /INSERT INTO access_request_decisions/.test(c.sql));
  assert.match(decision.params[4], /Superseded by a grant/);
});

test('invalid input withdraws nothing', async () => {
  const client = fakeClient([draft()]);
  assert.equal(await withdrawOpenDraftsForGrant(null, { userId: 'u', capability: 'c' }), 0);
  assert.equal(await withdrawOpenDraftsForGrant(client, { userId: null, capability: 'c' }), 0);
  assert.equal(await withdrawOpenDraftsForGrant(client, { userId: 'u', capability: null }), 0);
  assert.equal(client.calls.length, 0);
});
