'use strict';

const test = require('node:test');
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
