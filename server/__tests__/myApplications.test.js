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
