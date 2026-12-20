'use strict';

const { computedHours } = require('./restaurantPunchHours');
// Portal Phase 1 ledger (D-2385): offboarding close is a clock_out
// fact on the employee chain in the offboarding transaction.
const shiftLedger = require('./restaurantShiftLedger');

// G6 finding 8: the offboarding punch close follows the same policy as
// the close-of-day sweep (restaurantPunchCloseout.AUTO_CLOSE_CAP_HOURS):
// no single punch is credited beyond 12 hours without a manager looking
// at it. Kept as a local constant so this module stays free of the
// closeout sweep's notification chain; group6SliceS4.test.js pins the
// two values equal.
const PUNCH_AUTO_CLOSE_CAP_HOURS = 12;

/**
 * server/services/staffOffboarding.js
 *
 * Offboarding side effects for a removed team member (staff review S-11).
 * Runs inside the caller's transaction so the membership revoke, the
 * device/drawer cleanup, the work reassignment and the offboarding record
 * commit or roll back together:
 *
 *   - restaurant staff PINs for the user are deactivated at every
 *     restaurant owned by the business (previously a removed employee's
 *     PIN kept working at the POS);
 *   - open staff sub-sessions (restaurant_staff_sessions) for the user are
 *     ended at every restaurant owned by the business. Auth-audit item 3:
 *     a revoked employee's session used to keep stamping acting_staff_user_id
 *     on POS writes and tip attribution until idle expiry or the 12h cap;
 *     ending it here closes the gap. Fail closed: the UPDATE runs in the
 *     caller's transaction, so if it throws, the membership revoke and all
 *     sibling cleanup roll back with it.
 *   - POS drawers (restaurant_pos_shifts) the user left open are flagged
 *     for a manager close instead of silently staying open. They are NOT
 *     force-closed: the cash inside still has to be counted by a manager.
 *   - open crew tasks and corrective actions assigned to the user are
 *     REASSIGNED to a manager (never NULLed): the acting manager when
 *     they hold a manager/owner role on the business, else the business
 *     owner. Completed items keep their assignee: they are history.
 *   - G-37: open business bookings owned by the user (pending or
 *     accepted) are REASSIGNED to the same target, with their linked
 *     appointments and two-party conversations. The booking, its deposit
 *     and its appointment are preserved; only the provider moves. The
 *     user's personal (non-business) bookings are untouched.
 *   - a staff_offboarding_records row captures the whole outcome plus the
 *     retention deadline (businesses.staff_record_retention_years,
 *     default 7 years) before which the staff history must be kept.
 *   - G5-3 (Batch E, 294): in-progress OxSteed jobs the member held
 *     through this business move to the same reassignment target (see
 *     the jobs block below). jobs carry no business_id, so only
 *     business-attributed jobs move: jobs linked to a business booking
 *     (booking_requests.business_id -> appointments.job_id) or to one
 *     of the business's team tasks (business_team_tasks.job_id).
 *     Unattributed jobs are the member's own work and stay with them;
 *     finished jobs stay as history, and jobs with an open dispute
 *     (dispute_status 'open'/'under_review') stay put until the
 *     dispute resolves.
 *   - G5-32 (Batch E, 298): the member's workspace contexts for this
 *     business are deleted here, so every removal path (remove, legacy
 *     revoke, expiry, self-leave) clears them, not just self-leave.
 *   - G5-R31/R32/R33 (Groups 5-6 slice B, D-1833/D-1834): the remove path
 *     now cleans up exactly what self-leave does — future shifts are
 *     cancelled (never silently reassigned), open punches are system-closed
 *     as 'offboarded', coverage requests are cancelled/reopened, open
 *     routed exceptions move to the reassignment target, crew spots on open
 *     appointments are deleted, absence delegations are cancelled, and all
 *     open standalone business appointments move to the reassignment target
 *     (with assignment-event rows). The counts object carries the new
 *     counters; the staff_offboarding_records row keeps its existing columns
 *     (no migration in this slice).
 *
 * G5-32 business-scoped sessions (approved-decisions batch, D-926):
 * sessions carry a business id, stamped when the user selects a
 * workspace (setWorkspaceContext binds the presenting session via its
 * sid); NULL means an account-level session. When revokeBusinessSessions
 * is true (the remove/revoke paths; default), only the sessions bound
 * to THIS business are revoked in this transaction, so the member keeps
 * their personal account and their other businesses: their other
 * sessions stay valid and refresh. After re-login the member lands on
 * Personal Home: the workspace route redirects an unknown business to
 * `/` (G5-31) and the home route renders the workspaceUnavailable
 * notice there. The expiry and self-leave paths pass
 * revokeBusinessSessions: false, so a member whose access simply ended
 * (or who left voluntarily) loses no session at all. Business routes
 * still deny without membership, so a surviving session can never mint
 * business access on its own.
 *
 * Staff history is deliberately NOT deleted here. Schedules, time entries
 * and training records are wage-and-hour history; migrations 946 and 1202
 * switched their user foreign keys to ON DELETE SET NULL so they also
 * survive an account hard-delete.
 *
 * @param {object} client  pg client inside an open transaction
 * @param {object} args
 * @param {number} args.businessId
 * @param {string} args.userId    the removed member's user id
 * @param {string} [args.reason]  recorded on flagged drawers and the record
 * @param {number} [args.membershipId] the revoked business_members id
 * @param {string} [args.removedBy]    the acting user id
 * @param {string} [args.reassignToUserId] preferred manager for open work
 * @returns {Promise<object>} counts, the reassignment target and the record
 */
