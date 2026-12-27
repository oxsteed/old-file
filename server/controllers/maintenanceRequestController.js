const {userContactRead:contactRead}=require('../security/userContactRead');
const requesterContact=[{alias:'u',prefix:'requester',fields:{email:'requester_email'},deleted:'null'}];
const pool = require('../db');
const path = require('path');
const { AppError } = require('../middleware/errorHandler');
const jobSchema = require('../validation/jobSchema');
const { canAccessBusinessTeam, canReadBusinessFinance } = require('../utils/businessOwnership');
const { businessScopeSatisfies } = require('../middleware/scopeGates');
const { toPrivatePhotoRef, withHydratedPhotos, withHydratedPhotosList, resolvePhotoKey } = require('../utils/intakeMedia');
const { copyObject, deleteFile, getPublicUrl } = require('../utils/storage');
const { uploadFilesOrThrow } = require('../utils/uploadBatch');
const { notifyIntakeReceived } = require('../utils/intakeNotifications');
const { sendNotification } = require('../services/notificationService');
const permissionsService = require('../services/permissionsService');
const { autoRouteEmergency } = require('../services/propertyManager/workService');
const { deliverOccupantNotice } = require('../utils/propertyOccupantNotice');
const logger = require('../utils/logger');

// G6-R46 (D-1827): the legacy maintenance-request routes carry no
// business id in the path for single-request reads/writes, so no
// route-level requireBusinessAccess can resolve a permission set. The
// controller resolves the caller's effective set once the request's
// business is known. The business owner holds every permission.
async function requireTeamPermission(businessId, userId, code) {
  const { rows: [biz] } = await pool.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
  if (biz && String(biz.user_id) === String(userId)) return;
  const { rows: [m] } = await pool.query(
    `SELECT id, role FROM business_members WHERE business_id=$1 AND member_id=$2
     AND status='active' AND member_id IS NOT NULL AND (access_valid_until IS NULL OR access_valid_until > NOW()) AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`,
    [businessId, userId]);
  if (!m) throw new AppError('Not authorized', 403, 'forbidden');
  const { permissions } = await permissionsService.getEffectivePermissions({ businessId, userId, role: m.role, membershipId: m.id });
  if (!permissions.has(code)) throw new AppError('You do not have permission to do this', 403, 'permission_denied');
}

// F-A2: legacy maintenance paths apply the same per-property assignment
// scope as the property console (access.js). Business owner/manager
// members are unrestricted; any other member acts only through a live
// property assignment, and a unit_contact only on their unit's requests.
// A request with no property is therefore admin-only on these paths.
async function legacyScope(businessId, userId) {
  const { rows: [biz] } = await pool.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
  if (biz && String(biz.user_id) === String(userId)) return { admin: true, assignments: [] };
  const { rows: [m] } = await pool.query(
    `SELECT role FROM business_members WHERE business_id=$1 AND member_id=$2
     AND status='active' AND member_id IS NOT NULL AND (access_valid_until IS NULL OR access_valid_until > NOW()) AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`,
    [businessId, userId]);
  if (m && (m.role === 'owner' || m.role === 'manager')) return { admin: true, assignments: [] };
  if (!m) return { admin: false, assignments: [] };
  const { rows: assignments } = await pool.query(
    `SELECT a.property_id, a.role, a.unit_id FROM property_staff_assignments a
     JOIN business_members bm ON bm.business_id=a.business_id AND bm.member_id=a.user_id AND bm.status='active'
       AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW()) AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
     WHERE a.business_id=$1 AND a.user_id=$2 AND a.status='active' AND a.starts_at <= NOW() AND (a.ends_at IS NULL OR a.ends_at > NOW())`,
    [businessId, userId]);
  return { admin: false, assignments };
}
function scopeAllowsRequest(scope, request) {
  if (scope.admin) return true;
  if (!request.property_id) return false;
  return scope.assignments.some(a => String(a.property_id) === String(request.property_id)
    && (a.role !== 'unit_contact' || (request.unit_id && String(a.unit_id) === String(request.unit_id))));
}
function scopeAllowsProperty(scope, propertyId, unitId) {
  if (scope.admin) return true;
  return scope.assignments.some(a => String(a.property_id) === String(propertyId)
    && (a.role !== 'unit_contact' || (unitId && String(a.unit_id) === String(unitId))));
}
// SQL twin of scopeAllowsRequest for list queries; alias is the request
// table alias and userPh the placeholder bound to the caller's id.
const requestScopeSql = (alias, userPh) => `EXISTS (SELECT 1 FROM property_staff_assignments a
  JOIN business_members bm ON bm.business_id=a.business_id AND bm.member_id=a.user_id AND bm.status='active'
    AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW()) AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
  WHERE a.property_id=${alias}.property_id AND a.user_id=${userPh} AND a.status='active' AND a.starts_at <= NOW() AND (a.ends_at IS NULL OR a.ends_at > NOW())
    AND (a.role <> 'unit_contact' OR (${alias}.unit_id IS NOT NULL AND a.unit_id=${alias}.unit_id)))`;

const VALID_STATUSES = new Set([
  'reported',
  'accepted',
  'scheduled',
  'assigned',
  'in_progress',
  'completed',
  'rejected',
  'cancelled',
]);

const VALID_URGENCY = new Set(['emergency', 'urgent', 'normal', 'low']);
const VALID_WORKFLOW_STAGES = new Set(['intake', 'triage', 'dispatch', 'scheduled', 'repair', 'follow_up', 'closed']);
const VALID_INTAKE_CHANNELS = new Set(['tenant_portal', 'phone', 'email', 'internal']);
const VALID_BILL_TO = new Set(['owner', 'tenant', 'hoa', 'internal']);

function trimString(value, max = 4000) {
  const text = String(value ?? '').trim();
  return text.length > max ? text.slice(0, max) : text;
}

