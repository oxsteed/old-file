'use strict';
// Groups 5-6 items 273-275, 277, 280: participant handoff summary (with
// acknowledgment, 284), team mentions, the unread work inbox, shift coverage
// requests, and the daily workload view.
const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const { fail, invalid, text, uuid, int, notify } = require('./common');
const { tz, isStaff, workedAppointment, canManage, routeTarget, storeBoundary, reassignShiftWork, STAFF_SQL } = require('./teamCommon');
const { isJobLinkedBusinessMember } = require('../jobCrewMessaging');
const permissionsService = require('../permissionsService');
const businessBody = require('../../security/businessMessageBodyEncryption');
const { assertShiftVersionCurrent } = require('../restaurantPortalSchedulePay');

const myWorkUrl = id => `/business/${id}/workspace/my-work`;
const readable = (db, b, a, u, ctx) => workedAppointment(db, b, a, u, { allowManager: canManage(ctx.role, ctx.permissions, 'jobs.view_all') });

// 273 + 284: everything the next person needs before touching the job.
async function handoff(businessId, userId, ctx, appointmentId) {
  const { appt } = await readable(pool, businessId, appointmentId, userId, ctx);
  const [notes, checklist, progress, exceptions, docs, crew, ack, booking, linkedJob] = await Promise.all([
    pool.query(`SELECT n.id, n.note_type, n.content, n.is_pinned, n.created_at, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS author
      FROM business_appointment_notes n LEFT JOIN users u ON u.id=n.created_by_id WHERE n.appointment_id=$1 ORDER BY n.is_pinned DESC, n.created_at DESC LIMIT 20`, [appt.id]),
    pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE done_at IS NOT NULL)::int AS done,
      COUNT(*) FILTER (WHERE required AND done_at IS NULL)::int AS required_open FROM business_appointment_checklist_items WHERE appointment_id=$1`, [appt.id]),
    pool.query('SELECT percent, note, created_at FROM business_appointment_progress WHERE appointment_id=$1 ORDER BY created_at DESC LIMIT 1', [appt.id]),
    pool.query("SELECT id, kind, category, severity, status, description FROM business_work_exceptions WHERE appointment_id=$1 AND status IN ('open','acknowledged') ORDER BY created_at", [appt.id]),
    pool.query('SELECT COUNT(*)::int AS n FROM business_appointment_documents WHERE appointment_id=$1', [appt.id]),
    pool.query(`SELECT c.user_id, c.role, c.task_note, c.attendance, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS name FROM business_appointment_crew c JOIN users u ON u.id=c.user_id
      WHERE c.appointment_id=$1 ORDER BY c.role, u.first_name`, [appt.id]),
    pool.query('SELECT acknowledged_at FROM business_handoff_acknowledgments WHERE user_id=$1 AND appointment_id=$2 AND handover_id IS NULL', [userId, appt.id]),
    // D-461 (262, G5-25): the booking behind this appointment, so the
    // detail view can show the booking's visit checklist to the provider.
    pool.query('SELECT id FROM booking_requests WHERE business_appointment_id = $1 LIMIT 1', [appt.id]),
    // G5-R20 (D-1839): the linked job's state, so the detail view can warn
    // when the visit is done but the job (the money event) is still open.
    pool.query(`SELECT j.id, j.status FROM jobs j JOIN booking_requests br ON br.converted_to_job_id = j.id
      WHERE br.business_appointment_id = $1 LIMIT 1`, [appt.id]),
  ]);
  return {
    appointment: { id: appt.id, service_name: appt.service_name, start_time: appt.start_time, end_time: appt.end_time, status: appt.status,
      customer_name: appt.customer_name, customer_notes: appt.customer_notes || appt.notes || null, staff_id: appt.staff_id,
      booking_id: booking.rows[0]?.id || null,
      linked_job: linkedJob.rows[0] ? { id: linkedJob.rows[0].id, status: linkedJob.rows[0].status } : null },
    notes: notes.rows, checklist: checklist.rows[0], latest_progress: progress.rows[0] || null, open_exceptions: exceptions.rows,
    document_count: docs.rows[0].n, crew: crew.rows, acknowledged_at: ack.rows[0]?.acknowledged_at || null,
  };
}
async function acknowledgeHandoff(businessId, userId, appointmentId) {
  const { appt } = await workedAppointment(pool, businessId, appointmentId, userId);
  await pool.query(`INSERT INTO business_handoff_acknowledgments(business_id,user_id,appointment_id) VALUES($1,$2,$3)
    ON CONFLICT (user_id, COALESCE(appointment_id::text,''), COALESCE(handover_id,0)) DO NOTHING`, [businessId, userId, appt.id]);
  const { rows: [r] } = await pool.query('SELECT acknowledged_at FROM business_handoff_acknowledgments WHERE user_id=$1 AND appointment_id=$2 AND handover_id IS NULL', [userId, appt.id]);
  return r;
}

// 274: an internal job note that @mentions teammates who can see the job.
async function addNote(businessId, userId, ctx, appointmentId, body) {
  const content = text(body?.content, 4000);
  const mentionIds = Array.isArray(body.mention_user_ids) ? [...new Set(body.mention_user_ids.map(v => uuid(v, 'mention_user_ids')))] : [];
  if (mentionIds.length > 10) invalid('mention_user_ids');
  const out = await withTransaction(pool, async db => {
    const { appt } = await readable(db, businessId, appointmentId, userId, ctx);
    // Only people who can already see this job can be mentioned on it
    // (assignee, crew, managers, owner), so the note never leaks wider.
    for (const m of mentionIds) {
      if (String(m) === String(userId) || !(await isStaff(db, businessId, m))) invalid('mention_user_ids');
      // A1: declined crew cannot see the job, so they cannot be mentioned
      // on it either (the inbox preview would leak the note).
      const { rows: [ok] } = await db.query(`SELECT ($3::uuid = $4::uuid) OR EXISTS (SELECT 1 FROM business_appointment_crew WHERE appointment_id=$2 AND user_id=$3 AND attendance <> 'declined')
          OR EXISTS (SELECT 1 FROM businesses WHERE id=$1 AND user_id=$3)
          OR EXISTS (SELECT 1 FROM business_members WHERE business_id=$1 AND member_id=$3 AND role='manager'
            AND status='active' AND member_id IS NOT NULL
            AND (access_valid_until IS NULL OR access_valid_until > NOW())
            AND (expires_at IS NULL OR expires_at > NOW())) AS ok`, [businessId, appt.id, m, appt.staff_id]);
      if (!ok.ok) fail(409, 'mention_not_on_job');
      // G6R-N4: a manager who is neither assignee nor crew opens the
      // job only with jobs.view_all (readable gate); mentioning a
      // manager without it leaks the note preview into their inbox.
      const { rows: [mgr] } = await db.query(
        `SELECT id, role FROM business_members WHERE business_id=$1 AND member_id=$2 AND role='manager'
           AND status='active' AND (access_valid_until IS NULL OR access_valid_until > NOW())
           AND (expires_at IS NULL OR expires_at > NOW())`, [businessId, m]);
      const isAssigneeOrCrew = String(appt.staff_id) === String(m)
        || (await db.query(
          "SELECT 1 FROM business_appointment_crew WHERE appointment_id=$1 AND user_id=$2 AND attendance <> 'declined'",
          [appt.id, m])).rows.length > 0;
      if (mgr && !isAssigneeOrCrew) {
        const { permissions } = await permissionsService.getEffectivePermissions({
          businessId, userId: m, role: mgr.role, membershipId: mgr.id,
        });
        if (!permissions.has('jobs.view_all')) fail(409, 'mention_not_on_job');
      }
    }
    const { rows: [note] } = await db.query("INSERT INTO business_appointment_notes(appointment_id,created_by_id,note_type,content) VALUES($1,$2,'internal',$3) RETURNING *", [appt.id, userId, content]);
    for (const m of mentionIds) {
      await db.query('INSERT INTO business_note_mentions(note_id,user_id,business_id,appointment_id,mentioned_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [note.id, m, businessId, appt.id, userId]);
    }
    return { note, mentioned: mentionIds };
  }, 'business_note_mention');
  for (const m of out.mentioned) await notify(m, 'business_team_mention', { businessId }, `mention:${out.note.id}:${m}`, myWorkUrl(businessId));
  return out;
}

// 275: one unread inbox across the work surfaces, with a last-seen marker.
async function inbox(businessId, userId) {
  const { rows: [st] } = await pool.query('SELECT last_seen_at FROM business_work_inbox_state WHERE business_id=$1 AND user_id=$2', [businessId, userId]);
  const since = st?.last_seen_at || new Date(0);
  const q = (sql, p) => pool.query(sql, p).then(r => r.rows);
  // C-2 (D-2184): mention previews follow the same readable gate as the
  // job itself. Assignee and crew legs need live membership (both expiry
  // columns) or ownership; the manager leg needs jobs.view_all, so a
  // pre-existing mention or a later permission revocation stops
  // previewing the note.
  const liveMember = `EXISTS (SELECT 1 FROM business_members lm WHERE lm.business_id=$1 AND lm.member_id=$2
               AND lm.status='active' AND (lm.access_valid_until IS NULL OR lm.access_valid_until > NOW())
               AND (lm.expires_at IS NULL OR lm.expires_at > NOW()))`;
  const isOwner = `EXISTS (SELECT 1 FROM businesses b WHERE b.id=$1 AND b.user_id=$2)`;
  const scopes = await require('../businessMemberScope').resolveMemberScopes(userId, {fresh:true});
  const myScope = scopes.get(Number(businessId));
  const messageScope=require('../businessMemberScope').messageScopeFor(myScope);
  const mayReadAll=messageScope==='all';
  const mayReadAssigned=Boolean(messageScope);
  const managerViewAll = Boolean(myScope && myScope.role !== 'owner' && canManage(myScope.role, myScope.permissions, 'jobs.view_all'));
  const [mentions, dispatch, crew, exceptions, handovers, coverage, coverageOpen, messages] = await Promise.all([
    // G6R-N4: mention previews rescope to current job access; a
    // declined/removed member or expired manager stops seeing them.
    q(`SELECT m.note_id AS id, 'mention' AS kind, m.appointment_id, m.created_at, n.content AS preview, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS from_name
      FROM business_note_mentions m JOIN business_appointment_notes n ON n.id=m.note_id LEFT JOIN users u ON u.id=m.mentioned_by
      JOIN business_appointments a ON a.id=m.appointment_id
      WHERE m.business_id=$1 AND m.user_id=$2 AND m.read_at IS NULL
        AND (((a.staff_id=$2
          OR EXISTS (SELECT 1 FROM business_appointment_crew c WHERE c.appointment_id=a.id AND c.user_id=$2 AND c.attendance <> 'declined'))
            AND (${isOwner} OR ${liveMember}))
          OR ${isOwner}
          OR ($3::boolean AND EXISTS (SELECT 1 FROM business_members bm WHERE bm.business_id=$1 AND bm.member_id=$2 AND bm.role='manager'
               AND bm.status='active' AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
               AND (bm.expires_at IS NULL OR bm.expires_at > NOW()))))
      ORDER BY m.created_at DESC LIMIT 50`, [businessId, userId, managerViewAll]),
    q(`SELECT a.id, 'dispatch' AS kind, a.id AS appointment_id, a.updated_at AS created_at, s.name AS preview FROM business_appointments a LEFT JOIN business_services s ON s.id=a.service_id
      WHERE a.business_id=$1 AND a.staff_id=$2 AND a.dispatch_status='pending' AND a.status IN ('pending','confirmed') AND a.end_time > NOW() ORDER BY a.start_time LIMIT 50`, [businessId, userId]),
    q(`SELECT a.id, 'crew' AS kind, a.id AS appointment_id, c.allocated_at AS created_at, s.name AS preview FROM business_appointment_crew c JOIN business_appointments a ON a.id=c.appointment_id
      LEFT JOIN business_services s ON s.id=a.service_id WHERE c.business_id=$1 AND c.user_id=$2 AND c.attendance='pending' AND a.status IN ('pending','confirmed') AND a.end_time > NOW() LIMIT 50`, [businessId, userId]),
    q(`SELECT e.id::text AS id, 'exception' AS kind, e.appointment_id, e.updated_at AS created_at, e.description AS preview FROM business_work_exceptions e
      WHERE e.business_id=$1 AND ((e.routed_to=$2 AND e.status='open') OR (e.raised_by=$2 AND e.status IN ('acknowledged','resolved','dismissed') AND e.updated_at > $3)) LIMIT 50`, [businessId, userId, since]),
    q(`SELECT h.id::text AS id, 'handover' AS kind, NULL::uuid AS appointment_id, h.created_at, h.summary AS preview FROM business_shift_handovers h
      WHERE h.business_id=$1 AND h.to_user_id=$2 AND h.acknowledged_at IS NULL LIMIT 50`, [businessId, userId]),
    q(`SELECT r.id::text AS id, 'coverage' AS kind, NULL::uuid AS appointment_id, r.created_at, r.reason AS preview FROM business_shift_coverage_requests r
      WHERE r.business_id=$1 AND r.requester_id=$2 AND r.status IN ('approved','declined') AND COALESCE(r.decided_at, r.created_at) > $3 LIMIT 50`, [businessId, userId, since]),
    // G5-R13 (D-1838): open cover requests from teammates also land in the
    // inbox, so a member who clears notifications still sees them here.
    q(`SELECT r.id::text AS id, 'coverage' AS kind, NULL::uuid AS appointment_id, r.created_at,
        (TRIM(CONCAT(u.first_name,' ',u.last_name)) || ' · ' || s.shift_date::text || ' ' || LEFT(s.start_time::text, 5) || '–' || LEFT(s.end_time::text, 5) || COALESCE(' · ' || NULLIF(r.reason, ''), '')) AS preview
      FROM business_shift_coverage_requests r JOIN business_staff_shifts s ON s.id=r.shift_id
      LEFT JOIN users u ON u.id=r.requester_id
      WHERE r.business_id=$1 AND r.requester_id<>$2 AND r.status='open' ORDER BY r.created_at DESC LIMIT 50`, [businessId, userId]),
    // D-1859 (G5-R16): unread business conversations, from the same
    // per-conversation unread count the messages list uses. Only
    // conversations the member participates in or is assigned to; a
    // message item clears only when the conversation is read, never by
    // "mark seen".
    mayReadAssigned ? q(`SELECT bc.id::text AS id, bc.business_id, 'message' AS kind, NULL::uuid AS appointment_id, bc.last_message_at AS created_at,
        ${businessBody.previewProjection()},
        bc.customer_name AS from_name, bc.id AS conversation_id,
        (SELECT COUNT(*) FROM business_messages bm_unread
          LEFT JOIN business_conversation_participants bcp ON bcp.conversation_id = bc.id AND bcp.user_id = $2
          WHERE bm_unread.conversation_id = bc.id AND bm_unread.deleted_at IS NULL
            AND bm_unread.sender_id IS DISTINCT FROM $2
            AND (bcp.last_read_at IS NULL OR bm_unread.created_at > bcp.last_read_at)) AS unread_count
      FROM business_conversations bc
      WHERE bc.business_id = $1 AND bc.status IN ('active', 'resolved')
        AND ($3::boolean OR bc.assigned_to_user_id = $2 OR bc.conversation_type = 'team')
      ORDER BY bc.last_message_at DESC NULLS LAST LIMIT 50`, [businessId, userId, mayReadAll]).then(rows=>rows.map(row=>{const {last_message,business_id,...rest}=businessBody.hydratePreview(row,businessId);return {...rest,preview:last_message};})) : Promise.resolve([]),
  ]);
  const items = [...mentions, ...dispatch, ...crew, ...exceptions, ...handovers, ...coverage, ...coverageOpen,
    ...messages.filter((m) => Number(m.unread_count) > 0)]
    .map(i => ({ ...i, unread: new Date(i.created_at) > new Date(since) || i.kind === 'mention' || i.kind === 'message' }))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return { items, unread: items.filter(i => i.unread).length, last_seen_at: st?.last_seen_at || null };
}
async function markInboxSeen(businessId, userId, body) {
  if (body?.mention_note_id) {
    await pool.query('UPDATE business_note_mentions SET read_at=NOW() WHERE note_id::text=$1 AND user_id=$2 AND business_id=$3', [String(body.mention_note_id), userId, businessId]);
  } else {
    await pool.query('UPDATE business_note_mentions SET read_at=NOW() WHERE user_id=$1 AND business_id=$2 AND read_at IS NULL', [userId, businessId]);
    await pool.query(`INSERT INTO business_work_inbox_state(business_id,user_id,last_seen_at) VALUES($1,$2,NOW())
      ON CONFLICT (business_id,user_id) DO UPDATE SET last_seen_at=NOW()`, [businessId, userId]);
  }
  return inbox(businessId, userId);
}

// 277: ask a teammate to cover a shift; a manager approves before it moves.
const COVER_SELECT = `SELECT r.*, s.shift_date, s.start_time, s.end_time, s.role_label, TRIM(CONCAT(q.first_name,' ',q.last_name)) AS requester_name,
    TRIM(CONCAT(c.first_name,' ',c.last_name)) AS claimed_by_name FROM business_shift_coverage_requests r JOIN business_staff_shifts s ON s.id=r.shift_id
  LEFT JOIN users q ON q.id=r.requester_id LEFT JOIN users c ON c.id=r.claimed_by`;
async function coverage(businessId, userId, ctx) {
  const manager = canManage(ctx.role, ctx.permissions);
  const { rows } = await pool.query(`${COVER_SELECT} WHERE r.business_id=$1 AND (r.status IN ('open','claimed') OR r.requester_id=$2 OR r.claimed_by=$2)
    AND s.shift_date >= CURRENT_DATE - 1 AND ($3 OR r.requester_id=$2 OR ${storeBoundary('s.location_id', '$1', '$2')})
    ORDER BY s.shift_date, s.start_time LIMIT 200`, [businessId, userId, manager]);
  const { rows: myShifts } = await pool.query(`SELECT id, shift_date, start_time, end_time, role_label FROM business_staff_shifts
    WHERE business_id=$1 AND user_id=$2 AND cancelled_at IS NULL AND shift_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30 ORDER BY shift_date, start_time LIMIT 60`, [businessId, userId]);
  return {
    my_shifts: myShifts,
    mine: rows.filter(r => String(r.requester_id) === String(userId)),
    available: rows.filter(r => r.status === 'open' && String(r.requester_id) !== String(userId)),
    awaiting_approval: manager ? rows.filter(r => r.status === 'claimed') : [],
  };
}
async function shiftFor(db, businessId, shiftId, lock) {
  const { rows: [s] } = await db.query(`SELECT * FROM business_staff_shifts WHERE id=$1 AND business_id=$2 AND cancelled_at IS NULL ${lock ? 'FOR UPDATE' : ''}`, [shiftId, businessId]);
  if (!s) fail(404, 'not_found');
  return s;
}
const shiftStart = (s, zone) => pool.query('SELECT ($1::date + $2::time) AT TIME ZONE $3 AS at', [s.shift_date, s.start_time, zone]).then(r => r.rows[0].at);
async function requestCoverage(businessId, userId, shiftId, body) {
  const id = int(shiftId, { min: 1, field: 'shift' });
  const reason = text(body?.reason, 300, { required: false });
  const zone = await tz(pool, businessId);
  const row = await withTransaction(pool, async db => {
    const s = await shiftFor(db, businessId, id, true);
    if (String(s.user_id) !== String(userId)) fail(404, 'not_found');
    if (new Date(await shiftStart(s, zone)) <= new Date()) fail(409, 'shift_started');
    try {
      const { rows: [r] } = await db.query('INSERT INTO business_shift_coverage_requests(business_id,shift_id,requester_id,reason) VALUES($1,$2,$3,$4) RETURNING *', [businessId, s.id, userId, reason]);
      return r;
    } catch (e) { if (e.code === '23505') fail(409, 'coverage_open'); throw e; }
  }, 'business_coverage_request');
  // G5-R13 (D-1838): an open request notifies every other active teammate,
  // so a 6am cover post does not wait for someone to open the schedule.
  // Best-effort: a failed send never fails the request itself.
  try {
    const { rows: mates } = await pool.query(
      `SELECT s.user_id FROM (${STAFF_SQL}) s WHERE s.user_id <> $2`, [businessId, userId]);
    for (const m of mates) {
      await notify(m.user_id, 'business_coverage_requested', { businessId, shift_id: row.shift_id }, `cov-req:${row.id}:${m.user_id}`, myWorkUrl(businessId));
    }
  } catch (e) { /* notification is best-effort */ }
  return row;
}
async function claimCoverage(businessId, userId, requestId) {
  const id = int(requestId, { min: 1, field: 'request' });
  const row = await withTransaction(pool, async db => {
    const { rows: [r] } = await db.query('SELECT * FROM business_shift_coverage_requests WHERE id=$1 AND business_id=$2 FOR UPDATE', [id, businessId]);
    if (!r) fail(404, 'not_found');
    if (String(r.requester_id) === String(userId)) fail(409, 'own_request');
    if (r.status !== 'open') fail(409, 'invalid_transition');
    const s = await shiftFor(db, businessId, r.shift_id);
    const { rows: [vis] } = await db.query(`SELECT ${storeBoundary('$3::bigint', '$1', '$2')} AS ok`, [businessId, userId, s.location_id]);
    if (!vis.ok) fail(404, 'not_found');
    const { rows: overlap } = await db.query(`SELECT 1 FROM business_staff_shifts WHERE business_id=$1 AND user_id=$2 AND shift_date=$3 AND cancelled_at IS NULL
      AND start_time < $5 AND end_time > $4`, [businessId, userId, s.shift_date, s.start_time, s.end_time]);
    if (overlap.length) fail(409, 'schedule_conflict');
    const { rows: off } = await db.query("SELECT 1 FROM business_time_off_requests WHERE business_id=$1 AND user_id=$2 AND status='approved' AND $3::date BETWEEN start_date AND end_date", [businessId, userId, s.shift_date]);
    if (off.length) fail(409, 'time_off');
    const { rows: [u] } = await db.query("UPDATE business_shift_coverage_requests SET status='claimed', claimed_by=$2, claimed_at=NOW() WHERE id=$1 RETURNING *", [id, userId]);
    return u;
  }, 'business_coverage_claim');
  await notify(await routeTarget(pool, businessId, row.requester_id), 'business_coverage_claimed', { businessId }, `cov-claim:${row.id}:${userId}`, myWorkUrl(businessId));
  return row;
}
async function decideCoverage(businessId, actorId, requestId, body) {
  const id = int(requestId, { min: 1, field: 'request' });
  if (!['approve', 'decline'].includes(body?.decision)) invalid('decision');
  const row = await withTransaction(pool, async db => {
    const { rows: [r] } = await db.query('SELECT * FROM business_shift_coverage_requests WHERE id=$1 AND business_id=$2 FOR UPDATE', [id, businessId]);
    if (!r) fail(404, 'not_found');
    if (r.status !== 'claimed') fail(409, 'invalid_transition');
    if ([String(r.requester_id), String(r.claimed_by)].includes(String(actorId))) fail(403, 'self_review');
    let movedWork = null;
    if (body.decision === 'approve') {
      if (!(await isStaff(db, businessId, r.claimed_by))) fail(409, 'claimer_inactive');
      const { rows: [shift] } = await db.query('SELECT * FROM business_staff_shifts WHERE id=$1 AND business_id=$2 FOR UPDATE', [r.shift_id, businessId]);
      if (!shift) fail(409, 'shift_changed');
      // D-2602: pickup/coverage approval validates against the
      // current immutable published version, same as swap approval.
      const versionCheck = await assertShiftVersionCurrent(db, r.shift_id);
      if (!versionCheck.ok) fail(409, versionCheck.code);
      // G5-R10 (D-1835): approving the cover moves the day's work with the
      // shift, in this transaction. A covering member who already holds an
      // overlapping appointment blocks approval with the clash list rather
      // than being double-booked.
      movedWork = await reassignShiftWork(db, {
        businessId, fromUserId: r.requester_id, toUserId: r.claimed_by, shift, source: 'coverage', actorId,
      });
      if (movedWork.payeeBlocked?.length) fail(409, 'booking_transfer_required', undefined, { appointments: movedWork.payeeBlocked });
      if (movedWork.blocked) fail(409, 'coverage_appointment_conflict', undefined, { appointments: movedWork.conflicts });
      const { rowCount } = await db.query('UPDATE business_staff_shifts SET user_id=$2 WHERE id=$1 AND user_id=$3 AND cancelled_at IS NULL', [r.shift_id, r.claimed_by, r.requester_id]);
      if (!rowCount) fail(409, 'shift_changed');
    }
    const { rows: [u] } = await db.query('UPDATE business_shift_coverage_requests SET status=$2, decided_by=$3, decided_at=NOW() WHERE id=$1 RETURNING *',
      [id, body.decision === 'approve' ? 'approved' : 'declined', actorId]);
    return { ...u, appointments_moved: movedWork ? movedWork.moved : [] };
  }, 'business_coverage_decide');
  for (const u of [row.requester_id, row.claimed_by]) await notify(u, 'business_coverage_decided', { businessId, decision: row.status, appointments_moved: (row.appointments_moved || []).length }, `cov-dec:${row.id}:${u}`, myWorkUrl(businessId));
  return row;
}
async function cancelCoverage(businessId, userId, requestId) {
  const id = int(requestId, { min: 1, field: 'request' });
  const { rows: [r] } = await pool.query("UPDATE business_shift_coverage_requests SET status='cancelled' WHERE id=$1 AND business_id=$2 AND requester_id=$3 AND status IN ('open','claimed') RETURNING *", [id, businessId, userId]);
  if (!r) fail(404, 'not_found');
  return r;
}

// Teammates a member can hand work to (active staff, never contact details).
async function teammates(businessId, userId) {
  // D-463 (266, G5-42): the roster carries each teammate's role and
  // member type, and includes the caller themself. The owner has no
  // membership row, so their role resolves to 'owner'; members without a
  // member_type resolve to 'staff'. Callers of this list that offer
  // @mentions still reject mentioning oneself server-side (274, Batch C).
  const { STAFF_SQL } = require('./teamCommon');
  const { rows } = await pool.query(`SELECT u.id, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS name,
      CASE WHEN u.id = (SELECT user_id FROM businesses WHERE id=$1) THEN 'owner' ELSE COALESCE(bm.role, 'representative') END AS role,
      COALESCE(bm.member_type, 'staff') AS member_type
    FROM (${STAFF_SQL}) s JOIN users u ON u.id=s.user_id
    LEFT JOIN business_members bm ON bm.business_id=$1 AND bm.member_id=u.id AND bm.status='active'
    ORDER BY u.first_name, u.last_name LIMIT 500`, [businessId]);
  return { teammates: rows };
}

// 280: one day's work in the business time zone.
async function day(businessId, userId, query) {
  const zone = await tz(pool, businessId);
  const { rows: [{ d }] } = await pool.query('SELECT COALESCE($1::date, timezone($2, NOW())::date) AS d', [/^\d{4}-\d{2}-\d{2}$/.test(query?.date || '') ? query.date : null, zone]);
  const [appts, shifts, tasks] = await Promise.all([
    pool.query(`SELECT a.id, a.start_time, a.end_time, a.status, a.customer_name, s.name AS service_name, a.staff_id=$2 AS is_assignee,
        EXTRACT(EPOCH FROM (a.end_time - a.start_time))/60 AS minutes
      FROM business_appointments a LEFT JOIN business_services s ON s.id=a.service_id
      WHERE a.business_id=$1 AND a.status IN ('pending','confirmed','in_progress','completed') AND timezone($3, a.start_time)::date=$4
        AND (a.staff_id=$2 OR EXISTS (SELECT 1 FROM business_appointment_crew c WHERE c.appointment_id=a.id AND c.user_id=$2 AND c.attendance <> 'declined'))
      ORDER BY a.start_time`, [businessId, userId, zone, d]),
    pool.query(`SELECT id, start_time, end_time, role_label, EXTRACT(EPOCH FROM (end_time - start_time))/60 AS minutes FROM business_staff_shifts
      WHERE business_id=$1 AND user_id=$2 AND shift_date=$3 AND cancelled_at IS NULL ORDER BY start_time`, [businessId, userId, d]),
    pool.query("SELECT id, title, kind, due_at, status FROM business_team_tasks WHERE business_id=$1 AND assignee_id=$2 AND timezone($3, due_at)::date=$4 ORDER BY due_at", [businessId, userId, zone, d]),
  ]);
  const booked = appts.rows.reduce((n, a) => n + Number(a.minutes), 0);
  const scheduled = shifts.rows.reduce((n, s) => n + Number(s.minutes), 0);
  return {
    date: d, timezone: zone, appointments: appts.rows, shifts: shifts.rows, tasks: tasks.rows,
    totals: { booked_minutes: Math.round(booked), shift_minutes: Math.round(scheduled), open_tasks: tasks.rows.filter(t => t.status === 'open').length,
      load: scheduled ? (booked > scheduled ? 'over' : booked >= scheduled * 0.85 ? 'full' : 'ok') : (booked ? 'unscheduled' : 'free') },
  };
}

// 272: the team-visible job-note list. The handoff carries the latest 20
// as a summary excerpt; this is the direct read path the
// appointment-note route lacked (it was POST-only).
async function notes(businessId, userId, ctx, appointmentId) {
  const { appt } = await readable(pool, businessId, appointmentId, userId, ctx);
  const { rows } = await pool.query(`SELECT n.id, n.note_type, n.content, n.is_pinned, n.created_at, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS author
      FROM business_appointment_notes n LEFT JOIN users u ON u.id=n.created_by_id WHERE n.appointment_id=$1 ORDER BY n.is_pinned DESC, n.created_at DESC LIMIT 50`, [appt.id]);
  return { appointment_id: appt.id, notes: rows };
}

// D-1861 (G5-R18) + D-1862 (G5-R19): the OxSteed-job side of the
// handoff/notes surfaces. These are internal team surfaces: admission
// is the assigned helper or a business member actually linked to the
// job (crew/task/booking) or managing it with jobs.view_all
// (jobCrewMessaging). A2 (2026-12-12 Group 6 audit): the client is
// never admitted, even if they also hold a business role, so internal
// notes and the handoff (materials cost, open exceptions) stay
// internal. The client keeps the helper chat and job exceptions,
// which are participant surfaces.
async function jobAdmission(jobId, userId) {
  const { rows: [job] } = await pool.query(
    `SELECT id, client_id, assigned_helper_id, status, title, scheduled_start_at, scheduled_date,
            location_city, location_state, attendance_confirmed_at, arrived_at, metadata
       FROM jobs WHERE id = $1 AND deleted_at IS NULL`, [jobId]);
  if (!job) fail(404, 'not_found');
  if (String(job.client_id) === String(userId)) fail(404, 'not_found');
  if (job.assigned_helper_id && String(job.assigned_helper_id) === String(userId)) return job;
  if (await isJobLinkedBusinessMember(job, userId)) return job;
  fail(404, 'not_found');
}

// D-1861: the handoff summary for a reassigned OxSteed job, in the
// appointment-handoff shape: what was done (progress updates, materials),
// what is still open (exceptions), and the attendance state.
async function jobHandoff(jobId, userId) {
  const job = await jobAdmission(jobId, userId);
  const [updates, materials, exceptions] = await Promise.all([
    pool.query(`SELECT id, body, created_at, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS author
      FROM helper_work_updates w LEFT JOIN users u ON u.id=w.helper_id WHERE w.job_id=$1 ORDER BY w.created_at DESC LIMIT 10`, [job.id]),
    pool.query(`SELECT m.*, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS recorded_by_name
      FROM helper_job_work_materials m LEFT JOIN users u ON u.id=m.recorded_by WHERE m.job_id=$1 ORDER BY m.created_at, m.id`, [job.id]),
    pool.query(`SELECT id, kind, category, severity, status, description FROM job_exceptions
      WHERE job_id=$1 AND status IN ('open','acknowledged') ORDER BY created_at`, [job.id]),
  ]);
  return {
    job: { id: job.id, title: job.title, status: job.status, scheduled_start_at: job.scheduled_start_at,
      scheduled_date: job.scheduled_date, location_city: job.location_city, location_state: job.location_state,
      attendance_confirmed_at: job.attendance_confirmed_at, arrived_at: job.arrived_at,
      attestation_method: job.metadata?.attendance_attestation_method || null,
      assigned_helper_id: job.assigned_helper_id },
    updates: updates.rows,
    materials: materials.rows,
    total_material_cost_cents: materials.rows.reduce((n, r) => n + Number(r.cost_cents || 0), 0),
    open_exceptions: exceptions.rows,
  };
}

// D-1862: team-visible notes on the job itself. Stored as a capped array
// in jobs.metadata (no new table; the slice forbids new migrations). The
// helper's private_notes stay helper-private and untouched.
async function jobTeamNotes(jobId, userId) {
  const job = await jobAdmission(jobId, userId);
  const notes = Array.isArray(job.metadata?.team_notes) ? job.metadata.team_notes : [];
  const ids = [...new Set(notes.map((n) => n.author_id).filter(Boolean).map(String))];
  const { rows: users } = ids.length
    ? await pool.query("SELECT id, TRIM(CONCAT(first_name,' ',last_name)) AS name FROM users WHERE id = ANY($1::uuid[])", [ids])
    : { rows: [] };
  const name = Object.fromEntries(users.map((u) => [String(u.id), u.name]));
  return { job_id: job.id, notes: notes.map((n) => ({ ...n, author: name[String(n.author_id)] || null })) };
}
async function addJobTeamNote(jobId, userId, body) {
  const content = text(body?.content, 4000);
  const note = await withTransaction(pool, async (db) => {
    const job = await jobAdmission(jobId, userId);
    const { rows: [locked] } = await db.query(
      'SELECT metadata FROM jobs WHERE id = $1 FOR UPDATE', [job.id]);
    const existing = Array.isArray(locked?.metadata?.team_notes) ? locked.metadata.team_notes : [];
    const entry = { id: require('crypto').randomUUID(), author_id: String(userId), content, created_at: new Date().toISOString() };
    const next = [...existing, entry].slice(-50);
    await db.query(
      `UPDATE jobs SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{team_notes}', $2::jsonb, true), updated_at = NOW() WHERE id = $1`,
      [job.id, JSON.stringify(next)]);
    return entry;
  }, 'job_team_note_add');
  return { note };
}

module.exports = { teammates, handoff, acknowledgeHandoff, addNote, notes, inbox, markInboxSeen, coverage, requestCoverage, claimCoverage, decideCoverage, cancelCoverage, day, jobHandoff, jobTeamNotes, addJobTeamNote };
