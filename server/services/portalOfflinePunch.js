'use strict';

// Portal Phase 2 offline clock checkpoint (D-2345..D-2348).
//
// One signed-queue system for operator surfaces: canonical JSON, hash,
// device-key and timing primitives are imported from runnerOffline
// (D-2337..D-2340), never copied. Signed does not mean trusted: sync
// re-checks membership, store scope, PIN/geofence/minor policy, and
// punch state on the server before a queued punch applies at its
// claimed time. Anything the server cannot prove is recorded as a
// conflict for a named manager, never applied and never dropped.
//
// Decisions (flippable):
// D-2345 offline actions are clock_in/clock_out/break_start/break_end
//        only. Corrections and time-off stay online-only, and a staff
//        PIN is never queued or stored on the device: a clock-in at a
//        PIN-required store, a geofence store without signed
//        coordinates, or a minor employee routes to manager review.
// D-2346 signed punches auto-apply within 72h of claimed time (spec
//        decision 4); future skew over 5m, late sync, replay, gaps,
//        and chain breaks are conflicts. Applied punches keep the
//        claimed instant as the punch time with offline provenance
//        (event id, device, claimed vs received) in punch_meta.
// D-2347 an unresolved offline punch conflict in a pay period blocks
//        pay-run finalization; manager acknowledgement closes the
//        queue item but never rewrites the punch (corrections do).
// D-2348 queued is labeled queued on this device, never confirmed;
//        sync runs on reconnect/focus and conflicts stay visible to
//        the employee and the manager until acknowledged.

const crypto = require('crypto');
const runnerOffline = require('./runnerOffline');
const { payrollLocation } = require('./restaurantPayrollLocation');
const laborJurisdiction = require('./laborJurisdictionRules');
const breakAttestationService = require('./restaurantBreakAttestation');
// Portal Phase 1 ledger (D-2385): an applied offline punch dual-writes
// its ledger event in the sync transaction at the claimed time.
const shiftLedger = require('./restaurantShiftLedger');
const { computedHours, haversineMeters, finiteCoordinate } = require('./restaurantPunchHours');

const PUNCH_ACTIONS = new Set(['clock_in', 'clock_out', 'break_start', 'break_end']);
const MAX_BATCH = runnerOffline.MAX_BATCH;
// Same radius as the online punch path (businessStaffScheduleController).
const PUNCH_GEOFENCE_RADIUS_METERS = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class PunchConflict extends Error {
  constructor(reason) {
    super(reason);
    this.code = reason;
  }
}

function signingPayload(event) {
  return runnerOffline.canonicalSigningPayload(event, {
    business_id: Number(event.business_id),
  });
}

function eventHash(event) {
  return crypto.createHash('sha256').update(signingPayload(event)).digest('hex');
}

function verifyEventSignature(publicKeyJwk, event) {
  return runnerOffline.verifySignedText(publicKeyJwk, signingPayload(event), event.signature);
}

function validateEventShape(raw, { businessId, deviceId } = {}) {
  if (!raw || typeof raw !== 'object') return 'invalid_event';
  if (!UUID_RE.test(String(raw.event_id || ''))) return 'invalid_event';
  if (String(raw.device_id || '') !== String(deviceId)) return 'device_mismatch';
  if (Number(raw.business_id) !== Number(businessId)) return 'business_mismatch';
  if (!PUNCH_ACTIONS.has(raw.action)) return 'unsupported_action';
  if (!raw.payload || typeof raw.payload !== 'object' || Array.isArray(raw.payload)) return 'invalid_event';
  // A PIN must never ride the queue (D-2345): reject the shape outright
  // so a future client cannot start persisting credentials offline.
  if ('staff_pin' in raw.payload || 'pin' in raw.payload) return 'pin_not_allowed_offline';
  if (!/^[0-9a-f]{64}$/.test(String(raw.payload_hash || ''))) return 'invalid_event';
  if (raw.prev_hash !== null && raw.prev_hash !== undefined
    && !/^[0-9a-f]{64}$/.test(String(raw.prev_hash))) return 'invalid_event';
  if (!Number.isInteger(Number(raw.sequence)) || Number(raw.sequence) <= 0) return 'invalid_event';
  if (Number.isNaN(Date.parse(raw.client_ts))) return 'invalid_event';
  if (typeof raw.signature !== 'string' || !raw.signature) return 'invalid_event';
  return null;
}

