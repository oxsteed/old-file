// server/controllers/businessMembersController.js
// Manage representatives and managers for a helper's businesses.

const {lockInviteAccount}=require('../services/access/inviteContact');
const {userContactRead:contactRead}=require('../security/userContactRead');
const MEMBER_CONTACT=[{alias:'u',prefix:'member',fields:{email:'member_email'},deleted:'null'}];
const OFFBOARD_CONTACT=[{alias:'u',prefix:'member',fields:{email:'user_email'},deleted:'null'}];
const pool   = require('../db');
const AppError = require('../utils/appError');
const workforce = require('../services/restaurantWorkforceScope');
const logger = require('../utils/logger');
const { maskEmail } = require('../utils/directQuote');
const { ownedBusiness, canAccessBusinessTeam } = require('../utils/businessOwnership');
const { enrichBusinessesWithRestaurantFields } = require('../utils/businessListRestaurantEnrichment');
const { withTransaction } = require('../utils/transaction');
const { bumpProjection } = require('../services/access/accessService');
const { logBusinessAction } = require('../services/businessAuditLog');
const { applyStaffOffboarding } = require('../services/staffOffboarding');
const { canActOnRole, resolveActorRole } = require('../utils/teamRanks');
const emailUtils = require('../utils/email');
const teamMembership = require('../services/team/membership');
const permissionsService = require('../services/permissionsService');

// Roles that can be assigned through the email invite flow (S-03). The
// catalog can also express owner, but ownership is never invitable.
const INVITABLE_ROLES = ['manager', 'representative', 'employee', 'support_agent'];
const memberWage = require('../security/businessMemberWage');
const PAY_RATE_PERIODS = ['hour', 'week', 'month', 'year'];
const INVITE_TTL_DAYS = 14;

/**
 * Resolve the target business for the legacy team-member routes.
 *
 * The routes run behind bizIdAccess('manager'), which attaches req.business
 * ({ id, business_name, owner_id, ... }) for owners AND active managers.
 * Fall back to the owner-only lookup when the controller is invoked without
 * the middleware (e.g. unit tests). Returns null when the caller may not
 * manage this business's team.
 *
 * Also resolves the caller's own role on the business (actor_role) for the
 * S-09 rank guardrails: owners outrank everyone; managers may only act on
 * roles below their own.
 */
async function managedBusiness(req) {
  const ctx = await workforce.context(req);
  if (ctx?.scope.mode === 'assigned') {
    throw new AppError('All-store access is required for business-wide staff administration', 403, 'location_scope_forbidden');
  }
  const paramId = String(req.params.id || '');
  if (req.business && String(req.business.id) === paramId) {
    const ownerId = req.business.owner_id || req.user.id;
    return {
      id: req.business.id,
      business_name: req.business.business_name,
      owner_id: ownerId,
      actor_role: resolveActorRole(req, ownerId),
    };
  }
  const biz = await ownedBusiness(req.user.id, req.params.id);
  if (!biz) return null;
  return { id: biz.id, business_name: biz.business_name, owner_id: req.user.id, actor_role: 'owner' };
}

// Notifications DDL (migration 001): the columns are `body` and `data`.
// The old `message`/`metadata` insert threw on every existing-user invite
// (S-01). Always insert through this helper, inside the caller's
// transaction, so the membership change and its notification commit or
// roll back together.
// S-19: when the type has a localized staff template and the caller passed
// render params, the stored title/body are rendered in the RECIPIENT's
// language (role codes become localized role names). Push and email
// readers of this row therefore never see the English fallback text.
async function localizedNotificationText(client, { userId, type, title, body, data }) {
  const params = data && typeof data === 'object' ? data.params : null;
  if (!params) return { title, body };
  const { staffNotifications, staffRoleName } = require('../utils/staffNotificationTemplates');
  if (!staffNotifications[type]) return { title, body };
  let language = 'en';
  try {
    const { rows: [recipient] } = await client.query(
      'SELECT preferred_language FROM users WHERE id = $1',
      [userId]
    );
    language = recipient?.preferred_language || 'en';
  } catch { /* fall back to English */ }
  const renderParams = { ...params };
  if (renderParams.role) renderParams.role = staffRoleName(renderParams.role, language);
  const { tNotif } = require('../utils/i18n');
  const rendered = tNotif(type, language, renderParams);
  return { title: rendered.title || title, body: rendered.body || body };
}

async function insertNotification(client, { userId, type, title, body, data, action_url = null }) {
  const text = await localizedNotificationText(client, { userId, type, title, body, data });
  // Item 11: this shared helper used to INSERT unconditionally, bypassing
  // every preference. It stays in-transaction (S-01: the membership change
  // and its notification commit or roll back together), but now honours
  // the shared prefAllows gate (in-app master toggle, per-type column,
  // per-type opt-out rows, UI aliases) and dedupes on a deterministic
  // delivery key, so a retried handler cannot notify twice. Push/email
  // legs are not added here — the row renders in the notification
  // centre via the list API; a post-commit sendNotification would need
  // all five call sites restructured around withTransaction.
  // SELECT np.* (never a dynamic column name): the per-type column may
  // not exist yet, and a failed query inside this transaction would abort
  // the whole membership change. An absent key reads as undefined and
  // defaults to allowed, matching sendNotification's prefAllows. The
  // check runs under a savepoint so a prefs-table failure can never fail
  // the membership change itself — it just falls through to insert.
  try {
    await client.query('SAVEPOINT notif_pref_check');
    const { rows: [prefs] } = await client.query(
      `SELECT np.* FROM notification_preferences np WHERE np.user_id = $1`,
      [userId]
    );
    const { rows: optOutRows } = await client.query(
      `SELECT notification_type AS type, channel FROM notification_type_opt_outs WHERE user_id = $1`,
      [userId]
    );
    await client.query('RELEASE SAVEPOINT notif_pref_check');
    // N8: the shared prefAllows gate, not a local canonical-column
    // check — the master toggle and per-type opt-out rows used to be
    // ignored here, so a user who turned in-app off still got team
    // notifications.
    const { prefAllows } = require('../services/notificationService');
    if (!prefAllows(prefs || {}, 'in_app', type, optOutRows)) return null;
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT notif_pref_check').catch(() => {});
  }
  const { deriveIdempotencyKey } = require('../services/notificationService');
  const deliveryKey = deriveIdempotencyKey({ type, userId, title: text.title, body: text.body, data });
  const { rows } = await client.query(
    `INSERT INTO notifications (user_id, type, title, body, data, delivery_key, action_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING
     RETURNING id`,
    [userId, type, text.title, text.body, JSON.stringify(data || {}), deliveryKey, action_url]
  );
  if (rows[0]) return rows[0].id;
  const { rows: existing } = await client.query(
    `SELECT id FROM notifications WHERE delivery_key = $1 LIMIT 1`,
    [deliveryKey]
  );
  return existing[0]?.id || null;
}

