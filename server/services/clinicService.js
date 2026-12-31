'use strict';

/**
 * Clinic module service layer (Phase 1: clinics, staff, patients, visits,
 * walk-in queue). Goal goal_9dcda01bcd86.
 *
 * Privacy contract: patient identity/contact and clinical free text are
 * stored only as envelope ciphertext (utils/encryption) and looked up
 * through HMAC blind indexes (utils/blindIndex). No function in this
 * module reads or writes a plaintext patient name, phone, or note.
 * Encryption fails closed: without key material the platform keyring
 * throws, and registration surfaces that error instead of storing
 * plaintext.
 */

const crypto = require('crypto');
const db = require('../db');
const { encrypt, decrypt } = require('../utils/encryption');
const { blindIndex } = require('../utils/blindIndex');
const { normalizeHaitiPhone } = require('../utils/haitiPhone');
const { beginReceipt,finishReceipt }=require('./clinicMutationReceipt');

const CLINIC_ROLES = Object.freeze([
  'owner', 'admin', 'clinician', 'nurse', 'receptionist',
  'pharmacist', 'cashier', 'lab',
]);
// Roles allowed to write clinical content (encounter notes, vitals).
const CLINICAL_WRITE_ROLES = Object.freeze(['owner', 'admin', 'clinician', 'nurse']);
// Roles allowed to register patients and run the front desk / queue.
const FRONT_DESK_ROLES = Object.freeze([
  'owner', 'admin', 'clinician', 'nurse', 'receptionist',
]);

class ClinicError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Path and body ids arrive as strings; a malformed id is a client error
// (400), never a Postgres cast failure surfacing as a 500.
function assertUuid(value, label) {
  if (!UUID_RE.test(String(value || ''))) {
    throw new ClinicError(400, `Invalid ${label}`);
  }
  return String(value);
}