async function resolvePunchContext(client, businessId, locationId) {
  if (locationId == null) {
    const { rows: [biz] } = await client.query(
      'SELECT timezone FROM businesses WHERE id = $1', [businessId]
    );
    return {
      locationId: null, restaurantId: null,
      timezone: biz?.timezone || 'UTC', latitude: null, longitude: null,
    };
  }
  const { rows: [row] } = await client.query(
    `SELECT l.timezone AS loc_tz, l.latitude, l.longitude, l.restaurant_id,
            b.timezone AS biz_tz
       FROM restaurant_locations l
       JOIN food_restaurants r ON r.id = l.restaurant_id
       JOIN businesses b ON b.id = r.business_id
      WHERE l.id = $1 AND b.id = $2`,
    [locationId, businessId]
  );
  if (!row) throw new PunchConflict('location_not_found');
  return {
    locationId,
    restaurantId: row.restaurant_id == null ? null : Number(row.restaurant_id),
    timezone: row.loc_tz || row.biz_tz || 'UTC',
    latitude: finiteCoordinate(row.latitude, -90, 90),
    longitude: finiteCoordinate(row.longitude, -180, 180),
  };
}

async function validTimezone(client, name) {
  if (!name || typeof name !== 'string') return false;
  const { rows } = await client.query(
    'SELECT 1 FROM pg_timezone_names WHERE name = $1', [name]
  );
  return rows.length > 0;
}

function offlineProvenance(event, receivedAt) {
  return {
    offline: {
      event_id: event.event_id,
      device_id: event.device_id,
      sequence: Number(event.sequence),
      claimed_at: new Date(event.client_ts).toISOString(),
      received_at: receivedAt.toISOString(),
    },
  };
}

async function applyClockIn(client, { businessId, userId, event, receivedAt }) {
  const payload = event.payload || {};
  let locationId;
  try {
    locationId = await payrollLocation(
      businessId, userId, payload.location_id ?? payload.locationId ?? null
    );
  } catch (err) {
    throw new PunchConflict(err.code || 'location_required');
  }
  const ctx = await resolvePunchContext(client, businessId, locationId);
  const timezone = await validTimezone(client, ctx.timezone) ? ctx.timezone : 'UTC';
  const claimedAt = new Date(event.client_ts);

  // PIN-required store: the PIN is never queued (D-2345), so the punch
  // is evidence for a manager, not an auto-apply.
  if (ctx.restaurantId != null && locationId != null) {
    const { rows: [pinRow] } = await client.query(
      `SELECT id FROM restaurant_staff_pins
        WHERE restaurant_id = $1 AND staff_user_id = $2 AND is_active = TRUE
          AND (location_id IS NOT DISTINCT FROM $3::bigint OR location_id IS NULL)
        LIMIT 1`,
      [ctx.restaurantId, userId, locationId]
    );
    if (pinRow) throw new PunchConflict('pin_required_offline');
  }
  // Minor rules evaluate against claimed time, schedule, and hours;
  // until that evaluation is claimed-time aware, a minor punch is
  // manager-reviewed rather than auto-applied (fail closed on law).
  const { rows: [minor] } = await client.query(
    `SELECT minor_band, minor_until::text AS minor_until
       FROM business_staff_labor_profiles
      WHERE business_id = $1 AND user_id = $2`,
    [businessId, userId]
  );
  if (minor?.minor_band) {
    const { rows: [local] } = await client.query(
      'SELECT ($1::timestamptz AT TIME ZONE $2)::date::text AS work_date',
      [claimedAt.toISOString(), timezone]
    );
    if (!minor.minor_until || local.work_date <= String(minor.minor_until)) {
      throw new PunchConflict('minor_review_required');
    }
  }
  const latitude = finiteCoordinate(payload.latitude, -90, 90);
  const longitude = finiteCoordinate(payload.longitude, -180, 180);
  const punchMeta = { ...offlineProvenance(event, receivedAt), latitude, longitude };
  if (ctx.latitude != null && ctx.longitude != null) {
    if (latitude == null || longitude == null) {
      throw new PunchConflict('geofence_unverified');
    }
    const distance = Math.round(haversineMeters(
      { lat: ctx.latitude, lng: ctx.longitude },
      { lat: latitude, lng: longitude }
    ));
    punchMeta.geofence = {
      checked: true, within: distance <= PUNCH_GEOFENCE_RADIUS_METERS,
      distance_meters: distance, radius_meters: PUNCH_GEOFENCE_RADIUS_METERS,
    };
    if (distance > PUNCH_GEOFENCE_RADIUS_METERS) {
      throw new PunchConflict('outside_geofence');
    }
  } else {
    punchMeta.geofence = { checked: false, reason: 'not_configured' };
  }

  const { rows } = await client.query(
    `INSERT INTO business_time_entries
       (business_id, user_id, entry_date, clock_in_at, source, punch_meta, location_id)
     VALUES ($1,$2,($3::timestamptz AT TIME ZONE $4)::date,$3,'offline',$5::jsonb,$6)
     ON CONFLICT (business_id, user_id)
       WHERE clock_in_at IS NOT NULL AND clock_out_at IS NULL AND voided_at IS NULL
       DO NOTHING
     RETURNING *`,
    [businessId, userId, claimedAt.toISOString(), timezone,
      JSON.stringify(punchMeta), locationId]
  );
  if (!rows[0]) throw new PunchConflict('already_clocked_in');
  return { entry: rows[0], locationId };
}

