'use strict';

// Jest suite (not node:test): the server suite runs under Jest, and
// node:test's test() does not register a Jest test, so the suite failed
// with "must contain at least one test". Jest provides the test global.
const assert = require('node:assert/strict');
const apps = require('../services/access/myApplications');

test('canonical status mapping and needs-action badge rule', () => {
  assert.equal(apps.mapAccessRequest('draft'), 'draft');
  assert.equal(apps.mapAccessRequest('needs_information'), 'needs_information');
  assert.equal(apps.mapFranchise('screening'), 'in_review');
  assert.equal(apps.mapFranchise('rejected'), 'declined');
  assert.equal(apps.mapCredit('pending'), 'submitted');
  assert.equal(apps.mapCredit('suspended'), 'withdrawn');
  assert.equal(apps.mapCredit('revoked'), 'declined');
  assert.equal(apps.mapPartner('pending'), 'submitted');
  assert.equal(apps.groupFor('invited'), 'action');
  assert.equal(apps.groupFor('submitted'), 'in_review');
  assert.equal(apps.groupFor('approved'), 'approved');
  assert.equal(apps.groupFor('withdrawn'), 'closed');
});

// G1-D10: a revoked grant used to surface as a bare "declined" row with
// publicReasonCode hardcoded to null. Only public-safe reason codes reach
// the inbox; internal codes (e.g. 'policy_violation', 'investor_invite')
// stay null so no raw internal reason is ever shown.
test('grant rows surface only public-safe revocation reason codes', () => {
  const empty = { requests: [], invitations: [], provisioning: [], credit: [], franchise: [], resumes: [] };
  const itemFor = (code, status = 'revoked') => apps.buildItems({
    ...empty,
    grants: [{ id: 7, capability: 'helper.offer_services', status, granted_at: new Date('2026-01-01T00:00:00Z'), status_reason_code: code }],
  })[0];

  const revoked = itemFor('territory_assignment_ended');
  assert.equal(revoked.status, 'declined');
  assert.equal(revoked.sourceStatus, 'revoked');
  assert.equal(revoked.publicReasonCode, 'territory_assignment_ended');

  assert.equal(itemFor('account_deleted').publicReasonCode, 'account_deleted');
  // A public request-decision code on a grant is public too.
  assert.equal(itemFor('review_complete').publicReasonCode, 'review_complete');
  // Internal codes never surface.
  assert.equal(itemFor('policy_violation').publicReasonCode, null);
  assert.equal(itemFor('investor_invite').publicReasonCode, null);
  assert.equal(itemFor(null).publicReasonCode, null);
  assert.equal(itemFor(undefined).publicReasonCode, null);
  // Active grants keep their code as well (it is public-safe).
  assert.equal(itemFor('review_complete', 'active').publicReasonCode, 'review_complete');
});

test('publicGrantReasonCode whitelist', () => {
  assert.equal(apps.publicGrantReasonCode('territory_assigned'), 'territory_assigned');
  assert.equal(apps.publicGrantReasonCode('not_eligible_in_market'), 'not_eligible_in_market');
  assert.equal(apps.publicGrantReasonCode('policy_violation'), null);
  assert.equal(apps.publicGrantReasonCode(42), null);
});

// D-1935: the menu badge counts real asks only. A draft is not an update:
// drafts are opened by the system at signup and by the legacy backfill, so
// counting one presents an unfinished form as something needing attention.
test('badge counts needs_information and invited only, never drafts', () => {
  const item = (status, needsAction = true) => ({ status, needsAction, group: apps.groupFor(status) });
  assert.equal(apps.badgeCountFor([item('draft')]), 0);
  assert.equal(apps.badgeCountFor([item('draft'), item('draft')]), 0);
  assert.equal(apps.badgeCountFor([item('needs_information')]), 1);
  assert.equal(apps.badgeCountFor([item('invited')]), 1);
  assert.equal(apps.badgeCountFor([item('draft'), item('needs_information'), item('invited')]), 2);
  assert.equal(apps.badgeCountFor([item('submitted'), item('in_review'), item('approved')]), 0);
  assert.equal(apps.badgeCountFor([item('needs_information', false)]), 0);
  assert.equal(apps.badgeCountFor([]), 0);
  assert.equal(apps.badgeCountFor(null), 0);
});

// D-1934 + D-1935 together: once the grant withdraws the draft, the inbox
// shows the grant as approved and the badge clears to 0. The withdrawn
// request stays visible under Closed as history.
test('a withdrawn draft plus its grant reads as approved with a clear badge', () => {
  const empty = { requests: [], invitations: [], provisioning: [], credit: [], franchise: [], resumes: [] };
  const items = apps.buildItems({
    ...empty,
    requests: [{
      id: 7,
      capability: 'helper.offer_services',
      status: 'withdrawn',
      created_at: new Date('2026-11-17T00:00:00Z'),
      updated_at: new Date('2026-11-30T00:00:00Z'),
    }],
    grants: [{
      id: 9,
      capability: 'helper.offer_services',
      status: 'active',
      granted_at: new Date('2026-11-30T00:00:00Z'),
    }],
  });
  assert.equal(items.length, 2);
  const grant = items.find((i) => i.source === 'access_grant');
  assert.equal(grant.status, 'approved');
  assert.equal(grant.group, 'approved');
  assert.equal(grant.needsAction, false);
  assert.equal(items.find((i) => i.source === 'access_request').group, 'closed');
  assert.equal(apps.badgeCountFor(items), 0);
});

// D-1934 dedupe: a live request (submitted, in review, needs information,
// or approved) still hides the grant row, since the review owns the case;
// a draft never hides it, because the grant is the live fact.
test('a live request hides the grant row but a draft does not', () => {
  const empty = { requests: [], invitations: [], provisioning: [], credit: [], franchise: [], resumes: [] };
  const grant = {
    id: 9,
    capability: 'helper.offer_services',
    status: 'active',
    granted_at: new Date('2026-11-30T00:00:00Z'),
  };
  const request = (status) => ({
    id: 7,
    capability: 'helper.offer_services',
    status,
    created_at: new Date('2026-11-17T00:00:00Z'),
    updated_at: new Date('2026-11-30T00:00:00Z'),
  });
  for (const status of ['submitted', 'in_review', 'needs_information', 'approved']) {
    const items = apps.buildItems({ ...empty, requests: [request(status)], grants: [grant] });
    assert.equal(items.filter((i) => i.source === 'access_grant').length, 0, status);
  }
  for (const status of ['draft', 'withdrawn', 'declined']) {
    const items = apps.buildItems({ ...empty, requests: [request(status)], grants: [grant] });
    assert.equal(items.filter((i) => i.source === 'access_grant').length, 1, status);
    assert.equal(items.find((i) => i.source === 'access_grant').status, 'approved', status);
  }
});