// BT-2: the roster is readable by every active member (the restaurant
// employee portal needs coworker names for shift swaps), but a member's
// email and pay rate are not roster data. Emails need team.view and pay
// rates need payroll.view (owners hold both); a member always sees their own
// row. Restricted fields come back null with a `restricted` flag so the
// client can tell "hidden" from "not set".
function memberFieldVisibility(req, access) {
  const isOwner = String(access.owner_id) === String(req.user.id);
  const perms = req.permissions instanceof Set ? req.permissions : new Set();
  return {
    email: isOwner || perms.has('team.view'),
    payRate: isOwner || perms.has('payroll.view'),
  };
}

function redactMemberRow(row, visibility, viewerId) {
  // The roster SELECT aliases the subject as user_id; raw membership rows
  // (invite / resend / expire / rehire) carry member_id instead.
  const subjectId = row.user_id ?? row.member_id;
  const own = subjectId != null && String(subjectId) === String(viewerId);
  const showEmail = visibility.email || own;
  const showPayRate = visibility.payRate || own;
  const { member_email: memberEmail, invite_email: inviteEmail, pay_rate_cents: payRateCents, pay_rate_period: payRatePeriod, hourly_wage_cents: hourlyWageCents, ...rest } = row;
  const redacted = {
    ...rest,
    invite_email: showEmail ? inviteEmail : null,
    member_email: showEmail ? memberEmail : null,
    pay_rate_cents: showPayRate ? payRateCents : null,
    pay_rate_period: showPayRate ? payRatePeriod : null,
    restricted: { email: !showEmail, pay_rate: !showPayRate },
  };
  // Legacy wage column, surfaced by the rehire RETURNING * row; same
  // payroll.view gate as the invite-time rate (BT-2). Only present when
  // the source row carries it, so roster rows keep their shape.
  if ('hourly_wage_cents' in row) {
    redacted.hourly_wage_cents = showPayRate ? (hourlyWageCents ?? null) : null;
  }
  return redacted;
}

// ── GET /api/businesses/:id/members ──────────────────────────────────────────
// Lists all members (active + pending) for the business. Email and pay rate
// are redacted for callers without team.view / payroll.view (BT-2).
async function listMembers(req, res) {
  try {
    const access = await canAccessBusinessTeam(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const ctx = await workforce.context(req);
    const params = [access.id, access.owner_id];
    const storeFilter = workforce.staffClause(ctx, 'bm.member_id', params);
    const visibility = memberFieldVisibility(req, access);
    const viewer=contactRead.encrypted&&!visibility.email?`$${params.push(req.user.id)}`:null;
    // A restricted roster row does not even project private ciphertext.
    const memberProjection=contactRead.encrypted?(viewer?
      `CASE WHEN u.id=${viewer} THEN u.id END AS __uc_member_id,
       CASE WHEN u.id=${viewer} THEN u.deleted_at END AS __uc_member_deleted_at,
       CASE WHEN u.id=${viewer} THEN u.email_encrypted END AS __uc_member_email_encrypted,
       CASE WHEN u.id=${viewer} THEN u.email_blind_index END AS __uc_member_email_blind_index`:
      contactRead.projectJoined(MEMBER_CONTACT)):'u.email AS member_email';
    const { rows } = await pool.query(
      `SELECT
         bm.id,
         bm.role,
         bm.status,
         bm.invite_email,
         bm.invited_at,
         bm.accepted_at,
         bm.job_role,
         ${memberWage.mode.rosterColumns},
         bm.pay_rate_period,
         bm.expires_at,
         bm.member_type,
         bm.company_name,
         bm.rehire_owner_approval_required,
         bm.rehire_owner_approved_at,
         u.id          AS user_id,
         u.first_name,
         u.last_name,
         ${memberProjection},
         u.profile_photo_url
       FROM business_members bm ${memberWage.mode.rosterJoin}
       LEFT JOIN users u ON u.id = bm.member_id
       WHERE bm.business_id = $1
         AND bm.owner_id    = $2
         AND bm.status != 'revoked'${storeFilter}
       ORDER BY bm.status, bm.invited_at`,
      params
    );

    return res.json({ members: rows.map((row) => {
      const own=row.user_id!=null&&String(row.user_id)===String(req.user.id);
      const hydrated=contactRead.hydrateJoined(row,MEMBER_CONTACT);
      return redactMemberRow(memberWage.mode.rosterRow(hydrated,visibility.payRate||own),visibility,req.user.id);
    }) });
  } catch (err) {
    logger.error('listMembers error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load members' });
  }
}

