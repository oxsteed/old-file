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