async function lockOwnOpenEntry(client, { businessId, userId, payload }) {
  const entryId = payload?.entry_id ?? payload?.entryId ?? null;
  const params = [businessId, userId];
  let scope = '';
  if (entryId != null) {
    if (!Number.isInteger(Number(entryId)) || Number(entryId) <= 0) {
      throw new PunchConflict('invalid_entry');
    }
    params.push(Number(entryId));
    scope = ` AND id = $${params.length}`;
  }
  const { rows: [locked] } = await client.query(
    `SELECT * FROM business_time_entries
      WHERE business_id = $1 AND user_id = $2
        AND clock_in_at IS NOT NULL AND clock_out_at IS NULL
        AND voided_at IS NULL${scope}
      ORDER BY clock_in_at DESC LIMIT 1 FOR UPDATE`,
    params
  );
  if (!locked) throw new PunchConflict('no_open_punch');
  return locked;
}

async function applyBreak(client, { businessId, userId, event, receivedAt }) {
  const locked = await lockOwnOpenEntry(client, {
    businessId, userId, payload: event.payload,
  });
  const claimedAt = new Date(event.client_ts);
  if (claimedAt.getTime() <= new Date(locked.clock_in_at).getTime()) {
    throw new PunchConflict('punch_out_of_order');
  }
  const breaks = Array.isArray(locked.breaks) ? [...locked.breaks] : [];
  const openBreak = breaks.find((b) => b && !b.ended_at);
  if (event.action === 'break_start') {
    if (openBreak) throw new PunchConflict('break_already_started');
    breaks.push({
      started_at: claimedAt.toISOString(), ended_at: null,
      offline_event_id: event.event_id,
    });
  } else {
    if (!openBreak) throw new PunchConflict('no_open_break');
    if (claimedAt.getTime() <= Date.parse(openBreak.started_at)) {
      throw new PunchConflict('punch_out_of_order');
    }
    openBreak.ended_at = claimedAt.toISOString();
    openBreak.offline_end_event_id = event.event_id;
  }
  const { rows: [updated] } = await client.query(
    `UPDATE business_time_entries
        SET breaks = $1::jsonb,
            punch_meta = COALESCE(punch_meta, '{}'::jsonb) || $2::jsonb
      WHERE id = $3 AND business_id = $4
        AND clock_out_at IS NULL AND voided_at IS NULL
      RETURNING *`,
    [JSON.stringify(breaks),
      JSON.stringify({ last_offline_event: offlineProvenance(event, receivedAt).offline }),
      locked.id, businessId]
  );
  if (!updated) throw new PunchConflict('no_open_punch');
  return { entry: updated, locationId: locked.location_id };
}