// ── POST /api/businesses/:id/members ─────────────────────────────────────────
// Owner or manager invites a user by email + role. Managers may only invite
// roles below their own (S-09). Job role presets and pay rate are captured
// at invite time (S-03).
async function inviteMember(req, res) {
  try {
    // Review P2-3-F02: ownedBusiness() is owner-only, so managers who passed
    // the route's bizIdAccess('manager') gate got a 404 here. Resolve via the
    // middleware-attached business instead.
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const { role } = req.body;
    const email = req.body.email || req.body.invite_email;
    if (!email?.trim()) return res.status(400).json({ error: 'Email is required' });
    if (!INVITABLE_ROLES.includes(role)) {
      return res.status(400).json({ error: `Role must be one of: ${INVITABLE_ROLES.join(', ')}` });
    }
    // S-09: nobody may create a peer or superior through an invite. This
    // also makes changes involving a manager owner-only in practice.
    if (!canActOnRole(biz.actor_role, role)) {
      return res.status(403).json({ error: 'You can only invite members to roles below your own' });
    }

    // 268 (D-928): the member type is staff (employee) or subcontractor;
    // anything else is rejected rather than silently treated as staff.
    const memberType = req.body.member_type || req.body.memberType || null;
    if (memberType !== null && !['staff', 'subcontractor'].includes(memberType)) {
      return res.status(400).json({ error: 'Member type must be staff or subcontractor' });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Can't invite yourself
    if (normalizedEmail === req.user.email?.toLowerCase()) {
      return res.status(400).json({ error: 'You cannot invite yourself' });
    }

    // S-03: optional job-role preset (Cashier, Server, Cook, Shift lead).
    const jobRoleCode = req.body.job_role || req.body.jobRole || null;
    let jobRolePreset = null;
    if (jobRoleCode) {
      jobRolePreset = await teamMembership.loadJobRolePreset(pool, jobRoleCode);
      if (!jobRolePreset) return res.status(400).json({ error: 'Unknown job role' });
    }

    // S-03: optional pay rate captured at invite time (consumed by payroll
    // reporting; nothing here moves money).
    let payRateCents = null;
    const rawPayRate = req.body.pay_rate_cents ?? req.body.payRateCents;
    if (rawPayRate !== undefined && rawPayRate !== null && rawPayRate !== '') {
      payRateCents = Number(rawPayRate);
      if (!Number.isInteger(payRateCents) || payRateCents < 0) {
        return res.status(400).json({ error: 'Pay rate must be a non-negative amount in cents' });
      }
    }
    let payRatePeriod = null;
    const rawPeriod = req.body.pay_rate_period || req.body.payRatePeriod || null;
    if (rawPeriod) {
      if (!PAY_RATE_PERIODS.includes(rawPeriod)) {
        return res.status(400).json({ error: `Pay rate period must be one of: ${PAY_RATE_PERIODS.join(', ')}` });
      }
      payRatePeriod = rawPeriod;
    }
    if (payRateCents !== null && !payRatePeriod) payRatePeriod = 'hour';

    const { record, invitee } = await withTransaction(pool, async (client) => {
      // Look up the invitee
      const lookup=contactRead.emailLookup(normalizedEmail,{legacyLower:true});
      const userRes = await client.query(
        contactRead.encrypted?`SELECT id, first_name,last_name, ${contactRead.project(['email'])}
           FROM users WHERE ${lookup.where} AND is_active=TRUE LIMIT 2 FOR SHARE`:
        `SELECT id, first_name, last_name, email
           FROM users WHERE LOWER(email) = $1 AND is_active = TRUE AND deleted_at IS NULL`,lookup.params
      );
      if(contactRead.encrypted&&userRes.rows.length>1)throw new AppError('Invite target contact unavailable',503,'user_contact_unavailable');
      const rawFound=userRes.rows[0];
      const found=contactRead.hydrate(rawFound,['email'],{matchedEmail:normalizedEmail})||null;
      if(found&&String(found.id)===String(req.user.id))throw new AppError('You cannot invite yourself',400,'self_invite');

      memberWage.mode.preflight();
      // Insert - partial unique index prevents duplicate pending invites.
      // owner_id is the BUSINESS owner's id (not the inviter's): listMembers
      // and the invite lifecycle scope rows by the business owner.
      // S-10: the invite expires after INVITE_TTL_DAYS unless accepted.
      const { rows: [created] } = await client.query(
        `INSERT INTO business_members
           (business_id, owner_id, member_id, role, invite_email, status,
            job_role, pay_rate_cents, pay_rate_period, expires_at)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, NOW() + INTERVAL '${INVITE_TTL_DAYS} days')
         RETURNING *`,
        [biz.id, biz.owner_id, found?.id || null, role, normalizedEmail,
         jobRolePreset ? jobRolePreset.code : null, payRateCents, payRatePeriod]
      );

      if(memberWage.mode.dualWrite)await memberWage.writeActual(client,created.id,biz.id);
      // S-03: a job-role preset applies its permission codes as allow
      // overrides on the new membership (shared with the careers onboarding run).
      await teamMembership.applyJobRolePreset(client, created.id, jobRolePreset, req.user.id);
      // Groups 5-6 item 268: subcontractors only see work assigned to them.
      if (memberType === 'subcontractor') {
        const company = typeof req.body.company_name === 'string' ? req.body.company_name.trim().slice(0, 120) : null;
        await require('../services/businessOwner/workJobsService').applySubcontractorScope(client, created.id, req.user.id, company);
        created.member_type = 'subcontractor'; created.company_name = company;
      }

      // Send an in-app notification if the invitee already has an account.
      // S-01: same transaction as the invite insert, correct columns — a
      // notification failure can no longer strand a pending invite behind
      // a 500 the owner cannot retry.
      if (found) {
        await insertNotification(client, {
          userId: found.id,
          type: 'member_invite',
          title: `Business invitation from ${req.user.first_name || 'someone'}`,
          body: `You have been invited to join "${biz.business_name}" as a ${role}.`,
          data: {
            invite_id: created.id, business_id: biz.id, business_name: biz.business_name, role, job_role: created.job_role,
            // S-19: the client renders the localized template from type + params.
            params: { businessName: biz.business_name, role },
          },
        });
      }
      // S-16: the invite itself is an auditable team event (the Team
      // activity view reads business_audit_log).
      await logBusinessAction(req, {
        action: 'business.member.invited',
        target_type: 'business_member',
        target_id: created.id,
        after_state: { status: 'pending', role, invite_email: normalizedEmail },
        metadata: { job_role: created.job_role, user_found: !!found },
        business_id: biz.id,
        actor_role: biz.actor_role,
        client,
      });
      return { record: created, invitee: found };
    });

    if (!invitee) {
      // Review P2-3-F11: invites to an email with no OxSteed account were
      // silent. Email the invitation so the recipient can sign up and accept.
      // Fire-and-forget: a provider failure must not fail the invite itself.
      // (Lazy require: the email util is mocked without this export in some
      // test setups, and destructuring at load time would freeze undefined.)
      emailUtils.sendBusinessInviteEmail(normalizedEmail, {
        businessName: biz.business_name,
        inviterName: req.user.first_name,
        role,
        language: req.user.preferred_language,
        inviteId: record.id,
        jobRole: jobRolePreset ? jobRolePreset.name : null,
      }).catch((err) => logger.warn('inviteMember email failed', {
        err: err?.message, inviteId: record.id, email: maskEmail(normalizedEmail), // Dec 2 B6
      }));
    }

    // BT-2: the created row carries the invite-time pay rate; redact it
    // for callers without payroll.view, exactly like the roster does.
    return res.status(201).json({ member: redactMemberRow(record, memberFieldVisibility(req, biz), req.user.id), user_found: !!invitee });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    if(err.code==='self_invite')return res.status(400).json({error:err.message});
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An invite for this email is already pending' });
    }
    logger.error('inviteMember error', { err: err.message });
    return res.status(500).json({ error: 'Failed to send invite' });
  }
}

