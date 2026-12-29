'use strict';

/**
 * Staff-managed reminders; no automated delivery or external message body.
 * Contact disclosure is limited to the audited due-list workflow.
 */
const crypto = require('crypto');
const db = require('../db');
const clinicService = require('./clinicService');
const { ClinicError } = clinicService;
const { encJson, decJson, assertUuid, assertDateString, clinicLocalDate } = clinicService._shared;

const REMINDER_WRITE_ROLES = Object.freeze(['owner', 'admin', 'clinician', 'nurse', 'receptionist']);
const REMINDER_READ_ROLES = REMINDER_WRITE_ROLES;
const REMINDER_CLINICAL_ROLES = Object.freeze(['owner', 'admin', 'clinician', 'nurse']);
const REMINDER_KINDS = Object.freeze(['appointment', 'follow_up', 'medication', 'lab_result', 'custom']);
const CHANNELS = Object.freeze(['whatsapp', 'phone_call', 'in_person']);

// Hold the active membership stable throughout the same transaction as
// the scoped read/write and access audit. No role from the request body.
async function membership(client, clinicId, actorUserId, roles) {
  const { rows } = await client.query(
    `SELECT role FROM clinic_staff
       WHERE clinic_id=$1 AND user_id=$2 AND is_active=TRUE FOR SHARE`,
    [clinicId, actorUserId]);
  if (rows.length !== 1 || !roles.includes(rows[0].role)) {
    throw new ClinicError(403, 'Your clinic role cannot do this');
  }
  return rows[0];
}

async function transaction(clinicId, actorUserId, roles, work) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const member = await membership(client, clinicId, actorUserId, roles);
    const result = await work(client, member);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original failure */ }
    throw err;
  } finally {
    client.release();
  }
}

async function lockPatient(client, clinicId, patientId) {
  const { rows } = await client.query(
    `SELECT id FROM clinic_patients
      WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL AND merged_into_patient_id IS NULL
      FOR UPDATE`, [patientId, clinicId]);
  if (!rows[0]) throw new ClinicError(404, 'Patient not found');
}

// Scope all optional references to the active patient and clinic. Patient
// row is always locked first, matching delete/merge and sibling writers.
async function validateLinks(client, clinicId, patientId, visitId, appointmentId) {
  if (visitId != null) {
    const { rows } = await client.query(
      `SELECT id FROM clinic_visits WHERE id=$1 AND clinic_id=$2 AND patient_id=$3 AND deleted_at IS NULL FOR SHARE`,
      [visitId, clinicId, patientId]);
    if (!rows[0]) throw new ClinicError(404, 'Visit not found for this patient');
  }
  if (appointmentId != null) {
    const { rows } = await client.query(
      `SELECT id FROM clinic_appointments WHERE id=$1 AND clinic_id=$2 AND patient_id=$3 AND deleted_at IS NULL FOR SHARE`,
      [appointmentId, clinicId, patientId]);
    if (!rows[0]) throw new ClinicError(404, 'Appointment not found for this patient');
  }
}

function reminderView(row, { clinical = false, contact = false } = {}) {
  const payload = clinical && row.message_encrypted
    ? decJson(row.message_encrypted, 'identity', 'clinic_reminders', 'message_encrypted', row.id) || {}
    : {};
  const identity = contact && row.identity_encrypted
    ? decJson(row.identity_encrypted, 'contact', 'clinic_patients', 'identity_encrypted', row.patient_id) || {}
    : {};
  return {
    id: row.id, clinicId: row.clinic_id, patientId: row.patient_id,
    patientCode: row.patient_code || null,
    patientName: contact ? (`${identity.firstName || ''} ${identity.lastName || ''}`.trim() || null) : null,
    phone: contact ? (identity.phone || null) : null,
    visitId: row.visit_id, appointmentId: row.appointment_id,
    kind: row.kind,
    dueDate: row.due_date instanceof Date ? row.due_date.toISOString().slice(0, 10) : row.due_date,
    message: clinical ? (payload.message || null) : null,
    status: row.status, channel: row.channel, sentAt: row.sent_at, createdAt: row.created_at,
  };
}