async function applyClockOut(client, { businessId, userId, event, receivedAt }) {
  const locked = await lockOwnOpenEntry(client, {
    businessId, userId, payload: event.payload,
  });
  const claimedAt = new Date(event.client_ts);
  if (claimedAt.getTime() <= new Date(locked.clock_in_at).getTime()) {
    throw new PunchConflict('punch_out_of_order');
  }
  // Break warn, never block: open breaks close at the claimed
  // clock-out instant, same as the online path.
  const breaks = Array.isArray(locked.breaks) ? locked.breaks : [];
  const openBreaks = breaks.filter((b) => b && !b.ended_at);
  const effectiveBreaks = openBreaks.length
    ? breaks.map((b) => (b && !b.ended_at
      ? { ...b, ended_at: claimedAt.toISOString(), ended_by_clock_out: true } : b))
    : breaks;
  const hours = Math.max(0.01, computedHours(
    { ...locked, breaks: effectiveBreaks, clock_out_at: claimedAt },
    claimedAt.getTime()
  ));
  if (hours > 24) throw new PunchConflict('punch_too_long');

  let restaurantId = null;
  if (locked.location_id != null) {
    const { rows: [loc] } = await client.query(
      'SELECT restaurant_id FROM restaurant_locations WHERE id = $1',
      [locked.location_id]
    );
    restaurantId = loc?.restaurant_id == null ? null : Number(loc.restaurant_id);
  }
  let rules = null;
  try {
    rules = await laborJurisdiction.getJurisdiction(client, restaurantId, locked.location_id);
  } catch {
    rules = null; // premium reprices at pay time, same as online
  }
  const qualifies = rules != null && rules.meal_break_after_minutes != null
    && hours * 60 >= Number(rules.meal_break_after_minutes);
  const attestationBody = event.payload?.break_attestation
    || event.payload?.breakAttestation || null;
  if (qualifies && !attestationBody) {
    const existing = await breakAttestationService.latestAttestation(client, {
      businessId, timeEntryId: locked.id,
    });
    if (!existing) throw new PunchConflict('break_attestation_required');
  }

  const breakReason = openBreaks.length
    && typeof event.payload?.break_clock_out_reason === 'string'
    ? event.payload.break_clock_out_reason.trim().slice(0, 500) : null;
  const { rows: [closed] } = await client.query(
    `UPDATE business_time_entries
        SET clock_out_at = $1, hours_worked = $2, breaks = $3::jsonb,
            punch_meta = COALESCE(punch_meta, '{}'::jsonb)
              || jsonb_build_object('last_offline_event', $4::jsonb)
              || CASE WHEN $5::text IS NULL THEN '{}'::jsonb
                   ELSE jsonb_build_object('break_clock_out',
                     jsonb_build_object('reason', $5::text, 'at', $6::text,
                       'by_user_id', $7::text)) END
      WHERE id = $8 AND business_id = $9
        AND clock_out_at IS NULL AND voided_at IS NULL
      RETURNING *`,
    [claimedAt.toISOString(), hours, JSON.stringify(effectiveBreaks),
      JSON.stringify(offlineProvenance(event, receivedAt).offline),
      openBreaks.length ? (breakReason || '') : null,
      claimedAt.toISOString(), String(userId), locked.id, businessId]
  );
  if (!closed) throw new PunchConflict('no_open_punch');
  if (attestationBody) {
    await breakAttestationService.recordBreakAttestation(client, {
      businessId,
      userId,
      timeEntryId: locked.id,
      mealBreakTaken: attestationBody.mealBreakTaken ?? attestationBody.meal_break_taken,
      restBreakTaken: attestationBody.restBreakTaken ?? attestationBody.rest_break_taken ?? false,
      waived: attestationBody.waived ?? false,
      waiverReason: attestationBody.waiverReason ?? attestationBody.waiver_reason ?? null,
      attestedBy: userId,
    });
  }
  return { entry: closed, locationId: locked.location_id, clockedOutOnBreak: openBreaks.length > 0 };
}

// Apply one authenticated punch event inside the caller's transaction.
// Throws PunchConflict with a stable reason code for every state the
// server cannot prove; the caller records it in the append-only inbox.
async function applyPunchEvent(client, { businessId, userId, event, receivedAt = new Date() }) {
  let applied;
  if (event.action === 'clock_in') {
    applied = await applyClockIn(client, { businessId, userId, event, receivedAt });
  } else if (event.action === 'clock_out') {
    applied = await applyClockOut(client, { businessId, userId, event, receivedAt });
  } else {
    applied = await applyBreak(client, { businessId, userId, event, receivedAt });
  }
  await shiftLedger.appendShiftLedgerEvent(client, {
    businessId,
    locationId: applied.locationId ?? applied.entry?.location_id ?? null,
    employeeUserId: userId,
    timeEntryId: applied.entry?.id ?? null,
    eventType: event.action,
    actorUserId: userId,
    actorRole: 'employee',
    source: 'offline_sync',
    occurredAt: event.client_ts,
    workDate: applied.entry?.entry_date,
    afterClockInAt: applied.entry?.clock_in_at,
    afterClockOutAt: applied.entry?.clock_out_at,
    hoursWorked: applied.entry?.hours_worked,
    clientEventId: event.event_id,
    idempotencyKey: `offline:${event.event_id}`,
    payload: {
      offline_sequence: Number(event.sequence),
      clocked_out_on_break: Boolean(applied.clockedOutOnBreak),
    },
  });
  return applied;
}

module.exports = {
  PUNCH_ACTIONS,
  MAX_BATCH,
  PunchConflict,
  signingPayload,
  eventHash,
  verifyEventSignature,
  validateEventShape,
  applyPunchEvent,
};