// ── DELETE /api/businesses/:id/members/:memberId ──────────────────────────────
// Owner or manager revokes a member's access (sets status = 'revoked').
// Cancelling a pending invite goes through here too (S-10): it must not
// depend on the Vortex-gated deny endpoint.
async function revokeMember(req, res) {
  try {
    // Review P2-3-F02: see inviteMember — managers passed the route gate but
    // 404'd on the owner-only lookup.
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    // Fetch member info before revoking so we can notify them and run the
    // offboarding side effects for active members.
    const memberRes = await pool.query(
      `SELECT member_id, role, status FROM business_members
       WHERE id = $1 AND business_id = $2 AND owner_id = $3 AND status != 'revoked'`,
      [req.params.memberId, biz.id, biz.owner_id]
    );

    if (!memberRes.rows.length) return res.status(404).json({ error: 'Member not found' });
    const member = memberRes.rows[0];

    // S-09: removing or cancelling still respects rank — a manager cannot
    // revoke a peer manager's membership or invite.
    if (!canActOnRole(biz.actor_role, member.role)) {
      return res.status(403).json({ error: 'You can only manage members with roles below your own' });
    }

    // Group 6 S2 (finding 2): this legacy route is what the client calls
    // to cancel a non-active invite, but it also removed ACTIVE members
    // with none of the dedicated remove path's gates. An active removal
    // here now runs the same gates as removeMembership: no self-removal,
    // and the G5-R30 (D-1832) offboarding blockers (clocked in, visit in
    // progress) 409 with remove_blocked unless override_blockers is
    // explicitly confirmed, with the override recorded in audit metadata.
    // Cancelling a pending invite never consults the blockers.
    let blockersOverridden = [];
    if (member.status === 'active' && member.member_id) {
      if (String(member.member_id) === String(req.user.id)) {
        return res.status(400).json({ error: 'You cannot remove yourself.', code: 'cannot_remove_self' });
      }
      const { leavePreview } = require('../services/businessOwner/workLeaveService');
      const preview = await leavePreview(biz.id, member.member_id);
      const blockers = (preview.blockers || []).filter((b) => b === 'visit_in_progress' || b === 'clocked_in');
      if (blockers.length && req.body?.override_blockers !== true) {
        return res.status(409).json({
          error: 'This member is clocked in or has a visit in progress. Confirm the override to remove them anyway.',
          code: 'remove_blocked',
          blockers,
          counts: preview.counts,
        });
      }
      blockersOverridden = blockers;
    }

    const outcome = await withTransaction(pool, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE business_members
         SET status = 'revoked'
         WHERE id          = $1
           AND business_id = $2
           AND owner_id    = $3
           AND status != 'revoked'`,
        [req.params.memberId, biz.id, biz.owner_id]
      );
      if (!rowCount) return null;

      // S-11: a member losing access also loses their restaurant PINs,
      // and any cash drawer they left open is flagged for a manager
      // close — atomically with the revoke. Open tasks and corrective
      // actions move to a manager (never NULL); an offboarding record is
      // written with the retention deadline. Pentest fix: offboarding runs
      // on every revoke with a member_id, not only revokes from active
      // status — otherwise a revoke from any other status skips it and a
      // live sub-session survives (see resolveStaffSession's recheck).
      let offboarding = { pinsDeactivated: 0, drawersFlagged: 0 };
      if (member.member_id) {
        offboarding = await applyStaffOffboarding(client, {
          businessId: biz.id,
          userId: member.member_id,
          reason: 'Membership revoked',
          membershipId: Number(req.params.memberId),
          removedBy: req.user.id,
          reassignToUserId: req.user.id,
        });
      }

      // Notify the revoked user (S-01: body/data columns, same transaction)
      if (member.member_id) {
        // D-1866 (G5-R39): the removed member learns what happened to
        // their work: the offboarding counts and the reassignment target.
        let reassignedToName = null;
        try {
          if (offboarding?.reassignedToUserId) {
            const { rows: [u] } = await client.query("SELECT TRIM(CONCAT(first_name,' ',last_name)) AS name FROM users WHERE id = $1", [offboarding.reassignedToUserId]);
            reassignedToName = u?.name || null;
          }
        } catch { /* name is best-effort */ }
        // G6 R39: counts ride in params for the localized template;
        // standalone appointment moves count toward the summary.
        const appointmentsMoved = (offboarding.appointmentsReassigned || 0) + (offboarding.standaloneAppointmentsReassigned || 0);
        const movedSummary = ` Your open work moved${reassignedToName ? ` to ${reassignedToName}` : ''}: ${offboarding.teamTasksReassigned || 0} tasks, ${offboarding.bookingsReassigned || 0} bookings, ${appointmentsMoved} appointments, ${offboarding.jobsReassigned || 0} jobs.`;
        await insertNotification(client, {
          userId: member.member_id,
          type: 'member_removed',
          title: `Removed from "${biz.business_name}"`,
          body: `You have been removed as a ${member.role} from "${biz.business_name}".${movedSummary}`,
          data: {
            business_id: biz.id, business_name: biz.business_name, role: member.role,
            params: {
              businessName: biz.business_name, role: member.role,
              tasks: offboarding.teamTasksReassigned || 0,
              bookings: offboarding.bookingsReassigned || 0,
              appointments: appointmentsMoved,
              jobs: offboarding.jobsReassigned || 0,
            },
            offboarding: {
              team_tasks_reassigned: offboarding.teamTasksReassigned || 0,
              bookings_reassigned: offboarding.bookingsReassigned || 0,
              appointments_reassigned: appointmentsMoved,
              jobs_reassigned: offboarding.jobsReassigned || 0,
              reassigned_to_user_id: offboarding.reassignedToUserId || null,
              reassigned_to_name: reassignedToName,
            },
          },
          // G5-47 (300): the notice links to the member's remaining access.
          action_url: '/vortex#remaining-access',
        });
      }

      // G5-29 (296): the legacy revoke path bumps the projection in the
      // same transaction, mirroring removeMembership (G-27). Without it
      // the member's switcher/projection kept listing the business
      // until a focus/TTL refetch, with clicks 404ing.
      if (member.member_id) {
        await bumpProjection(client, member.member_id);
      }

      await logBusinessAction(req, {
        action: 'business.member.revoked',
        target_type: 'business_member',
        target_id: req.params.memberId,
        before_state: { status: member.status, role: member.role },
        after_state: { status: 'revoked' },
        metadata: { offboarding, ...(blockersOverridden.length ? { blockers_overridden: blockersOverridden } : {}) },
        business_id: biz.id,
        actor_role: biz.actor_role,
        client,
      });
      return offboarding;
    });

    if (!outcome) return res.status(404).json({ error: 'Member not found' });

    // F-12: drop cached permissions and evict the revoked member's live
    // sockets from this business's realtime rooms.
    if (member.member_id) permissionsService.invalidateCache(biz.id, member.member_id);

    return res.json({ ok: true, offboarding: outcome });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    logger.error('revokeMember error', { err: err.message });
    return res.status(500).json({ error: 'Failed to revoke member' });
  }
}

// ── POST /api/businesses/:id/members/:memberId/resend ─────────────────────────
// Re-send a pending invite and restart its expiry window (S-10).
async function resendMemberInvite(req, res) {
  try {
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const memberRes = await pool.query(
      `SELECT id, member_id, role, status, invite_email FROM business_members
       WHERE id = $1 AND business_id = $2 AND owner_id = $3`,
      [req.params.memberId, biz.id, biz.owner_id]
    );
    if (!memberRes.rows.length) return res.status(404).json({ error: 'Member not found' });
    const member = memberRes.rows[0];
    if (member.status !== 'pending') {
      return res.status(409).json({ error: 'Only pending invites can be resent' });
    }
    if (!canActOnRole(biz.actor_role, member.role)) {
      return res.status(403).json({ error: 'You can only manage members with roles below your own' });
    }

    const updated = await withTransaction(pool, async (client) => {
      const { rows: [row] } = await client.query(
        `UPDATE business_members
            SET invited_at = NOW(),
                expires_at = NOW() + INTERVAL '${INVITE_TTL_DAYS} days'
          WHERE id = $1 AND status = 'pending'
          RETURNING *`,
        [member.id]
      );
      if (!row) return null;
      if (member.member_id) {
        await insertNotification(client, {
          userId: member.member_id,
          type: 'member_invite_resent',
          title: `Business invitation from ${req.user.first_name || 'someone'}`,
          body: `Your invitation to join "${biz.business_name}" as a ${member.role} has been resent.`,
          data: {
            invite_id: row.id, business_id: biz.id, business_name: biz.business_name, role: member.role, job_role: row.job_role, resent: true,
            params: { businessName: biz.business_name, role: member.role },
          },
        });
      }
      return row;
    });

    if (!updated) return res.status(409).json({ error: 'Only pending invites can be resent' });

    if (!member.member_id) {
      emailUtils.sendBusinessInviteEmail(member.invite_email, {
        businessName: biz.business_name,
        inviterName: req.user.first_name,
        role: member.role,
        language: req.user.preferred_language,
        inviteId: updated.id,
      }).catch((err) => logger.warn('resendMemberInvite email failed', {
        err: err?.message, inviteId: updated.id, email: maskEmail(member.invite_email), // Dec 2 B6
      }));
    }

    return res.json({ member: redactMemberRow(updated, memberFieldVisibility(req, biz), req.user.id) });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    logger.error('resendMemberInvite error', { err: err.message });
    return res.status(500).json({ error: 'Failed to resend invite' });
  }
}

// ── POST /api/businesses/:id/members/:memberId/expire ─────────────────────────
// S-10: manually expire a pending invite right now (no waiting for the
// nightly sweep). The invite becomes inert: it can no longer be accepted
// and drops out of the invitee's pending list. A resend restarts it.
async function expireMemberInvite(req, res) {
  try {
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const memberRes = await pool.query(
      `SELECT id, member_id, role, status, invite_email FROM business_members
       WHERE id = $1 AND business_id = $2 AND owner_id = $3`,
      [req.params.memberId, biz.id, biz.owner_id]
    );
    if (!memberRes.rows.length) return res.status(404).json({ error: 'Member not found' });
    const member = memberRes.rows[0];
    if (member.status !== 'pending') {
      return res.status(409).json({ error: 'Only pending invites can be expired' });
    }
    if (!canActOnRole(biz.actor_role, member.role)) {
      return res.status(403).json({ error: 'You can only manage members with roles below your own' });
    }

    const updated = await withTransaction(pool, async (client) => {
      const { rows: [row] } = await client.query(
        `UPDATE business_members
            SET status = 'expired', expires_at = NOW()
          WHERE id = $1 AND status = 'pending'
          RETURNING *`,
        [member.id]
      );
      if (!row) return null;
      if (member.member_id) {
        await insertNotification(client, {
          userId: member.member_id,
          type: 'member_invite_withdrawn',
          title: `Invitation to "${biz.business_name}" expired`,
          body: `Your invitation to join "${biz.business_name}" as a ${member.role} was withdrawn before you accepted it.`,
          data: {
            invite_id: row.id, business_id: biz.id, business_name: biz.business_name, role: member.role,
            params: { businessName: biz.business_name, role: member.role },
          },
        });
      }
      await logBusinessAction(req, {
        action: 'business.member.invite_expired',
        target_type: 'business_member',
        target_id: row.id,
        before_state: { status: 'pending' },
        after_state: { status: 'expired' },
        business_id: biz.id,
        actor_role: biz.actor_role,
        client,
      });
      return row;
    });

    if (!updated) return res.status(409).json({ error: 'Only pending invites can be expired' });
    return res.json({ member: redactMemberRow(updated, memberFieldVisibility(req, biz), req.user.id) });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    logger.error('expireMemberInvite error', { err: err.message });
    return res.status(500).json({ error: 'Failed to expire invite' });
  }
}

// ── GET /api/businesses/:id/members/offboarding ──────────────────────────────
// S-11: the offboarding history for this business (who was removed, what
// was reassigned, retention deadline, rehire state). Manager+ only.
async function listOffboardingRecords(req, res) {
  try {
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });
    const { rows } = await pool.query(
      `SELECT r.*,
              COALESCE(u.display_name_preference, u.first_name || ' ' || u.last_name) AS user_name,
              ${contactRead.projectJoined(OFFBOARD_CONTACT)},
              rb.first_name AS removed_by_first_name,
              rb.last_name AS removed_by_last_name
         FROM staff_offboarding_records r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN users rb ON rb.id = r.removed_by
        WHERE r.business_id = $1
        ORDER BY r.removed_at DESC
        LIMIT 200`,
      [biz.id]
    );
    return res.json({ records: rows.map(row=>contactRead.hydrateJoined(row,OFFBOARD_CONTACT)) });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    logger.error('listOffboardingRecords error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load offboarding records' });
  }
}

// ── POST /api/businesses/:id/members/rehire ──────────────────────────────────
// S-11 (Slice B BT-10): rehire reuses the invite-and-accept flow. It
// creates a PENDING invite pre-filled with the role, job role and pay
// captured on the revoked membership, links it to the offboarding record,
// and the person must accept it to rejoin. Nothing is restored until
// they do. When the BUSINESS OWNER removed them, the owner's approval is
// required before the invite can be accepted, so a manager cannot undo
// the owner's removal. user_id only: the old email lookup (an oracle
// over any active user) is gone. Deactivated PINs are NOT reactivated —
// the manager issues a fresh PIN after the person accepts.
async function rehireMember(req, res) {
  try {
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const userId = req.body?.user_id || req.body?.userId || null;
    if (!userId) return res.status(400).json({ error: 'user_id is required' });

    const { rows: [user] } = await pool.query(
      `SELECT id, ${contactRead.encrypted?'':'email, '}first_name, last_name FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
      [userId]
    );
    if (!user) return res.status(404).json({ error: 'User not found' });

    const outcome = await withTransaction(pool, async (client) => {
      // Fail closed: an existing non-revoked membership/invite blocks the
      // rehire instead of creating a duplicate.
      const { rows: [existing] } = await client.query(
        `SELECT id, status FROM business_members
          WHERE business_id = $1 AND member_id = $2 AND status != 'revoked'
          ORDER BY id DESC LIMIT 1`,
        [biz.id, user.id]
      );
      if (existing) {
        return { conflict: existing.status === 'active' ? 'already_member' : 'invite_exists' };
      }
      // The revoked membership carries the role/job/pay to restore.
      const { rows: [prior] } = await client.query(
        `SELECT ${memberWage.mode.strictRead?'id,business_id,role,invite_email,job_role,pay_rate_period':'*'} FROM business_members
          WHERE business_id = $1 AND member_id = $2 AND status = 'revoked'
          ORDER BY id DESC LIMIT 1${memberWage.mode.dualWrite?' FOR UPDATE':''}`,
        [biz.id, user.id]
      );
      if (!prior) return { conflict: 'no_prior_membership' };
      if (!canActOnRole(biz.actor_role, prior.role)) {
        return { conflict: 'target_rank_too_high' };
      }
      const priorWage=memberWage.mode.dualWrite
        ? await memberWage.validateLockedPrior(client,prior.id,biz.id):prior;
      const { rows: [record] } = await client.query(
        `SELECT * FROM staff_offboarding_records
          WHERE business_id = $1 AND user_id = $2
          ORDER BY removed_at DESC LIMIT 1`,
        [biz.id, user.id]
      );
      // Owner approval: the owner removed them, and the caller is not the
      // owner. The flag lives on the invite; acceptInvitation enforces it.
      const requiresOwnerApproval = Boolean(
        record && record.removed_by && String(record.removed_by) === String(biz.owner_id)
        && String(req.user.id) !== String(biz.owner_id)
      );
      const { rows: [member] } = await client.query(
        `INSERT INTO business_members
           (business_id, owner_id, member_id, role, invite_email, status,
            job_role, pay_rate_cents, pay_rate_period, hourly_wage_cents,
            expires_at, rehire_owner_approval_required)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9,
            NOW() + INTERVAL '${INVITE_TTL_DAYS} days', $10)
         RETURNING *`,
        [biz.id, biz.owner_id, user.id, prior.role, prior.invite_email,
          prior.job_role, priorWage.pay_rate_cents, prior.pay_rate_period, priorWage.hourly_wage_cents,
          requiresOwnerApproval]
      );
      if(memberWage.mode.dualWrite)await memberWage.writeActual(client,member.id,biz.id);
      if (record) {
        // Link the tenures; rehired_at stays NULL until the person accepts.
        await client.query(
          `UPDATE staff_offboarding_records
              SET rehired_membership_id = $1
            WHERE id = $2`,
          [member.id, record.id]
        );
      }
      // Prior training completions (tied to user_id) for the history view.
      const { rows: completions } = await client.query(
        `SELECT c.id, c.passed, c.completed_at, m.title AS module_title
           FROM restaurant_training_completions c
           JOIN restaurant_training_assignments a ON a.id = c.assignment_id
           JOIN restaurant_training_modules m ON m.id = a.module_id
          WHERE a.user_id = $1 AND a.restaurant_id IN (
            SELECT id FROM food_restaurants WHERE business_id = $2
          )
          ORDER BY c.completed_at DESC, c.id DESC
          LIMIT 50`,
        [user.id, biz.id]
      );
      await logBusinessAction(req, {
        action: 'business.member.rehire_invited',
        target_type: 'business_member',
        target_id: member.id,
        before_state: { status: 'revoked', role: prior.role },
        after_state: { status: 'pending', role: member.role, rehire_owner_approval_required: requiresOwnerApproval },
        metadata: { restored_job_role: member.job_role, offboarding_record_id: record?.id || null },
        business_id: biz.id,
        actor_role: biz.actor_role,
        client,
      });
      await insertNotification(client, {
        userId: user.id,
        type: 'member_rehire_invite',
        title: `Invitation to return to "${biz.business_name}"`,
        body: `You have been invited back to "${biz.business_name}" as a ${member.role}. Accept the invitation to rejoin.`,
        data: {
          invite_id: member.id, business_id: biz.id, business_name: biz.business_name, role: member.role, membership_id: member.id,
          rehire: true,
          params: { businessName: biz.business_name, role: member.role },
        },
        // D-1866 (G5-R36): the invite links to the pending-invitations
        // surface where it can be accepted.
        action_url: '/settings/applications',
      });
      return { member, offboardingRecord: record || null, trainingCompletions: completions, requiresOwnerApproval };
    });

    if (outcome.conflict === 'already_member') return res.status(409).json({ error: 'This person is already an active member' });
    if (outcome.conflict === 'invite_exists') return res.status(409).json({ error: 'This person has a pending or expired invite; resend or revoke it first' });
    if (outcome.conflict === 'no_prior_membership') return res.status(404).json({ error: 'No prior membership found for this person' });
    if (outcome.conflict === 'target_rank_too_high') return res.status(403).json({ error: 'You can only manage members with roles below your own' });
    // BT-2: the pending row carries the prior pay rate and legacy wage;
    // redact them for callers without payroll.view.
    return res.status(201).json({ ...outcome, member: redactMemberRow(outcome.member, memberFieldVisibility(req, biz), req.user.id) });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An invite for this email is already pending' });
    }
    logger.error('rehireMember error', { err: err.message });
    return res.status(500).json({ error: 'Failed to rehire member' });
  }
}

