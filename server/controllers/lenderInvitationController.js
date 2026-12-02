'use strict';

const service = require('../services/lender/inviteService');

function fail(res, err) {
  const status = Number(err?.statusCode) || (err?.code === 'sign_in_required' ? 409 : 400);
  const exposeMessage = ['sign_in_required', 'validation_failed', 'lender_identity_required', 'verification_delivery_failed']
    .includes(err?.code);
  return res.status(status).json({
    error: exposeMessage ? err.message : service.GENERIC_FAILURE,
    code: err?.code || 'lender_invitation_invalid',
  });
}

exports.verify = async (req, res) => {
  try {
    const result = await service.verifyInvitation({
      id: req.body?.id,
      email: req.body?.email,
      inviteCode: req.body?.inviteCode || req.body?.code,
    });
    return res.json(result);
  } catch (err) {
    return fail(res, err);
  }
};

exports.accept = async (req, res) => {
  try {
    const result = await service.acceptInvitation({
      email: req.body?.email,
      proof: req.body?.proof,
      verificationCode: req.body?.verificationCode || req.body?.code,
      userId: req.user?.id,
      account: req.body,
      agreementVersion: req.body?.agreementVersion || 'lender-agreement-1',
    });
    return res.status(result.created ? 201 : 200).json(result);
  } catch (err) {
    return fail(res, err);
  }
};

exports.acceptExisting = exports.accept;