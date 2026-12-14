'use strict';
// Group 4 rest, item 181: job-level reschedule proposals for hired jobs with
// no appointment. Either party (customer or assigned helper) proposes; only
// the other party accepts or declines; the proposer may withdraw. A new
// proposal from the same side supersedes their open one. Accepting
// re-checks the job is still hired and not started, then moves
// jobs.scheduled_time/scheduled_date in the same transaction. Price,
// payment and payout are never touched.
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DAYS_AHEAD = 180;

async function loadJob(db, jobId, userId, lock = false) {
  if (!UUID.test(jobId || '')) throw new AppError('Invalid job', 400, 'validation_failed');
  const { rows: [job] } = await db.query(
    `SELECT id, client_id, assigned_helper_id, status, scheduled_time FROM jobs
      WHERE id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [jobId]);
  const party = job && (String(job.client_id) === String(userId) || String(job.assigned_helper_id) === String(userId));
  if (!job || !party || !job.assigned_helper_id) throw new AppError('Job not found', 404, 'not_found');
  return job;
}

function present(r, availabilityWarning = null) {
  return { id: r.id, proposedBy: r.proposed_by, proposedTime: r.proposed_time, previousTime: r.previous_time,
    reason: r.reason, status: r.status, decidedAt: r.decided_at, createdAt: r.created_at,
    // G4R-B3 (D-2017): set on the propose response when the new time
    // currently conflicts with the helper's availability. A warning only;
    // the accept re-checks under lock and refuses on conflict.
    availabilityWarning };
}

// G4R-B3 (D-2017): the same availability gate the hire path runs
// (working hours, time-off/travel blocks, booking buffer, daily limit),
// over the accepted bid's estimated duration. Returns the slot check;
// callers decide warn (propose) versus refuse (accept).
async function checkHelperAvailability(db, job, when) {
  const { rows: [bid] } = await db.query(
    "SELECT eta_hours FROM bids WHERE job_id = $1 AND status = 'accepted' LIMIT 1", [job.id]);
  const minutes = Math.min(480, Math.max(15, Math.round((parseFloat(bid?.eta_hours) || 1) * 60)));
  const availabilityService = require('./helperAvailabilityService');
  const timeZone = await availabilityService.getHelperTimeZone(db, job.assigned_helper_id);
  return availabilityService.isSlotFree(
    job.assigned_helper_id,
    when.toISOString(),
    new Date(when.getTime() + minutes * 60_000).toISOString(),
    db,
    timeZone,
    // G4R2-B4 (D-2140): the job being rescheduled never conflicts with
    // or daily-counts against itself; other appointment-less hired
    // jobs do count.
    { excludeJobId: job.id },
  );
}

function availabilityError(slotCheck) {
  if (slotCheck.reason === 'daily_capacity') {
    return new AppError('This helper has reached their daily booking limit for that day.', 409, 'helper_daily_capacity', { reason: slotCheck.reason });
  }
  return new AppError('This helper is not available at that time.', 409, 'helper_unavailable', { reason: slotCheck.reason });
}

async function notify(userId, type, job, proposalId) {
  try {
    await sendNotification({ userId, type, data: { job_id: job.id, proposal_id: proposalId },
      action_url: `/jobs/${job.id}`, idempotencyKey: `${type}:${proposalId}` });
  } catch (error) {
    logger.warn('Job reschedule notification failed', { jobId: job.id, error: error.message });
  }
}

async function list(userId, jobId) {
  const job = await loadJob(pool, jobId, userId);
  const { rows } = await pool.query('SELECT * FROM job_reschedule_proposals WHERE job_id = $1 ORDER BY created_at DESC LIMIT 50', [job.id]);
  // G4R2-B4 (D-2140): the deciding party sees the same availability
  // warning the proposer got, computed live for each open proposal
  // (availabilityWarning: reason string or null, same shape as the
  // propose response). Closed proposals carry no warning.
  const out = [];
  for (const row of rows) {
    let warning = null;
    if (row.status === 'proposed') {
      const slotCheck = await checkHelperAvailability(pool, job, new Date(row.proposed_time));
      warning = slotCheck.free ? null : (slotCheck.reason || 'unavailable');
    }
    out.push(present(row, warning));
  }
  return out;
}

async function propose(userId, jobId, body) {
  const when = new Date(body?.proposedTime);
  const reason = body?.reason == null ? null : String(body.reason).trim().slice(0, 1000) || null;
  if (Number.isNaN(when.getTime())) throw new AppError('Validation failed', 400, 'validation_failed', { proposedTime: 'required ISO time' });
  if (when.getTime() <= Date.now() || when.getTime() > Date.now() + MAX_DAYS_AHEAD * 86400000) {
    throw new AppError('Pick a time in the future, within 180 days', 400, 'reschedule_time_out_of_range');
  }
  const out = await withTransaction(pool, async (db) => {
    const job = await loadJob(db, jobId, userId, true);
    if (job.status !== 'accepted') throw new AppError('Only hired jobs that have not started can be rescheduled', 409, 'reschedule_not_allowed');
    const { rows: [appt] } = await db.query(
      "SELECT 1 FROM appointments WHERE job_id = $1 AND status NOT IN ('cancelled','completed','no_show') LIMIT 1", [job.id]);
    if (appt) throw new AppError('This job has an appointment; reschedule the appointment instead', 409, 'use_appointment_reschedule');
    // Warn, do not refuse: availability can free up before the other side
    // answers, and the accept is the binding check.
    const slotCheck = await checkHelperAvailability(db, job, when);
    await db.query(
      `UPDATE job_reschedule_proposals SET status = 'superseded', decided_at = NOW()
        WHERE job_id = $1 AND proposed_by = $2 AND status = 'proposed'`, [job.id, userId]);
    const { rows: [row] } = await db.query(
      `INSERT INTO job_reschedule_proposals (job_id, proposed_by, proposed_time, previous_time, reason)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`, [job.id, userId, when.toISOString(), job.scheduled_time, reason]);
    return { job, row, availabilityWarning: slotCheck.free ? null : (slotCheck.reason || 'unavailable') };
  }, 'job_reschedule_propose');
  const other = String(out.job.client_id) === String(userId) ? out.job.assigned_helper_id : out.job.client_id;
  await notify(other, 'job_reschedule_proposed', out.job, out.row.id);
  return present(out.row, out.availabilityWarning);
}

async function respond(userId, jobId, proposalId, body) {
  const action = body?.action;
  if (!['accept', 'decline', 'withdraw'].includes(action)) throw new AppError('Validation failed', 400, 'validation_failed', { action: 'accept, decline or withdraw' });
  if (!UUID.test(proposalId || '')) throw new AppError('Invalid proposal', 400, 'validation_failed');
  const out = await withTransaction(pool, async (db) => {
    const job = await loadJob(db, jobId, userId, true);
    const { rows: [p] } = await db.query(
      'SELECT * FROM job_reschedule_proposals WHERE id = $1 AND job_id = $2 FOR UPDATE', [proposalId, job.id]);
    if (!p) throw new AppError('Proposal not found', 404, 'not_found');
    if (p.status !== 'proposed') throw new AppError('This proposal is no longer open', 409, 'proposal_closed');
    const mine = String(p.proposed_by) === String(userId);
    if (action === 'withdraw' ? !mine : mine) throw new AppError('Not allowed for this proposal', 403, 'proposal_forbidden');
    if (action === 'accept') {
      if (job.status !== 'accepted') throw new AppError('The job can no longer be rescheduled', 409, 'reschedule_not_allowed');
      if (new Date(p.proposed_time).getTime() <= Date.now()) throw new AppError('The proposed time has passed', 409, 'reschedule_time_passed');
      // An appointment created after the proposal owns the schedule now;
      // moving only jobs.scheduled_time would split the two records (and
      // the availability check below would read the job's own appointment
      // as a conflict).
      const { rows: [appt] } = await db.query(
        "SELECT 1 FROM appointments WHERE job_id = $1 AND status NOT IN ('cancelled','completed','no_show') LIMIT 1", [job.id]);
      if (appt) throw new AppError('This job has an appointment; reschedule the appointment instead', 409, 'use_appointment_reschedule');
      // G4R-B3 (D-2017): serialize against concurrent hires/reschedules
      // for this helper (same advisory lock as the hire path), then run
      // the hire availability gate. A conflict refuses the accept and
      // leaves the proposal open for a different time.
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`appointments:${job.assigned_helper_id}`]);
      const slotCheck = await checkHelperAvailability(db, job, new Date(p.proposed_time));
      if (!slotCheck.free) throw availabilityError(slotCheck);
      await db.query(
        `UPDATE jobs SET scheduled_time = $2, scheduled_date = ($2::timestamptz AT TIME ZONE 'UTC')::date, updated_at = NOW()
          WHERE id = $1`, [job.id, p.proposed_time]);
    }
    const status = { accept: 'accepted', decline: 'declined', withdraw: 'withdrawn' }[action];
    const { rows: [row] } = await db.query(
      `UPDATE job_reschedule_proposals SET status = $2, decided_by = $3, decided_at = NOW() WHERE id = $1 RETURNING *`,
      [p.id, status, userId]);
    return { job, row };
  }, 'job_reschedule_respond');
  if (action !== 'withdraw') await notify(out.row.proposed_by, `job_reschedule_${out.row.status}`, out.job, out.row.id);
  return present(out.row);
}

module.exports = { list, propose, respond };