// ── POST /api/businesses/:id/members/:memberId/approve-rehire ─────────────────
// Slice B BT-10: owner-only. Clears the owner-approval gate on a pending
// rehire invite so the person can accept it. A manager must not approve
// their own undo of the owner's removal, and an impersonated admin
// session must not approve anything (rejectImpersonated on the route).
async function approveRehire(req, res) {
  try {
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });
    if (String(req.user.id) !== String(biz.owner_id)) {
      return res.status(403).json({ error: 'Only the business owner can approve a rehire', code: 'rehire_owner_approval_forbidden' });
    }
    const member = await withTransaction(pool, async (client) => {
      const { rows: [row] } = await client.query(
        `UPDATE business_members
            SET rehire_owner_approved_at = NOW()
          WHERE id = $1 AND business_id = $2 AND owner_id = $3
            AND status = 'pending'
            AND rehire_owner_approval_required = TRUE
            AND rehire_owner_approved_at IS NULL
          RETURNING *`,
        [req.params.memberId, biz.id, biz.owner_id]
      );
      if (!row) return null;
      await logBusinessAction(req, {
        action: 'business.member.rehire_approved',
        target_type: 'business_member',
        target_id: row.id,
        before_state: { status: 'pending', rehire_owner_approval_required: true },
        after_state: { status: 'pending', rehire_owner_approved_at: row.rehire_owner_approved_at },
        business_id: biz.id,
        actor_role: biz.actor_role,
        client,
      });
      if (row.member_id) {
        await insertNotification(client, {
          userId: row.member_id,
          type: 'member_rehire_approved',
          title: `Your return to "${biz.business_name}" was approved`,
          body: `The owner approved your return to "${biz.business_name}". Accept your invitation to rejoin as a ${row.role}.`,
          data: {
            invite_id: row.id, business_id: biz.id, business_name: biz.business_name, role: row.role, membership_id: row.id,
            rehire: true,
            params: { businessName: biz.business_name, role: row.role },
          },
        });
      }
      return row;
    });
    if (!member) return res.status(404).json({ error: 'Rehire approval not found or already approved' });
    return res.json({ member: redactMemberRow(member, memberFieldVisibility(req, biz), req.user.id) });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    logger.error('approveRehire error', { err: err.message });
    return res.status(500).json({ error: 'Failed to approve rehire' });
  }
}