function toNumberOrNull(value) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function toDateOrNull(value) {
  if (value === '' || value == null) return null;
  const s = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T00:00:00Z`).getTime())) {
    throw new AppError('Invalid date', 400, 'validation_failed');
  }
  return s;
}

function computeSlaTargetAt(urgency) {
  const hours = {
    emergency: 4,
    urgent: 12,
    normal: 24,
    low: 72,
  }[urgency] || 24;
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

function computeFollowUpDueAt(status, scheduledStartAt) {
  if (status === 'completed') return new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  if (scheduledStartAt) return new Date(new Date(scheduledStartAt).getTime() + 12 * 60 * 60 * 1000);
  return new Date(Date.now() + 24 * 60 * 60 * 1000);
}

function deriveWorkflowStage(status, requestedStage) {
  if (VALID_WORKFLOW_STAGES.has(requestedStage)) return requestedStage;
  if (status === 'completed') return 'closed';
  if (status === 'in_progress') return 'repair';
  if (status === 'assigned') return 'dispatch';
  if (status === 'scheduled') return 'scheduled';
  if (status === 'accepted') return 'triage';
  return 'intake';
}

function buildTemplateIntake(body = {}) {
  return {
    location_area: trimString(body.location_area || body.locationArea, 120) || null,
    symptom_started_at: trimString(body.symptom_started_at || body.symptomStartedAt, 120) || null,
    best_update_channel: trimString(body.best_update_channel || body.bestUpdateChannel, 40) || null,
    entry_preference: trimString(body.entry_preference || body.entryPreference, 120) || null,
    resident_present_required: body.resident_present_required === true || body.resident_present_required === 'true',
    pets_on_site: body.pets_on_site === true || body.pets_on_site === 'true',
    asset_label: trimString(body.asset_label || body.assetLabel, 160) || null,
  };
}

function mapStatusFromAction(status, scheduledStart, assignedHelperId) {
  if (VALID_STATUSES.has(status)) return status;
  if (assignedHelperId) return 'assigned';
  if (scheduledStart) return 'scheduled';
  return 'accepted';
}

async function getBusinessOrThrow(businessId, requireActive = true) {
  const { rows } = await pool.query(
    `SELECT b.id, b.user_id AS owner_id, b.business_name, b.address_street,
            b.address_city, b.address_state, b.address_zip, b.address_country,
            b.is_active, b.active_template, hp.active_template AS helper_active_template,
            b.is_listed, b.is_hidden_by_admin
     FROM businesses b
     JOIN users owner ON owner.id = b.user_id
     LEFT JOIN helper_profiles hp ON hp.user_id = b.user_id
     WHERE b.id = $1
       AND b.deleted_at IS NULL
       AND b.is_active = TRUE
       AND b.is_listed = TRUE
       AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
       AND b.setup_status = 'active'
       AND b.business_kind = 'service'
       AND owner.deleted_at IS NULL
       AND owner.is_active = TRUE
       AND owner.email_verified = TRUE
       AND owner.onboarding_completed = TRUE`,
    [businessId]
  );
  const business = rows[0];
  // Review P1-210: unlisted or admin-hidden businesses don't take public intake.
  if (!business || (requireActive && (business.is_active === false || business.is_listed === false || business.is_hidden_by_admin === true))) {
    throw new AppError('Business not found', 404, 'not_found');
  }
  return business;
}

async function loadRequestForUser(requestId, userId) {
  const { rows } = await pool.query(
    `SELECT r.*, b.business_name, b.user_id AS business_owner_id
     FROM property_maintenance_requests r
     JOIN businesses b ON b.id = r.business_id
     WHERE r.id = $1
       AND (
         r.requester_id = $2
         OR r.assigned_helper_id = $2
         OR b.user_id = $2
         OR EXISTS (
           SELECT 1 FROM business_members bm
           WHERE bm.business_id = r.business_id
             AND bm.member_id = $2
             AND bm.status = 'active'
         )
       )`,
    [requestId, userId]
  );
  return rows[0] || null;
}

// WP-057: a requester (tenant) follows their own request but never sees the
// business's internal notes — on the request or in its event trail. Events
// carry `metadata.tenant_visible` when their note is the tenant-facing note;
// older events without the flag keep their note hidden from the tenant.
// F-A12/G7R-A10 (D-2196): allowlists per audience. The requester sees
// their own request and its progress, never internal costs, approval
// state, vendor, billing party, approver ids or approval notes.
const TENANT_FIELDS = ['id', 'business_id', 'business_name', 'requester_id', 'job_id', 'status', 'urgency', 'issue_category',
  'title', 'description', 'property_label', 'unit_label', 'access_notes', 'preferred_times', 'permission_to_enter',
  'contact_name', 'contact_email', 'contact_phone', 'photo_urls', 'photos', 'scheduled_start_at', 'scheduled_end_at',
  'tenant_visible_notes', 'created_at', 'updated_at', 'status_updated_at', 'workflow_stage', 'resolution_summary',
  'property_id', 'unit_id', 'relocation_note', 'relocation_until', 'follow_up_due_at', 'follow_up_done_at', 'duplicate_of_id'];
// The assigned helper sees the work, entry details and schedule, but not
// owner notes, costs, approval state, billing party or approval notes.
const HELPER_HIDDEN_FIELDS = ['owner_notes', 'estimated_cost', 'actual_cost', 'approval_status', 'approval_amount_cents',
  'approval_requested_at', 'approval_decided_by', 'approval_decided_at', 'approval_note', 'billable_party', 'owner_id'];
function pickFields(row, fields) {
  const out = {};
  for (const k of fields) if (k in row) out[k] = row[k];
  return out;
}
function forTenant(row) {
  if (!row) return row;
  return pickFields(row, TENANT_FIELDS);
}
function forHelper(row) {
  if (!row) return row;
  const out = { ...row };
  for (const k of HELPER_HIDDEN_FIELDS) delete out[k];
  return out;
}
// G-8: cost fields are finance data, not team data. A business team member
// without finance read (invoices.view / payments.view / payouts.view, or
// owner) sees the request but not its costs; the list total is hidden too.
function withoutCosts(row) {
  if (!row) return row;
  const { estimated_cost: _estimatedCost, actual_cost: _actualCost, ...rest } = row;
  return rest;
}
// Review follow-up (D-2196): the tenant sees only progress events, and
// only safe fields. Approval, quote, work order, duplicate and routing
// events carry internal amounts, thresholds, vendors and costs, so they
// are dropped; every kept event loses its metadata and internal ids.
const TENANT_EVENT_TYPES = new Set(['created', 'status_changed', 'updated', 'follow_up_inspected',
  'converted_to_job', 'entry_window_selected', 'entry_consent_granted', 'entry_consent_denied', 'entry_consent_withdrawn']);
const TENANT_EVENT_FIELDS = ['id', 'request_id', 'event_type', 'from_status', 'to_status', 'note', 'created_at'];
function tenantEvents(events) {
  return events
    .filter((e) => TENANT_EVENT_TYPES.has(e.event_type))
    .map((e) => {
      const out = pickFields(e, TENANT_EVENT_FIELDS);
      if (!(e.metadata && e.metadata.tenant_visible === true)) out.note = null;
      return out;
    });
}
// Review follow-up (D-2196): the assigned helper sees the event trail
// without internal money metadata, approval notes or internal ids.
const HELPER_EVENT_HIDDEN_METADATA = ['amount_cents', 'threshold_cents', 'previous_amount_cents', 'vendor',
  'not_to_exceed_cents', 'actual_cost_cents', 'quote_id'];
function helperEvents(events) {
  return events.map((e) => {
    const out = { ...e };
    delete out.actor_id;
    if (out.metadata && typeof out.metadata === 'object') {
      out.metadata = { ...out.metadata };
      for (const k of HELPER_EVENT_HIDDEN_METADATA) delete out.metadata[k];
    }
    if (String(e.event_type || '').startsWith('approval')) out.note = null;
    return out;
  });
}

async function insertEvent(client, requestId, actorId, type, fromStatus, toStatus, note, metadata = {}) {
  await client.query(
    `INSERT INTO property_maintenance_request_events
       (request_id, actor_id, event_type, from_status, to_status, note, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [requestId, actorId || null, type, fromStatus || null, toStatus || null, note || null, JSON.stringify(metadata)]
  );
}