async function resolveReassignTarget(client, businessId, preferredUserId) {
  if (preferredUserId) {
    const { rows } = await client.query(
      `SELECT 1 FROM business_members
        WHERE business_id = $1 AND member_id = $2 AND status = 'active' AND role = 'manager'
       UNION
       SELECT 1 FROM businesses WHERE id = $1 AND user_id = $2`,
      [businessId, preferredUserId]
    );
    if (rows.length) return preferredUserId;
  }
  // The business always has an owner, so the chain never ends at NULL.
  const { rows: [biz] } = await client.query(
    'SELECT user_id FROM businesses WHERE id = $1',
    [businessId]
  );
  return (biz && biz.user_id) || null;
}

async function applyStaffOffboarding(client, {
  businessId,
  userId,
  reason = null,
  membershipId = null,
  removedBy = null,
  reassignToUserId = null,
  revokeBusinessSessions = true,
} = {}) {
  const empty = {
    pinsDeactivated: 0,
    sessionsEnded: 0,
    drawersFlagged: 0,
    crewTasksReassigned: 0,
    correctiveActionsReassigned: 0,
    bookingsReassigned: 0,
    appointmentsReassigned: 0,
    jobsReassigned: 0,
    workspaceContextsCleared: 0,
    reassignedToUserId: null,
    offboardingRecord: null,
    refreshTokensRevoked: 0,
    shiftsCancelled: 0,
    timeEntriesClosed: 0,
    coverageCancelled: 0,
    coverageReopened: 0,
    exceptionsRerouted: 0,
    crewSpotsRemoved: 0,
    delegationsCancelled: 0,
    standaloneAppointmentsReassigned: 0,
  };
  if (!client || !businessId || !userId) return empty;

  const pins = await client.query(
    `UPDATE restaurant_staff_pins p
        SET is_active = FALSE, updated_at = NOW()
      WHERE p.staff_user_id = $1
        AND p.is_active = TRUE
        AND p.restaurant_id IN (
          SELECT id FROM food_restaurants WHERE business_id = $2
        )
      RETURNING p.id`,
    [userId, businessId]
  );

  // Auth-audit item 3: end every open staff sub-session for the user at
  // every restaurant owned by the business, inside the same transaction.
  // resolveStaffSession checks only token/restaurant/expiry, so without
  // this a revoked employee's session would keep stamping
  // acting_staff_user_id on POS writes (and tip attribution) until the
  // idle expiry or the 12h absolute cap. Any failure here throws and rolls
  // the whole offboarding transaction back (fail closed).
  const sessions = await client.query(
    `UPDATE restaurant_staff_sessions s
        SET ended_at = NOW(), end_reason = 'offboarded'
      WHERE s.staff_user_id = $1
        AND s.ended_at IS NULL
        AND s.restaurant_id IN (
          SELECT id FROM food_restaurants WHERE business_id = $2
        )
      RETURNING s.id`,
    [userId, businessId]
  );

  const drawers = await client.query(
    `UPDATE restaurant_pos_shifts s
        SET flagged_for_close_at = NOW(),
            flagged_for_close_reason = $3
      WHERE s.staff_user_id = $1
        AND s.status = 'open'
        AND s.flagged_for_close_at IS NULL
        AND s.restaurant_id IN (
          SELECT id FROM food_restaurants WHERE business_id = $2
        )
      RETURNING s.id`,
    [userId, businessId, reason ? `${reason}: staff member removed from the team` : 'Staff member removed from the team']
  );

  // S-11: open work is reassigned to a manager, never orphaned to NULL.
  const reassignTo = await resolveReassignTarget(client, businessId, reassignToUserId);

  // G5-R32 (D-1834): mirror the four leave() cleanups, so the remove path
  // stops dropping what self-leave handles. These run after the target is
  // resolved because the reroute needs it; leave() runs the same statements
  // before calling here, so on the self-leave path they match zero rows the
  // second time (idempotent).
  const coverageAsRequester = await client.query(
    `UPDATE business_shift_coverage_requests SET status='cancelled'
      WHERE business_id=$1 AND requester_id=$2 AND status IN ('open','claimed') RETURNING id`,
    [businessId, userId]);
  const coverageAsClaimer = await client.query(
    `UPDATE business_shift_coverage_requests SET status='open', claimed_by=NULL, claimed_at=NULL
      WHERE business_id=$1 AND claimed_by=$2 AND status='claimed' RETURNING id`,
    [businessId, userId]);
  const exceptions = await client.query(
    `UPDATE business_work_exceptions SET routed_to=$3, updated_at=NOW(), version=version+1
      WHERE business_id=$1 AND routed_to=$2 AND status IN ('open','acknowledged') RETURNING id`,
    [businessId, userId, reassignTo]);
  const crewSpots = await client.query(
    `DELETE FROM business_appointment_crew c USING business_appointments a
      WHERE a.id=c.appointment_id AND c.business_id=$1 AND c.user_id=$2 AND a.status IN ('pending','confirmed') RETURNING c.appointment_id`,
    [businessId, userId]);
  const delegations = await client.query(
    `UPDATE business_absence_delegations SET status='cancelled'
      WHERE business_id=$1 AND (user_id=$2 OR delegate_id=$2) AND status IN ('proposed','accepted') AND ends_at > NOW() RETURNING id`,
    [businessId, userId]);

  // G5-R31 (D-1833): future shifts are cancelled, never left staffed by a
  // removed member; an open punch is system-closed as 'offboarded' (the
  // same flag the close-of-day sweep stamps), with hours derived from the
  // punch. Wage history itself is kept: rows are closed, not deleted.
  // G6 finding 8: the punch close is capped at the closeout bound, never
  // at removal time alone. A forgotten Friday punch removed on Monday
  // used to credit ~72 paid hours. The bound is the published shift end
  // for the punch (containing shift, else nearest shift end after
  // clock-in, same SQL shape as restaurantPunchCloseout), else
  // clock-in + PUNCH_AUTO_CLOSE_CAP_HOURS. A punch still inside its
  // shift closes at removal time as before. Hours are net of breaks
  // (computedHours), and each close writes the same edit-audit row the
  // sweep writes. Punches close before shifts are cancelled below so
  // today's containing shift is still visible to the bound lookup.
  const { rows: openPunches } = await client.query(
    `SELECT te.*,
            (SELECT ((sh.shift_date + sh.end_time
                       + CASE WHEN sh.end_time <= sh.start_time THEN INTERVAL '1 day' ELSE INTERVAL '0 days' END)
                      AT TIME ZONE COALESCE(l.timezone, b.timezone, 'UTC'))
               FROM business_staff_shifts sh
              WHERE sh.business_id = te.business_id
                AND sh.user_id = te.user_id
                AND sh.shift_date = te.entry_date
                AND sh.published_at IS NOT NULL
                AND sh.cancelled_at IS NULL
                AND sh.location_id IS NOT DISTINCT FROM te.location_id
                AND te.clock_in_at >= ((sh.shift_date + sh.start_time) AT TIME ZONE COALESCE(l.timezone, b.timezone, 'UTC'))
                AND te.clock_in_at < ((sh.shift_date + sh.end_time
                       + CASE WHEN sh.end_time <= sh.start_time THEN INTERVAL '1 day' ELSE INTERVAL '0 days' END)
                      AT TIME ZONE COALESCE(l.timezone, b.timezone, 'UTC'))
              ORDER BY sh.start_time DESC LIMIT 1) AS containing_close_at,
            (SELECT ((sh.shift_date + sh.end_time
                       + CASE WHEN sh.end_time <= sh.start_time THEN INTERVAL '1 day' ELSE INTERVAL '0 days' END)
                      AT TIME ZONE COALESCE(l.timezone, b.timezone, 'UTC'))
               FROM business_staff_shifts sh
              WHERE sh.business_id = te.business_id
                AND sh.user_id = te.user_id
                AND sh.shift_date IN (te.entry_date, te.entry_date - 1)
                AND sh.published_at IS NOT NULL
                AND sh.cancelled_at IS NULL
                AND sh.location_id IS NOT DISTINCT FROM te.location_id
                AND ((sh.shift_date + sh.end_time
                       + CASE WHEN sh.end_time <= sh.start_time THEN INTERVAL '1 day' ELSE INTERVAL '0 days' END)
                      AT TIME ZONE COALESCE(l.timezone, b.timezone, 'UTC')) > te.clock_in_at
              ORDER BY ((sh.shift_date + sh.end_time
                       + CASE WHEN sh.end_time <= sh.start_time THEN INTERVAL '1 day' ELSE INTERVAL '0 days' END)
                      AT TIME ZONE COALESCE(l.timezone, b.timezone, 'UTC')) ASC LIMIT 1) AS fallback_close_at
       FROM business_time_entries te
       JOIN businesses b ON b.id = te.business_id
       LEFT JOIN restaurant_locations l ON l.id = te.location_id
      WHERE te.business_id=$1 AND te.user_id=$2 AND te.clock_in_at IS NOT NULL
        AND te.clock_out_at IS NULL AND te.voided_at IS NULL
      ORDER BY te.clock_in_at ASC, te.id ASC
      FOR UPDATE OF te`,
    [businessId, userId]);
  let punchesClosed = 0;
  for (const entry of openPunches) {
    const clockInMs = new Date(entry.clock_in_at).getTime();
    if (!Number.isFinite(clockInMs)) continue;
    const shiftEnd = entry.containing_close_at || entry.fallback_close_at;
    let boundMs = shiftEnd ? new Date(shiftEnd).getTime() : NaN;
    if (!Number.isFinite(boundMs) || boundMs <= clockInMs) {
      boundMs = clockInMs + PUNCH_AUTO_CLOSE_CAP_HOURS * 3600 * 1000;
    }
    const closeMs = Math.min(Date.now(), boundMs);
    const closeAt = new Date(closeMs);
    const hours = computedHours({ ...entry, clock_out_at: closeAt }, closeMs);
    const { rows: updated } = await client.query(
      `UPDATE business_time_entries
          SET clock_out_at=$1, system_closed_at=NOW(), system_closed_reason='offboarded',
              hours_worked=$2
        WHERE id=$3 AND business_id=$4 AND clock_out_at IS NULL AND voided_at IS NULL
        RETURNING id`,
      [closeAt.toISOString(), hours > 0 ? hours : null, entry.id, businessId]);
    if (!updated.length) continue;
    punchesClosed += 1;
    await shiftLedger.appendShiftLedgerEvent(client, {
      businessId,
      locationId: entry.location_id,
      employeeUserId: userId,
      timeEntryId: entry.id,
      eventType: 'clock_out',
      actorUserId: removedBy || null,
      actorRole: 'system',
      source: 'system',
      occurredAt: closeAt.toISOString(),
      workDate: entry.entry_date,
      beforeClockInAt: entry.clock_in_at,
      afterClockInAt: entry.clock_in_at,
      afterClockOutAt: closeAt.toISOString(),
      hoursWorked: hours > 0 ? hours : null,
      idempotencyKey: `system-close:${entry.id}:${closeAt.toISOString()}`,
      payload: { system_close_reason: 'offboarded' },
    });
    await client.query(
      `INSERT INTO business_time_entry_edits
         (entry_id, business_id, editor_user_id, approved_by, field, old_value, new_value, reason)
       VALUES ($1, $2, $3, NULL, 'clock_out_at', NULL, $4, $5)`,
      [entry.id, businessId, removedBy || null, closeAt.toISOString(),
        closeMs < boundMs
          ? 'System close at staff offboarding (member removed mid-shift)'
          : 'System close at staff offboarding, capped at the published shift end or clock-in + 12 hours (forgotten punch)']);
  }
  const punches = { rowCount: punchesClosed };
  const shifts = await client.query(
    `UPDATE business_staff_shifts SET cancelled_at=NOW()
      WHERE business_id=$1 AND user_id=$2 AND cancelled_at IS NULL AND shift_date >= CURRENT_DATE RETURNING id`,
    [businessId, userId]);

  // G5-R33 (D-1834): standalone appointments (created directly, no booking)
  // move to the same target as everything else. A dispatched visit keeps
  // its pending dispatch so the new assignee must confirm it. Runs before
  // the booking loop below, which then finds those rows already moved.
  // D-1888 (integration fix): the standalone move used to take every open
  // appointment, including booking-linked ones, so the booking loop below
  // found them already moved and counted zero — the G-37 offboarding
  // test (appointmentsReassigned = 1) failed. Standalone means no
  // booking: booking-linked appointments move in the booking loop, where
  // they are counted.
  let standaloneAppointmentsReassigned = 0;
  if (reassignTo) {
    const { rows: standalone } = await client.query(
      `UPDATE business_appointments SET staff_id=$3, updated_at=NOW(),
           dispatch_status = CASE WHEN dispatch_status IS NULL THEN NULL ELSE 'pending' END,
           dispatch_responded_at = CASE WHEN dispatch_status IS NULL THEN dispatch_responded_at ELSE NULL END
         WHERE business_id=$1 AND staff_id=$2 AND status IN ('pending','confirmed','in_progress')
           AND NOT EXISTS (SELECT 1 FROM booking_requests br WHERE br.business_appointment_id = business_appointments.id)
         RETURNING id, staff_id`,
      [businessId, userId, reassignTo]);
    standaloneAppointmentsReassigned = standalone.length;
    for (const a of standalone) {
      await client.query(
        `INSERT INTO business_appointment_assignment_events(appointment_id,business_id,from_staff_id,to_staff_id,actor_id,source)
         VALUES($1,$2,$3,$4,$5,'offboarding')`,
        [a.id, businessId, userId, reassignTo, removedBy || reassignTo]);
    }
  }

  const teamTasks=await client.query("UPDATE business_team_tasks SET assignee_id=$3,version=version+1 WHERE business_id=$1 AND assignee_id=$2 AND status='open' RETURNING id",[businessId,userId,reassignTo]);

  const crewTasks = await client.query(
    `UPDATE restaurant_crew_tasks t
        SET assigned_to = $3, updated_at = NOW()
      WHERE t.assigned_to = $1
        AND t.status IN ('not_started', 'in_progress', 'needs_approval')
        AND t.restaurant_id IN (
          SELECT id FROM food_restaurants WHERE business_id = $2
        )
      RETURNING t.id`,
    [userId, businessId, reassignTo]
  );

  const correctiveActions = await client.query(
    `UPDATE restaurant_corrective_actions a
        SET assignee_id = $3, updated_at = NOW()
      WHERE a.assignee_id = $1
        AND a.status IN ('open', 'in_progress')
        AND a.audit_id IN (
          SELECT au.id FROM restaurant_audits au
            JOIN food_restaurants r ON r.id = au.restaurant_id
           WHERE r.business_id = $2
        )
      RETURNING a.id`,
    [userId, businessId, reassignTo]
  );

  // G-37: open business bookings owned by the departing member move to
  // the reassignment target the same way crew tasks do: the booking, its
  // deposit, and its appointment are preserved, only the provider moves.
  // The departing member's personal (non-business) bookings are untouched;
  // they are not business work. A double-booked target fails the whole
  // offboarding closed on the appointment overlap guard, like every other
  // failure in this transaction.
  const { rows: bookingsToMove } = await client.query(
    `SELECT id, appointment_id, business_appointment_id, conversation_id FROM booking_requests
      WHERE helper_id = $1 AND business_id = $2 AND status IN ('pending', 'accepted')`,
    [userId, businessId]
  );
  const bookings = await client.query(
    `UPDATE booking_requests
        SET helper_id = $3, updated_at = NOW()
      WHERE helper_id = $1 AND business_id = $2 AND status IN ('pending', 'accepted')
      RETURNING id`,
    [userId, businessId, reassignTo]
  );
  let appointmentsReassigned = 0;
  for (const row of bookingsToMove) {
    if (!row.appointment_id) continue;
    const moved = await client.query(
      `UPDATE appointments SET helper_id = $2, updated_at = NOW()
        WHERE id = $1 AND helper_id = $3 AND status <> 'cancelled'`,
      [row.appointment_id, reassignTo, userId]
    );
    appointmentsReassigned += moved.rowCount || 0;
  }
  // Business bookings link their appointment through
  // business_appointment_id instead: the staff member on the live
  // business appointment moves the same way.
  for (const row of bookingsToMove) {
    if (!row.business_appointment_id) continue;
    const moved = await client.query(
      `UPDATE business_appointments SET staff_id = $2, updated_at = NOW()
        WHERE id = $1 AND staff_id = $3 AND status IN ('pending', 'confirmed', 'in_progress')`,
      [row.business_appointment_id, reassignTo, userId]
    );
    appointmentsReassigned += moved.rowCount || 0;
  }
  for (const row of bookingsToMove) {
    if (!row.conversation_id) continue;
    await client.query(
      'UPDATE conversations SET helper_id = $2, updated_at = NOW() WHERE id = $1 AND helper_id = $3',
      [row.conversation_id, reassignTo, userId]
    );
  }

  // G5-3 (294): business-attributed OxSteed jobs move to the same
  // reassignment target as bookings and tasks, in this transaction.
  // jobs carry no business_id, so attribution is by link only: a job
  // reached through one of this business's bookings
  // (booking_requests.business_id -> appointments.job_id) or through
  // one of this business's team tasks (business_team_tasks.job_id).
  // Only live assigned jobs move ('accepted'/'in_progress' in the
  // job_status enum) with no open dispute (dispute_status 'open' /
  // 'under_review');
  // finished jobs stay as history, and unattributed jobs are the
  // member's own work and stay with them. Moving the row also
  // blocks the member: every job endpoint keys on client_id /
  // assigned_helper_id, so a removed member is no longer the assignee
  // and can no longer view, message on, or complete the job. Each move
  // writes a job_revisions row (D-474 pattern, source 'system') so the
  // client sees who held the job and who it moved to.
  let jobsReassigned = 0;
  if (reassignTo) {
    const { rows: jobsToMove } = await client.query(
      `SELECT j.id FROM jobs j
        WHERE j.assigned_helper_id = $1 AND j.deleted_at IS NULL
          AND j.status IN ('accepted', 'in_progress') AND j.dispute_status NOT IN ('open', 'under_review')
          AND (EXISTS (SELECT 1 FROM appointments a JOIN booking_requests br ON br.appointment_id = a.id
                        WHERE a.job_id = j.id AND br.business_id = $2)
            OR EXISTS (SELECT 1 FROM business_team_tasks t WHERE t.job_id = j.id AND t.business_id = $2))`,
      [userId, businessId]
    );
    for (const job of jobsToMove) {
      const { rows: [updated] } = await client.query(
        `UPDATE jobs SET assigned_helper_id = $2, version = version + 1, updated_at = NOW()
          WHERE id = $1 AND assigned_helper_id = $3 AND status IN ('accepted', 'in_progress') AND dispute_status NOT IN ('open', 'under_review')
          RETURNING version, revision`,
        [job.id, reassignTo, userId]
      );
      if (!updated) continue;
      await client.query(
        `INSERT INTO job_revisions
           (job_id, version, revision, is_material, source, actor_id, actor_role, reason, changes, snapshot,
            request_id, idempotency_key)
         VALUES ($1, $2, $3, TRUE, 'system', $4, 'system', 'Staff offboarding: job reassigned to manager', $5::jsonb, NULL, NULL, NULL)`,
        [job.id, updated.version, updated.revision, removedBy,
          JSON.stringify({ assigned_helper_id: { from: userId, to: reassignTo } })]
      );
      jobsReassigned += 1;
    }
  }

  // G5-32 (298): clear this business's workspace contexts for the
  // removed member on every removal path, not just self-leave.
  const contexts = await client.query(
    'DELETE FROM user_workspace_contexts WHERE user_id = $1 AND business_id = $2 RETURNING business_id',
    [userId, businessId]
  );

  // Audit fix (finding 32), business-scoped per G5-32 (D-926): a refresh
  // token is a long-lived credential, not a membership row. Revoke only
  // the sessions bound to THIS business inside the same transaction, so
  // a revoked member cannot silently mint new access tokens for this
  // business, while their personal account and other businesses keep
  // working. Sessions with business_id NULL (never bound to a workspace)
  // are account-level and survive. Any failure rolls the offboarding
  // back (fail closed).
  // NOTE: refresh tokens live in the `sessions` table (migration 027 dropped
  // the legacy refresh_tokens table; authController uses sessions).
  const refreshTokens = revokeBusinessSessions ? await client.query(
    `UPDATE sessions SET is_valid = FALSE, revoked_at = NOW()
      WHERE user_id = $1 AND business_id = $2 AND is_valid = TRUE
      RETURNING id`,
    [userId, businessId]
  ) : {rowCount:0};

  const counts = {
    pinsDeactivated: pins.rowCount || 0,
    sessionsEnded: sessions.rowCount || 0,
    drawersFlagged: drawers.rowCount || 0,
    crewTasksReassigned: crewTasks.rowCount || 0,
    teamTasksReassigned: teamTasks.rowCount || 0,
    correctiveActionsReassigned: correctiveActions.rowCount || 0,
    bookingsReassigned: bookings.rowCount || 0,
    appointmentsReassigned,
    jobsReassigned,
    workspaceContextsCleared: contexts.rowCount || 0,
    reassignedToUserId: reassignTo,
    refreshTokensRevoked: refreshTokens.rowCount || 0,
    shiftsCancelled: shifts.rowCount || 0,
    timeEntriesClosed: punches.rowCount || 0,
    coverageCancelled: coverageAsRequester.rowCount || 0,
    coverageReopened: coverageAsClaimer.rowCount || 0,
    exceptionsRerouted: exceptions.rowCount || 0,
    crewSpotsRemoved: crewSpots.rowCount || 0,
    delegationsCancelled: delegations.rowCount || 0,
    standaloneAppointmentsReassigned,
  };

  // S-11: the offboarding record + retention deadline, written in the
  // same transaction as everything it describes.
  const { rows: [record] } = await client.query(
    `INSERT INTO staff_offboarding_records
       (business_id, membership_id, user_id, removed_by, reason,
        pins_deactivated, sessions_ended, drawers_flagged,
        crew_tasks_reassigned, corrective_actions_reassigned,
        bookings_reassigned, appointments_reassigned, jobs_reassigned,
        reassigned_to_user_id, retain_until, team_tasks_reassigned)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
            (CURRENT_DATE + (COALESCE(b.staff_record_retention_years, 7) * INTERVAL '1 year'))::date,$15
       FROM businesses b
      WHERE b.id = $1
     RETURNING *`,
    [
      businessId, membershipId, userId, removedBy, reason,
      counts.pinsDeactivated, counts.sessionsEnded, counts.drawersFlagged,
      counts.crewTasksReassigned, counts.correctiveActionsReassigned,
      counts.bookingsReassigned, counts.appointmentsReassigned,
      counts.jobsReassigned,
      reassignTo,
      counts.teamTasksReassigned,
    ]
  );

  return { ...counts, offboardingRecord: record || null };
}