// ── GET /api/businesses/:id/team/job-roles ────────────────────────────────────
// Job-role presets (S-03) the invite form offers.
async function listJobRoles(req, res) {
  try {
    const biz = await managedBusiness(req);
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const { rows } = await pool.query(
      `SELECT code, name, description, base_role, permission_codes, sort_order
         FROM team_job_roles
        ORDER BY sort_order, code`
    );
    return res.json({ job_roles: rows });
  } catch (err) {
    if (err.code === 'location_scope_forbidden') return res.status(403).json({ error: err.message, code: err.code });
    logger.error('listJobRoles error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load job roles' });
  }
}

// ── GET /api/businesses/invitations ──────────────────────────────────────────
// Returns pending invitations addressed to the logged-in user.
async function listMyInvitations(req, res) {
  try {
    const outcome=await withTransaction(pool,async client=>{
      const account=await lockInviteAccount(client,req.user.id);
      if(!account?.verified)return null;
      const normalizedEmail=account.email;
      return client.query(
      `SELECT
         bm.id,
         bm.role,
         bm.status,
         bm.invited_at,
         bm.expires_at,
         bm.job_role,
         b.id            AS business_id,
         b.business_name,
         b.description   AS business_description,
         b.logo_url,
         u.first_name    AS owner_first_name,
         u.last_name     AS owner_last_name,
         u.profile_photo_url AS owner_photo
       FROM business_members bm
       JOIN businesses b ON b.id = bm.business_id
       JOIN users u      ON u.id = bm.owner_id
       WHERE (bm.member_id = $1 OR (bm.member_id IS NULL AND $2 <> '' AND LOWER(bm.invite_email) = LOWER($2)))
         AND bm.status    = 'pending'
         AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
       ORDER BY bm.invited_at DESC`,
      [req.user.id, normalizedEmail]
    );
    },'business_invitation_list');
    if(!outcome)return res.status(403).json({error:'email_not_verified'});
    return res.json({ invitations: outcome.rows });
  } catch (err) {
    logger.error('listMyInvitations error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load invitations' });
  }
}

