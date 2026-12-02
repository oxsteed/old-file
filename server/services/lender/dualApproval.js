'use strict';

const AppError = require('../../utils/appError');

function assertDistinctAdmins(makerId, checkerId, code = 'lender_self_approval_forbidden') {
  if (makerId != null && checkerId != null && String(makerId) === String(checkerId)) {
    throw new AppError('A second, different administrator must approve this action.', 403, code);
  }
}

module.exports = { assertDistinctAdmins };