// D-1866 (G5-R29): when a dispute resolves, a live job that offboarding
// skipped because the dispute was open moves to the offboarding target.
// Runs after the dispute resolution commits; never fails the resolution.
// The job moves only when no open dispute remains for it, the assigned
// helper has an offboarding record naming a target, and the job is
// business-attributed to that business (same link rule as the offboarding
// job move). Also stamps jobs.dispute_status='resolved' so the exclusion
// predicate agrees with the disputes table.
async function reassignJobsAfterDisputeResolved(jobId) {
  const pool = require('../db');
  const { withTransaction } = require('../utils/transaction');
  try {
    return await withTransaction(pool, async (client) => {
      const { rows: [job] } = await client.query(
        `SELECT id, assigned_helper_id, status, dispute_status FROM jobs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [jobId]
      );
      if (!job || !job.assigned_helper_id || !['accepted', 'in_progress'].includes(job.status)) return null;
      const { rows: open } = await client.query(
        `SELECT 1 FROM disputes WHERE job_id = $1 AND status IN ('open', 'under_review') LIMIT 1`, [jobId]);
      if (open.length) return null;
      if (job.dispute_status && ['open', 'under_review'].includes(job.dispute_status)) {
        await client.query(`UPDATE jobs SET dispute_status = 'resolved', updated_at = NOW() WHERE id = $1`, [jobId]);
      }
      const { rows: [rec] } = await client.query(
        `SELECT r.business_id, r.reassigned_to_user_id FROM staff_offboarding_records r
          WHERE r.user_id = $1 AND r.reassigned_to_user_id IS NOT NULL AND r.rehired_at IS NULL
          ORDER BY r.removed_at DESC LIMIT 1`, [job.assigned_helper_id]);
      if (!rec?.reassigned_to_user_id) return null;
      const { rows: [linked] } = await client.query(
        `SELECT 1 FROM jobs j WHERE j.id = $1
           AND (EXISTS (SELECT 1 FROM appointments a JOIN booking_requests br ON br.appointment_id = a.id
                         WHERE a.job_id = j.id AND br.business_id = $2)
             OR EXISTS (SELECT 1 FROM business_team_tasks t WHERE t.job_id = j.id AND t.business_id = $2))`,
        [jobId, rec.business_id]);
      if (!linked) return null;
      const { rows: [updated] } = await client.query(
        `UPDATE jobs SET assigned_helper_id = $2, version = version + 1, updated_at = NOW()
          WHERE id = $1 AND assigned_helper_id = $3 AND status IN ('accepted', 'in_progress')
          RETURNING version, revision`, [jobId, rec.reassigned_to_user_id, job.assigned_helper_id]);
      if (!updated) return null;
      await client.query(
        `INSERT INTO job_revisions
           (job_id, version, revision, is_material, source, actor_id, actor_role, reason, changes, snapshot,
            request_id, idempotency_key)
         VALUES ($1, $2, $3, TRUE, 'system', $4, 'system', 'Dispute resolved: deferred offboarding reassignment', $5::jsonb, NULL, NULL, NULL)`,
        [jobId, updated.version, updated.revision, rec.reassigned_to_user_id,
          JSON.stringify({ assigned_helper_id: { from: job.assigned_helper_id, to: rec.reassigned_to_user_id } })]
      );
      return { job_id: jobId, reassigned_to: rec.reassigned_to_user_id, business_id: rec.business_id };
    }, 'dispute_resolved_offboarding_reassign');
  } catch (err) {
    require('../utils/logger').warn('Deferred offboarding reassignment failed', { jobId, error: err.message });
    return null;
  }
}

module.exports = { applyStaffOffboarding, reassignJobsAfterDisputeResolved, PUNCH_AUTO_CLOSE_CAP_HOURS };