// ── POST /api/businesses/invitations/:id/accept ───────────────────────────────
const IDENTITY_REQUIRED_INVITE_ROLES = new Set(['manager']);

async function acceptInvitation(req, res) {
  try {
    const outcome = await withTransaction(pool, async (client) => {
      const account=await lockInviteAccount(client,req.user.id);
      if(!account?.verified)return {verificationRequired:true};
      const email=account.email;
      // Slice B BT-10: a rehire the owner must approve stays un-acceptable
      // until the owner clears it. Checked first so the gate, not the
      // accept, decides the outcome.
      const { rows: [pending] } = await client.query(
        `SELECT id, rehire_owner_approval_required, rehire_owner_approved_at
           FROM business_members
          WHERE id = $1
            AND (member_id = $2 OR (member_id IS NULL AND $3 <> '' AND LOWER(invite_email) = $3))
            AND status = 'pending'
            AND (expires_at IS NULL OR expires_at > NOW())
          FOR UPDATE`,
        [req.params.id, req.user.id, email]
      );
      if (pending?.rehire_owner_approval_required && !pending.rehire_owner_approved_at) {
        const error = new Error('rehire_owner_approval_required');
        error.code = 'rehire_owner_approval_required';
        throw error;
      }
      const accepted = await client.query(
        `UPDATE business_members
         SET status      = 'active',
             member_id   = $1,
             accepted_at = NOW(),
             expires_at  = NULL
         WHERE id        = $2
           AND (member_id = $1 OR (member_id IS NULL AND $3 <> '' AND LOWER(invite_email) = $3))
           AND status    = 'pending'
           AND (expires_at IS NULL OR expires_at > NOW())
         RETURNING *`,
        [req.user.id, req.params.id, email]
      );
      // BT-6: a manager can move money and read pay data, so accepting a
      // manager invitation needs the invitee's Didit identity. The check runs
      // inside the accept transaction: a failure rolls the accept back.
      if (accepted.rows[0]?.member_id && IDENTITY_REQUIRED_INVITE_ROLES.has(accepted.rows[0].role)) {
        const { rows: [invitee] } = await client.query('SELECT didit_status FROM users WHERE id = $1', [req.user.id]);
        if (!require('../services/helperOnboarding').isIdentityVerified(invitee || {})) {
          const error = new Error('identity_verification_required');
          error.identityRequired = true;
          throw error;
        }
      }
      if (accepted.rows[0]?.member_id) {
        // Slice B BT-10: accepting a rehire invite closes the offboarding
        // record the rehire linked to, stamping the actual return date.
        await client.query(
          `UPDATE staff_offboarding_records SET rehired_at = NOW()
            WHERE rehired_membership_id = $1 AND rehired_at IS NULL`,
          [accepted.rows[0].id]
        );
        // Membership and the member's access projection version commit
        // together so the new workspace appears without a stale-session gap.
        await bumpProjection(client, accepted.rows[0].member_id);
        // 306 (D-931) + 309 (D-932): a pending property invite for this
        // person activates with the membership, in the same transaction.
        // The member invite itself is the clock (the accept above already
        // required it live), so the assignment's matching expiry is live too.
        const { rows: activated } = await client.query(
          `UPDATE property_staff_assignments a SET status='active', user_id=$1
             FROM properties p
            WHERE a.property_id=p.id AND a.business_id=$2 AND a.status='invited'
              AND (a.user_id=$1 OR (a.user_id IS NULL AND $3 <> '' AND LOWER(a.invite_email)=LOWER($3)))
            RETURNING a.id, a.property_id, p.label`,
          [req.user.id, accepted.rows[0].business_id, email]
        );
        accepted.rows[0].activatedAssignments = activated;
      }
      if(accepted.rows[0])return {record:accepted.rows[0]};
      // Distinguish an expired invite (S-10) from one that never existed or
      // was already handled.
      const { rows: [expired] } = await client.query(
        `SELECT id FROM business_members
          WHERE id = $1
            AND (member_id = $2 OR (member_id IS NULL AND $3 <> '' AND LOWER(invite_email) = $3))
            AND status = 'pending'
            AND expires_at IS NOT NULL AND expires_at <= NOW()`,
        [req.params.id, req.user.id, email]
      );
      return {expired:Boolean(expired)};
    }, 'business_invitation_accept');
    if(outcome.verificationRequired)return res.status(403).json({error:'email_not_verified'});
    const {record}=outcome;
    if (!record) {
      if (outcome.expired) {
        return res.status(410).json({ error: 'This invitation has expired. Ask the business to send a new one.' });
      }
      return res.status(404).json({ error: 'Invitation not found or already handled' });
    }
    // S-16: accepting an invite is an auditable team event.
    await logBusinessAction(req, {
      action: 'business.member.invite_accepted',
      target_type: 'business_member',
      target_id: record.id,
      before_state: { status: 'pending' },
      after_state: { status: 'active', role: record.role },
      metadata: { rehire: !!record.rehire_owner_approval_required },
      business_id: record.business_id,
    });
    // D-1866 (G5-R37): the accept of a rehire invite emits member_rehired,
    // closing the dead-code gap (the template and listener existed; no
    // server code ever emitted it). A rehire is recognised by the
    // offboarding record this accept just stamped rehired_at on.
    try {
      const { rows: [rehired] } = await pool.query(
        `SELECT id FROM staff_offboarding_records WHERE rehired_membership_id = $1 AND rehired_at IS NOT NULL LIMIT 1`,
        [record.id]
      );
      if (rehired) {
        const { sendNotification } = require('../services/notificationService');
        const { rows: [biz] } = await pool.query('SELECT business_name FROM businesses WHERE id = $1', [record.business_id]);
        await sendNotification({
          userId: req.user.id,
          type: 'member_rehired',
          data: { business_id: record.business_id, membership_id: record.id,
            params: { businessName: biz?.business_name || '', role: record.role } },
          action_url: '/vortex#remaining-access',
          idempotencyKey: `member-rehired:${record.id}`,
        });
      }
    } catch (_rehiredErr) { /* the accept already committed; never fail it */ }
    // 306/309: tell the new member about each property assignment that
    // just activated with their acceptance.
    for (const a of (record.activatedAssignments || [])) {
      try {
        const { notify } = require('../services/businessOwner/common');
        await notify(req.user.id, 'property_assigned', { property: a.label }, `property_assigned:${a.id}`, `/business/${record.business_id}/workspace/maintenance`);
      } catch (_notifyErr) { /* activation already committed; never fail the accept */ }
    }
    // F-12: join the new member's live sockets to the rooms their role allows.
    permissionsService.invalidateCache(record.business_id, req.user.id);
    // G-2/G-3: accepting a team invitation completes the team signup
    // handoff. (The invite email CTA carries ?invite=<id> so the invitee
    // reaches this accept from signup alone; no Vortex code is minted for
    // an invitation.)
    try {
      const signupIntent = require('../services/access/signupIntent');
      await signupIntent.consumeIntent(req.user.id, 'join_business_team');
      await signupIntent.consumeIntent(req.user.id, 'join_restaurant_team');
    } catch (_consumeErr) { /* consumption never fails the accept */ }
    return res.json({ ok: true, member: record });
  } catch (err) {
    if (err && err.identityRequired) {
      return res.status(403).json({
        error: 'Verify your identity before accepting a manager invitation.',
        code: 'identity_verification_required',
        next: '/verify-identity',
      });
    }
    if (err && err.code === 'rehire_owner_approval_required') {
      return res.status(403).json({
        error: 'The business owner must approve this rehire before you can accept it.',
        code: 'rehire_owner_approval_required',
      });
    }
    logger.error('acceptInvitation error', { err: err.message });
    return res.status(500).json({ error: 'Failed to accept invitation' });
  }
}