// Read only exact active patient and same-clinic links, even before the
// composite FK migration is applied. A corrupted legacy row never reveals
// contact/clinical data or transitions into a delivery state.
const REMINDER_SCOPE = `
  JOIN clinic_patients p ON p.id=r.patient_id AND p.clinic_id=r.clinic_id
    AND p.deleted_at IS NULL AND p.merged_into_patient_id IS NULL
  WHERE r.deleted_at IS NULL
    AND (r.visit_id IS NULL OR EXISTS (SELECT 1 FROM clinic_visits v
      WHERE v.id=r.visit_id AND v.clinic_id=r.clinic_id AND v.patient_id=r.patient_id AND v.deleted_at IS NULL))
    AND (r.appointment_id IS NULL OR EXISTS (SELECT 1 FROM clinic_appointments a
      WHERE a.id=r.appointment_id AND a.clinic_id=r.clinic_id AND a.patient_id=r.patient_id AND a.deleted_at IS NULL))`;
const META_COLUMNS = `r.id,r.clinic_id,r.patient_id,r.visit_id,r.appointment_id,r.kind,
  r.due_date,r.status,r.channel,r.sent_at,r.created_at,p.patient_code`;

async function scopedReminder(client, clinicId, reminderId) {
  const { rows } = await client.query(
    `SELECT ${META_COLUMNS} FROM clinic_reminders r ${REMINDER_SCOPE}
       AND r.clinic_id=$1 AND r.id=$2`, [clinicId, reminderId]);
  if (!rows[0]) throw new ClinicError(404, 'Reminder not found');
  return reminderView(rows[0]);
}

// Audit every affected patient before any decryption. The log insert and
// disclosure are one transaction: if logging fails, no payload is returned.
// Action names distinguish contact disclosure from a clinical chart read.
async function reveal(client, clinicId, actorUserId, member, rows, { clinical, contact, action }) {
  const auditPatients = [...new Set(rows.map(r => r.patient_id))].sort();
  for (const patientId of auditPatients) {
    await client.query(
      `INSERT INTO clinic_access_log(clinic_id,patient_id,actor_user_id,actor_role,action)
       VALUES($1,$2,$3,$4,$5)`, [clinicId, patientId, actorUserId, member.role, action]);
  }
  return rows.map(row => reminderView(row, { clinical, contact }));
}