exports.getPublicBusiness = async (req, res, next) => {
  try {
    const business = await getBusinessOrThrow(req.params.businessId);
    const { rows: settingRows } = await pool.query(
      `SELECT intake_enabled, emergency_phone, emergency_instructions, after_hours_policy,
              response_promise_hours, supported_issue_categories, tenant_portal_intro
       FROM property_operation_settings
       WHERE business_id = $1`,
      [business.id]
    );
    const settings = settingRows[0] || null;
    // G-17: the public intake lists the business's canonical properties so
    // a tenant picks their building instead of typing free text. Labels
    // and addresses only; nothing internal.
    const { rows: properties } = await pool.query(
      `SELECT id, label, address, address_city, address_state, address_zip, address_country
         FROM properties WHERE business_id = $1 AND archived_at IS NULL ORDER BY label ASC, created_at ASC`,
      [business.id]
    );
    return res.json({
      properties,
      business: {
        id: business.id,
        business_name: business.business_name,
        address_city: business.address_city,
        address_state: business.address_state,
        active_template: business.active_template || business.helper_active_template || 'default',
      },
      workflow: {
        statuses: Array.from(VALID_STATUSES),
        urgency: Array.from(VALID_URGENCY),
      },
      propertyOperations: settings
        ? {
            intake_enabled: settings.intake_enabled,
            emergency_phone: settings.emergency_phone,
            emergency_instructions: settings.emergency_instructions,
            after_hours_policy: settings.after_hours_policy,
            response_promise_hours: settings.response_promise_hours,
            supported_issue_categories: settings.supported_issue_categories,
            tenant_portal_intro: settings.tenant_portal_intro,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
};

exports.createRequest = async (req, res, next) => {
  try {
    const business = await getBusinessOrThrow(req.params.businessId);
    const { rows: settingRows } = await pool.query(
      'SELECT intake_enabled FROM property_operation_settings WHERE business_id = $1',
      [business.id]
    );
    if (settingRows[0] && settingRows[0].intake_enabled === false) {
      throw new AppError('Maintenance intake is currently closed', 409, 'intake_disabled');
    }
    const fields = {};
    const title = trimString(req.body.title, 200);
    const description = trimString(req.body.description, 4000);
    const issueCategory = trimString(req.body.issue_category || req.body.issueCategory || 'General', 80);
    const urgency = VALID_URGENCY.has(req.body.urgency) ? req.body.urgency : 'normal';
    const intakeChannel = VALID_INTAKE_CHANNELS.has(req.body.intake_channel) ? req.body.intake_channel : 'tenant_portal';
    const billableParty = VALID_BILL_TO.has(req.body.billable_party) ? req.body.billable_party : null;
    const templateIntake = buildTemplateIntake(req.body);
    const workflowStage = deriveWorkflowStage('reported', req.body.workflow_stage);
    const slaTargetAt = computeSlaTargetAt(urgency);
    const followUpDueAt = computeFollowUpDueAt('reported', null);

    if (title.length < 6) fields.title = 'Title is required';
    if (description.length < 20) fields.description = 'Please describe the issue in more detail';
    if (!issueCategory) fields.issue_category = 'Issue category is required';
    if (Object.keys(fields).length) {
      throw new AppError('Validation failed', 400, 'validation_failed', fields);
    }

    // G-17: an intake may name a canonical property. It must belong to
    // this business; the free-text property_label stays intake copy.
    const propertyId = typeof (req.body.property_id || req.body.propertyId) === 'string'
      && /^[0-9a-f-]{36}$/i.test(req.body.property_id || req.body.propertyId)
      ? (req.body.property_id || req.body.propertyId)
      : null;
    if (propertyId) {
      const { rows: propRows } = await pool.query(
        'SELECT id FROM properties WHERE id = $1 AND business_id = $2 AND archived_at IS NULL',
        [propertyId, business.id]
      );
      if (!propRows.length) throw new AppError('Property not found for this business', 404, 'property_not_found');
    }

    let photoUrls = [];
    if (req.files?.length) {
      const nonImage = req.files.find((file) => !String(file.mimetype || '').startsWith('image/'));
      if (nonImage) {
        throw new AppError('Only image files can be attached to maintenance requests', 400, 'invalid_file_type');
      }
      const uploads = await uploadFilesOrThrow(req.files, 'maintenance-requests', {
        code: 'maintenance_request_media_upload_failed',
        label: 'maintenance request photo',
      });
      photoUrls = uploads.map((key) => toPrivatePhotoRef(key));
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // D-1844: resolve the unit from the submitted label within the
      // property. Exactly one case-insensitive match sets unit_id; zero
      // matches or more than one leaves it NULL and records the outcome,
      // never a guess.
      const unitLabel = trimString(req.body.unit_label || req.body.unitLabel, 100) || null;
      let unitId = null;
      if (propertyId && unitLabel) {
        const { rows: units } = await client.query(
          'SELECT id FROM property_portfolio_units WHERE property_id=$1 AND LOWER(unit_label)=LOWER($2)',
          [propertyId, unitLabel]
        );
        if (units.length === 1) { unitId = units[0].id; templateIntake.unit_resolution = 'matched'; }
        else templateIntake.unit_resolution = units.length === 0 ? 'unmatched' : 'ambiguous';
      }
      const { rows: [request] } = await client.query(
        `INSERT INTO property_maintenance_requests (
           business_id, owner_id, requester_id, urgency, issue_category, title, description,
           property_label, unit_label, access_notes, preferred_times, permission_to_enter,
           contact_name, contact_email, contact_phone, photo_urls, workflow_stage,
           intake_channel, billable_party, template_intake, sla_target_at, follow_up_due_at,
           property_id, unit_id
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21,$22,$23,$24)
         RETURNING *`,
        [
          business.id,
          business.owner_id,
          req.user.id,
          urgency,
          issueCategory,
          title,
          description,
          trimString(req.body.property_label || req.body.propertyLabel, 200) || null,
          unitLabel,
          trimString(req.body.access_notes || req.body.accessNotes, 2000) || null,
          trimString(req.body.preferred_times || req.body.preferredTimes, 1200) || null,
          req.body.permission_to_enter === true || req.body.permission_to_enter === 'true',
          trimString(req.body.contact_name || req.body.contactName, 160) || null,
          trimString(req.body.contact_email || req.body.contactEmail, 255) || null,
          trimString(req.body.contact_phone || req.body.contactPhone, 60) || null,
          photoUrls,
          workflowStage,
          intakeChannel,
          billableParty,
          JSON.stringify(templateIntake),
          slaTargetAt,
          followUpDueAt,
          propertyId,
          unitId,
        ]
      );
      await insertEvent(client, request.id, req.user.id, 'created', null, 'reported', 'Tenant submitted maintenance request');
      await client.query('COMMIT');
      // Notify the business owner: submitted maintenance intakes must be observable.
      // Fire-and-forget: the helper never throws and never blocks the response.
      notifyIntakeReceived({ businessId: business.id, intakeId: request.id, area: 'maintenance' });
      // D-1845: an emergency-urgency intake auto-runs the emergency route
      // immediately instead of waiting for a human click or the SLA breach.
      if (urgency === 'emergency') autoRouteEmergency(business.id, request);
      return res.status(201).json({ request: await withHydratedPhotos(request) });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

exports.listBusinessRequests = async (req, res, next) => {
  try {
    const { businessId } = req.params;
    const scopeSatisfied = businessScopeSatisfies(req, businessId, 'any');
    const access = scopeSatisfied || await canAccessBusinessTeam(req.user.id, businessId);
    if (!access) throw new AppError('Business not found', 404, 'not_found');
    // F-A2: non-admin members list only their assigned properties' (and
    // for unit contacts, their units') requests.
    const scope = scopeSatisfied ? { admin: true, assignments: [] } : await legacyScope(businessId, req.user.id);

    const status = req.query.status && VALID_STATUSES.has(req.query.status) ? req.query.status : null;
    // G-17: filter by canonical property. The free-text property_label is
    // intake copy, never scoping: only property_id scopes.
    const propertyId = typeof req.query.property_id === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.property_id)
      ? req.query.property_id
      : null;
    // G6-8 (slice E): pagination; default page size preserved at 100.
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const params = [businessId];
    let where = 'WHERE r.business_id = $1';
    if (status) {
      params.push(status);
      where += ` AND r.status = $${params.length}`;
    }
    if (propertyId) {
      params.push(propertyId);
      where += ` AND r.property_id = $${params.length}`;
    }
    if (!scope.admin) {
      params.push(req.user.id);
      where += ` AND ${requestScopeSql('r', `$${params.length}`)}`;
    }
    params.push(limit, offset);

    const { rows } = await pool.query(
      `SELECT r.*, u.first_name, u.last_name, ${contactRead.projectJoined(requesterContact)},
              ah.first_name AS assigned_first_name, ah.last_name AS assigned_last_name,
              p.label AS property_name
       FROM property_maintenance_requests r
       LEFT JOIN users u ON u.id = r.requester_id
       LEFT JOIN users ah ON ah.id = r.assigned_helper_id
       LEFT JOIN properties p ON p.id = r.property_id
       ${where}
       -- 315 (Batch G, D-499): triage order. Open work first, then urgency,
       -- then the SLA deadline (earliest first), then newest. The old
       -- status-then-created_at order buried an emergency behind routine
       -- rows that happened to be newer.
       ORDER BY
         CASE WHEN r.status IN ('completed', 'cancelled', 'rejected') THEN 1 ELSE 0 END,
         CASE r.urgency
           WHEN 'emergency' THEN 1
           WHEN 'urgent' THEN 2
           WHEN 'normal' THEN 3
           ELSE 4
         END,
         r.sla_target_at ASC NULLS LAST,
         r.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    // Stats follow the same filter so a property's cost total is that
    // property's, not the whole business's.
    const statsParams = [businessId];
    let statsWhere = 'WHERE r.business_id = $1';
    if (propertyId) {
      statsParams.push(propertyId);
      statsWhere += ` AND r.property_id = $${statsParams.length}`;
    }
    if (!scope.admin) {
      statsParams.push(req.user.id);
      statsWhere += ` AND ${requestScopeSql('r', `$${statsParams.length}`)}`;
    }
    const { rows: [stats] } = await pool.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE r.status IN ('reported','accepted','scheduled','assigned','in_progress'))::int AS open_count,
         COUNT(*) FILTER (WHERE r.status = 'completed')::int AS completed_count,
         COUNT(*) FILTER (WHERE r.workflow_stage = 'follow_up')::int AS follow_up_count,
         COUNT(*) FILTER (WHERE r.sla_target_at IS NOT NULL AND r.sla_target_at < NOW() AND r.status NOT IN ('completed', 'cancelled', 'rejected'))::int AS overdue_sla_count,
         COALESCE(SUM(r.actual_cost), 0)::numeric AS actual_cost_total
       FROM property_maintenance_requests r
       ${statsWhere}`,
      statsParams
    );

    // G6-R1 (D-1819/D-1820): the maintenance tab's Convert button needs to
    // know, per row, whether converting is blocked for this viewer, and
    // why — so the button can be disabled with the reason instead of
    // 409ing after the click. Same rules as convertToJob, computed here
    // from the pre-strip rows (the finance strip below removes the
    // estimate the threshold rule reads).
    const { rows: props } = await pool.query(
      'SELECT id, approval_threshold_cents, owner_user_id FROM properties WHERE business_id=$1', [businessId]);
    const { rows: [biz] } = await pool.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
    const thresholds = new Map(props.map(p => [String(p.id), p]));
    const isOwnerViewer = (row) => String(req.user.id) === String(biz?.user_id)
      || (row.property_id && String(thresholds.get(String(row.property_id))?.owner_user_id || '') === String(req.user.id));
    const convertBlockedReason = (row) => {
      if (['completed', 'cancelled', 'rejected'].includes(row.status)) return 'request_closed';
      if (!row.property_id) return 'request_needs_property';
      if (row.approval_status === 'declined') return 'owner_approval_declined';
      if (row.approval_status === 'pending') return 'owner_approval_pending';
      if (row.estimated_cost == null) return 'estimate_required';
      const p = thresholds.get(String(row.property_id));
      if (!p || p.approval_threshold_cents == null) return null;
      const amount = Math.round(Number(row.estimated_cost) * 100);
      const covered = row.approval_status === 'approved' && (row.approval_amount_cents ?? 0) >= amount;
      if (amount > p.approval_threshold_cents && !covered) {
        return isOwnerViewer(row) ? null : 'owner_approval_required';
      }
      return null;
    };
    const reasons = new Map(rows.map(r => [String(r.id), convertBlockedReason(r)]));

    // G-8: cost totals are finance data; hide them from team members
    // without finance read instead of returning them to any member.
    const canReadFinance = await canReadBusinessFinance(req.user.id, businessId);
    const requests = (await withHydratedPhotosList(rows.map(row=>contactRead.hydrateJoined(row,requesterContact)))).map(r => ({ ...r, convert_blocked_reason: reasons.get(String(r.id)) ?? null }));
    if (!canReadFinance) {
      return res.json({
        requests: requests.map(withoutCosts),
        stats: { ...stats, actual_cost_total: null },
        limit,
        offset,
      });
    }
    return res.json({ requests, stats, limit, offset });
  } catch (err) {
    next(err);
  }
};

// G-17: canonical properties for a business. A property is a real entity
// (label + address), not the free-text property_label on an intake.
exports.listProperties = async (req, res, next) => {
  try {
    const { businessId } = req.params;
    const scopeSatisfied = businessScopeSatisfies(req, businessId, 'any');
    const access = scopeSatisfied || await canAccessBusinessTeam(req.user.id, businessId);
    if (!access) throw new AppError('Business not found', 404, 'not_found');
    // F-A2: non-admin members see only properties they are assigned to.
    const scope = scopeSatisfied ? { admin: true, assignments: [] } : await legacyScope(businessId, req.user.id);
    // 302/305 (Batch F): archived properties are excluded by default so a
    // sold building stops appearing in the maintenance filter and the add
    // form; the console portfolio (?archived=1) is the archived history
    // view, and ?include_archived=true lists them here when needed.
    const includeArchived = req.query?.include_archived === 'true' || req.query?.include_archived === '1';
    const params = [businessId];
    let scopeSql = '';
    if (!scope.admin) {
      params.push(req.user.id);
      scopeSql = `AND EXISTS (SELECT 1 FROM property_staff_assignments a
        JOIN business_members bm ON bm.business_id=a.business_id AND bm.member_id=a.user_id AND bm.status='active'
          AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW()) AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
        WHERE a.property_id=properties.id AND a.user_id=$${params.length} AND a.status='active' AND a.starts_at <= NOW() AND (a.ends_at IS NULL OR a.ends_at > NOW())) `;
    }
    const { rows } = await pool.query(
      `SELECT id, business_id, label, address, address_city, address_state,
              address_zip, address_country, status, archived_at, created_at, updated_at
         FROM properties WHERE business_id = $1 ${includeArchived ? '' : 'AND archived_at IS NULL '}${scopeSql}
         ORDER BY label ASC, created_at ASC`,
      params
    );
    return res.json({ properties: rows });
  } catch (err) {
    next(err);
  }
};

exports.createProperty = async (req, res, next) => {
  try {
    const { businessId } = req.params;
    const access = await canAccessBusinessTeam(req.user.id, businessId);
    if (!access) throw new AppError('Business not found', 404, 'not_found');
    const label = trimString(req.body.label, 200);
    if (!label) throw new AppError('A property name is required', 400, 'validation_failed');
    // G6-17 (Batch G, D-500): no duplicate active label in the business
    // (case-insensitive); a typo'd near-duplicate splits the portfolio.
    // Archived properties are exempt — a sold building's label may be
    // re-used if the building is re-acquired.
    const { rows: dup } = await pool.query(
      'SELECT 1 FROM properties WHERE business_id=$1 AND archived_at IS NULL AND LOWER(label)=LOWER($2) LIMIT 1',
      [businessId, label]
    );
    if (dup.length) throw new AppError('A property with this name already exists', 409, 'duplicate_property');
    const { rows: [property] } = await pool.query(
      `INSERT INTO properties
         (business_id, label, address, address_city, address_state, address_zip, address_country, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        businessId,
        label,
        trimString(req.body.address, 500) || null,
        trimString(req.body.address_city || req.body.addressCity, 120) || null,
        trimString(req.body.address_state || req.body.addressState, 80) || null,
        trimString(req.body.address_zip || req.body.addressZip, 20) || null,
        trimString(req.body.address_country || req.body.addressCountry, 80) || null,
        req.user.id,
      ]
    );
    return res.status(201).json({ property });
  } catch (err) {
    next(err);
  }
};

exports.getRequest = async (req, res, next) => {
  try {
    const request = await loadRequestForUser(req.params.id, req.user.id);
    if (!request) throw new AppError('Maintenance request not found', 404, 'not_found');
    const isTeamMember = String(request.business_owner_id) === String(req.user.id)
      || Boolean(await canAccessBusinessTeam(req.user.id, request.business_id));
    // F-A2: team access alone no longer opens the request. A non-admin
    // member needs a live assignment covering it; without one they fall
    // back to requester/helper access if they have it, else 404.
    const scope = isTeamMember ? await legacyScope(request.business_id, req.user.id) : { admin: false, assignments: [] };
    const isTeam = isTeamMember && scopeAllowsRequest(scope, request);
    if (isTeamMember && !isTeam
      && String(request.requester_id || '') !== String(req.user.id)
      && String(request.assigned_helper_id || '') !== String(req.user.id)) {
      throw new AppError('Maintenance request not found', 404, 'not_found');
    }
    // G6-R46 (D-1827): team reads of a single request need business.view;
    // the requester and the assigned helper pass through unchanged.
    if (isTeam) await requireTeamPermission(request.business_id, req.user.id, 'business.view');
    const tenantOnly = !isTeam && String(request.assigned_helper_id || '') !== String(req.user.id);
    const { rows: events } = await pool.query(
      `SELECT e.*, u.first_name, u.last_name
       FROM property_maintenance_request_events e
       LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.request_id = $1
       ORDER BY e.created_at ASC`,
      [request.id]
    );
    if (tenantOnly) {
      return res.json({ request: forTenant(await withHydratedPhotos(request)), events: tenantEvents(events) });
    }
    // G-8: a team member without finance read sees the request without
    // its cost fields.
    const hydrated = await withHydratedPhotos(request);
    const canReadFinance = String(request.business_owner_id) === String(req.user.id)
      || Boolean(await canReadBusinessFinance(req.user.id, request.business_id));
    // Review follow-up (D-2196): the assigned helper, when not team, gets
    // the helper allowlist on the direct read too, including the trail.
    if (!isTeam) {
      return res.json({ request: forHelper(hydrated), events: helperEvents(events) });
    }
    return res.json({ request: canReadFinance ? hydrated : withoutCosts(hydrated), events });
  } catch (err) {
    next(err);
  }
};

exports.updateRequest = async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [existing] } = await client.query(
      `SELECT r.*, b.user_id AS business_owner_id
       FROM property_maintenance_requests r
       JOIN businesses b ON b.id = r.business_id
       WHERE r.id = $1
       FOR UPDATE`,
      [req.params.id]
    );
    if (!existing) throw new AppError('Maintenance request not found', 404, 'not_found');
    const access = await canAccessBusinessTeam(req.user.id, existing.business_id);
    if (!access && existing.assigned_helper_id !== req.user.id) {
      throw new AppError('Not authorized', 403, 'forbidden');
    }
    // F-A2: a non-admin team member mutates only requests their live
    // assignment covers (unit contacts: their unit only). The assigned
    // helper path below is unchanged.
    const scope = access ? await legacyScope(existing.business_id, req.user.id) : { admin: false, assignments: [] };
    if (access && !scopeAllowsRequest(scope, existing)
      && String(existing.assigned_helper_id || '') !== String(req.user.id)) {
      throw new AppError('Maintenance request not found', 404, 'not_found');
    }
    // G6-R46 (D-1827): team mutations of a request need
    // jobs.change_status; the assigned-helper path passes through
    // unchanged.
    if (access) await requireTeamPermission(existing.business_id, req.user.id, 'jobs.change_status');
    const teamScoped = Boolean(access) && scopeAllowsRequest(scope, existing);
    // WP-057: an assigned helper who is not on the business team may progress
    // the work but cannot reassign it or write the business's internal notes.
    // F-A2: the same limits bind a team member acting only as the helper.
    if (!teamScoped) {
      const wantsAssignee = req.body.assigned_helper_id ?? req.body.assignedHelperId;
      if ((wantsAssignee !== undefined && String(wantsAssignee) !== String(existing.assigned_helper_id || ''))
          || req.body.owner_notes !== undefined) {
        throw new AppError('Only the business team can reassign or add internal notes', 403, 'assignee_scope');
      }
    }

    // G6-1: cost fields are finance writes. A caller who cannot read finance
    // (and is not the business owner) cannot write them either — the read
    // path already hides costs from such callers (G-8), so a member who
    // cannot see a cost must not be able to set one.
    const wantsCost = req.body.estimated_cost !== undefined || req.body.estimatedCost !== undefined
      || req.body.actual_cost !== undefined || req.body.actualCost !== undefined;
    if (wantsCost && String(existing.business_owner_id) !== String(req.user.id)
        && !(await canReadBusinessFinance(req.user.id, existing.business_id))) {
      throw new AppError('Finance read is required to write costs', 403, 'finance_read_required');
    }

    const assignedHelperId = trimString(req.body.assigned_helper_id || req.body.assignedHelperId, 80) || existing.assigned_helper_id;
    const scheduledStart = req.body.scheduled_start_at || req.body.scheduledStartAt || existing.scheduled_start_at;
    const nextStatus = mapStatusFromAction(req.body.status, scheduledStart, assignedHelperId);
    const workflowStage = deriveWorkflowStage(nextStatus, req.body.workflow_stage);
    const tenantVisibleNotes = req.body.tenant_visible_notes !== undefined
      ? trimString(req.body.tenant_visible_notes, 2000)
      : existing.tenant_visible_notes;
    const ownerNotes = req.body.owner_notes !== undefined
      ? trimString(req.body.owner_notes, 4000)
      : existing.owner_notes;
    const resolutionSummary = req.body.resolution_summary !== undefined
      ? trimString(req.body.resolution_summary, 4000)
      : existing.resolution_summary;
    const nextScheduledEnd = req.body.scheduled_end_at || req.body.scheduledEndAt || existing.scheduled_end_at || null;
    // 347 (Batch J): re-link the request to another property of the same
    // business, before conversion. A converted request never moves: its
    // job already carries the old property. Archived properties refuse
    // (D-501); the unit is kept only if it belongs to the new property.
    let nextPropertyId = existing.property_id;
    let nextPropertyLabel = existing.property_label;
    let nextUnitId = existing.unit_id;
    const wantedPropertyId = req.body.property_id ?? req.body.propertyId;
    if (wantedPropertyId !== undefined && String(wantedPropertyId) !== String(existing.property_id || '')) {
      if (existing.job_id) throw new AppError('Request already has a job', 409, 'request_converted');
      const newPropertyId = String(wantedPropertyId);
      if (!/^[0-9a-f-]{36}$/i.test(newPropertyId)) throw new AppError('Invalid property', 400, 'validation_failed');
      const { rows: [newProperty] } = await client.query(
        'SELECT id, label, archived_at FROM properties WHERE id = $1 AND business_id = $2',
        [newPropertyId, existing.business_id]
      );
      if (!newProperty) throw new AppError('Property not found', 404, 'not_found');
      if (newProperty.archived_at) throw new AppError('Property is archived', 409, 'property_archived');
      // F-A2: re-linking cannot move a request into a property (or unit)
      // the caller is not assigned to.
      if (!scopeAllowsProperty(scope, newProperty.id, req.body.unit_id ?? req.body.unitId ?? null)) {
        throw new AppError('Property not found', 404, 'not_found');
      }
      nextPropertyId = newProperty.id;
      nextPropertyLabel = newProperty.label;
      const wantedUnitId = req.body.unit_id ?? req.body.unitId;
      if (wantedUnitId !== undefined && wantedUnitId !== null && wantedUnitId !== '') {
        const { rows: [newUnit] } = await client.query(
          'SELECT id FROM property_portfolio_units WHERE id = $1 AND property_id = $2',
          [String(wantedUnitId), newProperty.id]
        );
        if (!newUnit) throw new AppError('Unit not found', 404, 'not_found');
        nextUnitId = newUnit.id;
      } else nextUnitId = null;
    }
    // 342 (Batch J): temporary relocation note on the request itself: where
    // the occupant is relocated during the repair, and the return date.
    const relocationNote = req.body.relocation_note !== undefined
      ? trimString(req.body.relocation_note, 2000) : existing.relocation_note;
    const relocationUntil = req.body.relocation_until !== undefined
      ? toDateOrNull(req.body.relocation_until) : existing.relocation_until;
    // 343 (Batch J, G6-9): recompute follow_up_due_at only when the status
    // or the schedule actually changes. Any other edit used to silently
    // postpone the follow-up, again and again, until nobody followed up.
    const statusChanged = existing.status !== nextStatus;
    const sameInstant = (a, b) => (a == null && b == null)
      || (a != null && b != null && new Date(a).getTime() === new Date(b).getTime());
    const scheduleChanged = !sameInstant(scheduledStart, existing.scheduled_start_at);
    const nextFollowUpAt = req.body.follow_up_due_at
      || req.body.followUpDueAt
      || (statusChanged || scheduleChanged ? computeFollowUpDueAt(nextStatus, scheduledStart) : existing.follow_up_due_at);
    // 343 (Batch J): marking the follow-up done creates the inspection
    // record the audit found missing. The request must be completed (the
    // follow-up only exists after the repair), and the record is created
    // once: a repeat mark is a no-op.
    const wantsFollowUpDone = req.body.follow_up_done === true || req.body.follow_up_done === 'true';
    if (wantsFollowUpDone && nextStatus !== 'completed') {
      throw new AppError('Follow-up needs a completed request', 409, 'follow_up_not_ready');
    }
    const followUpDoneAt = wantsFollowUpDone && !existing.follow_up_done_at ? new Date() : null;
    let followUpInspection = null;
    const nextTemplateIntake = req.body.template_intake
      ? { ...(existing.template_intake || {}), ...req.body.template_intake }
      : existing.template_intake;

    const { rows: [request] } = await client.query(
      `UPDATE property_maintenance_requests
       SET status = $1::varchar,
           assigned_helper_id = $2,
           scheduled_start_at = $3,
           scheduled_end_at = $4,
           estimated_cost = $5,
           actual_cost = $6,
           vendor_name = $7,
           owner_notes = $8,
           tenant_visible_notes = $9,
           workflow_stage = $10,
           billable_party = COALESCE($11, billable_party),
           follow_up_due_at = $12,
           resolution_summary = $13,
           template_intake = COALESCE($14::jsonb, template_intake),
           property_id = $16,
           property_label = $17,
           unit_id = $18,
           relocation_note = $19,
           relocation_until = $20,
           follow_up_done_at = COALESCE($21, follow_up_done_at),
           updated_at = NOW(),
           status_updated_at = CASE WHEN status <> $1::varchar THEN NOW() ELSE status_updated_at END
       WHERE id = $15
       RETURNING *`,
      [
        nextStatus,
        assignedHelperId || null,
        scheduledStart || null,
        nextScheduledEnd,
        toNumberOrNull(req.body.estimated_cost ?? req.body.estimatedCost) ?? existing.estimated_cost,
        toNumberOrNull(req.body.actual_cost ?? req.body.actualCost) ?? existing.actual_cost,
        req.body.vendor_name !== undefined ? trimString(req.body.vendor_name, 180) : existing.vendor_name,
        ownerNotes || null,
        tenantVisibleNotes || null,
        workflowStage,
        VALID_BILL_TO.has(req.body.billable_party) ? req.body.billable_party : null,
        nextFollowUpAt,
        resolutionSummary || null,
        nextTemplateIntake ? JSON.stringify(nextTemplateIntake) : null,
        existing.id,
        nextPropertyId,
        nextPropertyLabel,
        nextUnitId,
        relocationNote || null,
        relocationUntil,
        followUpDoneAt,
      ]
    );
    await insertEvent(
      client,
      request.id,
      req.user.id,
      existing.status === nextStatus ? 'updated' : 'status_changed',
      existing.status,
      nextStatus,
      tenantVisibleNotes || ownerNotes || null,
      { tenant_visible: Boolean(tenantVisibleNotes) }
    );
    // G7R-A2 (D-2182): an approval is bound to the property, unit and
    // estimate it was requested for. Re-linking the request or editing
    // the estimate resets a pending, approved or declined approval, so an
    // approval by property A's owner can never fund spend on property B
    // and a raised estimate needs a fresh decision.
    {
      const propertyChanged = String(nextPropertyId || '') !== String(existing.property_id || '');
      const unitChanged = String(nextUnitId || '') !== String(existing.unit_id || '');
      const nextEstimate = request.estimated_cost == null ? null : Math.round(Number(request.estimated_cost) * 100);
      const prevEstimate = existing.estimated_cost == null ? null : Math.round(Number(existing.estimated_cost) * 100);
      const estimateChanged = nextEstimate !== prevEstimate;
      if ((propertyChanged || unitChanged || estimateChanged) && ['approved', 'declined', 'pending'].includes(existing.approval_status)) {
        await client.query(`UPDATE property_maintenance_requests SET approval_status='not_required', approval_amount_cents=NULL, approval_decided_by=NULL, approval_decided_at=NULL, updated_at=NOW() WHERE id=$1`, [request.id]);
        await insertEvent(client, request.id, req.user.id, 'approval_reset', existing.status, nextStatus, null, {
          reason: propertyChanged ? 'property_relinked' : unitChanged ? 'unit_changed' : 'estimate_changed',
          previous_status: existing.approval_status, previous_amount_cents: existing.approval_amount_cents ?? null,
        });
        request.approval_status = 'not_required';
      }
    }
    if (followUpDoneAt) {
      const dueDate = nextFollowUpAt
        ? new Date(nextFollowUpAt).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
      const { rows: [insp] } = await client.query(
        `INSERT INTO property_compliance_records(business_id, unit_id, request_id, record_type, title, status, due_date, completed_at, notes)
         VALUES($1,$2,$3,'inspection',$4,'complete',$5,NOW(),$6) RETURNING *`,
        [existing.business_id, nextUnitId, existing.id, `Follow-up inspection: ${existing.title}`, dueDate, `Follow-up for maintenance request ${existing.id}`]
      );
      followUpInspection = insp;
      await insertEvent(client, request.id, req.user.id, 'follow_up_inspected', existing.status, nextStatus, null, { inspection_id: insp.id });
    }
    await client.query('COMMIT');
    // A newly assigned helper must be able to discover the assignment:
    // notify them (the assigned queue at GET /assigned is the durable
    // surface; this is the push). Fire-and-forget: never blocks the update.
    const prevAssignee = existing.assigned_helper_id || null;
    const nextAssignee = request.assigned_helper_id || null;
    if (nextAssignee && String(nextAssignee) !== String(prevAssignee)) {
      sendNotification({
        userId: nextAssignee,
        type: 'maintenance_request_assigned',
        data: {
          request_id: String(request.id),
          business_id: String(request.business_id),
          title: request.title || '',
        },
        action_url: '/helper-dashboard?tab=pulse',
        idempotencyKey: `maintenance-assigned:${request.id}:${nextAssignee}`,
      }).catch((err) => logger.warn('[maintenance] assignment notification failed', {
        requestId: request.id,
        error: err.message,
      }));
    }
    // G6-5 (322, D-507): the occupant (requester) hears when their repair
    // moves. Status changes only; assignment-only or note-only edits stay
    // silent so the occupant is not spammed. Never notifies the actor
    // about their own change. Fire-and-forget: never blocks the update.
    // Batch J (349) extends this same hook to tenant-visible note updates.
    // D-1852: an occupant with no account is reached on the stored
    // contact (email/phone) per best_update_channel instead of being
    // silently skipped; the helper never throws.
    const requester = request.requester_id || null;
    if (statusChanged && String(requester || '') !== String(req.user.id)) {
      deliverOccupantNotice(request, {
        type: 'property_request_status',
        data: { request_id: String(request.id), business_id: String(request.business_id), title: request.title || '', status: nextStatus },
        actionUrl: `/business/${request.business_id}/maintenance-request`,
        idempotencyKey: `property-request-status:${request.id}:${nextStatus}:${request.status_updated_at ? new Date(request.status_updated_at).getTime() : Date.now()}`,
      }).catch((err) => logger.warn('[maintenance] requester status notification failed', {
        requestId: request.id,
        error: err.message,
      }));
    }
    // 349 (Batch J): a tenant-visible note update notifies the requester
    // once, keyed on the update. A status change does not double-notify:
    // the status notice above already covers an update that also changes
    // the status, and owner-only notes stay silent.
    const notesChanged = (existing.tenant_visible_notes || '') !== (tenantVisibleNotes || '');
    if (!statusChanged && notesChanged && String(requester || '') !== String(req.user.id)) {
      deliverOccupantNotice(request, {
        type: 'property_request_status',
        data: { request_id: String(request.id), business_id: String(request.business_id), title: request.title || '', status: nextStatus },
        actionUrl: `/business/${request.business_id}/maintenance-request`,
        idempotencyKey: `property-request-note:${request.id}:${request.updated_at ? new Date(request.updated_at).getTime() : Date.now()}`,
      }).catch((err) => logger.warn('[maintenance] requester note notification failed', {
        requestId: request.id,
        error: err.message,
      }));
    }
    const out = { request: await withHydratedPhotos(request) };
    // Review follow-up (D-2196): a helper-only PATCH response uses the
    // same helper allowlist as the assigned list.
    if (!teamScoped) out.request = forHelper(out.request);
    if (followUpInspection) out.follow_up_inspection = followUpInspection;
    return res.json(out);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

exports.convertToJob = async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [request] } = await client.query(
      `SELECT r.*, b.business_name, b.address_street, b.address_city, b.address_state,
              b.address_zip, b.address_country, b.user_id AS business_owner_id
       FROM property_maintenance_requests r
       JOIN businesses b ON b.id = r.business_id
       WHERE r.id = $1
       FOR UPDATE`,
      [req.params.id]
    );
    if (!request) throw new AppError('Maintenance request not found', 404, 'not_found');
    const access = await canAccessBusinessTeam(req.user.id, request.business_id);
    if (!access) throw new AppError('Not authorized', 403, 'forbidden');
    // G6-R46 (D-1827): converting a request is a job mutation.
    await requireTeamPermission(request.business_id, req.user.id, 'jobs.change_status');
    // F-A2: converting needs the same assignment scope as every other
    // legacy team path; unassigned members get a 404, not the request.
    const scope = await legacyScope(request.business_id, req.user.id);
    if (!scopeAllowsRequest(scope, request)) throw new AppError('Maintenance request not found', 404, 'not_found');
    if (request.job_id) throw new AppError('Request already has a job', 409, 'state_conflict');
    // G6-R4 (slice E, D-1867): a duplicate-linked request must not convert;
    // the duplicate stays open for its own triage. Slice A owns the G6-R1
    // changes on this same function; this check is the duplicate leg only.
    if (request.duplicate_of_id) throw new AppError('Request is a duplicate of another request', 409, 'duplicate_request');
    // F-A3: a closed request never converts, and F-A1: a request with
    // no property has no approval gate to run, so it refuses until it
    // is linked. F-A3: the estimate is the amount approval covers, so
    // converting without one refuses instead of publishing unbounded.
    if (['completed', 'cancelled', 'rejected'].includes(request.status)) throw new AppError('This request is closed', 409, 'request_closed');
    if (!request.property_id) throw new AppError('Link this request to a property before converting it', 409, 'request_needs_property');

    // G6-R1 (D-1819): the legacy convert path published an open-budget
    // public job with no threshold, approval, or impersonation check. A
    // declined or pending approval refuses outright, for every caller:
    // converting past it would bypass the owner's decision itself.
    if (request.approval_status === 'declined') throw new AppError('Owner approval was declined for this request', 409, 'owner_approval_declined');
    if (request.approval_status === 'pending') throw new AppError('Owner approval is still pending for this request', 409, 'owner_approval_pending');

    // G-17: carry the canonical property onto the job. The property's
    // address is the job location when one is linked; the free-text
    // property_label stays in the description only.
    let property = null;
    if (request.property_id) {
      const { rows: [propRow] } = await client.query(
        'SELECT * FROM properties WHERE id = $1 AND business_id = $2',
        [request.property_id, request.business_id]
      );
      property = propRow || null;
    }
    // Batch G: a request on an archived property must not convert using
    // that address — the building left the portfolio, so the job must not
    // be posted against it. Fail closed; the manager re-links the request
    // to an active property first.
    if (property && property.status === 'archived') throw new AppError('Property is archived', 409, 'property_archived');
    if (request.estimated_cost == null) throw new AppError('Add an estimated cost before converting this request', 409, 'estimate_required');

    // G6-R1 (D-1819): the issueWorkOrder over-threshold rule, applied to
    // the convert. The job is open-budget, so the amount is the request's
    // estimated cost when one is recorded, and unbounded when none is:
    // with no estimate any set threshold (including the $0 fail-closed
    // default) blocks a non-owner converter. An approved approval only
    // covers the convert when its amount reaches the estimate.
    if (property && property.approval_threshold_cents != null) {
      const amount = request.estimated_cost != null ? Math.round(Number(request.estimated_cost) * 100) : null;
      const covered = request.approval_status === 'approved' && amount != null && (request.approval_amount_cents ?? 0) >= amount;
      const over = amount == null || (amount > property.approval_threshold_cents && !covered);
      if (over) {
        // D-498: an owner converting their own spend self-approves; the
        // approval is recorded (auditable) instead of pending on another
        // approver. A non-owner converter still stops at 409.
        const ownerUserId = property.owner_user_id || request.business_owner_id;
        if (String(req.user.id) !== String(ownerUserId)) throw new AppError('This repair is over the approval limit. Ask the owner to approve it first.', 409, 'owner_approval_required');
        await client.query(`UPDATE property_maintenance_requests SET approval_status='approved', approval_amount_cents=$2, approval_decided_by=$3, approval_decided_at=NOW(), updated_at=NOW() WHERE id=$1`, [request.id, amount, req.user.id]);
        await insertEvent(client, request.id, req.user.id, 'approval_self_approved', request.status, request.status, null, { amount_cents: amount, threshold_cents: property.approval_threshold_cents });
        request.approval_status = 'approved'; request.approval_amount_cents = amount;
      }
    }

    // Review P2-9-F10: this used to INSERT into jobs directly, skipping the
    // shared job-posting validation. Run the constructed input through the
    // same schema POST /api/jobs uses so invalid jobs fail fast at 422.
    const jobInput = {
      title: request.title,
      // F-A3: the published job is public. Access notes, entry
      // permission, and preferred times stay on the private request
      // and reach the assignee through it, never the public listing.
      description: [
        request.description,
        request.property_label ? `Property: ${request.property_label}` : '',
        request.unit_label ? `Unit: ${request.unit_label}` : '',
      ].filter(Boolean).join('\n\n'),
      category_name: request.issue_category,
      budget_type: 'open',
      urgency: request.urgency === 'emergency' || request.urgency === 'urgent' ? 'asap' : 'flexible',
      // D-1884 (G6-R1 integration fix): the location used to come from
      // the business address alone, so a business with no stored address
      // could never convert — the shared job schema requires
      // location_city and the convert failed 422 on every such business.
      // The linked property's address is now the location (G-17: the
      // property's address is the job location when one is linked),
      // falling back to the business address, which is also the only
      // source of country (properties do not store one).
      location_address: property?.address || request.property_label || request.address_street || null,
      location_city: property?.address_city || request.address_city || null,
      location_state: property?.address_state || request.address_state || null,
      location_zip: property?.address_zip || request.address_zip || null,
      location_country: request.address_country || null,
      scheduled_date: request.scheduled_start_at ? new Date(request.scheduled_start_at).toISOString().slice(0, 10) : null,
      scheduled_time: request.scheduled_start_at || null,
    };
    const { patch: canonicalInput } = jobSchema.normalizeJobInput(jobInput, { mode: 'legacy' });
    for (const key of ['title', 'description', 'location_city', 'location_country']) {
      if (!Object.prototype.hasOwnProperty.call(canonicalInput, key)) canonicalInput[key] = null;
    }
    const schemaErrs = jobSchema.validateJobFields(canonicalInput, { mode: 'create' });
    if (Object.keys(schemaErrs).length) {
      if (schemaErrs.location_city) schemaErrs.location = schemaErrs.location_city;
      throw new AppError('Validation failed', 422, 'validation_failed', schemaErrs);
    }

    const description = jobInput.description;

    const { rows: [job] } = await client.query(
      `INSERT INTO jobs (
         client_id, title, description, category_name, budget_type, urgency, is_urgent,
         site_access, job_type_label, notes, location_address, location_city,
         location_state, location_zip, location_country, media_urls,
         preferred_helper_id, preferred_helper_name, scheduled_date, scheduled_time,
         status, expires_at, metadata, property_id
       )
       VALUES ($1,$2,$3,$4,'open',$5,$6,'standard','one_time',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'published',now() + interval '30 days',$18,$19)
       RETURNING *`,
      [
        request.business_owner_id,
        request.title,
        description,
        request.issue_category,
        request.urgency === 'emergency' || request.urgency === 'urgent' ? 'asap' : 'flexible',
        request.urgency === 'emergency' || request.urgency === 'urgent',
        `Created from maintenance request ${request.id}`,
        property?.address || request.property_label || request.address_street || null,
        property?.address_city || request.address_city || null,
        property?.address_state || request.address_state || null,
        property?.address_zip || request.address_zip || null,
        property?.address_country || request.address_country || null,
        [],
        request.assigned_helper_id || null,
        request.vendor_name || null,
        request.scheduled_start_at ? new Date(request.scheduled_start_at).toISOString().slice(0, 10) : null,
        request.scheduled_start_at || null,
        // Review P2-9-F10: keep the tenant (requester) linked on the job;
        // the job is posted by the business owner but originated from them.
        JSON.stringify({
          maintenance_request_id: request.id,
          tenant_requester_id: request.requester_id || null,
          converted_from: 'property_maintenance_request',
        }),
        // G-17: the converted job keeps the property link.
        request.property_id || null,
      ]
    );

    // Review P3-6-F10: intake photos are private. Converting to a public job
    // is an explicit publish step: copy each photo under the public jobs/
    // prefix and point the job's media at the public copies. The private
    // intake originals stay where they are. On any failure the job insert
    // rolls back and the copied objects are removed best-effort.
    const publishedKeys = [];
    let publishedUrls = [];
    try {
      const photoRefs = Array.isArray(request.photo_urls) ? request.photo_urls : [];
      for (const ref of photoRefs) {
        const sourceKey = resolvePhotoKey(ref);
        if (!sourceKey) continue;
        const base = path.basename(sourceKey).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'photo';
        const destKey = `jobs/${job.id}/${Date.now()}-${base}`;
        await copyObject(sourceKey, destKey);
        publishedKeys.push(destKey);
      }
      publishedUrls = publishedKeys.map((key) => getPublicUrl(key));
      if (publishedUrls.some((url) => !url)) {
        throw new AppError(
          'Maintenance request photos could not be published. Please retry.',
          503,
          'maintenance_media_url_unavailable'
        );
      }
      if (publishedUrls.length) {
        const { rows: [withMedia] } = await client.query(
          `UPDATE jobs SET media_urls = $1 WHERE id = $2 RETURNING *`,
          [publishedUrls, job.id]
        );
        if (withMedia) Object.assign(job, withMedia);
      }
    } catch (publishErr) {
      await Promise.allSettled(publishedKeys.map((key) => deleteFile(key)));
      throw publishErr;
    }

    const { rows: [updated] } = await client.query(
      `UPDATE property_maintenance_requests
       SET job_id = $1,
           status = CASE WHEN status IN ('reported','accepted') THEN 'scheduled' ELSE status END,
           updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [job.id, request.id]
    );
    await insertEvent(client, request.id, req.user.id, 'converted_to_job', request.status, updated.status, `Created job ${job.id}`, { job_id: job.id });
    await client.query('COMMIT');
    // Customer 360 watchlist: notify watching admins (best-effort).
    try {
      const { notifyWatchers } = require('./customer360Controller');
      await notifyWatchers({
        targetUserIds: [String(job.client_id || req.user.id)],
        eventType: 'booking',
        refId: job.id,
        title: job.title,
      });
    } catch (watchErr) { /* never fail the response */ }
    return res.status(201).json({ request: await withHydratedPhotos(updated), job });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

exports.listMyRequests = async (req, res, next) => {
  try {
    // G6-8 (slice E): pagination; default page size preserved at 100.
    // The optional business_id filter lets the per-business history page
    // server-side instead of paging an unfiltered list and filtering
    // client-side.
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const businessId = Number(req.query.business_id);
    const scoped = Number.isInteger(businessId) && businessId > 0;
    const { rows } = await pool.query(
      `SELECT r.*, b.business_name
       FROM property_maintenance_requests r
       JOIN businesses b ON b.id = r.business_id
       WHERE r.requester_id = $1 ${scoped ? 'AND r.business_id = $4' : ''}
       ORDER BY r.created_at DESC
       LIMIT $2 OFFSET $3`,
      scoped ? [req.user.id, limit, offset, businessId] : [req.user.id, limit, offset]
    );
    const { rows: [total] } = await pool.query(
      `SELECT COUNT(*)::int AS total FROM property_maintenance_requests WHERE requester_id = $1 ${scoped ? 'AND business_id = $2' : ''}`,
      scoped ? [req.user.id, businessId] : [req.user.id]
    );
    // WP-057: the requester's history never carries the business's internal notes.
    return res.json({ requests: (await withHydratedPhotosList(rows)).map(forTenant), total: total.total, limit, offset });
  } catch (err) {
    next(err);
  }
};

// Assigned helpers need a first-class queue; `/my` intentionally remains the
// requester's history and must not silently change meaning by account role.
exports.listAssignedRequests = async (req, res, next) => {
  try {
    // G6-8 (slice E): pagination; default page size preserved at 100.
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const { rows } = await pool.query(
      `SELECT r.*, b.business_name
         FROM property_maintenance_requests r
         JOIN businesses b ON b.id = r.business_id
        WHERE r.assigned_helper_id = $1
        ORDER BY COALESCE(r.scheduled_start_at, r.created_at) ASC
        LIMIT $2 OFFSET $3`,
      [req.user.id, limit, offset]
    );
    const { rows: [total] } = await pool.query(
      'SELECT COUNT(*)::int AS total FROM property_maintenance_requests WHERE assigned_helper_id = $1',
      [req.user.id]
    );
    // G7R-A10 (D-2196): helpers get the helper allowlist view.
    return res.json({ requests: (await withHydratedPhotosList(rows)).map(forHelper), total: total.total, limit, offset });
  } catch (err) {
    next(err);
  }
};