// ── POST /api/businesses/invitations/:id/decline ──────────────────────────────
async function declineInvitation(req, res) {
  try {
    const outcome=await withTransaction(pool,async client=>{
      const account=await lockInviteAccount(client,req.user.id);
      if(!account?.verified)return {verificationRequired:true};
      const { rows: [record] } = await client.query(
      `UPDATE business_members
       SET status = 'revoked'
       WHERE id       = $1
         AND (member_id = $2 OR (member_id IS NULL AND $3 <> '' AND LOWER(invite_email) = $3))
         AND status   = 'pending'
       RETURNING id, business_id, role, invite_email`,
      [req.params.id, req.user.id, account.email]
    );

      if(!record)return {record:null};
      await client.query(
        `UPDATE property_staff_assignments SET status='ended', ended_at=NOW(), end_reason='invite_declined'
          WHERE business_id=$1 AND status='invited' AND (user_id=$2 OR (user_id IS NULL AND $3 <> '' AND LOWER(invite_email)=LOWER($3)))`,
        [record.business_id,req.user.id,account.email]
      );
      return {record};
    },'business_invitation_decline');
    if(outcome.verificationRequired)return res.status(403).json({error:'email_not_verified'});
    const {record}=outcome;
    if (!record) return res.status(404).json({ error: 'Invitation not found or already handled' });
    {
      const declined=record;
      await logBusinessAction(req, {
        action: 'business.member.invite_declined',
        target_type: 'business_member',
        target_id: record.id,
        before_state: { status: 'pending' },
        after_state: { status: 'revoked' },
        metadata: { role: declined.role, invite_email: declined.invite_email },
        business_id: declined.business_id,
      });
    }
    return res.json({ ok: true });
  } catch (err) {
    logger.error('declineInvitation error', { err: err.message });
    return res.status(500).json({ error: 'Failed to decline invitation' });
  }
}

// ── GET /api/businesses/managed ──────────────────────────────────────────────
// Returns businesses the logged-in user is an active member of (but does NOT own).
// Used in the Business Hub so representatives see businesses they manage.
async function listManagedBusinesses(req, res) {
  try {
    // Same hardening as listBusinesses: core query never depends on food_restaurants.
    const { rows } = await pool.query(
      `SELECT
         b.id, b.business_name, b.business_type, b.description,
         b.website, b.phone, b.logo_url, b.is_active, b.is_listed,
         b.business_kind, b.business_mode, b.setup_status,
         b.currency_code, b.address_country,
         bm.role, bm.id AS membership_id,
         bm.accepted_at,
         u.first_name AS owner_first_name,
         u.last_name  AS owner_last_name
       FROM business_members bm
       JOIN businesses b ON b.id = bm.business_id
       JOIN users u      ON u.id = bm.owner_id
       WHERE bm.member_id = $1
         AND bm.status    = 'active'
         AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
         AND b.deleted_at IS NULL
       ORDER BY bm.accepted_at DESC`,
      [req.user.id]
    );

    const businesses = await enrichBusinessesWithRestaurantFields(pool, rows, {
      logLabel: 'listManagedBusinesses',
    });
    const scoped = await Promise.all(businesses.map(async business => {
      const { permissions } = await permissionsService.getEffectivePermissions({
        businessId: business.id, userId: req.user.id, role: business.role,
        membershipId: business.membership_id,
      });
      return { ...business, permissions: Array.from(permissions) };
    }));
    res.set('Cache-Control', 'private, no-store');
    return res.json({ businesses: scoped });
  } catch (err) {
    logger.error('listManagedBusinesses error', {
      err: err && err.message,
      code: err && err.code,
      detail: err && err.detail,
    });
    return res.status(500).json({ error: 'Failed to load managed businesses' });
  }
}

module.exports = {
  listMembers,
  inviteMember,
  revokeMember,
  resendMemberInvite,
  expireMemberInvite,
  rehireMember,
  approveRehire,
  listOffboardingRecords,
  listJobRoles,
  listMyInvitations,
  acceptInvitation,
  declineInvitation,
  listManagedBusinesses,
  // Test seam (N8): the shared in-transaction notification insert.
  insertNotification,
};