async function createReminder(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(input?.patientId, 'patientId');
  const kind = input?.kind || 'follow_up';
  if (!REMINDER_KINDS.includes(kind)) throw new ClinicError(400, 'Unknown reminder kind');
  assertDateString(input?.dueDate, 'dueDate');
  if (input?.visitId != null) assertUuid(input.visitId, 'visitId');
  if (input?.appointmentId != null) assertUuid(input.appointmentId, 'appointmentId');
  if (input?.message != null && typeof input.message !== 'string') {
    throw new ClinicError(400, 'Invalid reminder message');
  }
  const message = input?.message?.trim() || '';
  return transaction(clinicId, actorUserId, REMINDER_WRITE_ROLES, async (client, member) => {
    if (message && !REMINDER_CLINICAL_ROLES.includes(member.role)) {
      throw new ClinicError(403, 'Your clinic role cannot enter clinical reminder text');
    }
    const today = await clinicLocalDate(client, clinicId);
    if (input.dueDate < today) throw new ClinicError(400, 'A reminder cannot be due in the past');
    await lockPatient(client, clinicId, input.patientId);
    await validateLinks(client, clinicId, input.patientId, input.visitId, input.appointmentId);
    const id = crypto.randomUUID();
    const messageEncrypted = message
      ? encJson({ message }, 'identity', 'clinic_reminders', 'message_encrypted', id)
      : null;
    await client.query(
      `INSERT INTO clinic_reminders
        (id,clinic_id,patient_id,visit_id,appointment_id,kind,due_date,message_encrypted,created_by_user_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, clinicId, input.patientId, input.visitId ?? null, input.appointmentId ?? null,
        kind, input.dueDate, messageEncrypted, actorUserId]);
    // Mutations return operational metadata only, not a fresh disclosure.
    return scopedReminder(client, clinicId, id);
  });
}

async function listDueReminders(clinicId, actorUserId, { days = 7 } = {}) {
  assertUuid(clinicId, 'clinicId');
  const span = Math.trunc(Math.min(Math.max(Number(days) || 7, 1), 60));
  return transaction(clinicId, actorUserId, REMINDER_READ_ROLES, async (client, member) => {
    const today = await clinicLocalDate(client, clinicId);
    const clinical = REMINDER_CLINICAL_ROLES.includes(member.role);
    // Lock patients in deterministic id order, so disclosure cannot race
    // chart tombstone/merge. Never select clinical ciphertext for front desk.
    const { rows } = await client.query(
      `SELECT ${META_COLUMNS},p.identity_encrypted${clinical ? ',r.message_encrypted' : ''}
         FROM clinic_reminders r ${REMINDER_SCOPE}
           AND r.clinic_id=$1 AND r.status='scheduled' AND r.due_date <= ($2::date + $3::int)
         ORDER BY p.id,r.id FOR SHARE OF p`, [clinicId, today, span]);
    rows.sort((a,b) => new Date(a.due_date)-new Date(b.due_date) || new Date(a.created_at)-new Date(b.created_at));
    return reveal(client, clinicId, actorUserId, member, rows,
      { clinical, contact:true, action:clinical ? 'reminder_due_clinical' : 'reminder_due_contact' });
  });
}

async function listPatientReminders(clinicId, actorUserId, patientId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(patientId, 'patientId');
  return transaction(clinicId, actorUserId, REMINDER_READ_ROLES, async (client, member) => {
    const clinical = REMINDER_CLINICAL_ROLES.includes(member.role);
    const { rows } = await client.query(
      `SELECT ${META_COLUMNS}${clinical ? ',r.message_encrypted' : ''}
         FROM clinic_reminders r ${REMINDER_SCOPE}
           AND r.clinic_id=$1 AND r.patient_id=$2
         ORDER BY r.due_date DESC,r.id LIMIT 50 FOR SHARE OF p`, [clinicId, patientId]);
    return reveal(client, clinicId, actorUserId, member, rows,
      { clinical, contact:false, action:clinical ? 'reminder_chart_clinical' : 'reminder_chart_metadata' });
  });
}

async function transitionReminder(clinicId, actorUserId, reminderId, toStatus, extra) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(reminderId, 'reminderId');
  return transaction(clinicId, actorUserId, REMINDER_WRITE_ROLES, async client => {
    // Discover only the parent id, then lock the active patient before
    // acquiring the reminder lock. Re-read exact parent after waiting;
    // merge/deletion is never allowed to redirect an in-flight action.
    const { rows: parent } = await client.query(
      `SELECT patient_id FROM clinic_reminders
         WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL`, [reminderId, clinicId]);
    if (!parent[0]) throw new ClinicError(404, 'Reminder not found');
    const patientId = parent[0].patient_id;
    await lockPatient(client, clinicId, patientId);
    const { rows: locked } = await client.query(
      `SELECT patient_id,visit_id,appointment_id,status FROM clinic_reminders
         WHERE id=$1 AND clinic_id=$2 AND patient_id=$3 AND deleted_at IS NULL FOR UPDATE`,
      [reminderId, clinicId, patientId]);
    if (!locked[0]) throw new ClinicError(404, 'Reminder not found');
    if (locked[0].status !== 'scheduled') throw new ClinicError(409, 'Reminder is no longer scheduled');
    await validateLinks(client, clinicId, patientId, locked[0].visit_id, locked[0].appointment_id);
    const { rows } = await client.query(
      `UPDATE clinic_reminders SET status=$1, updated_at=NOW(),
          channel=CASE WHEN $2::text IS NULL THEN channel ELSE $2 END,
          sent_at=CASE WHEN $2::text IS NULL THEN sent_at ELSE NOW() END,
          sent_by_user_id=CASE WHEN $2::text IS NULL THEN sent_by_user_id ELSE $3 END
        WHERE id=$4 AND clinic_id=$5 AND patient_id=$6 AND deleted_at IS NULL AND status='scheduled'
        RETURNING id`,
      [toStatus, extra?.channel || null, actorUserId, reminderId, clinicId, patientId]);
    if (!rows[0]) throw new ClinicError(409, 'Reminder is no longer scheduled');
    return scopedReminder(client, clinicId, reminderId);
  });
}

async function markReminderSent(clinicId, actorUserId, reminderId, input) {
  const channel = input?.channel || 'whatsapp';
  if (!CHANNELS.includes(channel)) throw new ClinicError(400, 'Unknown channel');
  return transitionReminder(clinicId, actorUserId, reminderId, 'sent', { channel });
}
async function markReminderDone(clinicId, actorUserId, reminderId) {
  return transitionReminder(clinicId, actorUserId, reminderId, 'done');
}
async function cancelReminder(clinicId, actorUserId, reminderId) {
  return transitionReminder(clinicId, actorUserId, reminderId, 'cancelled');
}
module.exports = { REMINDER_WRITE_ROLES, REMINDER_READ_ROLES, REMINDER_CLINICAL_ROLES,
  REMINDER_KINDS, CHANNELS, createReminder, listDueReminders, listPatientReminders,
  markReminderSent, markReminderDone, cancelReminder };