function assertDateString(value, label) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new ClinicError(400, `${label} must be a YYYY-MM-DD date`);
  }
  const parsed = new Date(`${text}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== text) {
    throw new ClinicError(400, `${label} must be a real calendar date`);
  }
  return text;
}

function encField(value, purpose, table, column, rowId) {
  if (value === null || value === undefined) return null;
  return encrypt(String(value), { purpose, table, column, rowId });
}

function encJson(obj, purpose, table, column, rowId) {
  if (obj === null || obj === undefined) return null;
  return encrypt(JSON.stringify(obj), { purpose, table, column, rowId });
}

function decJson(ciphertext, purpose, table, column, rowId) {
  if (!ciphertext) return null;
  try { return JSON.parse(decrypt(ciphertext, { purpose, table, column, rowId })); }
  catch (_) { throw new ClinicError(503,'Clinic record temporarily unavailable'); }
}

// Consistent lock order for every transaction: active clinic facility,
// active membership, sorted patient row(s), then child records. Take the
// clinic UPDATE lock directly for operations that advance its sequences or
// change settings; never upgrade a shared clinic lock while holding patients.
async function getMembership(clinicId, userId, client = db, { clinicWrite = false } = {}) {
  if (client !== db) {
    const {rows: clinics} = await client.query(
      `SELECT id FROM clinics WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL
        FOR ${clinicWrite ? 'UPDATE' : 'SHARE'}`, [clinicId]);
    if (!clinics[0]) return null;
    const {rows} = await client.query(
      `SELECT role FROM clinic_staff WHERE clinic_id=$1 AND user_id=$2 AND is_active=TRUE FOR SHARE`,
      [clinicId,userId]);
    return rows[0] || null;
  }
  const {rows}=await client.query(
    `SELECT s.role FROM clinic_staff s JOIN clinics c ON c.id=s.clinic_id
      WHERE s.clinic_id=$1 AND s.user_id=$2 AND s.is_active=TRUE AND c.is_active=TRUE AND c.deleted_at IS NULL`,
    [clinicId,userId]);
  return rows[0] || null;
}

async function requireMembership(clinicId, userId, roles, client = db, options) {
  const member = await getMembership(clinicId,userId,client,options);
  if (!member) throw new ClinicError(403,'Not a member of an active clinic');
  if (roles && !roles.includes(member.role)) throw new ClinicError(403,'Your clinic role cannot do this');
  return member;
}

async function withClinicTransaction(clinicId,actorUserId,roles,work,options) {
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    const member=await requireMembership(clinicId,actorUserId,roles,client,options);
    const result=await work(client,member);
    await client.query('COMMIT');
    return result;
  } catch(err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {client.release();}
}

/* ------------------------------------------------------------------ */
/* Clinics and staff                                                   */
/* ------------------------------------------------------------------ */

async function createClinic(ownerUserId, input) {
  const name = String(input?.name || '').trim();
  if (!name) throw new ClinicError(400, 'Clinic name is required');
  const currency = input?.defaultCurrency || 'HTG';
  if (!['HTG', 'USD'].includes(currency)) {
    throw new ClinicError(400, 'defaultCurrency must be HTG or USD');
  }
  // An invalid timezone would poison clinicLocalDate and break every
  // queue read and check-in for the clinic, so reject it up front.
  if (input?.timezone) {
    try {
      Intl.DateTimeFormat('en-US', { timeZone: String(input.timezone) });
    } catch {
      throw new ClinicError(400, 'Unknown timezone');
    }
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO clinics (owner_user_id, name, commune, department, default_currency, timezone)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'America/Port-au-Prince'))
       RETURNING id, name, commune, department, default_currency, timezone, created_at`,
      [ownerUserId, name, input.commune || null, input.department || null,
        currency, input.timezone || null]
    );
    const clinic = rows[0];
    await client.query(
      `INSERT INTO clinic_staff (clinic_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [clinic.id, ownerUserId]
    );
    await client.query('COMMIT');
    return clinic;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Correct the clinic's own settings after creation (remaining
// scope): name, location labels, default currency, timezone.
// Partial: only the fields sent change. The Credit rate keeps its
// own endpoint. Existing invoices and visit dates keep the values
// they were recorded under; the new defaults apply going forward.
async function updateClinicSettings(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, ['owner', 'admin']);
  const sets = [];
  const params = [];
  const push = (column, value) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (input?.name !== undefined) {
    const name = String(input.name || '').trim();
    if (!name) throw new ClinicError(400, 'Clinic name is required');
    push('name', name);
  }
  if (input?.commune !== undefined) {
    push('commune', input.commune ? String(input.commune).trim() : null);
  }
  if (input?.department !== undefined) {
    push('department', input.department ? String(input.department).trim() : null);
  }
  if (input?.defaultCurrency !== undefined) {
    if (!['HTG', 'USD'].includes(input.defaultCurrency)) {
      throw new ClinicError(400, 'defaultCurrency must be HTG or USD');
    }
    push('default_currency', input.defaultCurrency);
  }
  if (input?.timezone !== undefined) {
    try {
      Intl.DateTimeFormat('en-US', { timeZone: String(input.timezone) });
    } catch {
      throw new ClinicError(400, 'Unknown timezone');
    }
    push('timezone', String(input.timezone));
  }
  if (!sets.length) throw new ClinicError(400, 'Nothing to update');
  params.push(clinicId);
  return withClinicTransaction(clinicId,actorUserId,['owner','admin'],async client=>{
  const { rows } = await client.query(
    `UPDATE clinics SET ${sets.join(', ')}, updated_at = NOW()
      WHERE id = $${params.length} AND deleted_at IS NULL
      RETURNING id, name, commune, department, default_currency, timezone, created_at`,
    params
  );
  if (!rows[0]) throw new ClinicError(404, 'Clinic not found');
  return rows[0];
  },{clinicWrite:true});
}

// Transfer clinic ownership to another active staff member
// (remaining scope). Only the current owner can do this; the new
// owner must already work at the clinic. The previous owner stays
// on as admin, so nothing about daily access changes for them
// except the owner-only powers move.
async function transferClinicOwnership(clinicId, actorUserId, newOwnerUserId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(newOwnerUserId, 'newOwnerUserId');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT owner_user_id FROM clinics
        WHERE id = $1 AND is_active=TRUE AND deleted_at IS NULL FOR UPDATE`,
      [clinicId]
    );
    if (!rows[0]) throw new ClinicError(404, 'Clinic not found');
    await requireMembership(clinicId,actorUserId,['owner'],client,{clinicWrite:true});
    if (rows[0].owner_user_id !== actorUserId) {
      throw new ClinicError(403, 'Only the clinic owner can transfer ownership');
    }
    if (newOwnerUserId === actorUserId) {
      throw new ClinicError(400, 'You already own this clinic');
    }
    const { rows: staff } = await client.query(
      `SELECT user_id FROM clinic_staff
        WHERE clinic_id = $1 AND user_id = $2 AND is_active = TRUE`,
      [clinicId, newOwnerUserId]
    );
    if (!staff[0]) {
      throw new ClinicError(409,
        'The new owner must be an active member of this clinic\u2019s staff');
    }
    await client.query(
      `UPDATE clinic_staff SET role = 'admin', updated_at = NOW()
        WHERE clinic_id = $1 AND user_id = $2`,
      [clinicId, actorUserId]
    );
    await client.query(
      `UPDATE clinic_staff SET role = 'owner', updated_at = NOW()
        WHERE clinic_id = $1 AND user_id = $2`,
      [clinicId, newOwnerUserId]
    );
    await client.query(
      `UPDATE clinics SET owner_user_id = $1, updated_at = NOW() WHERE id = $2`,
      [newOwnerUserId, clinicId]
    );
    await client.query('COMMIT');
    return { clinicId, ownerUserId: newOwnerUserId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listMyClinics(userId) {
  const { rows } = await db.query(
    `SELECT c.id, c.name, c.commune, c.department, c.default_currency,
            c.timezone, s.role
       FROM clinic_staff s
       JOIN clinics c ON c.id = s.clinic_id
      WHERE s.user_id = $1 AND s.is_active = TRUE AND c.is_active=TRUE AND c.deleted_at IS NULL
      ORDER BY c.created_at ASC`,
    [userId]
  );
  return rows;
}

async function resolveStaffTarget(input) {
  if (input?.userId) return assertUuid(input.userId, 'userId');
  if (input?.email) {
    const index = blindIndex('contact-email', 'email', String(input.email));
    const { rows } = await db.query(
      'SELECT id FROM users WHERE email_blind_index = $1 LIMIT 1',
      [index]
    );
    if (!rows[0]) {
      throw new ClinicError(404, 'No OxSteed account uses that email');
    }
    return rows[0].id;
  }
  throw new ClinicError(400, 'userId or email is required');
}

// Staff rules that keep a clinic's owner safe and roles honest:
// - The owner membership row can never be changed or deactivated through
//   this API (ownership transfer is a deliberate, separate act).
// - Nobody can grant the owner role here, and only the owner can grant
//   or change admin roles; an admin manages the working roles only.
// - Deactivation is the removal path: the row stays for audit, access
//   ends immediately because every check filters is_active.
async function guardStaffChange(client, clinicId, actor, targetUserId, nextRole) {
  const { rows } = await client.query(
    `SELECT role FROM clinic_staff WHERE clinic_id = $1 AND user_id = $2`,
    [clinicId, targetUserId]
  );
  const target = rows[0] || null;
  if (target?.role === 'owner') {
    throw new ClinicError(403, 'The clinic owner cannot be changed here');
  }
  if (nextRole === 'owner') {
    throw new ClinicError(403, 'The owner role cannot be granted here');
  }
  const touchesAdmin = nextRole === 'admin' || target?.role === 'admin';
  if (touchesAdmin && actor.role !== 'owner') {
    throw new ClinicError(403, 'Only the clinic owner manages admin roles');
  }
  return target;
}

// All staff-management mutations serialize on the same clinic row as
// ownership transfer, then re-read the actor and target under that lock.
async function withStaffMutation(clinicId, actorUserId, change) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id FROM clinics WHERE id = $1 AND is_active=TRUE AND deleted_at IS NULL FOR UPDATE`, [clinicId]);
    if (!rows[0]) throw new ClinicError(404, 'Clinic not found');
    const actor = await requireMembership(clinicId, actorUserId, ['owner', 'admin'], client);
    const result = await change(client, actor);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function addStaffMember(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, ['owner', 'admin']);
  if (!CLINIC_ROLES.includes(input?.role)) {
    throw new ClinicError(400, 'Unknown clinic role');
  }
  const targetUserId = await resolveStaffTarget(input || {});
  return withStaffMutation(clinicId, actorUserId, async (client, actor) => {
    await guardStaffChange(client, clinicId, actor, targetUserId, input.role);
    const { rows } = await client.query(
      `INSERT INTO clinic_staff (clinic_id, user_id, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (clinic_id, user_id)
       DO UPDATE SET role = EXCLUDED.role, is_active = TRUE, updated_at = NOW()
       RETURNING clinic_id, user_id, role, is_active`,
      [clinicId, targetUserId, input.role]
    );
    return rows[0];
  });
}

async function listStaff(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  return withClinicTransaction(clinicId,actorUserId,['owner','admin'],async client=>{
  const { rows } = await client.query(
    `SELECT s.clinic_id, s.user_id, s.role, s.is_active, s.created_at,
            u.first_name, u.last_name
       FROM clinic_staff s
       JOIN users u ON u.id = s.user_id
      WHERE s.clinic_id = $1
      ORDER BY (s.role = 'owner') DESC, s.created_at ASC`,
    [clinicId]
  );
  return rows.map((row) => ({
    clinicId: row.clinic_id,
    userId: row.user_id,
    role: row.role,
    isActive: row.is_active,
    firstName: row.first_name || null,
    lastName: row.last_name || null,
    createdAt: row.created_at,
  }));
  });
}

async function deactivateStaffMember(clinicId, actorUserId, targetUserId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(targetUserId, 'userId');
  return withStaffMutation(clinicId, actorUserId, async (client, actor) => {
    await guardStaffChange(client, clinicId, actor, targetUserId, null);
    const { rows } = await client.query(
      `UPDATE clinic_staff
          SET is_active = FALSE, updated_at = NOW()
        WHERE clinic_id = $1 AND user_id = $2 AND is_active = TRUE
        RETURNING clinic_id, user_id, role, is_active`,
      [clinicId, targetUserId]
    );
    if (!rows[0]) throw new ClinicError(404, 'Active staff member not found');
    return rows[0];
  });
}

/* ------------------------------------------------------------------ */
/* Patients                                                            */
/* ------------------------------------------------------------------ */

function validatePatientInput(input) {
  const firstName = String(input?.firstName || '').trim();
  const lastName = String(input?.lastName || '').trim();
  if (!firstName || !lastName) {
    throw new ClinicError(400, 'Patient first and last name are required');
  }
  const phone = input?.phone ? normalizeHaitiPhone(input.phone) : null;
  if (input?.phone && !phone) {
    throw new ClinicError(400, 'Phone must be a Haitian +509 number');
  }
  const secondaryPhone = input?.secondaryPhone
    ? normalizeHaitiPhone(input.secondaryPhone) : null;
  if (input?.secondaryPhone && !secondaryPhone) {
    throw new ClinicError(400, 'Secondary phone must be a Haitian +509 number');
  }
  const emergencyPhone = input?.emergencyContactPhone
    ? normalizeHaitiPhone(input.emergencyContactPhone) : null;
  if (input?.emergencyContactPhone && !emergencyPhone) {
    throw new ClinicError(400, 'Emergency contact phone must be a Haitian +509 number');
  }
  const sex = input?.sex || 'unknown';
  if (!['female', 'male', 'other', 'unknown'].includes(sex)) {
    throw new ClinicError(400, 'Unknown sex value');
  }
  let dateOfBirth = null;
  if (input?.dateOfBirth) {
    dateOfBirth = assertDateString(input.dateOfBirth, 'dateOfBirth');
    const today = new Date().toISOString().slice(0, 10);
    if (dateOfBirth > today) {
      throw new ClinicError(400, 'dateOfBirth cannot be in the future');
    }
  }
  let ageYears = null;
  if (input?.ageYears !== undefined && input?.ageYears !== null && input?.ageYears !== '') {
    ageYears = Number(input.ageYears);
    if (!Number.isInteger(ageYears) || ageYears < 0 || ageYears > 130) {
      throw new ClinicError(400, 'ageYears must be a whole number between 0 and 130');
    }
  }
  const bloodType = input?.bloodType || null;
  if (bloodType && !['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown']
    .includes(bloodType)) {
    throw new ClinicError(400, 'Unknown blood type');
  }
  return {
    identity: {
      firstName,
      lastName,
      phone,
      secondaryPhone,
      address: input?.address ? String(input.address).trim() : null,
      emergencyContactName: input?.emergencyContactName
        ? String(input.emergencyContactName).trim() : null,
      emergencyContactPhone: emergencyPhone,
    },
    clinicalProfile: {
      allergies: input?.allergies ? String(input.allergies).trim() : null,
      chronicConditions: input?.chronicConditions
        ? String(input.chronicConditions).trim() : null,
      notes: input?.notes ? String(input.notes).trim() : null,
    },
    sex,
    dateOfBirth,
    ageYears,
    bloodType,
  };
}

// Demographics are patient-linked sensitive information, even when closed
// enums or numeric. Existing contact envelope serves authorized front-desk
// intake/age projection. Blood type stays with the clinical-only profile.
const CONTACT_DEMOGRAPHICS=Object.freeze(['sex','dateOfBirth','ageYears']);
function contactPayload(v) {
  return {...v.identity,sex:v.sex,dateOfBirth:v.dateOfBirth,ageYears:v.ageYears};
}
function clinicalPayload(v) {
  return {...v.clinicalProfile,bloodType:v.bloodType};
}
function legacyContactDemographics(row) {
  return {sex:row.sex,dateOfBirth:row.date_of_birth instanceof Date
    ? row.date_of_birth.toISOString().slice(0,10):row.date_of_birth,ageYears:row.age_years};
}
function legacyContactPresent(row) {
  const old=legacyContactDemographics(row);
  return (old.sex!==null&&old.sex!==undefined&&old.sex!=='unknown')
    || old.dateOfBirth!=null || old.ageYears!=null;
}
function legacyDemographicsPresent(row) {
  return legacyContactPresent(row)||row.blood_type!=null;
}
function requireMigratedDemographics(row) {
  if(legacyDemographicsPresent(row))throw new ClinicError(409,'Legacy demographics require authenticated migration before editing');
}
function demographicEvidenceError() {return new ClinicError(503,'Clinic record temporarily unavailable');}
function readContactDemographics(row,identity) {
  if(!identity||typeof identity!=='object'||Array.isArray(identity))throw demographicEvidenceError();
  const embedded=CONTACT_DEMOGRAPHICS.filter(k=>Object.hasOwn(identity,k));
  if(embedded.length && (embedded.length!==CONTACT_DEMOGRAPHICS.length||legacyContactPresent(row)))throw demographicEvidenceError();
  const value=embedded.length?Object.fromEntries(CONTACT_DEMOGRAPHICS.map(k=>[k,identity[k]])):legacyContactDemographics(row);
  const sex=value.sex??'unknown',dob=value.dateOfBirth??null,age=value.ageYears??null;
  if(!['female','male','other','unknown'].includes(sex)|| (age!==null&&(!Number.isInteger(age)||age<0||age>130)))throw demographicEvidenceError();
  if(dob!==null){
    if(typeof dob!=='string')throw demographicEvidenceError();
    try{assertDateString(dob,'dateOfBirth');}catch(_){throw demographicEvidenceError();}
    if(dob>new Date().toISOString().slice(0,10))throw demographicEvidenceError();
  }
  // New envelopes include the full typed tuple, never undefined/null sex or
  // omitted data. Legacy null/unknown values are accepted read-only.
  if(embedded.length&&(value.sex!==sex||value.dateOfBirth!==dob||value.ageYears!==age))throw demographicEvidenceError();
  return {sex,dateOfBirth:dob,ageYears:age};
}
function readClinicalBloodType(row,profile) {
  if(!profile||typeof profile!=='object'||Array.isArray(profile))throw demographicEvidenceError();
  const embedded=Object.hasOwn(profile,'bloodType');
  if(embedded&&row.blood_type!=null)throw demographicEvidenceError();
  const value=embedded?profile.bloodType:row.blood_type??null;
  if(value!==null&&!['A+','A-','B+','B-','AB+','AB-','O+','O-','unknown'].includes(value))throw demographicEvidenceError();
  return value;
}

function patientView(row, includeClinical = true) {
  const identity = decJson(row.identity_encrypted, 'contact',
    'clinic_patients', 'identity_encrypted', row.id) ?? {};
  const clinical = includeClinical ? (decJson(row.clinical_profile_encrypted, 'identity',
    'clinic_patients', 'clinical_profile_encrypted', row.id) ?? {}) : {};
  const demographics=readContactDemographics(row,identity);
  return {
    id: row.id,
    clinicId: row.clinic_id,
    patientCode: row.patient_code,
    firstName: identity.firstName || null,
    lastName: identity.lastName || null,
    phone: identity.phone || null,
    secondaryPhone: identity.secondaryPhone || null,
    address: identity.address || null,
    emergencyContactName: identity.emergencyContactName || null,
    emergencyContactPhone: identity.emergencyContactPhone || null,
    allergies: clinical.allergies || null,
    chronicConditions: clinical.chronicConditions || null,
    notes: clinical.notes || null,
    mergedIntoPatientId: row.merged_into_patient_id || null,
    ...demographics,
    bloodType: includeClinical ? readClinicalBloodType(row,clinical) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function registerPatient(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  const membership = await requireMembership(clinicId, actorUserId, FRONT_DESK_ROLES);
  const v = validatePatientInput(input);
  if ((Object.values(v.clinicalProfile).some(Boolean) || (v.bloodType && v.bloodType !== 'unknown'))
      && !CLINICAL_WRITE_ROLES.includes(membership.role)) {
    throw new ClinicError(403, 'Only clinical staff can enter the clinical profile');
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const activeMembership = await requireMembership(clinicId,actorUserId,FRONT_DESK_ROLES,client,{clinicWrite:true});
    const seq = await client.query(
      `UPDATE clinics SET next_patient_seq = next_patient_seq + 1, updated_at = NOW()
        WHERE id = $1 AND is_active=TRUE AND deleted_at IS NULL
        RETURNING next_patient_seq - 1 AS seq`,
      [clinicId]
    );
    if (!seq.rows[0]) throw new ClinicError(404, 'Clinic not found');
    if ((Object.values(v.clinicalProfile).some(Boolean) || (v.bloodType && v.bloodType !== 'unknown'))
        && !CLINICAL_WRITE_ROLES.includes(activeMembership.role)) {
      throw new ClinicError(403, 'Only clinical staff can enter the clinical profile');
    }
    const patientCode = `P-${String(seq.rows[0].seq).padStart(5, '0')}`;
    // The row id is generated client-side so ciphertext can be bound to
    // it (AAD) before the insert.
    const { rows: idRows } = await client.query('SELECT gen_random_uuid() AS id');
    const patientId = idRows[0].id;
    const identityEncrypted = encJson(contactPayload(v), 'contact',
      'clinic_patients', 'identity_encrypted', patientId);
    const clinicalEncrypted = encJson(clinicalPayload(v), 'identity',
      'clinic_patients', 'clinical_profile_encrypted', patientId);
    const phoneIndex = v.identity.phone
      ? blindIndex('contact-phone', 'phone', v.identity.phone) : null;
    const { rows } = await client.query(
      `INSERT INTO clinic_patients
         (id, clinic_id, patient_code, identity_encrypted, phone_blind_index,
          clinical_profile_encrypted, sex, date_of_birth, age_years,
          blood_type, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [patientId, clinicId, patientCode, identityEncrypted, phoneIndex,
        clinicalEncrypted, 'unknown', null, null, null,
        actorUserId]
    );
    await writeAccess(client,clinicId,patientId,actorUserId,activeMembership.role,
      CLINICAL_WRITE_ROLES.includes(activeMembership.role)?'clinical_profile_create':'identity_create');
    const result=CLINICAL_WRITE_ROLES.includes(activeMembership.role)?patientView(rows[0]):lookupPatientView(rows[0]);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const IDENTITY_FIELDS = Object.freeze([
  'firstName', 'lastName', 'phone', 'secondaryPhone', 'address',
  'emergencyContactName', 'emergencyContactPhone',
]);
const PROFILE_FIELDS = Object.freeze(['allergies', 'chronicConditions', 'notes']);
const STRUCTURED_FIELDS = Object.freeze(['sex', 'dateOfBirth', 'ageYears', 'bloodType']);

// Patient correction path (review finding 1): demographics are corrected
// by the front desk, the standing clinical profile (allergies above all)
// by clinical staff. Fields merge into the current payloads, so learning
// an allergy during a visit updates the profile without touching the
// rest of the chart, and a phone change re-keys the blind index.
async function updatePatient(clinicId, actorUserId, patientId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(patientId, 'patientId');
  const membership = await requireMembership(clinicId, actorUserId);
  const touchesProfile = PROFILE_FIELDS.some((k) => input?.[k] !== undefined)
    || input?.bloodType !== undefined;
  const touchesIdentity = IDENTITY_FIELDS.some((k) => input?.[k] !== undefined)
    || STRUCTURED_FIELDS.some((k) => k !== 'bloodType' && input?.[k] !== undefined);
  if (!touchesProfile && !touchesIdentity) {
    throw new ClinicError(400, 'Nothing to update');
  }
  if (touchesProfile && !CLINICAL_WRITE_ROLES.includes(membership.role)) {
    throw new ClinicError(403, 'Only clinical staff can change the clinical profile');
  }
  if (touchesIdentity && !FRONT_DESK_ROLES.includes(membership.role)) {
    throw new ClinicError(403, 'Your clinic role cannot change patient demographics');
  }
  // Same merge discipline as the encounter (second review finding 1):
  // the read, merge, and write run under the patient row lock, so two
  // staff correcting the same chart at once cannot lose each other's
  // fields.
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const currentRole = await requireMembership(clinicId, actorUserId,
      touchesProfile ? CLINICAL_WRITE_ROLES : FRONT_DESK_ROLES, client);
    const { rows } = await client.query(
      `SELECT * FROM clinic_patients
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL AND merged_into_patient_id IS NULL
        FOR UPDATE`,
      [patientId, clinicId]
    );
    const row = rows[0];
    if (!row) throw new ClinicError(404, 'Patient not found');
    requireMigratedDemographics(row);
    if (touchesProfile) {
      const stored = decJson(row.clinical_profile_encrypted, 'identity', 'clinic_patients', 'clinical_profile_encrypted', row.id);
      if (Object.keys(stored || {}).some(key => !PROFILE_FIELDS.includes(key) && key!=='bloodType')) {
        throw new ClinicError(409, 'Unrecognized chart fields require clinician reconciliation');
      }
    }
    const current = patientView(row, touchesProfile);
  const merged = {
    firstName: current.firstName,
    lastName: current.lastName,
    phone: current.phone,
    secondaryPhone: current.secondaryPhone,
    address: current.address,
    emergencyContactName: current.emergencyContactName,
    emergencyContactPhone: current.emergencyContactPhone,
    allergies: current.allergies,
    chronicConditions: current.chronicConditions,
    notes: current.notes,
    sex: current.sex,
    dateOfBirth: current.dateOfBirth,
    ageYears: current.ageYears,
    bloodType: current.bloodType,
  };
  for (const key of [...IDENTITY_FIELDS, ...PROFILE_FIELDS, ...STRUCTURED_FIELDS]) {
    if (input?.[key] !== undefined) merged[key] = input[key];
  }
  const v = validatePatientInput(merged);
  const identityEncrypted = encJson(contactPayload(v), 'contact',
    'clinic_patients', 'identity_encrypted', patientId);
  const clinicalEncrypted = touchesProfile ? encJson(clinicalPayload(v), 'identity',
    'clinic_patients', 'clinical_profile_encrypted', patientId) : row.clinical_profile_encrypted;
  const phoneIndex = v.identity.phone
    ? blindIndex('contact-phone', 'phone', v.identity.phone) : null;
  const { rows: updated } = await client.query(
    `UPDATE clinic_patients
        SET identity_encrypted = $1, clinical_profile_encrypted = $2,
            phone_blind_index = $3, sex = $4, date_of_birth = $5,
            age_years = $6, blood_type = $7, updated_at = NOW()
      WHERE id = $8 AND clinic_id = $9
      RETURNING *`,
    [identityEncrypted, clinicalEncrypted, phoneIndex, 'unknown', null,
      null, null, patientId, clinicId]
  );
    await writeAccess(client, clinicId, patientId, actorUserId, currentRole.role, touchesProfile?'clinical_profile_update':'identity_update');
    const result=touchesProfile?patientView(updated[0]):lookupPatientView(updated[0]);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// The chart is the one read that reveals clinical content (profile
// and encounter), so it is scoped to the roles that work the chart
// (review finding 13) and every open is written to the access log
// (finding 14). Lookup and roster reads stay broader but never
// carry the clinical profile.
const CHART_READ_ROLES = Object.freeze([
  'owner', 'admin', 'clinician', 'nurse', 'receptionist',
]);

function lookupPatientView(row) {
  const view = patientView(row, false);
  delete view.allergies;
  delete view.chronicConditions;
  delete view.notes;
  delete view.bloodType;
  return view;
}

const PATIENT_ADMIN_ROLES = ['owner', 'admin'];

const PATIENT_HISTORY_TABLES = Object.freeze(['clinic_visits', 'clinic_appointments',
  'clinic_prescriptions', 'clinic_dispenses', 'clinic_lab_orders',
  'clinic_invoices', 'clinic_reminders']);

// Also exported for sibling services. All new history writers must hold
// this lock before selecting/locking their child records and inserting.
async function lockActivePatient(client, clinicId, patientId) {
  const { rows } = await client.query(
    `SELECT id, patient_code FROM clinic_patients
      WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL
        AND merged_into_patient_id IS NULL
      FOR UPDATE`, [patientId, clinicId]);
  if (!rows[0]) throw new ClinicError(404, 'Patient not found');
  return rows[0];
}

function reconciledPatientProfile(source, target) {
  const values = {};
  const conflicts = [];
  for (const key of [...IDENTITY_FIELDS, ...PROFILE_FIELDS, ...STRUCTURED_FIELDS]) {
    const unknown = (v) => v === null || v === undefined || v === ''
      || (['sex', 'bloodType'].includes(key) && v === 'unknown');
    const a = source[key], b = target[key];
    if (!unknown(a) && !unknown(b) && a !== b) conflicts.push(key);
    values[key] = unknown(b) ? a ?? b : b;
  }
  if (conflicts.length) {
    // Do not return values (PHI) in errors/logs. The authorized chart
    // editor must reconcile the conflicting fields before retrying.
    const err = new ClinicError(409,
      'Conflicting chart fields require clinician reconciliation before merging: ' + conflicts.join(', '));
    err.code = 'CLINIC_CHART_RECONCILIATION_REQUIRED';
    throw err;
  }
  return validatePatientInput(values);
}

// Delete a chart that was created by mistake (remaining scope).
// Fail-closed: a chart with any visit or invoice history is never
// deleted; the merge flow is the answer for real duplicates.
async function deletePatient(clinicId, actorUserId, patientId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(patientId, 'patientId');
  await requireMembership(clinicId, actorUserId, PATIENT_ADMIN_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId, actorUserId, PATIENT_ADMIN_ROLES, client);
    await lockActivePatient(client, clinicId, patientId);
    const { rows: chart } = await client.query(
      `SELECT * FROM clinic_patients WHERE id = $1 AND clinic_id = $2`, [patientId, clinicId]);
    requireMigratedDemographics(chart[0]);
    const view = patientView(chart[0]);
    if (PROFILE_FIELDS.some(key => view[key]) || (view.bloodType && view.bloodType !== 'unknown')) {
      throw new ClinicError(409, 'This chart contains standing clinical information. Merge it into the surviving chart instead of deleting it.');
    }
    const { rows: counts } = await client.query(
      `SELECT (${PATIENT_HISTORY_TABLES.map((table) =>
        `EXISTS (SELECT 1 FROM ${table} WHERE patient_id = $2)`).join(' OR ')}
        OR EXISTS (SELECT 1 FROM clinic_patients
          WHERE merged_into_patient_id = $2)
        OR NOT EXISTS (SELECT 1 FROM clinic_patients WHERE id = $2 AND clinic_id = $1)) AS has_history`,
      [clinicId, patientId]
    );
    if (counts[0].has_history) {
      throw new ClinicError(409, 'This chart has history or merged charts on record. Merge it into the surviving chart instead of deleting it.');
    }
    await client.query(
      `UPDATE clinic_patients SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [patientId]
    );
    await writeAccess(client,clinicId,patientId,actorUserId,actor.role,'patient_history_delete');
    await client.query('COMMIT');
    return { deleted: true, patientId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Merge a duplicate chart into the surviving chart (remaining
// scope): every clinical and money record moves to the survivor in
// one transaction, then the source soft-deletes with a pointer to
// the survivor. The access log keeps pointing at the source: those
// reads really happened on the source chart.
async function mergePatients(clinicId, actorUserId, sourcePatientId, targetPatientId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(sourcePatientId, 'sourcePatientId');
  assertUuid(targetPatientId, 'targetPatientId');
  if (sourcePatientId === targetPatientId) {
    throw new ClinicError(400, 'A chart cannot be merged into itself');
  }
  await requireMembership(clinicId, actorUserId, PATIENT_ADMIN_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const membership = await requireMembership(clinicId, actorUserId, PATIENT_ADMIN_ROLES, client);
    const { rows } = await client.query(
      `SELECT * FROM clinic_patients
        WHERE clinic_id = $1 AND id IN ($2, $3)
        ORDER BY id FOR UPDATE`,
      [clinicId, sourcePatientId, targetPatientId]
    );
    const source = rows.find((r) => r.id === sourcePatientId);
    const target = rows.find((r) => r.id === targetPatientId);
    if (!source || !target) throw new ClinicError(404, 'Patient not found');
    if (source.deleted_at || target.deleted_at || source.merged_into_patient_id || target.merged_into_patient_id) {
      throw new ClinicError(409, 'A deleted or already-merged chart cannot take part in a merge');
    }
    for (const row of [source, target]) {
      requireMigratedDemographics(row);
      const identity = decJson(row.identity_encrypted, 'contact', 'clinic_patients', 'identity_encrypted', row.id);
      const profile = decJson(row.clinical_profile_encrypted, 'identity', 'clinic_patients', 'clinical_profile_encrypted', row.id);
      if (Object.keys(identity || {}).some(key => !IDENTITY_FIELDS.includes(key) && !CONTACT_DEMOGRAPHICS.includes(key))
          || Object.keys(profile || {}).some(key => !PROFILE_FIELDS.includes(key) && key!=='bloodType')) {
        throw new ClinicError(409, 'Unrecognized chart fields require clinician reconciliation before merging');
      }
    }
    const v = reconciledPatientProfile(patientView(source), patientView(target));
    const { rows: scope } = await client.query(
      `SELECT (${PATIENT_HISTORY_TABLES.map(table =>
        `EXISTS (SELECT 1 FROM ${table} WHERE patient_id IN ($2, $3) AND clinic_id <> $1)`).join(' OR ')}
        OR EXISTS (SELECT 1 FROM clinic_patients
          WHERE merged_into_patient_id IN ($2, $3) AND clinic_id <> $1)) AS inconsistent_scope`,
      [clinicId, sourcePatientId, targetPatientId]);
    if (scope[0].inconsistent_scope) throw new ClinicError(409, 'Inconsistent chart history requires reconciliation');
    const identity = encJson(contactPayload(v), 'contact', 'clinic_patients', 'identity_encrypted', targetPatientId);
    const profile = encJson(clinicalPayload(v), 'identity', 'clinic_patients', 'clinical_profile_encrypted', targetPatientId);
    const phoneIndex = v.identity.phone ? blindIndex('contact-phone', 'phone', v.identity.phone) : null;
    await client.query(
      `UPDATE clinic_patients SET identity_encrypted = $1, clinical_profile_encrypted = $2,
        phone_blind_index = $3, sex = $4, date_of_birth = $5, age_years = $6, blood_type = $7, updated_at = NOW()
        WHERE id = $8 AND clinic_id = $9`,
      [identity, profile, phoneIndex, 'unknown', null, null, null, targetPatientId, clinicId]);
    const moved = {};
    for (const table of PATIENT_HISTORY_TABLES) {
      const result = await client.query(
        `UPDATE ${table} SET patient_id = $1
          WHERE clinic_id = $2 AND patient_id = $3`,
        [targetPatientId, clinicId, sourcePatientId]
      );
      moved[table.replace('clinic_', '')] = result.rowCount;
    }
    await client.query(
      `UPDATE clinic_patients SET merged_into_patient_id = $1, updated_at = NOW()
        WHERE clinic_id = $2 AND merged_into_patient_id = $3`,
      [targetPatientId, clinicId, sourcePatientId]);
    await client.query(
      `UPDATE clinic_patients
          SET deleted_at = NOW(), merged_into_patient_id = $1, updated_at = NOW()
        WHERE id = $2`,
      [targetPatientId, sourcePatientId]
    );
    await writeAccess(client, clinicId, sourcePatientId, actorUserId, membership.role, 'chart_merge_source');
    await writeAccess(client, clinicId, targetPatientId, actorUserId, membership.role, 'chart_merge_target');
    await client.query('COMMIT');
    return { merged: true, sourcePatientId, targetPatientId, moved };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const PATIENT_IDENTITY_COLUMNS = `id,clinic_id,patient_code,identity_encrypted,sex,date_of_birth,
  age_years,merged_into_patient_id,created_at,updated_at`;
const VISIT_METADATA_COLUMNS = `id,clinic_id,patient_id,visit_date,queue_token,visit_type,status,
  clinician_user_id,checked_in_at,started_at,completed_at`;

async function chartDisclosure(clinicId, actorUserId, patientId, action, work) {
  // Reject unauthorized callers before looking up the chart, and recheck
  // the exact actor under the patient and membership row locks. Audit and
  // response commit together: audit failure means no disclosure.
  await requireMembership(clinicId, actorUserId, CHART_READ_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const staff = await requireMembership(clinicId,actorUserId,CHART_READ_ROLES,client);
    const { rows: active } = await client.query(
      `SELECT id FROM clinic_patients WHERE id=$1 AND clinic_id=$2
        AND deleted_at IS NULL AND merged_into_patient_id IS NULL FOR SHARE`, [patientId,clinicId]);
    if (!active[0]) throw new ClinicError(404,'Patient not found');
    const clinical = CLINICAL_WRITE_ROLES.includes(staff.role);
    await writeAccess(client,clinicId,patientId,actorUserId,staff.role,
      clinical ? action.clinical : action.metadata);
    const result = await work(client,clinical);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }
}

async function getPatient(clinicId, actorUserId, patientId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(patientId, 'patientId');
  return chartDisclosure(clinicId,actorUserId,patientId,
    {clinical:'chart_open',metadata:'chart_identity_read'},async(client,clinical)=>{
      const {rows}=await client.query(
        `SELECT ${clinical ? '*' : PATIENT_IDENTITY_COLUMNS} FROM clinic_patients
          WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL`, [patientId,clinicId]);
      if(!rows[0]) throw new ClinicError(404,'Patient not found');
      return clinical ? patientView(rows[0]) : lookupPatientView(rows[0]);
    });
}

// Only server-chosen bounded event labels. No client-supplied reason,
// raw content, search term, phone or ciphertext is accepted into the audit.
const CLINIC_AUDIT_ACTIONS=Object.freeze([
  'clinical_profile_create','clinical_profile_update','identity_create','identity_update','chart_merge_source','chart_merge_target',
  'chart_open','chart_identity_read','visit_history_read','visit_history_metadata','visit_transition_clinical','visit_encounter_update',
  'visit_checkin_clinical','appointment_read','appointment_metadata_read','appointment_reason_recorded','appointment_reason_handoff',
  'patient_phone_lookup','patient_code_lookup','patient_merge_pointer_lookup','patient_roster_read','patient_history_delete',
  'reminder_due_clinical','reminder_due_contact','reminder_chart_clinical','reminder_chart_metadata',
  'lab_result_read','lab_order_create','lab_collect','lab_result_write','lab_amend','lab_cancel',
  'dispense_recorded','dispense_replay_read','dispense_operation_read','payment_recorded','payment_replay_read','payment_operation_read'
]);
async function writeAccess(client,clinicId,patientId,actorUserId,actorRole,action) {
  if (!CLINIC_AUDIT_ACTIONS.includes(action)||!CLINIC_ROLES.includes(actorRole))
    throw new ClinicError(500,'Clinic access audit unavailable');
  try {
    await client.query(
      `INSERT INTO clinic_access_log(clinic_id,patient_id,actor_user_id,actor_role,action)
       VALUES($1,$2,$3,$4,$5)`,[clinicId,patientId,actorUserId,actorRole,action]);
  } catch (_) { throw new ClinicError(503,'Clinic access audit unavailable'); }
}

async function auditPatients(client,clinicId,actorUserId,actor,rows,action) {
  for(const patientId of [...new Set(rows.map(r=>r.id))].sort())
    await writeAccess(client,clinicId,patientId,actorUserId,actor.role,action);
}
async function listPatientAccessLog(clinicId, actorUserId, patientId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(patientId, 'patientId');
  return withClinicTransaction(clinicId,actorUserId,['owner','admin'],async client=>{
  const { rows } = await client.query(
    `SELECT l.id, l.action, l.actor_role, l.actor_user_id, l.created_at,
            u.first_name, u.last_name
       FROM clinic_access_log l
       JOIN clinic_patients p ON p.id=l.patient_id AND p.clinic_id=l.clinic_id
       LEFT JOIN users u ON u.id = l.actor_user_id
      WHERE l.clinic_id = $1 AND l.patient_id = $2
      ORDER BY l.created_at DESC
      LIMIT 100`,
    [clinicId, patientId]
  );
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    actorRole: row.actor_role,
    actorUserId: row.actor_user_id,
    actorName: `${row.first_name || ''} ${row.last_name || ''}`.trim() || null,
    createdAt: row.created_at,
  }));
  });
}

// Non-front-desk operational lookup roles need a patient match, not the
// patient's contact information, family contacts, demographics or chart.
function patientMatch(row,frontDesk=false) {
  const identity=decJson(row.identity_encrypted,'contact','clinic_patients','identity_encrypted',row.id)??{};
  if(!identity||typeof identity!=='object'||Array.isArray(identity))throw demographicEvidenceError();
  return {id:row.id,clinicId:row.clinic_id,patientCode:row.patient_code,
    firstName:identity.firstName||null,lastName:identity.lastName||null,mergedIntoPatientId:null,
    ...(frontDesk?{phone:identity.phone||null,ageYears:readContactDemographics(row,identity).ageYears}: {})};
}
function lookupForRole(row,role) {
  return patientMatch(row, FRONT_DESK_ROLES.includes(role));
}

async function findPatientByPhone(clinicId,actorUserId,phoneInput) {
  assertUuid(clinicId,'clinicId');
  const phone=normalizeHaitiPhone(phoneInput);
  if(!phone) throw new ClinicError(400,'Phone must be a Haitian +509 number');
  return withClinicTransaction(clinicId,actorUserId,CLINIC_ROLES,async(client,actor)=>{
    const index=blindIndex('contact-phone','phone',phone);
    const full=FRONT_DESK_ROLES.includes(actor.role);
    const {rows}=await client.query(
      `SELECT id,clinic_id,patient_code,identity_encrypted,created_at${full?',sex,date_of_birth,age_years':''} FROM clinic_patients
        WHERE clinic_id=$1 AND phone_blind_index=$2 AND deleted_at IS NULL AND merged_into_patient_id IS NULL
        ORDER BY id FOR SHARE`,[clinicId,index]);
    await auditPatients(client,clinicId,actorUserId,actor,rows,'patient_phone_lookup');
    rows.sort((a,b)=>new Date(a.created_at)-new Date(b.created_at));
    return rows.map(row=>lookupForRole(row,actor.role));
  });
}

async function findPatientByCode(clinicId,actorUserId,code) {
  assertUuid(clinicId,'clinicId');
  const patientCode=String(code||'').trim().toUpperCase();
  if(!patientCode||patientCode.length>64) throw new ClinicError(400,'Invalid patient code');
  return withClinicTransaction(clinicId,actorUserId,CLINIC_ROLES,async(client,actor)=>{
    const full=FRONT_DESK_ROLES.includes(actor.role);
    const {rows}=await client.query(
      `SELECT id,clinic_id,patient_code,identity_encrypted${full?',sex,date_of_birth,age_years':''} FROM clinic_patients
        WHERE clinic_id=$1 AND patient_code=$2 AND deleted_at IS NULL AND merged_into_patient_id IS NULL FOR SHARE`,
      [clinicId,patientCode]);
    if(rows[0]) {
      await auditPatients(client,clinicId,actorUserId,actor,rows,'patient_code_lookup');
      return lookupForRole(rows[0],actor.role);
    }
    // Tombstone lookup discloses only the old code and exact surviving
    // chart pointer; never decrypt a deleted chart or return its identity.
    const {rows:hints}=await client.query(
      `SELECT id,merged_into_patient_id FROM clinic_patients WHERE clinic_id=$1 AND patient_code=$2
        AND deleted_at IS NOT NULL AND merged_into_patient_id IS NOT NULL`,[clinicId,patientCode]);
    if(!hints[0]) throw new ClinicError(404,'Patient not found');
    // Merge locks the active survivor before updating old pointers. Read
    // the same order to avoid an old-source/survivor lock inversion.
    const {rows:target}=await client.query(
      `SELECT id FROM clinic_patients WHERE id=$1 AND clinic_id=$2
        AND deleted_at IS NULL AND merged_into_patient_id IS NULL FOR SHARE`,[hints[0].merged_into_patient_id,clinicId]);
    if(!target[0]) throw new ClinicError(404,'Patient not found');
    const {rows:merged}=await client.query(
      `SELECT id,clinic_id,patient_code,merged_into_patient_id FROM clinic_patients
        WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NOT NULL AND merged_into_patient_id=$3 FOR SHARE`,
      [hints[0].id,clinicId,target[0].id]);
    if(!merged[0]) throw new ClinicError(404,'Patient not found');
    await auditPatients(client,clinicId,actorUserId,actor,merged,'patient_merge_pointer_lookup');
    const row=merged[0];
    return {id:row.id,clinicId:row.clinic_id,patientCode:row.patient_code,mergedIntoPatientId:row.merged_into_patient_id};
  });
}

async function listPatients(clinicId,actorUserId,{limit=50,offset=0,after=null}={}) {
  if(after) assertUuid(after,'after');
  assertUuid(clinicId,'clinicId');
  const safeLimit=Math.trunc(Math.min(Math.max(Number(limit)||50,1),200));
  const safeOffset=Math.trunc(Math.max(Number(offset)||0,0));
  return withClinicTransaction(clinicId,actorUserId,FRONT_DESK_ROLES,async(client,actor)=>{
    // Select a bounded page of IDs, then lock the page in stable id order.
    const {rows}=await client.query(
      `SELECT id,clinic_id,patient_code,identity_encrypted,created_at,(created_at AT TIME ZONE 'UTC')::text AS created_order,sex,date_of_birth,age_years FROM clinic_patients
        WHERE id IN(SELECT id FROM clinic_patients WHERE clinic_id=$1 AND deleted_at IS NULL AND merged_into_patient_id IS NULL
          AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM clinic_patients anchor WHERE anchor.clinic_id=$1 AND anchor.id=$4 AND (clinic_patients.created_at<anchor.created_at OR (clinic_patients.created_at=anchor.created_at AND clinic_patients.id>anchor.id))))
          ORDER BY created_at DESC,id LIMIT $2 OFFSET $3)
          AND clinic_id=$1 AND deleted_at IS NULL AND merged_into_patient_id IS NULL
        ORDER BY id FOR SHARE`,[clinicId,safeLimit,after?0:safeOffset,after]);
    await auditPatients(client,clinicId,actorUserId,actor,rows,'patient_roster_read');
    rows.sort((a,b)=>b.created_order.localeCompare(a.created_order)||a.id.localeCompare(b.id));
    return rows.map(r=>patientMatch(r,true));
  });
}

/* ------------------------------------------------------------------ */
/* Visits and the walk-in queue                                        */
/* ------------------------------------------------------------------ */

const VITALS_KEYS = Object.freeze([
  'temperatureC', 'bpSystolic', 'bpDiastolic', 'pulseBpm', 'respRate',
  'spo2Pct', 'weightKg', 'heightCm', 'glucoseMgDl',
]);

// Plausible human ranges (review finding 10): a value outside these is
// a typo, not a measurement, and a medical record must refuse it loudly
// instead of storing dangerous nonsense.
const VITALS_RANGES = Object.freeze({
  temperatureC: [25, 45],
  bpSystolic: [40, 300],
  bpDiastolic: [20, 200],
  pulseBpm: [20, 250],
  respRate: [2, 80],
  spo2Pct: [1, 100],
  weightKg: [0.5, 500],
  heightCm: [20, 280],
  glucoseMgDl: [10, 900],
});

function sanitizeVitals(vitals) {
  if (!vitals || typeof vitals !== 'object') return {};
  const out = {};
  for (const key of VITALS_KEYS) {
    const value = vitals[key];
    if (value === null || value === undefined || value === '') continue;
    const num = Number(value);
    if (!Number.isFinite(num)) {
      throw new ClinicError(400, `Vital ${key} must be a number`);
    }
    const [min, max] = VITALS_RANGES[key];
    if (num < min || num > max) {
      throw new ClinicError(400, `Vital ${key} must be between ${min} and ${max}`);
    }
    out[key] = num;
  }
  return out;
}

// Stored vital values must be the exact numeric schema. Unlike intake,
// no coercion, unknown keys or invalid values are accepted on read.
function storedVitals(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ClinicError(503,'Clinic record temporarily unavailable');
  const keys=Object.keys(value);
  for (const key of keys) {
    if (!Object.hasOwn(VITALS_RANGES,key) || typeof value[key] !== 'number'
      || !Number.isFinite(value[key]) || value[key] < VITALS_RANGES[key][0] || value[key] > VITALS_RANGES[key][1])
      throw new ClinicError(503,'Clinic record temporarily unavailable');
  }
  return value;
}

function decodeVisitEncounter(row,visitId=row.id) {
  const decoded=decJson(row.encounter_encrypted,'identity','clinic_visits','encounter_encrypted',visitId);
  const encounter=decoded===null?{}:decoded;
  if (!encounter || typeof encounter!=='object' || Array.isArray(encounter))
    throw new ClinicError(503,'Clinic record temporarily unavailable');
  const legacy=storedVitals(row.vitals);
  if (Object.hasOwn(encounter,'vitals')) {
    // Any two sources are ambiguous, even when their numeric values
    // happen to match. Never silently prefer or combine them.
    if (Object.keys(legacy).length) throw new ClinicError(503,'Clinic record temporarily unavailable');
    return {encounter,vitals:storedVitals(encounter.vitals),legacyPresent:false};
  }
  // Read compatibility for a legacy encounter before approved backfill.
  // The additive migration blocks launch until the legacy column is empty.
  return {encounter,vitals:legacy,legacyPresent:Object.keys(legacy).length>0};
}

// The clinic's local calendar date (clinic timezone), used for the
// visit day and the daily queue token sequence.
async function clinicLocalDate(client, clinicId) {
  const { rows } = await client.query(
    `SELECT (NOW() AT TIME ZONE c.timezone)::date::text AS local_date
       FROM clinics c WHERE c.id = $1 AND c.is_active=TRUE AND c.deleted_at IS NULL`,
    [clinicId]
  );
  if (!rows[0]) throw new ClinicError(404, 'Clinic not found');
  return rows[0].local_date;
}

async function checkInVisit(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(input?.patientId, 'patientId');
  await requireMembership(clinicId, actorUserId, FRONT_DESK_ROLES);
  if (!input?.patientId) throw new ClinicError(400, 'patientId is required');
  const visitType = input.visitType || 'walk_in';
  if (!['walk_in', 'appointment', 'follow_up', 'emergency'].includes(visitType)) {
    throw new ClinicError(400, 'Unknown visit type');
  }
  const vitals = sanitizeVitals(input.vitals);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor = await requireMembership(clinicId, actorUserId, FRONT_DESK_ROLES, client);
    await lockActivePatient(client, clinicId, input.patientId);
    // A second open visit for the same patient on the same day is
    // almost always a desk mistake (second review, remaining scope):
    // refuse it with the existing visit named, unless staff confirm
    // the patient really is being seen twice.
    if (input.allowDuplicate !== true) {
      const today = await clinicLocalDate(client, clinicId);
      const { rows: open } = await client.query(
        `SELECT id, queue_token FROM clinic_visits
          WHERE clinic_id = $1 AND patient_id = $2 AND visit_date = $3
            AND status IN ('waiting', 'in_consultation')
          ORDER BY queue_token LIMIT 1`,
        [clinicId, input.patientId, today]
      );
      if (open[0]) {
        const err = new ClinicError(409,
          'This patient already has an open visit today');
        err.code = 'DUPLICATE_CHECKIN';
        err.details = {
          visitId: open[0].id,
          tokenNumber: open[0].queue_token,
        };
        throw err;
      }
    }
    const visit = await insertVisit(client, clinicId, actorUserId, {
      patientId: input.patientId,
      visitType,
      chiefComplaint: input.chiefComplaint,
      vitals,
      clinicalResponse: CLINICAL_WRITE_ROLES.includes(actor.role),
    });
    if(CLINICAL_WRITE_ROLES.includes(actor.role)) await writeAccess(client,clinicId,input.patientId,actorUserId,actor.role,'visit_checkin_clinical');
    await client.query('COMMIT');
    return visit;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// The visit insert itself, on the caller's transaction: checkInVisit
// wraps it alone; arriveAppointment wraps it with the appointment
// status change so the two land or fail together (second review
// finding 5).
async function insertVisit(client, clinicId, actorUserId, { patientId, visitType, chiefComplaint, vitals, clinicalResponse = true }) {
  await lockActivePatient(client, clinicId, patientId);
  const visitDate = await clinicLocalDate(client, clinicId);
  const token = await client.query(
    `INSERT INTO clinic_daily_counters (clinic_id, counter_date, last_token)
     VALUES ($1, $2, 1)
     ON CONFLICT (clinic_id, counter_date)
     DO UPDATE SET last_token = clinic_daily_counters.last_token + 1
     RETURNING last_token`,
    [clinicId, visitDate]
  );
  const { rows: idRows } = await client.query('SELECT gen_random_uuid() AS id');
  const visitId = idRows[0].id;
  const measures=storedVitals(vitals||{});
  const encounter = chiefComplaint || Object.keys(measures).length
    ? {...(chiefComplaint?{chiefComplaint:String(chiefComplaint).trim()}:{}),vitals:measures} : null;
  const encounterEncrypted = encJson(encounter, 'identity',
    'clinic_visits', 'encounter_encrypted', visitId);
  const { rows } = await client.query(
    `INSERT INTO clinic_visits
       (id, clinic_id, patient_id, visit_date, queue_token, visit_type,
        encounter_encrypted, vitals, checked_in_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
     RETURNING ${clinicalResponse ? '*' : VISIT_METADATA_COLUMNS}`,
    [visitId, clinicId, patientId, visitDate, token.rows[0].last_token,
      visitType, encounterEncrypted, '{}', actorUserId]
  );
  return clinicalResponse ? visitView(rows[0]) : visitMetadataView(rows[0]);
}

function visitMetadataView(row) {
  return {
    id: row.id, clinicId: row.clinic_id, patientId: row.patient_id,
    visitDate: row.visit_date instanceof Date ? row.visit_date.toISOString().slice(0,10) : row.visit_date,
    queueToken: row.queue_token, visitType: row.visit_type, status: row.status,
    clinicianUserId: row.clinician_user_id, checkedInAt: row.checked_in_at,
    startedAt: row.started_at, completedAt: row.completed_at,
  };
}
function visitView(row) {
  const {encounter,vitals} = decodeVisitEncounter(row);
  return {
    ...visitMetadataView(row),
    chiefComplaint: encounter.chiefComplaint || null,
    diagnosis: encounter.diagnosis || null,
    diagnosisNotes: encounter.diagnosisNotes || null,
    treatmentNotes: encounter.treatmentNotes || null,
    vitals,
  };
}

async function listQueue(clinicId, actorUserId, date) {
  assertUuid(clinicId, 'clinicId');
  if (date) assertDateString(date, 'date');
  return withClinicTransaction(clinicId,actorUserId,CLINIC_ROLES,async client=>{
    const visitDate = date || await clinicLocalDate(client, clinicId);
    // Projection only (review finding 7): the queue never selects the
    // encounter ciphertext, so it cannot decrypt clinical content and a
    // damaged encounter row can never take the board down. Emergencies
    // sort ahead of ordinary waiting visits (review finding 3).
    const { rows } = await client.query(
      `SELECT v.id, v.clinic_id, v.patient_id, v.visit_date, v.queue_token,
              v.visit_type, v.status, v.checked_in_at, v.started_at,
              p.patient_code
         FROM clinic_visits v
         JOIN clinic_patients p ON p.id=v.patient_id AND p.clinic_id=v.clinic_id
          AND p.deleted_at IS NULL AND p.merged_into_patient_id IS NULL
        WHERE v.clinic_id = $1 AND v.visit_date = $2
          AND v.status IN ('waiting', 'in_consultation')
          AND v.deleted_at IS NULL
        ORDER BY (v.status = 'in_consultation') DESC,
                 (v.visit_type = 'emergency') DESC,
                 v.queue_token ASC`,
      [clinicId, visitDate]
    );
    return rows.map((row) => ({
      id: row.id,
      clinicId: row.clinic_id,
      patientId: row.patient_id,
      patientCode: row.patient_code,
      visitDate: row.visit_date instanceof Date
        ? row.visit_date.toISOString().slice(0, 10) : row.visit_date,
      queueToken: row.queue_token,
      visitType: row.visit_type,
      status: row.status,
      checkedInAt: row.checked_in_at,
      startedAt: row.started_at,
    }));
  });
}

// Visits left open on earlier days (second review finding 8): the
// queue board is today-only, so a patient checked in late yesterday
// would vanish from every surface while still holding an open
// visit. This projection (same privacy shape as the queue) lists
// them for the front desk to work or close.
async function listStaleVisits(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  return withClinicTransaction(clinicId,actorUserId,CLINIC_ROLES,async client=>{
    const today = await clinicLocalDate(client, clinicId);
    const { rows } = await client.query(
      `SELECT v.id, v.clinic_id, v.patient_id, v.visit_date, v.queue_token,
              v.visit_type, v.status, v.checked_in_at, v.started_at,
              p.patient_code
         FROM clinic_visits v
         JOIN clinic_patients p ON p.id=v.patient_id AND p.clinic_id=v.clinic_id
          AND p.deleted_at IS NULL AND p.merged_into_patient_id IS NULL
        WHERE v.clinic_id = $1 AND v.visit_date < $2
          AND v.status IN ('waiting', 'in_consultation')
          AND v.deleted_at IS NULL
        ORDER BY v.visit_date ASC, v.queue_token ASC`,
      [clinicId, today]
    );
    return rows.map((row) => ({
      id: row.id,
      clinicId: row.clinic_id,
      patientId: row.patient_id,
      patientCode: row.patient_code,
      visitDate: row.visit_date instanceof Date
        ? row.visit_date.toISOString().slice(0, 10) : row.visit_date,
      queueToken: row.queue_token,
      visitType: row.visit_type,
      status: row.status,
      checkedInAt: row.checked_in_at,
      startedAt: row.started_at,
    }));
  });
}

const VISIT_TRANSITIONS = Object.freeze({
  waiting: ['in_consultation', 'cancelled', 'no_show'],
  in_consultation: ['completed', 'waiting', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
});

async function transitionVisit(clinicId, actorUserId, visitId, nextStatus) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  const membership = await requireMembership(clinicId, actorUserId);
  const TRANSITION_ROLES = {
    in_consultation: CLINICAL_WRITE_ROLES, completed: CLINICAL_WRITE_ROLES,
    cancelled: FRONT_DESK_ROLES, no_show: FRONT_DESK_ROLES, waiting: FRONT_DESK_ROLES,
  };
  if (!(TRANSITION_ROLES[nextStatus] || []).includes(membership.role)) {
    throw new ClinicError(403, 'Your clinic role cannot move a visit to that status');
  }
  const client=await db.connect();
  try {
  await client.query('BEGIN');
  const staff=await requireMembership(clinicId,actorUserId,TRANSITION_ROLES[nextStatus] || [],client);
  const patientId=await lockVisitPatient(client,clinicId,visitId);
  const clinical=CLINICAL_WRITE_ROLES.includes(staff.role);
  const { rows } = await client.query(
    `SELECT status${nextStatus === 'completed' ? ', encounter_encrypted, vitals' : ''} FROM clinic_visits
      WHERE id = $1 AND clinic_id = $2 AND patient_id=$3 AND deleted_at IS NULL FOR UPDATE`,
    [visitId, clinicId, patientId]
  );
  const visit = rows[0];
  if (!visit) throw new ClinicError(404, 'Visit not found');
  const allowed = VISIT_TRANSITIONS[visit.status] || [];
  if (!allowed.includes(nextStatus)) {
    throw new ClinicError(409,
      `Visit in status ${visit.status} cannot move to ${nextStatus}`);
  }
  if (nextStatus === 'completed') {
    // A visit cannot close on an empty encounter (review finding 5):
    // at least one clinical fact (complaint, diagnosis, treatment, or
    // a vital) must be on record, so a chart never shows a completed
    // visit with nothing in it.
    const {encounter,vitals}=decodeVisitEncounter(visit,visitId);
    const hasContent = Boolean(
      encounter.chiefComplaint || encounter.diagnosis
      || encounter.treatmentNotes
      || Object.values(vitals).some((v) => v !== null && v !== undefined)
    );
    if (!hasContent) {
      throw new ClinicError(400,
        'Record something in the encounter before completing the visit');
    }
  }
  // Atomic compare-and-swap (review finding 6): the update only lands
  // when the visit is still in the status the transition was validated
  // against, so two staff acting at once cannot both succeed; the loser
  // gets a 409 instead of silently overwriting the winner.
  const stamp = nextStatus === 'in_consultation'
    ? ', started_at = NOW(), clinician_user_id = $5'
    : nextStatus === 'completed' ? ', completed_at = NOW()' : '';
  const params = [nextStatus, visitId, clinicId, visit.status];
  if (nextStatus === 'in_consultation') params.push(actorUserId);
  const { rows: updated } = await client.query(
    `UPDATE clinic_visits
        SET status = $1, updated_at = NOW()${stamp}
      WHERE id = $2 AND clinic_id = $3 AND status = $4
      RETURNING ${clinical ? '*' : VISIT_METADATA_COLUMNS}`,
    params
  );
  if (!updated[0]) {
    throw new ClinicError(409, 'Visit changed while updating; reload and try again');
  }
  if (nextStatus === 'cancelled') {
    // A cancelled visit takes its open prescriptions down with it
    // (second review finding 9): they must not stay dispensable on
    // the pharmacy queue for a visit that will never happen.
    await client.query(
      `UPDATE clinic_prescriptions
          SET status = 'cancelled', updated_at = NOW()
        WHERE visit_id = $1 AND clinic_id = $2
          AND status IN ('pending', 'partially_dispensed')`,
      [visitId, clinicId]
    );
  }
  if(clinical) await writeAccess(client,clinicId,patientId,actorUserId,staff.role,'visit_transition_clinical');
  const response=clinical ? visitView(updated[0]) : visitMetadataView(updated[0]);
  await client.query('COMMIT');
  return response;
  } catch(err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
}

async function lockVisitPatient(client,clinicId,visitId) {
  const {rows}=await client.query('SELECT patient_id FROM clinic_visits WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL',[visitId,clinicId]);
  if(!rows[0]) throw new ClinicError(404,'Visit not found');
  const patientId=rows[0].patient_id;
  await lockActivePatient(client,clinicId,patientId);
  return patientId;
}

async function recordEncounter(clinicId, actorUserId, visitId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  await requireMembership(clinicId, actorUserId, CLINICAL_WRITE_ROLES);
  // The merge reads the current encounter, so the read and the write
  // happen under the visit row lock inside one transaction (second
  // review finding 1): a nurse saving vitals and a clinician saving
  // notes at the same moment serialize, and each merge lands on the
  // other's committed result instead of silently restoring a stale
  // copy read earlier.
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const staff=await requireMembership(clinicId,actorUserId,CLINICAL_WRITE_ROLES,client);
    const patientId=await lockVisitPatient(client,clinicId,visitId);
    const { rows } = await client.query(
      `SELECT * FROM clinic_visits
        WHERE id = $1 AND clinic_id = $2 AND patient_id=$3 AND deleted_at IS NULL
        FOR UPDATE`,
      [visitId, clinicId, patientId]
    );
    const visit = rows[0];
    if (!visit) throw new ClinicError(404, 'Visit not found');
    if (visit.status === 'completed' || visit.status === 'cancelled'
        || visit.status === 'no_show') {
      throw new ClinicError(409, 'A closed visit cannot be edited');
    }
    const {encounter:current,vitals:priorVitals,legacyPresent}=decodeVisitEncounter(visit);
    if (legacyPresent) throw new ClinicError(409,'Legacy clinical record requires authenticated migration before editing');
    const next = { ...current };
    for (const key of ['chiefComplaint', 'diagnosis', 'diagnosisNotes', 'treatmentNotes']) {
      if (input?.[key] !== undefined) {
        next[key] = input[key] ? String(input[key]).trim() : null;
      }
    }
    // Vitals merge key by key (review finding 8): a partial payload adds
    // or corrects the keys it carries and never deletes the rest.
    next.vitals = input?.vitals !== undefined
      ? {...priorVitals,...sanitizeVitals(input.vitals)}
      : priorVitals;
    const encounterEncrypted = encJson(next, 'identity',
      'clinic_visits', 'encounter_encrypted', visit.id);
    const { rows: updated } = await client.query(
      `UPDATE clinic_visits
          SET encounter_encrypted = $1, vitals = $2::jsonb, updated_at = NOW()
        WHERE id = $3 AND clinic_id = $4
        RETURNING *`,
      [encounterEncrypted, '{}', visitId, clinicId]
    );
    await writeAccess(client,clinicId,patientId,actorUserId,staff.role,'visit_encounter_update');
    const response=visitView(updated[0]);
    await client.query('COMMIT');
    return response;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listPatientVisits(clinicId, actorUserId, patientId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(patientId, 'patientId');
  return chartDisclosure(clinicId,actorUserId,patientId,
    {clinical:'visit_history_read',metadata:'visit_history_metadata'},async(client,clinical)=>{
      const {rows}=await client.query(
        `SELECT ${clinical ? '*' : VISIT_METADATA_COLUMNS} FROM clinic_visits
          WHERE clinic_id=$1 AND patient_id=$2 AND deleted_at IS NULL
          ORDER BY visit_date DESC,checked_in_at DESC LIMIT 100`,[clinicId,patientId]);
      return rows.map(clinical ? visitView : visitMetadataView);
    });
}

// ---------------------------------------------------------------------
// Appointments (review finding 2). Booked ahead for a clinic-local
// date; arrival converts to a same-day visit through checkInVisit so
// the queue remains the single board for everyone present.
// ---------------------------------------------------------------------

function appointmentView(row, clinical=false) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    patientId: row.patient_id,
    patientCode: row.patient_code || null,
    appointmentDate: row.appointment_date instanceof Date
      ? row.appointment_date.toISOString().slice(0, 10) : row.appointment_date,
    appointmentTime: row.appointment_time
      ? String(row.appointment_time).slice(0, 5) : null,
    reason: clinical && row.reason_encrypted
      ? (decJson(row.reason_encrypted, 'identity',
        'clinic_appointments', 'reason_encrypted', row.id) || {}).reason || null
      : null,
    status: row.status,
    arrivedVisitId: row.arrived_visit_id,
    createdAt: row.created_at,
  };
}

async function bookAppointment(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(input?.patientId, 'patientId');
  await requireMembership(clinicId, actorUserId, FRONT_DESK_ROLES);
  const date = assertDateString(input?.date, 'date');
  if(input?.reason!=null&&(typeof input.reason!=='string'||input.reason.length>4000))
    throw new ClinicError(400,'Invalid appointment reason');
  let time = null;
  if (input?.time) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(input.time))) {
      throw new ClinicError(400, 'time must be HH:MM');
    }
    time = String(input.time);
  }
  // Booking and its reminder land in one transaction (second review
  // finding 13): a booking whose reminder failed to write would
  // silently break the invariant the reminder list is built on.
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,FRONT_DESK_ROLES,client);
    const receipt=await beginReceipt(client,clinicId,actorUserId,'appointment',input?.operationId,[input.patientId,date,time,input.reason||null],ClinicError);
    if(receipt?.replayed){await client.query('COMMIT');return receipt;}
    const today = await clinicLocalDate(client, clinicId);
    if (date < today) {
      throw new ClinicError(400, 'Cannot book an appointment in the past');
    }
    const patient = await lockActivePatient(client, clinicId, input.patientId);
    const appointmentId = crypto.randomUUID();
    const reasonEncrypted = input?.reason
      ? encJson({ reason: String(input.reason).trim() }, 'identity',
        'clinic_appointments', 'reason_encrypted', appointmentId)
      : null;
    const { rows } = await client.query(
      `INSERT INTO clinic_appointments
         (id, clinic_id, patient_id, appointment_date, appointment_time,
          reason_encrypted, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [appointmentId, clinicId, input.patientId, date, time, reasonEncrypted, actorUserId]
    );
    // Every booking writes its own reminder, due the day before (or
    // today for a same-day booking), so the Phase 6 due list builds
    // itself instead of depending on someone remembering to add it.
    await client.query(
      `INSERT INTO clinic_reminders
         (clinic_id, patient_id, appointment_id, kind, due_date, created_by_user_id)
       VALUES ($1, $2, $3, 'appointment',
               GREATEST(($4::date - INTERVAL '1 day')::date, $5::date), $6)`,
      [clinicId, input.patientId, appointmentId, date, today, actorUserId]
    );
    if(reasonEncrypted) await writeAccess(client,clinicId,patient.id,actorUserId,actor.role,'appointment_reason_recorded');
    const result=await finishReceipt(client,clinicId,receipt,appointmentView({...rows[0],patient_code:patient.patient_code},CLINICAL_WRITE_ROLES.includes(actor.role)));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function appointmentList(clinicId,actorUserId,date,overdue) {
  assertUuid(clinicId,'clinicId');
  if(date) assertDateString(date,'date');
  return withClinicTransaction(clinicId,actorUserId,FRONT_DESK_ROLES,async(client,actor)=>{
    const day=date||await clinicLocalDate(client,clinicId);
    const clinical=CLINICAL_WRITE_ROLES.includes(actor.role);
    const {rows}=await client.query(
      `SELECT a.id,a.clinic_id,a.patient_id,a.appointment_date,a.appointment_time,
        a.status,a.arrived_visit_id,a.created_at,p.patient_code${clinical?',a.reason_encrypted':''}
        FROM clinic_appointments a JOIN clinic_patients p ON p.id=a.patient_id AND p.clinic_id=a.clinic_id
          AND p.deleted_at IS NULL AND p.merged_into_patient_id IS NULL
        WHERE a.clinic_id=$1 AND a.deleted_at IS NULL
          AND a.appointment_date ${overdue?"<$2 AND a.status='scheduled'":"=$2"}
        ORDER BY p.id,a.id FOR SHARE OF p`,[clinicId,day]);
    for(const patientId of [...new Set(rows.map(r=>r.patient_id))].sort())
      await writeAccess(client,clinicId,patientId,actorUserId,actor.role,clinical?'appointment_read':'appointment_metadata_read');
    rows.sort((a,b)=>new Date(a.appointment_date)-new Date(b.appointment_date)||
      (a.appointment_time||'24:00').localeCompare(b.appointment_time||'24:00')||new Date(a.created_at)-new Date(b.created_at));
    return rows.map(r=>appointmentView(r,clinical));
  });
}
async function listAppointments(clinicId,actorUserId,date) {
  return appointmentList(clinicId,actorUserId,date,false);
}
async function listOverdueAppointments(clinicId,actorUserId) {
  return appointmentList(clinicId,actorUserId,null,true);
}

async function setAppointmentStatus(clinicId, actorUserId, appointmentId, nextStatus) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(appointmentId, 'appointmentId');
  if (!['cancelled', 'no_show'].includes(nextStatus)) throw new ClinicError(400, 'Invalid appointment status');
  await requireMembership(clinicId, actorUserId, FRONT_DESK_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,FRONT_DESK_ROLES,client);
    const { rows: hints } = await client.query(
      `SELECT patient_id FROM clinic_appointments
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`,
      [appointmentId, clinicId]);
    if (!hints[0]) throw new ClinicError(404, 'Appointment not found');
    const patient = await lockActivePatient(client, clinicId, hints[0].patient_id);
    // Same compare-and-swap discipline as visit transitions.
    const { rows } = await client.query(
      `UPDATE clinic_appointments
          SET status = $1, updated_at = NOW()
        WHERE id = $2 AND clinic_id = $3 AND status = 'scheduled'
          AND deleted_at IS NULL AND patient_id = $4
          AND ($1 <> 'no_show' OR EXISTS (SELECT 1 FROM clinics c WHERE c.id=$3 AND (appointment_date < (NOW() AT TIME ZONE c.timezone)::date OR (appointment_date = (NOW() AT TIME ZONE c.timezone)::date AND appointment_time IS NOT NULL AND appointment_time < (NOW() AT TIME ZONE c.timezone)::time))))
        RETURNING *`,
      [nextStatus, appointmentId, clinicId, patient.id]
    );
    if (!rows[0]) {
      const { rows: existing } = await client.query(
        `SELECT id FROM clinic_appointments
          WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`,
        [appointmentId, clinicId]
      );
      if (!existing[0]) throw new ClinicError(404, 'Appointment not found');
      throw new ClinicError(409, 'Appointment is no longer scheduled');
    }
    // The appointment's own reminder follows its lifecycle (second
    // review finding 6): a cancelled or missed appointment must not
    // prompt staff to message the patient about it.
    if (nextStatus === 'cancelled' || nextStatus === 'no_show') {
      await client.query(
        `UPDATE clinic_reminders
            SET status = 'cancelled', updated_at = NOW()
          WHERE appointment_id = $1 AND clinic_id = $2 AND status = 'scheduled'`,
        [appointmentId, clinicId]
      );
    }
    const clinical=CLINICAL_WRITE_ROLES.includes(actor.role);
    await writeAccess(client,clinicId,patient.id,actorUserId,actor.role,clinical?'appointment_read':'appointment_metadata_read');
    const result = appointmentView({ ...rows[0], patient_code: patient.patient_code },clinical);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function arriveAppointment(clinicId, actorUserId, appointmentId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(appointmentId, 'appointmentId');
  await requireMembership(clinicId, actorUserId, FRONT_DESK_ROLES);
  // One transaction under the appointment row lock (second review
  // finding 5): the status check, the visit creation, and the status
  // change land together, so two staff arriving the same patient at
  // once produce exactly one queue visit; the second arrival sees
  // the committed 'arrived' status and stops before creating
  // anything.
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,FRONT_DESK_ROLES,client);
    const { rows: hints } = await client.query(
      `SELECT patient_id FROM clinic_appointments
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`,
      [appointmentId, clinicId]);
    if (!hints[0]) throw new ClinicError(404, 'Appointment not found');
    const patient = await lockActivePatient(client, clinicId, hints[0].patient_id);
    const { rows } = await client.query(
      `SELECT * FROM clinic_appointments
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [appointmentId, clinicId]
    );
    const appointment = rows[0];
    if (!appointment) throw new ClinicError(404, 'Appointment not found');
    if (appointment.patient_id !== patient.id) throw new ClinicError(409, 'Appointment chart changed; retry');
    if (appointment.status !== 'scheduled') {
      throw new ClinicError(409, 'Appointment is no longer scheduled');
    }
    const visit = await insertVisit(client, clinicId, actorUserId, {
      patientId: appointment.patient_id,
      visitType: 'appointment',
      chiefComplaint: appointment.reason_encrypted
        ? (decJson(appointment.reason_encrypted, 'identity',
          'clinic_appointments', 'reason_encrypted', appointment.id) || {}).reason
        : undefined,
      vitals: {},
      clinicalResponse: CLINICAL_WRITE_ROLES.includes(actor.role),
    });
    const { rows: updated } = await client.query(
      `UPDATE clinic_appointments
          SET status = 'arrived', arrived_visit_id = $1, updated_at = NOW()
        WHERE id = $2 AND clinic_id = $3 AND status = 'scheduled'
        RETURNING *`,
      [visit.id, appointmentId, clinicId]
    );
    // Arrival closes the appointment's reminder (finding 6).
    await client.query(
      `UPDATE clinic_reminders
          SET status = 'done', updated_at = NOW()
        WHERE appointment_id = $1 AND clinic_id = $2 AND status = 'scheduled'`,
      [appointmentId, clinicId]
    );
    if(appointment.reason_encrypted) await writeAccess(client,clinicId,patient.id,actorUserId,actor.role,'appointment_reason_handoff');
    const result = { appointment: appointmentView({ ...updated[0], patient_code: patient.patient_code },CLINICAL_WRITE_ROLES.includes(actor.role)), visit };
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function lookupMutationReceipt(clinicId,actorUserId,input) {
  assertUuid(clinicId,'clinicId');
  const operationId=assertUuid(input?.operationId,'operationId').toLowerCase();
  const kind=input?.kind;
  const roles=kind==='receive'?['owner','admin','pharmacist','nurse']:kind==='prescription'?CLINICAL_WRITE_ROLES:kind==='appointment'?FRONT_DESK_ROLES:null;
  if(!roles)throw new ClinicError(400,'Unknown receipt kind');
  return withClinicTransaction(clinicId,actorUserId,roles,async client=>{
    const {rows}=await client.query('SELECT operation_id FROM clinic_mutation_receipts WHERE clinic_id=$1 AND operation_id=$2 AND actor_id=$3 AND kind=$4 AND result_id IS NOT NULL',[clinicId,operationId,actorUserId,kind]);
    return rows.length?{recorded:true,operationId,kind,status:'completed'}:{recorded:false};
  });
}
module.exports = {
  ClinicError,
  CLINIC_ROLES,
  CLINICAL_WRITE_ROLES,
  FRONT_DESK_ROLES,
  VITALS_KEYS,
  createClinic,
  updateClinicSettings,
  deletePatient,
  mergePatients,
  transferClinicOwnership,
  listMyClinics,
  addStaffMember,
  listStaff,
  deactivateStaffMember,
  registerPatient,
  updatePatient,
  getPatient,
  listPatientAccessLog,
  CHART_READ_ROLES,
  findPatientByPhone,
  findPatientByCode,
  listPatients,
  checkInVisit,
  listQueue,
  listStaleVisits,
  transitionVisit,
  recordEncounter,
  listPatientVisits,
  bookAppointment,
  lookupMutationReceipt,
  listAppointments,
  listOverdueAppointments,
  setAppointmentStatus,
  arriveAppointment,
  // Shared with the module's sibling services (pharmacy, billing, lab):
  // one membership gate, one encryption shape, one id/date discipline.
  _shared: {
    requireMembership,
    withClinicTransaction,
    writeAccess,
    encJson,
    decJson,
    assertUuid,
    assertDateString,
    clinicLocalDate,
    lockActivePatient,
  },
  sanitizeVitals,
  validatePatientInput,
};
