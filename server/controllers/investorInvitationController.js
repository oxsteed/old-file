'use strict';

const service = require('../services/investorInvitationService');

function fail(res, err) {
  const status = Number(err?.statusCode) || (err?.code === 'sign_in_required' ? 409 : 400);
  return res.status(status).json({ error: err?.code === 'sign_in_required' ? err.message : service.GENERIC_FAILURE, code: err?.code || 'investor_invitation_invalid' });
}
exports.create = async (req, res) => {
  try {
    const invitation = await service.createInvitation({
      email: req.body?.email,
      createdBy: req.user.id,
      expiresAt: req.body?.expiresAt,
      language: req.body?.language,
    });
    return res.status(201).json({ invitation });
  } catch (err) {
    // Admin-only route: validation and delivery errors are safe to
    // surface so the Access Control send form can show what to fix
    // (INV-05). The public verify/accept paths stay generic.
    if (['validation_failed', 'invitation_delivery_failed'].includes(err?.code)) {
      return res.status(Number(err.statusCode) || 400).json({ error: err.message, code: err.code });
    }
    return fail(res, err);
  }
};
exports.revoke = async (req, res) => {
  try {
    return res.json({ invitation: await service.revokeInvitation({ id: req.params.id, adminId: req.user.id, reason: req.body?.reason, req }) });
  } catch (err) {
    // Admin-only route: validation errors are safe to surface (the public
    // verify/accept paths keep the generic failure).
    if (['reason_required', 'reason_too_long', 'not_found', 'already_revoked'].includes(err?.code)) {
      return res.status(Number(err.statusCode) || 400).json({ error: err.message, code: err.code });
    }
    return fail(res, err);
  }
};

exports.verify = async (req, res) => {
  try { return res.json(await service.verifyInvitation({ id: req.body?.id, email: req.body?.email, inviteCode: req.body?.inviteCode || req.body?.code, language: req.body?.language || req.headers?.['accept-language'] })); }
  catch (err) { return fail(res, err); }
};

exports.accept = async (req, res) => {
  try {
    const result = await service.acceptInvitation({ email: req.body?.email, proof: req.body?.proof, verificationCode: req.body?.verificationCode || req.body?.code, userId: req.user?.id, account: req.body, request: req });
    // Slice 1 (D-1234): the invite is the admission, approved at accept,
    // with the investor grants minted in the same transaction.
    return res.status(result.created ? 201 : 200).json({ status: result.admission.status, admissionId: result.admission.id, created: result.created, grants: (result.grants || []).map((g) => g.capability) });
  } catch (err) { return fail(res, err); }
};
