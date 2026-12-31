'use strict';
// Group 7 items 326-330 (prevention), 331-335 (turnover), 336-340 (costs).
const pool = require('../../db');
const logger = require('../../utils/logger');
const { withTransaction } = require('../../utils/transaction');
const { fail, invalid, text, uuid, notify, ownerOf } = require('../businessOwner/common');
const { cents, day, oneOf, property, propertyAccess, propertyPeople, readScope, isUnitContactOnly, assignmentExistsSql } = require('./access');

const KINDS = ['inspection', 'equipment', 'seasonal', 'vendor'];
// AppFolio-style make-ready sequence. `after` = steps that must be done first.
const STEPS = [
  { key: 'move_out_inspection', after: [] },
  { key: 'keys_returned', after: [] },
  { key: 'repairs', after: ['move_out_inspection'] },
  { key: 'cleaning', after: ['repairs'] },
  { key: 'final_walkthrough', after: ['cleaning', 'keys_returned'] },
];
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);
function nextSeasonal(fromDay, months) {
  const f = new Date(`${fromDay}T00:00:00Z`);
  for (let i = 1; i <= 24; i++) { const d = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + i, 1)); if (months.includes(d.getUTCMonth() + 1)) return d.toISOString().slice(0, 10); }
  return addDays(fromDay, 365);
}
// 326-329 schedules
async function createSchedule(businessId, propertyId, user, body) {
  const p = await property(pool, businessId, propertyId);
  const b = body || {};
  const kind = oneOf(b.kind, KINDS, 'kind');
  const months = b.months == null ? null : (Array.isArray(b.months) && b.months.length && b.months.length <= 12 && b.months.every(m => Number.isInteger(m) && m >= 1 && m <= 12) ? [...new Set(b.months)] : invalid('months'));
  const interval = b.interval_days == null ? null : Number(b.interval_days);
  if (interval != null && !(Number.isInteger(interval) && interval >= 1 && interval <= 3660)) invalid('interval_days');
  if (!months && !interval) invalid('interval_days');
  if (kind === 'seasonal' && !months) invalid('months');
  const unit = b.unit_id ? uuid(b.unit_id, 'unit_id') : null;
  if (unit) { const { rows } = await pool.query('SELECT 1 FROM property_portfolio_units WHERE id=$1 AND property_id=$2', [unit, p.id]); if (!rows.length) fail(404, 'not_found'); }
  let vendor = null;
  if (b.vendor_id) { vendor = uuid(b.vendor_id, 'vendor_id'); const { rows } = await pool.query("SELECT 1 FROM property_vendors WHERE id=$1 AND business_id=$2 AND status='approved'", [vendor, businessId]); if (!rows.length) fail(404, 'not_found'); }
  if (kind === 'vendor' && !vendor) invalid('vendor_id');
  const { rows: [s] } = await pool.query(`INSERT INTO property_maintenance_schedules(business_id, property_id, unit_id, kind, title, equipment_name, vendor_id, interval_days, months, next_due_on, created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [businessId, p.id, unit, kind, text(b.title, 160), text(b.equipment_name, 160, { required: false }), vendor, interval, months, day(b.next_due_on, 'next_due_on', { required: true }), user]);
  return s;
}
async function scheduleFor(db, businessId, id, user, role, lock) {
  const { rows: [s] } = await db.query(`SELECT * FROM property_maintenance_schedules WHERE id::text=$1 AND business_id=$2 ${lock ? 'FOR UPDATE' : ''}`, [String(id), businessId]);
  if (!s) fail(404, 'not_found');
  const access = await propertyAccess(db, businessId, s.property_id, user, role);
  if (!access.admin && isUnitContactOnly(access.roles) && (!s.unit_id || !access.unitIds.map(String).includes(String(s.unit_id)))) fail(404, 'not_found');
  return s;
}
async function completeSchedule(businessId, id, user, role, body) {
  return withTransaction(pool, async db => {
    const s = await scheduleFor(db, businessId, id, user, role, true);
    // G6-R47 (slice E, D-1871): completing an inactive schedule is refused.
    if (!s.active) fail(409, 'schedule_inactive');
    const done = day(body?.done_on, 'done_on') || today();
    const currentDue=s.next_due_on.toISOString?.().slice(0,10)||String(s.next_due_on);
    if(body?.expected_due_on && day(body.expected_due_on,'expected_due_on')!==currentDue) fail(409,'stale_completion');
    const prior = s.last_done_on && (s.last_done_on.toISOString?.().slice(0,10) || String(s.last_done_on));
    if (done > today() || (prior && done < prior)) fail(409, 'stale_completion');
    if (prior === done) return s;
    const next = s.months?.length ? nextSeasonal(done, s.months) : addDays(done, s.interval_days);
    const { rows: [out] } = await db.query('UPDATE property_maintenance_schedules SET last_done_on=$2, next_due_on=$3, alerted_for=NULL WHERE id=$1 RETURNING *', [s.id, done, next]);
    return out;
  });
}
async function updateSchedule(businessId, id, user, role, body) {
  const s = await scheduleFor(pool, businessId, id, user, role);
  const f = {};
  if (body?.active !== undefined) f.active = Boolean(body.active);
  if (body?.next_due_on !== undefined) f.next_due_on = day(body.next_due_on, 'next_due_on', { required: true });
  if (body?.title !== undefined) f.title = text(body.title, 160);
  const k = Object.keys(f); if (!k.length) invalid();
  const { rows: [out] } = await pool.query(`UPDATE property_maintenance_schedules SET ${k.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [s.id, ...k.map(x => f[x])]);
  return out;
}
// 329 recurring vendor booking -> a maintenance request for this occurrence
async function bookOccurrence(businessId, id, user, role) {
  return withTransaction(pool, async db => {
    const s = await scheduleFor(db, businessId, id, user, role, true);
    // G6-R47 (slice E, D-1871): booking against an inactive schedule is refused.
    if (!s.active) fail(409, 'schedule_inactive');
    const p = await property(db, businessId, s.property_id);
    const { rows: [v] } = s.vendor_id ? await db.query("SELECT name FROM property_vendors WHERE id=$1 AND business_id=$2 AND status='approved'", [s.vendor_id,businessId]) : { rows: [] };
    if (s.vendor_id && !v) fail(409, 'vendor_not_approved');
    const { rows: [u] } = s.unit_id ? await db.query('SELECT unit_label FROM property_portfolio_units WHERE id=$1', [s.unit_id]) : { rows: [] };
    const { rows: dup } = await db.query(`SELECT id FROM property_maintenance_requests WHERE business_id=$1 AND template_intake->>'schedule_id'=$2 AND template_intake->>'due_on'=$3 AND status NOT IN ('cancelled','rejected')`, [businessId, s.id, String(s.next_due_on.toISOString?.().slice(0, 10) || s.next_due_on)]);
    if (dup.length) return { request_id: dup[0].id, created: false };
    const due = s.next_due_on.toISOString?.().slice(0, 10) || String(s.next_due_on);
    const { rows: [r] } = await db.query(`INSERT INTO property_maintenance_requests(business_id, owner_id, requester_id, status, urgency, issue_category, title, description, property_label, unit_label, vendor_name, intake_channel, property_id, unit_id, template_intake, scheduled_start_at)
      VALUES($1,$2,NULL,'scheduled','normal',$3,$4::text,$4::text,$5,$6,$7,'internal',$8,$9,$10,$11::date) RETURNING id`,
    [businessId, (await ownerOf(db, businessId)).user_id, s.kind === 'inspection' ? 'inspection' : 'preventive', s.title, p.label, u?.unit_label || null, v?.name || null, p.id, s.unit_id, JSON.stringify({ schedule_id: s.id, due_on: due }), due]);
    return { request_id: r.id, created: true };
  });
}
// 326 calendar across schedules, compliance records and turnovers
async function calendar(businessId, user, role, { from, to, property_id: propertyId } = {}) {
  const f = day(from, 'from') || today(); const t = day(to, 'to') || addDays(f, 90);
  const admin = ['owner', 'manager'].includes(role);
  if (propertyId) await propertyAccess(pool, businessId, propertyId, user, role);
  // D-1843: the shared scope uses the full live-assignment check
  // (starts_at + membership validity), and a unit-contact-only caller sees
  // only rows tied to their units; a property-wide schedule (no unit_id)
  // is not theirs.
  const scope = await readScope(pool, businessId, user, role);
  const propScope = `($3::uuid IS NULL OR p.id=$3) AND ($4::boolean OR ${assignmentExistsSql('p.id', '$5')})`;
  const unitScope = (col) => `($7::boolean IS FALSE OR ${col} = ANY($8::uuid[]))`;
  const args = [f, t, propertyId || null, admin, user, businessId, scope.unitOnly, scope.unitIds];
  const { rows } = await pool.query(`
    SELECT 'schedule' AS source, s.id, s.kind, s.title, s.next_due_on AS due_on, p.id AS property_id, p.label AS property, (s.next_due_on < CURRENT_DATE) AS overdue
      FROM property_maintenance_schedules s JOIN properties p ON p.id=s.property_id WHERE s.business_id=$6 AND s.active AND s.next_due_on <= $2 AND ${propScope} AND ${unitScope('s.unit_id')}
    UNION ALL
    SELECT 'compliance', c.id, c.record_type, c.title, c.due_date, p.id, p.label, (c.due_date < CURRENT_DATE)
      FROM property_compliance_records c JOIN property_portfolio_units u ON u.id=c.unit_id JOIN properties p ON p.id=u.property_id
      WHERE c.business_id=$6 AND c.status<>'complete' AND c.due_date IS NOT NULL AND c.due_date <= $2 AND ${propScope} AND ${unitScope('c.unit_id')}
    UNION ALL
    SELECT 'move_in', tv.id, 'turnover', u.unit_label, tv.move_in_on, p.id, p.label, (tv.move_in_on < CURRENT_DATE AND tv.status='open')
      FROM property_turnovers tv JOIN property_portfolio_units u ON u.id=tv.unit_id JOIN properties p ON p.id=tv.property_id
      WHERE tv.business_id=$6 AND tv.status IN ('open','ready') AND tv.move_in_on BETWEEN $1 AND $2 AND ${propScope} AND ${unitScope('tv.unit_id')}
    ORDER BY due_on`, args);
  return { from: f, to: t, items: rows.filter(r => r.overdue || (r.due_on && new Date(r.due_on) >= new Date(`${f}T00:00:00Z`))) };
}
// 341 emergency triage: open emergency/urgent requests first, then SLA.
// Same assignment scope as slaBreaches (admins see all, other members only
// their assigned properties). `breached` is derived from sla_target_at;
// the SLA-breach escalation job (server/jobs/propertySlaBreachEscalation.js)
// is what notifies on it.
async function emergencies(businessId, user, role) {
  const admin = ['owner', 'manager'].includes(role);
  const scope = await readScope(pool, businessId, user, role);
  const { rows } = await pool.query(`SELECT r.id, r.title, r.status, r.urgency, r.unit_label, r.sla_target_at, r.sla_alerted_at, r.sla_realerted_at, r.sla_realert_count, p.id AS property_id, p.label AS property,
      EXTRACT(EPOCH FROM (NOW() - r.sla_target_at))/3600 AS hours_overdue
    FROM property_maintenance_requests r LEFT JOIN properties p ON p.id=r.property_id
    WHERE r.business_id=$1 AND r.urgency IN ('emergency','urgent') AND r.status NOT IN ('completed','cancelled','rejected')
      AND ($2::boolean OR ${assignmentExistsSql('r.property_id', '$3')})
      AND ($4::boolean IS FALSE OR r.unit_id = ANY($5::uuid[]))
    ORDER BY CASE r.urgency WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, r.sla_target_at ASC NULLS LAST, r.created_at DESC`,
  [businessId, admin, user, scope.unitOnly, scope.unitIds]);
  return { emergencies: rows.map(r => ({ ...r, breached: r.sla_target_at ? new Date(r.sla_target_at) < new Date() : false })) };
}
// 330 missed maintenance alerts (notify once per due date)
async function alerts(businessId, user, role, { notifyNow = false } = {}) {
  const cal = await calendar(businessId, user, role, { from: addDays(today(), -365), to: today() });
  const overdue = cal.items.filter(i => i.overdue);
  const sla_breaches = await slaBreaches(businessId, user, role);
  let notified = 0;
  if (notifyNow) {
    const { rows } = await pool.query(`SELECT id, property_id, title, next_due_on::text AS next_due_on FROM property_maintenance_schedules WHERE business_id=$1 AND active AND next_due_on < CURRENT_DATE AND alerted_for IS DISTINCT FROM next_due_on`, [businessId]);
    const owner = (await ownerOf(pool, businessId)).user_id;
    for (const s of rows) {
      const people = await propertyPeople(pool, s.property_id, ['manager', 'coverage']);
      let all=true;
      for (const t of people.length ? people : [owner]) { const ok=await notify(t, 'property_maintenance_due', { title: s.title }, `property_maintenance_due:${s.id}:${String(s.next_due_on)}:${t}`, `/business/${businessId}/workspace/maintenance`); if(ok) notified++; else all=false; }
      if(all) await pool.query('UPDATE property_maintenance_schedules SET alerted_for=next_due_on WHERE id=$1 AND next_due_on=$2',[s.id,s.next_due_on]);
    }
    notified += (await sendSlaBreachAlerts(businessId)).notified;
  }
  return { overdue, sla_breaches, notified };
}
// 330 missed-maintenance SLA breaches: open requests past their SLA target.
// sla_target_at is set once at intake and never recomputed, so a request has
// one breach episode; sla_alerted_at stamps it once alerted.
async function slaBreachRows(businessId) {
  const { rows } = await pool.query(`SELECT r.id, r.title, r.status, r.urgency, r.unit_label, r.sla_target_at, r.sla_target_at::text AS sla_revision, r.sla_alerted_at, r.sla_realerted_at, r.sla_realert_count, p.id AS property_id, p.label AS property,
      EXTRACT(EPOCH FROM (NOW() - r.sla_target_at))/3600 AS hours_overdue
    FROM property_maintenance_requests r LEFT JOIN properties p ON p.id=r.property_id
    WHERE r.business_id=$1 AND r.sla_target_at IS NOT NULL AND r.sla_target_at < NOW() AND r.status NOT IN ('completed','cancelled','rejected')
    ORDER BY r.sla_target_at`, [businessId]);
  return rows;
}
// Endpoint read: same assignment scope as the calendar (admins see all,
// other members only their assigned properties).
async function slaBreaches(businessId, user, role) {
  const admin = ['owner', 'manager'].includes(role);
  if (admin) return slaBreachRows(businessId);
  const scope = await readScope(pool, businessId, user, role);
  const { rows } = await pool.query(`SELECT r.id, r.title, r.status, r.urgency, r.unit_label, r.sla_target_at, r.sla_alerted_at, r.sla_realerted_at, r.sla_realert_count, p.id AS property_id, p.label AS property,
      EXTRACT(EPOCH FROM (NOW() - r.sla_target_at))/3600 AS hours_overdue
    FROM property_maintenance_requests r LEFT JOIN properties p ON p.id=r.property_id
    WHERE r.business_id=$1 AND r.sla_target_at IS NOT NULL AND r.sla_target_at < NOW() AND r.status NOT IN ('completed','cancelled','rejected')
      AND ${assignmentExistsSql('r.property_id', '$2')}
      AND ($3::boolean IS FALSE OR r.unit_id = ANY($4::uuid[]))
    ORDER BY r.sla_target_at`, [businessId, user, scope.unitOnly, scope.unitIds]);
  return rows;
}
// 330 alert leg, shared with Batch J's breach escalation job (341): notify
// once per breach and stamp the row. Job context (no caller user/role), so
// it alerts every un-alerted breach in the business; the delivery key also
// dedupes on (request, sla_target_at) if two runs race.
async function sendSlaBreachAlerts(businessId) {
  const breaches = (await slaBreachRows(businessId)).filter(b => !b.sla_alerted_at);
  const owner = (await ownerOf(pool, businessId)).user_id;
  let notified = 0;
  for (const b of breaches) {
    const people = b.property_id ? await propertyPeople(pool, b.property_id, ['manager', 'coverage']) : [];
    let all=true;
    for (const t of people.length ? people : [owner]) {
      const ok=await notify(t, 'property_sla_breach', { title: b.title }, `property_sla_breach:${b.id}:${b.sla_revision}:${t}`, `/business/${businessId}/workspace/maintenance`);
      if(ok) notified++; else all=false;
    }
    if(all) await pool.query('UPDATE property_maintenance_requests SET sla_alerted_at=NOW() WHERE id=$1 AND sla_target_at=$2', [b.id,b.sla_revision]);
  }
  return { breaches: breaches.length, notified };
}
// D-515 (approved-decisions batch): manual re-alert for one breached request.
// The once-per-breach job rule stays intact: this never clears
// sla_alerted_at, and the delivery key is unique per re-alert count, so the
// manual action is never swallowed by the first-alert dedupe. The stamp and
// counter record that a manager re-alerted, for the console to show.
async function realertSlaBreach(businessId, requestId, user, role) {
  const { rows: [req] } = await pool.query(`SELECT id, title, property_id, status, sla_target_at, sla_alerted_at, sla_realert_count
    FROM property_maintenance_requests WHERE id=$1 AND business_id=$2`, [requestId, businessId]);
  if (!req) fail(404, 'not_found');
  if (['completed', 'cancelled', 'rejected'].includes(req.status)) fail(409, 'request_closed');
  if (!req.sla_target_at || new Date(req.sla_target_at) >= new Date()) fail(409, 'not_breached');
  // G6-R51 (slice E): a "Reminder" must not fire before the first alert.
  if (!req.sla_alerted_at) fail(409, 'sla_not_alerted');
  const owner = (await ownerOf(pool, businessId)).user_id;
  const people = req.property_id ? await propertyPeople(pool, req.property_id, ['manager', 'coverage']) : [];
  const count = (req.sla_realert_count || 0) + 1;
  let notified = 0;
  for (const t of people.length ? people : [owner]) {
    await notify(t, 'property_sla_breach_realert', { title: req.title }, `property_sla_breach_realert:${req.id}:${count}`, `/business/${businessId}/workspace/maintenance`);
    notified++;
  }
  await pool.query('UPDATE property_maintenance_requests SET sla_realerted_at=NOW(), sla_realert_count=$2 WHERE id=$1', [req.id, count]);
  return { id: req.id, notified, realert_count: count };
}
// 331-335 turnover
const stepState = steps => Object.fromEntries(steps.map(s => [s.key, s]));
async function startTurnover(businessId, propertyId, user, body) {
  const p = await property(pool, businessId, propertyId);
  const unit = uuid(body?.unit_id, 'unit_id');
  const { rows: [u] } = await pool.query('SELECT id FROM property_portfolio_units WHERE id=$1 AND property_id=$2', [unit, p.id]);
  if (!u) fail(404, 'not_found');
  const moveOut = day(body?.move_out_on, 'move_out_on'); const moveIn = day(body?.move_in_on, 'move_in_on');
  if (moveOut && moveIn && moveIn < moveOut) invalid('move_in_on');
  const steps = STEPS.map(s => ({ key: s.key, status: 'pending', request_ids: [] }));
  return withTransaction(pool, async db => {
    // G6-R57 (slice E, D-1874): remember the pre-turnover occupancy on the
    // move_out_inspection step (no new column allowed); cancel restores it.
    const { rows: [occ] } = await db.query('SELECT occupancy_status FROM property_portfolio_units WHERE id=$1 FOR UPDATE', [unit]);
    steps[0].prior_occupancy = occ?.occupancy_status || 'vacant';
    const { rows: [tv] } = await db.query(`INSERT INTO property_turnovers(business_id, property_id, unit_id, move_out_on, move_in_on, steps, created_by) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT DO NOTHING RETURNING *`, [businessId, p.id, unit, moveOut, moveIn, JSON.stringify(steps), user]);
    if (!tv) fail(409, 'turnover_open');
    await db.query(`UPDATE property_portfolio_units SET occupancy_status='turnover', updated_at=NOW() WHERE id=$1`, [unit]);
    return tv;
  });
}
async function turnoverFor(db, businessId, id, user, role) {
  const { rows: [tv] } = await db.query('SELECT * FROM property_turnovers WHERE id::text=$1 AND business_id=$2 FOR UPDATE', [String(id), businessId]);
  if (!tv) fail(404, 'not_found');
  const access = await propertyAccess(db, businessId, tv.property_id, user, role);
  // Review follow-up (D-2190): unit-contact-only callers reach only
  // turnovers of their own units.
  const scopeUnits = !access.admin && access.roles.length > 0 && access.roles.every(r => r === 'unit_contact')
    ? access.unitIds.map(String) : null;
  if (scopeUnits && (!tv.unit_id || !scopeUnits.includes(String(tv.unit_id)))) fail(404, 'not_found');
  return tv;
}
async function updateStep(businessId, id, stepKey, user, role, body) {
  const def = STEPS.find(s => s.key === stepKey); if (!def) fail(404, 'not_found');
  const status = oneOf(body?.status, ['pending', 'done', 'blocked'], 'status');
  return withTransaction(pool, async db => {
    const tv = await turnoverFor(db, businessId, id, user, role);
    if (!['open', 'ready'].includes(tv.status)) fail(409, 'turnover_closed');
    const state = stepState(tv.steps);
    const step = { ...(state[stepKey] || { key: stepKey, request_ids: [] }) };
    if (Array.isArray(body?.request_ids)) {
      const ids = body.request_ids.map(x => uuid(x, 'request_ids'));
      if (ids.length) {
        // G6-R57 (slice E, D-1874): linked repairs must belong to this
        // turnover's property, not just to the business.
        const { rows } = await db.query('SELECT id FROM property_maintenance_requests WHERE id = ANY($1::uuid[]) AND business_id=$2 AND property_id=$3', [ids, businessId, tv.property_id]);
        if (rows.length !== new Set(ids).size) {
          const { rows: inBiz } = await db.query('SELECT id FROM property_maintenance_requests WHERE id = ANY($1::uuid[]) AND business_id=$2', [ids, businessId]);
          if (inBiz.length === new Set(ids).size) fail(409, 'turnover_request_wrong_property');
          fail(404, 'not_found');
        }
      }
      step.request_ids = [...new Set(ids)];
    }
    if (status === 'done') {
      const blockedBy = def.after.filter(k => state[k]?.status !== 'done');
      if (blockedBy.length) fail(409, 'turnover_step_out_of_order', `Finish ${blockedBy.join(', ')} first`);
      if (stepKey === 'keys_returned') { // 334 every unit key back in
        // B-9 (D-2189): keys still out for the unit block as before. A
        // lost unit key, or a property-wide key (no unit) that is out or
        // lost, also blocks unless the manager explicitly acknowledges it
        // (acknowledge_lost_keys: true), and the acknowledgement is kept
        // on the step.
        const { rows: [k] } = await db.query(`SELECT
            COUNT(*) FILTER (WHERE unit_id=$1 AND status='out')::int AS out_unit,
            COUNT(*) FILTER (WHERE (unit_id=$1 AND status='lost') OR (unit_id IS NULL AND property_id=$2 AND status IN ('out','lost')))::int AS lost_or_shared
          FROM property_keys WHERE property_id=$2`, [tv.unit_id, tv.property_id]);
        if (k.out_unit) fail(409, 'keys_outstanding');
        if (k.lost_or_shared) {
          if (body?.acknowledge_lost_keys !== true) fail(409, 'keys_lost_acknowledgement_required');
          step.lost_keys_acknowledged_at = new Date().toISOString(); step.lost_keys_acknowledged_by = user;
        }
      }
      if (stepKey === 'repairs' && step.request_ids.length) { // 333 linked repairs finished
        const { rows: [o] } = await db.query(`SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE id = ANY($1::uuid[]) AND status NOT IN ('completed','rejected','cancelled')`, [step.request_ids]);
        if (o.n) fail(409, 'repairs_open');
      }
      step.done_at = new Date().toISOString(); step.done_by = user;
    } else if (step.status === 'done') {
      // B-9 (D-2189): a done prerequisite cannot be un-done or blocked
      // while a step that depends on it is still done; that left
      // out-of-order turnovers marked ready. Reopen the dependents first.
      const dependents = STEPS.filter(s => s.after.includes(stepKey) && state[s.key]?.status === 'done').map(s => s.key);
      if (dependents.length) fail(409, 'turnover_step_has_done_dependents', `Reopen ${dependents.join(', ')} first`);
      step.done_at = null; step.done_by = null;
    } else { step.done_at = null; step.done_by = null; }
    step.status = status;
    if (body?.note !== undefined) step.note = text(body.note, 1000, { required: false });
    state[stepKey] = step;
    const steps = STEPS.map(s => state[s.key] || { key: s.key, status: 'pending', request_ids: [] });
    const ready = steps.every(s => s.status === 'done');
    const { rows: [out] } = await db.query(`UPDATE property_turnovers SET steps=$2, status=$3, updated_at=NOW() WHERE id=$1 RETURNING *`, [tv.id, JSON.stringify(steps), ready ? 'ready' : 'open']);
    return out;
  });
}
async function closeTurnover(businessId, id, user, role, body) {
  const status = oneOf(body?.status, ['completed', 'cancelled'], 'status');
  return withTransaction(pool, async db => {
    const tv = await turnoverFor(db, businessId, id, user, role);
    if (status === 'completed' && tv.status !== 'ready') fail(409, 'turnover_not_ready');
    if (!['open', 'ready'].includes(tv.status)) fail(409, 'turnover_closed');
    // G6-R57 (slice E, D-1874): cancel restores the pre-turnover occupancy
    // remembered on the move_out_inspection step; legacy rows without it
    // fall back to 'vacant', the previous behavior.
    const prior = status === 'cancelled'
      ? (Array.isArray(tv.steps) ? tv.steps.find(s => s.key === 'move_out_inspection')?.prior_occupancy : null) || 'vacant'
      : 'occupied';
    await db.query(`UPDATE property_portfolio_units SET occupancy_status=$2, updated_at=NOW() WHERE id=$1`, [tv.unit_id, prior]);
    const { rows: [out] } = await db.query('UPDATE property_turnovers SET status=$2, updated_at=NOW() WHERE id=$1 RETURNING *', [tv.id, status]);
    return out;
  });
}
// 335 move-in readiness board
async function turnoverBoard(businessId, user, role) {
  const admin = ['owner', 'manager'].includes(role);
  const scope = await readScope(pool, businessId, user, role);
  const { rows } = await pool.query(`SELECT tv.*, u.unit_label, p.label AS property,
      (SELECT COUNT(*)::int FROM property_keys k WHERE k.unit_id=tv.unit_id AND k.status='out') AS keys_out
    FROM property_turnovers tv JOIN property_portfolio_units u ON u.id=tv.unit_id JOIN properties p ON p.id=tv.property_id
    WHERE tv.business_id=$1 AND tv.status IN ('open','ready')
      AND ($2::boolean OR ${assignmentExistsSql('p.id', '$3')})
      AND ($4::boolean IS FALSE OR tv.unit_id = ANY($5::uuid[]))
    ORDER BY tv.move_in_on NULLS LAST, tv.created_at`, [businessId, admin, user, scope.unitOnly, scope.unitIds]);
  return { turnovers: rows.map(r => {
    const done = r.steps.filter(s => s.status === 'done').length;
    const daysLeft = r.move_in_on ? Math.round((new Date(r.move_in_on) - new Date(`${today()}T00:00:00Z`)) / 864e5) : null;
    return { ...r, done_steps: done, total_steps: STEPS.length, days_to_move_in: daysLeft, at_risk: r.status !== 'ready' && daysLeft != null && daysLeft <= 2, blocked: r.steps.some(s => s.status === 'blocked') };
  }), steps: STEPS.map(s => s.key) };
}
// 336-340 costs. Spend = matched/approved invoices + completed request actual_cost with no invoiced work order.
const SPEND = `(
  SELECT i.property_id, i.unit_id, i.amount_cents, i.invoice_date AS on_date FROM property_vendor_invoices i WHERE i.business_id=$1 AND i.match_status IN ('matched','approved')
  UNION ALL
  SELECT r.property_id, r.unit_id, ROUND(r.actual_cost*100)::int, COALESCE(r.status_updated_at, r.updated_at)::date FROM property_maintenance_requests r
   WHERE r.business_id=$1 AND r.actual_cost IS NOT NULL AND NOT EXISTS (SELECT 1 FROM property_work_orders o JOIN property_vendor_invoices i ON i.work_order_id=o.id WHERE o.request_id=r.id AND i.match_status IN ('matched','approved'))
) sp`;
function monthOf(m) { if (m == null) return today().slice(0, 7); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) invalid('month'); return m; }
async function costs(businessId, { month } = {}) {
  const m = monthOf(month);
  const { rows } = await pool.query(`SELECT p.id, p.label, p.monthly_budget_cents, p.reserve_target_cents, p.reserve_balance_cents,
      COALESCE(SUM(sp.amount_cents) FILTER (WHERE to_char(sp.on_date,'YYYY-MM')=$2),0)::int AS month_spend_cents,
      COALESCE(SUM(sp.amount_cents) FILTER (WHERE sp.on_date >= date_trunc('year', to_date($2,'YYYY-MM')) AND sp.on_date < to_date($2,'YYYY-MM') + interval '1 month'),0)::int AS ytd_spend_cents
    FROM properties p LEFT JOIN ${SPEND} ON sp.property_id=p.id WHERE p.business_id=$1 AND p.status='active' GROUP BY p.id ORDER BY p.label`, [businessId, m]);
  const out = rows.map(r => ({ ...r, variance_cents: r.monthly_budget_cents == null ? null : r.monthly_budget_cents - r.month_spend_cents,
    over_budget: r.monthly_budget_cents != null && r.month_spend_cents > r.monthly_budget_cents,
    reserve_funded_pct: r.reserve_target_cents ? Math.round(100 * (r.reserve_balance_cents || 0) / r.reserve_target_cents) : null,
    reserve_short_cents: r.reserve_target_cents ? Math.max(0, r.reserve_target_cents - (r.reserve_balance_cents || 0)) : null }));
  return { month: m, properties: out, total_spend_cents: out.reduce((t, r) => t + r.month_spend_cents, 0), over_budget: out.filter(r => r.over_budget).length };
}
async function unitSpend(businessId, propertyId, user, role, { months = 12 } = {}) {
  const { property: p } = await propertyAccess(pool, businessId, propertyId, user, role);
  const n = Math.min(Math.max(Number(months) || 12, 1), 36);
  const { rows } = await pool.query(`SELECT u.id, u.unit_label, COALESCE(SUM(sp.amount_cents),0)::int AS spend_cents, COUNT(sp.*)::int AS items
    FROM property_portfolio_units u LEFT JOIN ${SPEND} ON sp.unit_id=u.id AND sp.on_date >= CURRENT_DATE - ($3 || ' months')::interval
    WHERE u.property_id=$2 GROUP BY u.id ORDER BY spend_cents DESC, u.unit_label`, [businessId, p.id, String(n)]);
  const { rows: [common] } = await pool.query(`SELECT COALESCE(SUM(sp.amount_cents),0)::int AS c FROM ${SPEND} WHERE sp.property_id=$2 AND sp.unit_id IS NULL AND sp.on_date >= CURRENT_DATE - ($3 || ' months')::interval`, [businessId, p.id, String(n)]);
  return { months: n, units: rows, building_wide_cents: common.c };
}
// 338 budget variance alert -> notify property managers (once per property per month)
async function budgetAlerts(businessId, { month } = {}) {
  const c = await costs(businessId, { month });
  const owner = (await ownerOf(pool, businessId)).user_id;
  let notified = 0;
  for (const p of c.properties.filter(x => x.over_budget)) {
    const people = await propertyPeople(pool, p.id, ['manager']);
    for (const t of [...new Set([...people, owner].map(String))]) { await notify(t, 'property_budget_over', { property: p.label }, `property_budget_over:${p.id}:${c.month}:${t}`, `/business/${businessId}/workspace/maintenance`); notified++; }
  }
  return { over_budget: c.over_budget, notified };
}
// 339 vendor invoice matching (3-way-lite: invoice vs work order NTE)
async function addInvoice(businessId, user, body) {
  const b = body || {};
  const vendor = uuid(b.vendor_id, 'vendor_id');
  const amount = cents(b.amount_cents, 'amount_cents', { required: true });
  // B-10 (G7 slice 3): money writes fail closed. A zero invoice is not an
  // invoice, and a future-dated invoice must not enter spend early.
  if (!amount || amount <= 0) invalid('amount_cents');
  const invoiceDate = day(b.invoice_date, 'invoice_date');
  if (invoiceDate && invoiceDate > today()) invalid('invoice_date');
  const invoiceNumber = text(b.invoice_number, 60);
  return withTransaction(pool, async db => {
    const { rows: [v] } = await db.query('SELECT id, status FROM property_vendors WHERE id=$1 AND business_id=$2 FOR SHARE', [vendor, businessId]);
    if (!v) fail(404, 'not_found');
    // B-10: only an approved vendor can be invoiced against, matching the
    // quote and work-order gates (pending/inactive vendors are not payable).
    if (v.status !== 'approved') fail(409, 'vendor_not_approved');
    let wo = null; let status = 'unmatched'; let note = null; let propertyId = null; let unitId = null;
    if (b.work_order_id) {
      // B-10: lock the work-order row first, then read the billed sum in a
      // separate statement. Concurrent invoices against one work order
      // serialize on the row lock, and the second reader sees the first
      // invoice committed, so two invoices cannot each match under the
      // not-to-exceed limit while together exceeding it.
      ({ rows: [wo] } = await db.query(`SELECT o.*, r.property_id, r.unit_id
        FROM property_work_orders o JOIN property_maintenance_requests r ON r.id=o.request_id
        WHERE o.id::text=$1 AND o.business_id=$2 FOR UPDATE OF o`, [String(b.work_order_id), businessId]));
      if (!wo) fail(404, 'not_found');
      // G6-R58 (slice E, D-1875): refuse invoices against non-issued work
      // orders instead of letting cancelled-WO invoices into SPEND.
      if (wo.status !== 'issued') fail(409, 'work_order_not_issued');
      if (wo.vendor_id !== vendor) fail(409, 'invoice_vendor_mismatch');
      const { rows: [{ billed }] } = await db.query(`SELECT COALESCE(SUM(i.amount_cents),0)::int AS billed
        FROM property_vendor_invoices i WHERE i.work_order_id=$1 AND i.match_status<>'rejected'`, [wo.id]);
      propertyId = wo.property_id; unitId = wo.unit_id;
      status = billed + amount <= wo.not_to_exceed_cents ? 'matched' : 'over';
      if (status === 'over') note = `over_nte:${billed + amount - wo.not_to_exceed_cents}`;
    } else if (b.property_id) { propertyId = (await property(db, businessId, b.property_id)).id; }
    const { rows: [inv] } = await db.query(`INSERT INTO property_vendor_invoices(business_id, vendor_id, work_order_id, property_id, unit_id, invoice_number, amount_cents, invoice_date, match_status, match_note, created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,COALESCE($8::date,CURRENT_DATE),$9,$10,$11) ON CONFLICT DO NOTHING RETURNING *`, [businessId, vendor, wo?.id || null, propertyId, unitId, invoiceNumber, amount, invoiceDate, status, note, user]);
    if (!inv) fail(409, 'duplicate_invoice');
    return inv;
  });
}
async function decideInvoice(businessId, id, user, body) {
  const decision = oneOf(body?.decision, ['approved', 'rejected'], 'decision');
  // G6-R44 (D-1824): an invoice over the work-order limit is a second
  // person's call. The manager who created it cannot approve their own
  // overrun; the property owner decides, or the business owner when no
  // property owner is linked, or another manager does.
  const { rows: [row] } = await pool.query(`SELECT i.*, p.owner_user_id AS property_owner_id, p.label AS property_label
    FROM property_vendor_invoices i LEFT JOIN properties p ON p.id=i.property_id
    WHERE i.id::text=$1 AND i.business_id=$2`, [String(id), businessId]);
  if (!row) fail(404, 'not_found');
  const owner = row.property_owner_id || (await ownerOf(pool, businessId)).user_id;
  if (row.match_status === 'over' && String(user) !== String(owner) && row.created_by != null && String(user) === String(row.created_by)) fail(403, 'invoice_over_self_approval');
  const { rows: [inv] } = await pool.query(`UPDATE property_vendor_invoices SET match_status=$3, decided_by=$4, decided_at=NOW(), match_note=COALESCE($5, match_note)
    WHERE id::text=$1 AND business_id=$2 AND match_status IN ('unmatched','matched','over') RETURNING *`, [String(id), businessId, decision, user, text(body?.note, 500, { required: false })]);
  if (!inv) fail(404, 'not_found');
  if (row.match_status === 'over' && owner && String(owner) !== String(user)) {
    await notify(owner, 'property_invoice_decided', { property: row.property_label || 'Property', decision, amount_cents: row.amount_cents }, `property_invoice_decided:${row.id}:${decision}:${Date.now()}`, `/business/${businessId}/workspace/maintenance`);
  }
  return inv;
}
async function invoices(businessId, { status } = {}, user, role) {
  const { rows } = await pool.query(`SELECT i.*, v.name AS vendor, o.number AS work_order, o.not_to_exceed_cents, p.label AS property, p.owner_user_id AS property_owner_id FROM property_vendor_invoices i JOIN property_vendors v ON v.id=i.vendor_id
    LEFT JOIN property_work_orders o ON o.id=i.work_order_id LEFT JOIN properties p ON p.id=i.property_id WHERE i.business_id=$1 AND ($2::text IS NULL OR i.match_status=$2) ORDER BY i.created_at DESC LIMIT 200`,
  [businessId, ['unmatched', 'matched', 'over', 'approved', 'rejected'].includes(status) ? status : null]);
  // G6-R44 (D-1825): the console disables the decide buttons for the
  // creator of an over-limit invoice, so each row carries whether this
  // caller may decide it and why not.
  const businessOwner = user ? (await ownerOf(pool, businessId)).user_id : null;
  return { invoices: rows.map(r => {
    const isOwner = role === 'owner' || (user != null && (String(user) === String(r.property_owner_id) || String(user) === String(businessOwner)));
    const blocked = r.match_status === 'over' && !isOwner && r.created_by != null && user != null && String(user) === String(r.created_by);
    return { ...r, can_decide: !blocked, decide_blocked_reason: blocked ? 'invoice_over_self_approval' : null };
  }) };
}
// 340 maintenance reserve ledger (G6-R29, D-1818, D-1850, D-1853).
// The balance is the signed SUM of movements; reserve_balance_cents is
// only a cached derived value, refreshed in the same transaction as each
// movement. Reads and writes are admin-only at the route (finance data).
const RESERVE_SUM = `COALESCE(SUM(CASE WHEN direction='contribution' THEN amount_cents WHEN direction='withdrawal' THEN -amount_cents ELSE 0 END),0)`;
async function reserveBalance(db, propertyId) {
  const { rows: [{ balance }] } = await db.query(`SELECT (${RESERVE_SUM})::int AS balance FROM property_reserve_movements WHERE property_id=$1`, [propertyId]);
  return balance;
}
async function reserveMovements(businessId, propertyId, user, role) {
  const { property: p } = await propertyAccess(pool, businessId, propertyId, user, role);
  const { rows } = await pool.query(`SELECT m.*, NULLIF(TRIM(CONCAT(u.first_name,' ',u.last_name)),'') AS actor_name
    FROM property_reserve_movements m LEFT JOIN users u ON u.id=m.actor_id WHERE m.property_id=$1 ORDER BY m.created_at DESC, m.id DESC`, [p.id]);
  return { property_id: p.id, balance_cents: await reserveBalance(pool, p.id), target_cents: p.reserve_target_cents, movements: rows };
}
async function addReserveMovement(businessId, propertyId, user, body) {
  const direction = oneOf(body?.direction, ['contribution', 'withdrawal'], 'direction');
  const amount = cents(body?.amount_cents, 'amount_cents', { required: true });
  if (!amount || amount <= 0) invalid('amount_cents');
  const reason = text(body?.reason, 500);
  return withTransaction(pool, async db => {
    const p = await property(db, businessId, propertyId, { lock: true });
    if (direction === 'withdrawal') {
      const balance = await reserveBalance(db, p.id);
      if (amount > balance) fail(409, 'reserve_insufficient');
    }
    const { rows: [m] } = await db.query(`INSERT INTO property_reserve_movements(property_id, direction, amount_cents, reason, actor_id)
      VALUES($1,$2,$3,$4,$5) RETURNING *`, [p.id, direction, amount, reason, user]);
    const balance = await reserveBalance(db, p.id);
    await db.query('UPDATE properties SET reserve_balance_cents=$2, updated_at=NOW() WHERE id=$1', [p.id, balance]);
    return { ...m, balance_cents: balance };
  });
}
// 329 (G6-R30, D-1851): auto-book due recurring vendor schedules. Reuses
// bookOccurrence (which dedupes per schedule + due date), then advances
// next_due_on by the schedule's own rule without marking the work done:
// the occurrence request is the work item now. Only active vendor-kind
// schedules; inactive schedules and other kinds still need a human.
async function sweepDueVendorSchedules() {
  const { rows: due } = await pool.query(`SELECT s.id, s.business_id, s.next_due_on, s.months, s.interval_days
    FROM property_maintenance_schedules s WHERE s.kind='vendor' AND s.active AND s.next_due_on <= CURRENT_DATE ORDER BY s.next_due_on`);
  let booked = 0; let already = 0; let advanced = 0; let failed = 0;
  for (const s of due) {
    try {
      const owner = (await ownerOf(pool, s.business_id)).user_id;
      const out = await bookOccurrence(s.business_id, s.id, owner, 'owner');
      if (out.created) booked += 1; else already += 1;
      const done = s.next_due_on.toISOString?.().slice(0, 10) || String(s.next_due_on).slice(0, 10);
      const prior = s.last_done_on && (s.last_done_on.toISOString?.().slice(0,10) || String(s.last_done_on));
    if (done > today() || (prior && done < prior)) fail(409, 'stale_completion');
    if (prior === done) return s;
    const next = s.months?.length ? nextSeasonal(done, s.months) : addDays(done, s.interval_days);
      const { rowCount } = await pool.query('UPDATE property_maintenance_schedules SET next_due_on=$2, alerted_for=NULL WHERE id=$1 AND next_due_on=$3', [s.id, next, done]);
      advanced += rowCount;
    } catch (err) {
      failed += 1;
      // One bad schedule must not block the rest of the sweep. The logger
      // is required at module top (B-7: the old inline '../utils/logger'
      // resolved to a nonexistent path, so this catch itself threw and
      // aborted the sweep on the first failing schedule).
      logger.warn('Vendor booking sweep failed for schedule', { schedule_id: s.id, error: err?.message || String(err) });
    }
  }
  return { due: due.length, booked, already_booked: already, advanced, failed };
}
module.exports = { STEPS, createSchedule, completeSchedule, updateSchedule, bookOccurrence, calendar, alerts, slaBreaches, sendSlaBreachAlerts, realertSlaBreach, emergencies, startTurnover, updateStep, closeTurnover, turnoverBoard, costs, unitSpend, budgetAlerts, addInvoice, decideInvoice, invoices, nextSeasonal, reserveMovements, addReserveMovement, sweepDueVendorSchedules };
