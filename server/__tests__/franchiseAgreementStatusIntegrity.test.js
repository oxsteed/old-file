'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { Pool } = require('pg');
const { updateFranchiseApplication } = require('../controllers/franchiseController');
beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

test.each([
  { agreement_status: 'signed' },
  { agreement_status: 'signed', status: 'launched' },
  { agreement_status: 'signed', status: 'approved', training_status: 'completed', owner_user_id: 'fixture-owner' },
])('generic admin PATCH rejects fabricated applicant consent before any database write: %j', async body => {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await updateFranchiseApplication({ params: { id: 'fixture-application' }, user: { id: 'fixture-admin', role: 'super_admin' }, body }, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'franchise_signature_requires_applicant' }));
  expect(mockQuery).not.toHaveBeenCalled();
  expect(Pool.mockConnect).not.toHaveBeenCalled();
});
