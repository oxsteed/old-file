'use strict';

// Group 16 Slice 8h (836-840): Transition to work — application
// handoff (836), verified progress transfer (837), missing evidence
// checklist (838), application result link (839), first assignment
// support (840).
//
// Owner-scoped throughout: a handoff, application, link, or
// assignment id that belongs to someone else (or does not exist) is
// the same 404 as a missing one. The public result read is the only
// route without auth, and its token is the only credential. No money
// moves anywhere in this slice: applying, transferring progress,
// and first-assignment support are free.

const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const transition = require('../services/learnerTransition');
const { sendNotification } = require('../services/notificationService');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPENING_ID_RE = /^\d+$/;
const TOKEN_RE = /^[0-9a-f]{64}$/i;

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function cleanOptionalText(value, max) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 1 && text.length <= max ? text : false;
}

function openingIdParam(req) {
  const raw = String(req.params.openingId || req.params.id || '');
  if (!OPENING_ID_RE.test(raw)) return null;
  return Number(raw);
}

function idParam(req, name) {
  const raw = String(req.params[name] || '');
  if (!UUID_RE.test(raw)) return null;
  return raw;
}

function applicationIdParam(req) {
  // The routes name the application segment :id (like :id on handoffs
  // and links); the numeric application id lives there.
  const raw = String(req.params.id || '');
  if (!/^\d+$/.test(raw)) return null;
  return Number(raw);
}

// ── 836: Application handoff ──────────────────────────────────────────
// D-985: the handoff runs the real careers apply in the same
// transaction as the handoff row. The answers applyAsUser requires
// (authorized_to_work, needs_sponsorship, cover letter, resume,
// screener answers) pass through untouched; the handoff adds the
// portfolio and the frozen snapshot around them.

