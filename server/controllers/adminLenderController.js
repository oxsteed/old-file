'use strict';

const inviteService = require('../services/lender/inviteService');
const raiseService = require('../services/lender/raiseService');
const fundingService = require('../services/lender/fundingService');
const payoutService = require('../services/lender/payoutService');
const withdrawalService = require('../services/lender/withdrawalService');
const adminOverviewService = require('../services/lender/adminOverviewService');
const rejectService = require('../services/lender/rejectService');
const AppError = require('../utils/appError');

async function revokeInvite(req, res, next) {
  try {
    const invitation = await inviteService.revokeInvitation({
      invitationId: req.params.id,
      actorId: req.user.id,
    });
    res.json({ invitation });
  } catch (err) { next(err); }
}

async function proposeInvite(req, res, next) {
  try {
    const { invitation } = await inviteService.proposeInvitation({
      email: req.body?.email,
      createdBy: req.user.id,
      expiresAt: req.body?.expiresAt,
    });
    res.status(201).json({ invitation });
  } catch (err) { next(err); }
}

async function approveInviteSend(req, res, next) {
  try {
    const approved = await inviteService.approveInvitationSend({
      invitationId: req.params.id,
      approverId: req.user.id,
    });
    await inviteService.deliverApprovedInvitation({
      ...approved,
      actorId: req.user.id,
    });
    res.json({ invitationId: approved.invitationId, sent: true });
  } catch (err) { next(err); }
}

async function createRaise(req, res, next) {
  try {
    const raise = await raiseService.createRaise({
      title: req.body?.title,
      goalCents: Number(req.body?.goalCents),
      annualRateBps: Number(req.body?.annualRateBps),
      termMonths: Number(req.body?.termMonths),
      deadlineAt: req.body?.deadlineAt || null,
      minimumSliceCents: req.body?.minimumSliceCents != null ? Number(req.body.minimumSliceCents) : null,
      createdBy: req.user.id,
    });
    res.status(201).json({ raise });
  } catch (err) { next(err); }
}

async function submitRaiseOpen(req, res, next) {
  try {
    const raise = await raiseService.submitRaiseForOpen({ raiseId: req.params.id, requesterId: req.user.id });
    res.json({ raise });
  } catch (err) { next(err); }
}

async function approveRaiseOpen(req, res, next) {
  try {
    const stage = req.body?.stage;
    if (!['first', 'second'].includes(stage)) throw new AppError('stage must be first or second.', 400, 'validation_failed');
    const raise = await raiseService.approveRaiseOpen({
      raiseId: req.params.id,
      approverId: req.user.id,
      stage,
    });
    res.json({ raise });
  } catch (err) { next(err); }
}

async function closeRaise(req, res, next) {
  try {
    const raise = await raiseService.closeRaiseEarly({ raiseId: req.params.id, adminId: req.user.id });
    res.json({ raise });
  } catch (err) { next(err); }
}

async function confirmProofFunding(req, res, next) {
  try {
    const commitment = await fundingService.confirmFunds({
      commitmentId: req.params.commitmentId,
      interestStartsAt: new Date(),
      confirmedByAdmin: req.user.id,
    });
    res.json({ commitment:require('../services/lender/proofUploadService').presentCommitment(commitment) });
  } catch (err) { next(err); }
}

async function queuePayout(req, res, next) {
  try {
    const release = await payoutService.queuePayoutRelease({
      scheduledPayoutId: req.params.scheduledPayoutId,
      requesterId: req.user.id,
    });
    res.json({ release });
  } catch (err) { next(err); }
}

async function approvePayout(req, res, next) {
  try {
    const release = await payoutService.approvePayoutRelease({
      releaseId: req.params.releaseId,
      approverId: req.user.id,
    });
    res.json({ release });
  } catch (err) { next(err); }
}

async function approveWithdrawal(req, res, next) {
  try {
    const withdrawal = await withdrawalService.approveWithdrawal({
      withdrawalId: req.params.withdrawalId,
      approverId: req.user.id,
    });
    res.json({ withdrawal });
  } catch (err) { next(err); }
}

async function getOversight(req, res, next) {
  try {
    const snapshot = await adminOverviewService.getOversightSnapshot();
    res.json(snapshot);
  } catch (err) { next(err); }
}

async function listLenders(req, res, next) {
  try {
    res.json({ lenders: await adminOverviewService.listLenders() });
  } catch (err) { next(err); }
}

async function rejectPayout(req, res, next) {
  try {
    const release = await rejectService.rejectPayoutRelease({
      releaseId: req.params.releaseId, actorId: req.user.id, reason: req.body?.reason,
    });
    res.json({ release });
  } catch (err) { next(err); }
}

async function rejectWithdrawal(req, res, next) {
  try {
    const withdrawal = await rejectService.rejectWithdrawal({
      withdrawalId: req.params.withdrawalId, actorId: req.user.id, reason: req.body?.reason,
    });
    res.json({ withdrawal });
  } catch (err) { next(err); }
}

async function rejectProofFunding(req, res, next) {
  try {
    const commitment = await rejectService.rejectProofFunding({
      commitmentId: req.params.commitmentId, actorId: req.user.id, reason: req.body?.reason,
    });
    res.json({ commitment:require('../services/lender/proofUploadService').presentCommitment(commitment) });
  } catch (err) { next(err); }
}

async function listAudit(req, res, next) {
  try {
    const db = require('../db');
    const { rows } = await db.query(
      `SELECT e.id, e.event_type, e.entity_type, e.entity_id, e.actor_user_id, e.payload, e.created_at,
              NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS actor_name
         FROM lender_audit_events e
         LEFT JOIN users u ON u.id = e.actor_user_id
        ORDER BY e.created_at DESC
        LIMIT 200`,
    );
    res.json({ events: rows });
  } catch (err) { next(err); }
}

// #45 (D-1576): open payout sweep failures, so nothing due goes unseen.
async function listPayoutSweepFailures(req, res, next) {
  try {
    const workerJobs = require('../services/lender/workerJobs');
    const failures = await workerJobs.listSweepFailures({ limit: req.query?.limit });
    res.json({
      failures,
      requesterConfigured: Boolean(String(process.env.LENDER_PAYOUT_WORKER_REQUESTER_ID || '').trim()),
    });
  } catch (err) { next(err); }
}

module.exports = {
  listPayoutSweepFailures,
  proposeInvite,
  revokeInvite,
  approveInviteSend,
  createRaise,
  submitRaiseOpen,
  approveRaiseOpen,
  closeRaise,
  confirmProofFunding,
  queuePayout,
  approvePayout,
  approveWithdrawal,
  getOversight,
  listAudit,
  listLenders,
  rejectPayout,
  rejectWithdrawal,
  rejectProofFunding,
};