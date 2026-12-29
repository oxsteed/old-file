'use strict';

/**
 * Clinic Phase 6: follow-up reminders (goal_9dcda01bcd86).
 *
 * WhatsApp-first by design: the due list hands staff a wa.me link
 * for the patient's number with the message prefilled, they send
 * from the clinic's own phone, and mark the reminder sent with the
 * channel used. The record never pretends an automated send
 * happened; when a messaging rail exists, these rows are its queue.
 */

const crypto = require('crypto');
const db = require('../db');
const clinicService = require('./clinicService');

const { ClinicError } = clinicService;
const {
  requireMembership, encJson, decJson, assertUuid, assertDateString,
  clinicLocalDate,
} = clinicService._shared;

const REMINDER_WRITE_ROLES = Object.freeze(
  ['owner', 'admin', 'clinician', 'nurse', 'receptionist']);
const REMINDER_KINDS = Object.freeze(
  ['appointment', 'follow_up', 'medication', 'lab_result', 'custom']);
const CHANNELS = Object.freeze(['whatsapp', 'phone_call', 'in_person']);

function reminderView(row) {
  const payload = row.message_encrypted
    ? decJson(row.message_encrypted, 'identity',
      'clinic_reminders', 'message_encrypted', row.id) || {}
    : {};
  const identity = row.identity_encrypted
    ? decJson(row.identity_encrypted, 'contact',
      'clinic_patients', 'identity_encrypted', row.patient_id) || {}
    : {};
  return {
    id: row.id,
    clinicId: row.clinic_id,
    patientId: row.patient_id,
    patientCode: row.patient_code || null,
    patientName: `${identity.firstName || ''} ${identity.lastName || ''}`.trim() || null,
    phone: identity.phone || null,
    visitId: row.visit_id,
    appointmentId: row.appointment_id,
    kind: row.kind,
    dueDate: row.due_date instanceof Date
      ? row.due_date.toISOString().slice(0, 10) : row.due_date,
    message: payload.message || null,
    status: row.status,
    channel: row.channel,
    sentAt: row.sent_at,
    createdAt: row.created_at,
  };
}

const REMINDER_SELECT = `
  SELECT r.*, p.patient_code, p.identity_encrypted
    FROM clinic_reminders r
    JOIN clinic_patients p ON p.id = r.patient_id`;

async function createReminder(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(input?.patientId, 'patientId');
  await requireMembership(clinicId, actorUserId, REMINDER_WRITE_ROLES);
  const kind = input?.kind || 'follow_up';
  if (!REMINDER_KINDS.includes(kind)) {
    throw new ClinicError(400, 'Unknown reminder kind');
  }
  assertDateString(input?.dueDate, 'dueDate');
  if (input?.visitId) assertUuid(input.visitId, 'visitId');
  if (input?.appointmentId) assertUuid(input.appointmentId, 'appointmentId');
  const client = await db.connect();
  try {
    const today = await clinicLocalDate(client, clinicId);
    if (input.dueDate < today) {
      throw new ClinicError(400, 'A reminder cannot be due in the past');
    }
    const { rows: patients } = await client.query(
      `SELECT id FROM clinic_patients
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`,
      [input.patientId, clinicId]
    );
    if (!patients[0]) throw new ClinicError(404, 'Patient not found');
    const id = crypto.randomUUID();
    const messageEncrypted = input?.message
      ? encJson({ message: String(input.message).trim() }, 'identity',
        'clinic_reminders', 'message_encrypted', id)
      : null;
    const { rows } = await client.query(
      `INSERT INTO clinic_reminders
         (id, clinic_id, patient_id, visit_id, appointment_id, kind,
          due_date, message_encrypted, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [id, clinicId, input.patientId, input?.visitId || null,
        input?.appointmentId || null, kind, input.dueDate,
        messageEncrypted, actorUserId]
    );
    const { rows: full } = await client.query(
      `${REMINDER_SELECT} WHERE r.id = $1`, [rows[0].id]
    );
    return reminderView(full[0]);
  } finally {
    client.release();
  }
}

async function listDueReminders(clinicId, actorUserId, { days = 7 } = {}) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId);
  const span = Math.min(Math.max(Number(days) || 7, 1), 60);
  const client = await db.connect();
  try {
    const today = await clinicLocalDate(client, clinicId);
    const { rows } = await client.query(
      `${REMINDER_SELECT}
        WHERE r.clinic_id = $1 AND r.deleted_at IS NULL
          AND r.status = 'scheduled'
          AND r.due_date <= ($2::date + $3::int)
        ORDER BY r.due_date ASC, r.created_at ASC`,
      [clinicId, today, span]
    );
    return rows.map(reminderView);
  } finally {
    client.release();
  }
}

async function listPatientReminders(clinicId, actorUserId, patientId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(patientId, 'patientId');
  await requireMembership(clinicId, actorUserId);
  const { rows } = await db.query(
    `${REMINDER_SELECT}
      WHERE r.clinic_id = $1 AND r.patient_id = $2 AND r.deleted_at IS NULL
      ORDER BY r.due_date DESC
      LIMIT 50`,
    [clinicId, patientId]
  );
  return rows.map(reminderView);
}

async function transitionReminder(clinicId, actorUserId, reminderId, toStatus, extra) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(reminderId, 'reminderId');
  await requireMembership(clinicId, actorUserId, REMINDER_WRITE_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const sets = ['status = $1', 'updated_at = NOW()'];
    const params = [toStatus];
    if (extra?.channel) {
      params.push(extra.channel);
      sets.push(`channel = $${params.length}`);
      sets.push('sent_at = NOW()');
      params.push(actorUserId);
      sets.push(`sent_by_user_id = $${params.length}`);
    }
    params.push(reminderId, clinicId);
    const { rows } = await client.query(
      `UPDATE clinic_reminders SET ${sets.join(', ')}
        WHERE id = $${params.length - 1} AND clinic_id = $${params.length}
          AND deleted_at IS NULL AND status = 'scheduled'
        RETURNING id`,
      params
    );
    if (!rows[0]) {
      const { rows: existing } = await client.query(
        `SELECT id FROM clinic_reminders
          WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`,
        [reminderId, clinicId]
      );
      if (!existing[0]) throw new ClinicError(404, 'Reminder not found');
      throw new ClinicError(409, 'Reminder is no longer scheduled');
    }
    await client.query('COMMIT');
    const { rows: full } = await db.query(
      `${REMINDER_SELECT} WHERE r.id = $1`, [reminderId]
    );
    return reminderView(full[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function markReminderSent(clinicId, actorUserId, reminderId, input) {
  const channel = input?.channel || 'whatsapp';
  if (!CHANNELS.includes(channel)) {
    throw new ClinicError(400, 'Unknown channel');
  }
  return transitionReminder(clinicId, actorUserId, reminderId, 'sent', { channel });
}

async function markReminderDone(clinicId, actorUserId, reminderId) {
  return transitionReminder(clinicId, actorUserId, reminderId, 'done');
}

async function cancelReminder(clinicId, actorUserId, reminderId) {
  return transitionReminder(clinicId, actorUserId, reminderId, 'cancelled');
}

module.exports = {
  REMINDER_WRITE_ROLES,
  REMINDER_KINDS,
  CHANNELS,
  createReminder,
  listDueReminders,
  listPatientReminders,
  markReminderSent,
  markReminderDone,
  cancelReminder,
};