async function createHandoff(req, res, next) {
  const openingId = openingIdParam({ params: { openingId: req.body?.opening_id } });
  if (openingId === null) return validationFailed(res, 'opening_id must be a number');
  const body = req.body || {};
  if (body.portfolio_id !== undefined && body.portfolio_id !== null && body.portfolio_id !== '') {
    if (typeof body.portfolio_id !== 'string' || !UUID_RE.test(body.portfolio_id)) {
      return validationFailed(res, 'portfolio_id must be a UUID');
    }
  }
  try {
    const handoff = await transition.createApplicationHandoff({
      learnerId: req.user.id,
      openingId,
      body,
      req,
    });
    // G16-A1: the learner learns the application went through with
    // their verified progress attached, best-effort after the handoff.
    try {
      await sendNotification({
        userId: req.user.id,
        type: 'learn_handoff_created',
        data: { learner_id: req.user.id, handoff_id: handoff.id, application_id: handoff.applicationId, opening_id: openingId },
        action_url: '/learn',
        idempotencyKey: `learn-handoff-created:${handoff.id}`,
      });
    } catch (notifyErr) {
      logger.warn('Handoff created notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({ handoff });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error creating application handoff', { error: err });
    return next(new AppError('Failed to hand off the application', 500, 'application_handoff_failed'));
  }
}

async function listHandoffs(req, res, next) {
  try {
    const handoffs = await transition.listHandoffs(req.user.id);
    return res.json({ handoffs });
  } catch (err) {
    logger.error('Error listing application handoffs', { error: err });
    return next(new AppError('Failed to list application handoffs', 500, 'application_handoffs_failed'));
  }
}

async function getHandoff(req, res, next) {
  const handoffId = idParam(req, 'id');
  if (handoffId === null) return next(notFound('Application handoff not found', 'handoff_not_found'));
  try {
    const handoff = await transition.loadHandoff(transition.pool, req.user.id, handoffId);
    if (!handoff) return next(notFound('Application handoff not found', 'handoff_not_found'));
    const application = await transition.loadApplicationForLearner(transition.pool, req.user.id, handoff.application_id);
    return res.json({ handoff: transition.serializeHandoff(handoff, application) });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error loading application handoff', { error: err });
    return next(new AppError('Failed to load application handoff', 500, 'application_handoff_failed'));
  }
}

// ── 837: Verified progress transfer ───────────────────────────────────
// D-986: the snapshot is frozen on the handoff; a re-transfer while
// the application is still active replaces it and stamps a new
// captured_at. A final-stage application 409s.

async function retransferHandoff(req, res, next) {
  const handoffId = idParam(req, 'id');
  if (handoffId === null) return next(notFound('Application handoff not found', 'handoff_not_found'));
  try {
    const handoff = await transition.retransferVerifiedProgress(req.user.id, handoffId);
    return res.json({ handoff });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error re-transferring verified progress', { error: err });
    return next(new AppError('Failed to re-transfer verified progress', 500, 'verified_progress_failed'));
  }
}

// ── 838: Missing evidence checklist ───────────────────────────────────
// D-987: gaps derive live from the 8f match and name a next step per
// item. Missing evidence never blocks a handoff; blocksHandoff is
// always false.

async function getEvidenceChecklist(req, res, next) {
  const openingId = openingIdParam(req);
  if (openingId === null) return next(notFound('Opportunity not found', 'opening_not_found'));
  try {
    const checklist = await transition.buildEvidenceChecklist(req.user.id, openingId);
    if (!checklist) return next(notFound('Opportunity not found', 'opening_not_found'));
    return res.json({ checklist });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error loading missing evidence checklist', { error: err });
    return next(new AppError('Failed to load missing evidence checklist', 500, 'evidence_checklist_failed'));
  }
}

// ── 839: Application result link ──────────────────────────────────────
// D-988: one open token link per application, 7-day expiry (G-6/G-7).
// The public read shows the live stage and the date it was last
// reached, never the learner's identity.

async function createResultLink(req, res, next) {
  const applicationId = applicationIdParam(req);
  if (applicationId === null) return next(notFound('Application not found', 'application_not_found'));
  try {
    const link = await transition.createResultLink(req.user.id, applicationId);
    // G16-A1: the learner gets a durable record that the result link
    // exists, best-effort; the link itself is never in the notice, it
    // is copied from Learn. A failed send never fails the create.
    try {
      await sendNotification({
        userId: req.user.id,
        type: 'learn_result_link_created',
        data: { learner_id: req.user.id, application_id: String(applicationId), link_id: link.id },
        action_url: '/learn',
        idempotencyKey: `learn-result-link-created:${link.id}`,
      });
    } catch (notifyErr) {
      logger.warn('Result link created notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({ link });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error creating application result link', { error: err });
    return next(new AppError('Failed to create application result link', 500, 'result_link_failed'));
  }
}

async function listResultLinks(req, res, next) {
  const applicationId = applicationIdParam(req);
  if (applicationId === null) return next(notFound('Application not found', 'application_not_found'));
  try {
    const links = await transition.listResultLinks(req.user.id, applicationId);
    return res.json({ links });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error listing application result links', { error: err });
    return next(new AppError('Failed to list application result links', 500, 'result_link_failed'));
  }
}

async function revokeResultLink(req, res, next) {
  const applicationId = applicationIdParam(req);
  if (applicationId === null) return next(notFound('Application not found', 'application_not_found'));
  const linkId = idParam(req, 'linkId');
  if (linkId === null) return next(notFound('Result link not found', 'result_link_not_found'));
  try {
    const link = await transition.revokeResultLink(req.user.id, applicationId, linkId);
    return res.json({ link });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error revoking application result link', { error: err });
    return next(new AppError('Failed to revoke application result link', 500, 'result_link_failed'));
  }
}

async function getPublicApplicationResult(req, res, next) {
  const token = String(req.params.token || '');
  if (!TOKEN_RE.test(token)) return next(notFound('Application result not found', 'result_link_not_found'));
  try {
    const result = await transition.getPublicApplicationResult(token);
    if (!result) return next(notFound('Application result not found', 'result_link_not_found'));
    return res.json({ result });
  } catch (err) {
    logger.error('Error loading public application result', { error: err });
    return next(new AppError('Failed to load application result', 500, 'result_link_failed'));
  }
}

// ── 840: First assignment support ─────────────────────────────────────
// D-989: support opens once the application stage is hired, and only
// then. Five fixed starter items plus learner-added items; starter
// items can only be marked done, never deleted.

async function createFirstAssignment(req, res, next) {
  const applicationId = applicationIdParam(req);
  if (applicationId === null) return next(notFound('Application not found', 'application_not_found'));
  try {
    const assignment = await transition.createFirstAssignment(req.user.id, applicationId);
    return res.status(201).json({ assignment });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error opening first assignment support', { error: err });
    return next(new AppError('Failed to open first assignment support', 500, 'first_assignment_failed'));
  }
}

async function getFirstAssignment(req, res, next) {
  const applicationId = applicationIdParam(req);
  if (applicationId === null) return next(notFound('Application not found', 'application_not_found'));
  try {
    const assignment = await transition.getFirstAssignment(req.user.id, applicationId);
    if (!assignment) return next(notFound('First assignment support not found', 'assignment_not_found'));
    return res.json({ assignment });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error loading first assignment support', { error: err });
    return next(new AppError('Failed to load first assignment support', 500, 'first_assignment_failed'));
  }
}

async function addFirstAssignmentItem(req, res, next) {
  const assignmentId = idParam(req, 'id');
  if (assignmentId === null) return next(notFound('First assignment support not found', 'assignment_not_found'));
  const label = cleanOptionalText(req.body?.label, 200);
  if (label === false) return validationFailed(res, 'label must be 1-200 characters');
  if (label === null) return validationFailed(res, 'label is required');
  try {
    const item = await transition.addFirstAssignmentItem(req.user.id, assignmentId, label);
    return res.status(201).json({ item: {
      id: String(item.id), label: item.label, isStarter: Boolean(item.is_starter),
      done: Boolean(item.done), doneAt: item.done_at || null, sort: Number(item.sort),
    } });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error adding first assignment item', { error: err });
    return next(new AppError('Failed to add checklist item', 500, 'first_assignment_failed'));
  }
}

async function doneFirstAssignmentItem(req, res, next) {
  return setItemDone(req, res, next, true);
}

async function undoneFirstAssignmentItem(req, res, next) {
  return setItemDone(req, res, next, false);
}

async function setItemDone(req, res, next, done) {
  const assignmentId = idParam(req, 'id');
  if (assignmentId === null) return next(notFound('First assignment support not found', 'assignment_not_found'));
  const itemId = idParam(req, 'itemId');
  if (itemId === null) return next(notFound('Checklist item not found', 'item_not_found'));
  try {
    const assignment = await transition.setFirstAssignmentItemDone(req.user.id, assignmentId, itemId, done);
    return res.json({ assignment });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error updating first assignment item', { error: err });
    return next(new AppError('Failed to update checklist item', 500, 'first_assignment_failed'));
  }
}

async function deleteFirstAssignmentItem(req, res, next) {
  const assignmentId = idParam(req, 'id');
  if (assignmentId === null) return next(notFound('First assignment support not found', 'assignment_not_found'));
  const itemId = idParam(req, 'itemId');
  if (itemId === null) return next(notFound('Checklist item not found', 'item_not_found'));
  try {
    await transition.deleteFirstAssignmentItem(req.user.id, assignmentId, itemId);
    return res.json({ deleted: true });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error deleting first assignment item', { error: err });
    return next(new AppError('Failed to delete checklist item', 500, 'first_assignment_failed'));
  }
}

async function requestMentorCheckin(req, res, next) {
  const assignmentId = idParam(req, 'id');
  if (assignmentId === null) return next(notFound('First assignment support not found', 'assignment_not_found'));
  const mentorId = req.body?.mentor_id;
  if (typeof mentorId !== 'string' || !UUID_RE.test(mentorId)) {
    return validationFailed(res, 'mentor_id must be a UUID');
  }
  const note = cleanOptionalText(req.body?.note, 500);
  if (note === false) return validationFailed(res, 'note must be 1-500 characters');
  try {
    const assignment = await transition.requestMentorCheckin(req.user.id, assignmentId, mentorId, note);
    // D-1298 (21): the mentor is notified after the request commits, so
    // the check-in is a real ask, not a stamp the learner ticks alone.
    // The notice is best-effort: a failed send never fails the request.
    try {
      await sendNotification({
        userId: mentorId,
        type: 'learn_mentor_checkin_requested',
        data: { learner_id: req.user.id, assignment_id: assignmentId },
        action_url: '/learn',
        idempotencyKey: `learn-mentor-checkin:${assignmentId}:${assignment.mentorCheckinRequestedAt}`,
      });
    } catch (notifyErr) {
      logger.warn('Mentor check-in notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.json({ assignment });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error requesting mentor check-in', { error: err });
    return next(new AppError('Failed to request mentor check-in', 500, 'first_assignment_failed'));
  }
}

// D-1298 (21): the learner's complete endpoint no longer completes the
// check-in — only the mentor confirms it. Kept as an explicit refusal
// (not a silent 404) so a learner client calling the old flow learns
// the check-in now waits on the mentor.
async function completeMentorCheckin(req, res, next) {
  const assignmentId = idParam(req, 'id');
  if (assignmentId === null) return next(notFound('First assignment support not found', 'assignment_not_found'));
  return res.status(409).json({
    error: 'Only the mentor can confirm a mentor check-in',
    code: 'checkin_requires_mentor_confirmation',
  });
}

// D-1298 (21): the mentor's check-in surface — list requested check-ins
// and confirm one. A mentor sees only check-ins naming them; any other
// assignment id is the same 404 as a missing one.
async function listMentorCheckins(req, res, next) {
  try {
    const checkins = await transition.listMentorCheckins(req.user.id);
    return res.json({ checkins });
  } catch (err) {
    logger.error('Error listing mentor check-ins', { error: err });
    return next(new AppError('Failed to list mentor check-ins', 500, 'first_assignment_failed'));
  }
}

async function confirmMentorCheckin(req, res, next) {
  const assignmentId = idParam(req, 'id');
  if (assignmentId === null) return next(notFound('First assignment support not found', 'assignment_not_found'));
  try {
    const assignment = await transition.confirmMentorCheckin(req.user.id, assignmentId);
    return res.json({ assignment });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error confirming mentor check-in', { error: err });
    return next(new AppError('Failed to confirm mentor check-in', 500, 'first_assignment_failed'));
  }
}

async function completeFirstAssignment(req, res, next) {
  const assignmentId = idParam(req, 'id');
  if (assignmentId === null) return next(notFound('First assignment support not found', 'assignment_not_found'));
  try {
    const assignment = await transition.completeFirstAssignment(req.user.id, assignmentId);
    return res.json({ assignment });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error completing first assignment support', { error: err });
    return next(new AppError('Failed to complete first assignment support', 500, 'first_assignment_failed'));
  }
}

module.exports = {
  createHandoff,
  listHandoffs,
  getHandoff,
  retransferHandoff,
  getEvidenceChecklist,
  createResultLink,
  listResultLinks,
  revokeResultLink,
  getPublicApplicationResult,
  createFirstAssignment,
  getFirstAssignment,
  addFirstAssignmentItem,
  doneFirstAssignmentItem,
  undoneFirstAssignmentItem,
  deleteFirstAssignmentItem,
  requestMentorCheckin,
  completeMentorCheckin,
  listMentorCheckins,
  confirmMentorCheckin,
  completeFirstAssignment,
};
