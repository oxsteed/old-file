'use strict';

/**
 * Clinic Phase 3: pharmacy and inventory (goal_9dcda01bcd86).
 *
 * Stock truth is the movement ledger: every receive, dispense, void
 * return, adjustment, and waste entry writes a signed movement row,
 * and lot quantities are the running balance. Dispensing allocates
 * FEFO (first expiry, first out) inside one transaction with the lot
 * rows locked, so two dispensers can never hand out the same units,
 * an expired lot is never dispensed, and a dispense that cannot be
 * fully satisfied fails closed with nothing allocated. Voiding a
 * dispense returns its units to the original lots.
 */

const db = require('../db');
const clinicService = require('./clinicService');
const { beginReceipt,finishReceipt }=require('./clinicMutationReceipt');

const { ClinicError, CLINICAL_WRITE_ROLES } = clinicService;
const {
  requireMembership, encJson, decJson, assertUuid, assertDateString, clinicLocalDate,
} = clinicService._shared;

// Who runs the pharmacy counter: the pharmacist, a nurse, or the
// owner/admin. Clinicians prescribe; they do not manage stock.
const PHARMACY_ROLES = Object.freeze(['owner', 'admin', 'pharmacist', 'nurse']);
// Prescription identity and instructions are clinical content. The
// pharmacy and clinical team may read them; front desk, lab and
// cashier do not receive these payloads.
const RX_READ_ROLES = Object.freeze(
  ['owner', 'admin', 'pharmacist', 'clinician', 'nurse']);
const MEDICATION_FORMS = Object.freeze([
  'tablet', 'capsule', 'syrup', 'injection', 'cream', 'drops',
  'inhaler', 'suppository', 'other',
]);

async function lockActivePatient(client,clinicId,patientId) {
  const { rows } = await client.query(
    `SELECT id FROM clinic_patients WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL FOR UPDATE`, [patientId,clinicId]);
  if (!rows[0]) throw new ClinicError(404, 'Active patient not found');
}

async function lockPrescription(client,clinicId,prescriptionId) {
  const { rows: before } = await client.query(
    `SELECT patient_id FROM clinic_prescriptions WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL`, [prescriptionId,clinicId]);
  if (!before[0]) throw new ClinicError(404,'Prescription not found');
  await lockActivePatient(client,clinicId,before[0].patient_id);
  const { rows } = await client.query(
    `SELECT * FROM clinic_prescriptions WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL FOR UPDATE`, [prescriptionId,clinicId]);
  if(!rows[0]||rows[0].patient_id!==before[0].patient_id) throw new ClinicError(409,'Prescription patient changed; reload and retry');
  return rows[0];
}

function positiveInt(value, label) {
  const num = Number(value);
  if ((typeof value!=='string'&&typeof value!=='number') || !Number.isSafeInteger(num) || num <= 0 || num>2147483647) {
    throw new ClinicError(400, `${label} must be a positive whole number`);
  }
  return num;
}

async function createMedication(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, PHARMACY_ROLES);
  const name = String(input?.name || '').trim();
  if (!name) throw new ClinicError(400, 'Medication name is required');
  const form = input?.form || 'tablet';
  if (!MEDICATION_FORMS.includes(form)) {
    throw new ClinicError(400, 'Unknown medication form');
  }
  const strength = input?.strength ? String(input.strength).trim() : null;
  // Catalog dedupe (review finding 20): the same name, strength, and
  // form twice fragments stock and FEFO, so refuse the second entry.
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,PHARMACY_ROLES,client);
    const { rows: existing } = await client.query(
      `SELECT id FROM clinic_medications
        WHERE clinic_id = $1 AND deleted_at IS NULL AND is_active = TRUE
          AND lower(name) = lower($2)
          AND lower(coalesce(strength, '')) = lower(coalesce($3, ''))
          AND form = $4`,
      [clinicId, name, strength, form]
    );
    if (existing[0]) {
      throw new ClinicError(409, 'That medication already exists in the catalog');
    }
    const reorderThreshold = input?.reorderThreshold === undefined
      ? 0 : Number(input.reorderThreshold);
    if (!Number.isInteger(reorderThreshold) || reorderThreshold < 0) {
      throw new ClinicError(400, 'reorderThreshold must be a whole number >= 0');
    }
    let rows;
    try {
      ({ rows } = await client.query(
        `INSERT INTO clinic_medications
           (clinic_id, name, generic_name, strength, form, unit_label,
            reorder_threshold, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [clinicId, name,
          input?.genericName ? String(input.genericName).trim() : null,
          strength, form,
          input?.unitLabel ? String(input.unitLabel).trim() : 'unit',
          reorderThreshold, actorUserId]
      ));
    } catch (err) {
      // The catalog unique index racing the dedupe check (finding 14).
      if (err && err.code === '23505') {
        throw new ClinicError(409, 'That medication already exists in the catalog');
      }
      throw err;
    }
    const result=medicationView(rows[0]);
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;}
  finally{client.release();}
}

function medicationView(row) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    name: row.name,
    genericName: row.generic_name,
    strength: row.strength,
    form: row.form,
    unitLabel: row.unit_label,
    reorderThreshold: row.reorder_threshold,
    isActive: row.is_active,
    salePrice: row.sale_price === null || row.sale_price === undefined
      ? null : Number(row.sale_price),
    saleCurrency: row.sale_currency || null,
    createdAt: row.created_at,
  };
}

async function listMedications(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,undefined,client);
    const today = await clinicLocalDate(client, clinicId);
    const { rows } = await client.query(
      `SELECT m.*,
              COALESCE(SUM(l.quantity_on_hand) FILTER (
                WHERE l.expires_on IS NULL OR l.expires_on >= $2), 0) AS usable_stock,
              COALESCE(SUM(l.quantity_on_hand) FILTER (
                WHERE l.expires_on IS NOT NULL AND l.expires_on < $2), 0) AS expired_stock,
              MIN(l.expires_on) FILTER (
                WHERE l.quantity_on_hand > 0
                  AND (l.expires_on IS NULL OR l.expires_on >= $2)) AS earliest_expiry
         FROM clinic_medications m
         LEFT JOIN clinic_stock_lots l
           ON l.medication_id = m.id AND l.clinic_id = m.clinic_id
          AND l.deleted_at IS NULL
        WHERE m.clinic_id = $1 AND m.deleted_at IS NULL AND m.is_active = TRUE
        GROUP BY m.id
        ORDER BY m.name ASC`,
      [clinicId, today]
    );
    const result=rows.map((row) => ({
      ...medicationView(row),
      usableStock: Number(row.usable_stock),
      expiredStock: Number(row.expired_stock),
      earliestExpiry: row.earliest_expiry instanceof Date
        ? row.earliest_expiry.toISOString().slice(0, 10) : row.earliest_expiry,
      lowStock: Number(row.usable_stock) <= row.reorder_threshold,
    }));
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;} finally {
    client.release();
  }
}

async function receiveStock(clinicId, actorUserId, medicationId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(medicationId, 'medicationId');
  await requireMembership(clinicId, actorUserId, PHARMACY_ROLES);
  const quantity = positiveInt(input?.quantity, 'quantity');
  let expiresOn = null;
  if (input?.expiresOn) expiresOn = assertDateString(input.expiresOn, 'expiresOn');
  let unitCost = null;
  let costCurrency = null;
  if (input?.unitCost !== undefined && input?.unitCost !== null && input?.unitCost !== '') {
    unitCost = Number(input.unitCost);
    if (!Number.isFinite(unitCost) || unitCost < 0) {
      throw new ClinicError(400, 'unitCost must be a number >= 0');
    }
    costCurrency = input?.costCurrency || 'HTG';
    if (!['HTG', 'USD'].includes(costCurrency)) {
      throw new ClinicError(400, 'costCurrency must be HTG or USD');
    }
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,PHARMACY_ROLES,client);
    const receipt=await beginReceipt(client,clinicId,actorUserId,'receive',input?.operationId,[medicationId,quantity,input?.batchNumber||null,expiresOn,unitCost,costCurrency],ClinicError);
    if(receipt?.replayed){await client.query('COMMIT');return receipt;}
    const { rows: meds } = await client.query(
      `SELECT id FROM clinic_medications
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL AND is_active = TRUE`,
      [medicationId, clinicId]
    );
    if (!meds[0]) throw new ClinicError(404, 'Medication not found');
    const { rows } = await client.query(
      `INSERT INTO clinic_stock_lots
         (clinic_id, medication_id, batch_number, expires_on,
          quantity_on_hand, quantity_received, unit_cost, cost_currency,
          received_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8)
       RETURNING *`,
      [clinicId, medicationId,
        input?.batchNumber ? String(input.batchNumber).trim() : null,
        expiresOn, quantity, unitCost, costCurrency, actorUserId]
    );
    await client.query(
      `INSERT INTO clinic_stock_movements
         (clinic_id, medication_id, lot_id, movement_type, quantity_delta, actor_user_id)
       VALUES ($1, $2, $3, 'receive', $4, $5)`,
      [clinicId, medicationId, rows[0].id, quantity, actorUserId]
    );
    const result=await finishReceipt(client,clinicId,receipt,lotView(rows[0],null));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function lotView(row, today) {
  const expiresOn = row.expires_on instanceof Date
    ? row.expires_on.toISOString().slice(0, 10) : row.expires_on;
  return {
    id: row.id,
    clinicId: row.clinic_id,
    medicationId: row.medication_id,
    batchNumber: row.batch_number,
    expiresOn,
    expired: Boolean(today && expiresOn && expiresOn < today),
    quantityOnHand: row.quantity_on_hand,
    quantityReceived: row.quantity_received,
    unitCost: row.unit_cost === null ? null : Number(row.unit_cost),
    costCurrency: row.cost_currency,
    createdAt: row.created_at,
  };
}

async function listLots(clinicId, actorUserId, medicationId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(medicationId, 'medicationId');
  await requireMembership(clinicId, actorUserId);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,undefined,client);
    const today = await clinicLocalDate(client, clinicId);
    const { rows } = await client.query(
      `SELECT * FROM clinic_stock_lots
        WHERE clinic_id = $1 AND medication_id = $2 AND deleted_at IS NULL
        ORDER BY expires_on ASC NULLS LAST, created_at ASC`,
      [clinicId, medicationId]
    );
    const result=rows.map((row) => lotView(row, today));
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;} finally {
    client.release();
  }
}

async function adjustStock(clinicId, actorUserId, lotId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(lotId, 'lotId');
  await requireMembership(clinicId, actorUserId, PHARMACY_ROLES);
  const delta = Number(input?.quantityDelta);
  if (!Number.isInteger(delta) || delta === 0) {
    throw new ClinicError(400, 'quantityDelta must be a non-zero whole number');
  }
  const reason = input?.reason ? String(input.reason).trim() : null;
  if (!reason) throw new ClinicError(400, 'A reason is required for a stock adjustment');
  let movementType = 'adjust';
  if (delta < 0 && input?.waste) {
    movementType = input.waste === 'expired' ? 'waste_expired' : 'waste_other';
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,PHARMACY_ROLES,client);
    const { rows } = await client.query(
      `SELECT * FROM clinic_stock_lots
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [lotId, clinicId]
    );
    const lot = rows[0];
    if (!lot) throw new ClinicError(404, 'Stock lot not found');
    if (lot.quantity_on_hand + delta < 0) {
      throw new ClinicError(409, 'Adjustment would take the lot below zero');
    }
    const { rows: updated } = await client.query(
      `UPDATE clinic_stock_lots
          SET quantity_on_hand = quantity_on_hand + $1, updated_at = NOW()
        WHERE id = $2
        RETURNING *`,
      [delta, lotId]
    );
    await client.query(
      `INSERT INTO clinic_stock_movements
         (clinic_id, medication_id, lot_id, movement_type, quantity_delta, reason, actor_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [clinicId, lot.medication_id, lotId, movementType, delta, reason, actorUserId]
    );
    await client.query('COMMIT');
    const today = await clinicLocalDate(client, clinicId).catch(() => null);
    return lotView(updated[0], today);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listExpiring(clinicId, actorUserId, withinDays = 30) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId);
  const days = Number(withinDays);
  if (!Number.isInteger(days) || days < 0 || days > 365) {
    throw new ClinicError(400, 'withinDays must be a whole number between 0 and 365');
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,undefined,client);
    const today = await clinicLocalDate(client, clinicId);
    const { rows } = await client.query(
      `SELECT l.*, m.name AS medication_name, m.strength, m.form, m.unit_label
         FROM clinic_stock_lots l
         JOIN clinic_medications m ON m.id = l.medication_id
        WHERE l.clinic_id = $1 AND l.deleted_at IS NULL
          AND l.quantity_on_hand > 0 AND l.expires_on IS NOT NULL
          AND l.expires_on <= ($2::date + $3::int)
        ORDER BY l.expires_on ASC`,
      [clinicId, today, days]
    );
    const result=rows.map((row) => ({
      ...lotView(row, today),
      medicationName: row.medication_name,
      strength: row.strength,
      form: row.form,
      unitLabel: row.unit_label,
    }));
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;} finally {
    client.release();
  }
}

// ---------------------------------------------------------------------
// Prescriptions and dispensing
// ---------------------------------------------------------------------

function prescriptionView(row) {
  const instructions = row.instructions_encrypted
    ? decJson(row.instructions_encrypted, 'identity',
      'clinic_prescriptions', 'instructions_encrypted', row.id) || {}
    : {};
  return {
    id: row.id,
    clinicId: row.clinic_id,
    visitId: row.visit_id,
    patientId: row.patient_id,
    patientCode: row.patient_code || null,
    medicationId: row.medication_id,
    medicationName: row.medication_name || null,
    strength: row.strength || null,
    form: row.form || null,
    unitLabel: row.unit_label || null,
    quantityPrescribed: row.quantity_prescribed,
    quantityDispensed: row.quantity_dispensed,
    quantityRemaining: row.quantity_prescribed - row.quantity_dispensed,
    instructions: {
      dosage: instructions.dosage || null,
      frequency: instructions.frequency || null,
      duration: instructions.duration || null,
      notes: instructions.notes || null,
    },
    status: row.status,
    createdAt: row.created_at,
  };
}

const PRESCRIPTION_SELECT = `
  SELECT rx.*, m.name AS medication_name, m.strength, m.form, m.unit_label,
         p.patient_code
    FROM clinic_prescriptions rx
    JOIN clinic_medications m ON m.id = rx.medication_id AND m.clinic_id=rx.clinic_id
    JOIN clinic_patients p ON p.id = rx.patient_id AND p.clinic_id=rx.clinic_id`;

async function prescribe(clinicId, actorUserId, visitId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  assertUuid(input?.medicationId, 'medicationId');
  await requireMembership(clinicId, actorUserId, CLINICAL_WRITE_ROLES);
  const quantity = positiveInt(input?.quantity, 'quantity');
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,CLINICAL_WRITE_ROLES,client);
    const receipt=await beginReceipt(client,clinicId,actorUserId,'prescription',input?.operationId,[visitId,input.medicationId,quantity,...['dosage','frequency','duration','notes'].map(k=>input[k]||null)],ClinicError);
    if(receipt?.replayed){await client.query('COMMIT');return receipt;}
    const { rows: before }=await client.query(
      `SELECT patient_id FROM clinic_visits WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL`,[visitId,clinicId]);
    if(!before[0])throw new ClinicError(404,'Visit not found');
    await lockActivePatient(client,clinicId,before[0].patient_id);
    const { rows: visits } = await client.query(
      `SELECT id, patient_id, status FROM clinic_visits
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [visitId, clinicId]
    );
    const visit = visits[0];
    if (!visit || visit.patient_id!==before[0].patient_id) throw new ClinicError(409, 'Visit patient changed; reload and retry');
    if (['completed', 'cancelled', 'no_show'].includes(visit.status)) {
      throw new ClinicError(409, 'A closed visit cannot gain a prescription');
    }
    const { rows: meds } = await client.query(
      `SELECT id FROM clinic_medications
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL AND is_active = TRUE`,
      [input.medicationId, clinicId]
    );
    if (!meds[0]) throw new ClinicError(404, 'Medication not found');
    const rxId = require('crypto').randomUUID();
    const instructions = {};
    for (const key of ['dosage', 'frequency', 'duration', 'notes']) {
      if (input?.[key]) instructions[key] = String(input[key]).trim();
    }
    const instructionsEncrypted = Object.keys(instructions).length
      ? encJson(instructions, 'identity',
        'clinic_prescriptions', 'instructions_encrypted', rxId)
      : null;
    const { rows } = await client.query(
      `INSERT INTO clinic_prescriptions
         (id, clinic_id, visit_id, patient_id, medication_id,
          quantity_prescribed, instructions_encrypted, prescribed_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [rxId, clinicId, visitId, visit.patient_id, input.medicationId,
        quantity, instructionsEncrypted, actorUserId]
    );
    const { rows: full } = await client.query(
      `${PRESCRIPTION_SELECT} WHERE rx.id = $1`, [rows[0].id]
    );
    const result=await finishReceipt(client,clinicId,receipt,prescriptionView(full[0]));
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;}
  finally{client.release();}
}

// Cancelling a prescription (second review finding 9): a
// prescription could be created and dispensed but never cancelled,
// so orders on cancelled visits or changed treatment plans stayed
// pending and dispensable forever. Cancellation stops future
// dispensing; units already dispensed stay out and stay billed.
const RX_CANCEL_ROLES = Object.freeze(
  ['owner', 'admin', 'clinician', 'nurse', 'pharmacist']);

async function cancelPrescription(clinicId, actorUserId, prescriptionId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(prescriptionId, 'prescriptionId');
  await requireMembership(clinicId, actorUserId, RX_CANCEL_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,RX_CANCEL_ROLES,client);
    const rx=await lockPrescription(client,clinicId,prescriptionId);
    if (!['pending', 'partially_dispensed'].includes(rx.status)) {
      throw new ClinicError(409, 'Prescription is no longer open');
    }
    await client.query(
      `UPDATE clinic_prescriptions
          SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1`,
      [prescriptionId]
    );
    const { rows: full } = await client.query(
      `${PRESCRIPTION_SELECT} WHERE rx.id = $1`, [prescriptionId]
    );
    const result=prescriptionView(full[0]);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function readPrescriptions(clinicId,actorUserId,sql,values) {
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,RX_READ_ROLES,client);
    const prior=(await client.query(sql,values)).rows;
    const ids=[...new Set(prior.map(r=>r.patient_id))].sort();
    if(ids.length){
      const {rows:patients}=await client.query(
        `SELECT id FROM clinic_patients WHERE clinic_id=$1 AND id=ANY($2::uuid[])
         AND deleted_at IS NULL AND merged_into_patient_id IS NULL ORDER BY id FOR SHARE`,
        [clinicId,ids]);
      if(patients.length!==ids.length)throw new ClinicError(409,'Prescription patient scope changed; reload and retry');
    }
    const {rows}=await client.query(sql,values);
    if(rows.map(r=>r.id+':'+r.patient_id).sort().join(',')!==prior.map(r=>r.id+':'+r.patient_id).sort().join(','))
      throw new ClinicError(409,'Prescription list changed; reload and retry');
    for(const patientId of [...new Set(rows.map(r=>r.patient_id))].sort()) {
      await client.query(`INSERT INTO clinic_access_log(clinic_id,patient_id,actor_user_id,actor_role,action)
        VALUES($1,$2,$3,$4,'prescription_read')`,[clinicId,patientId,actorUserId,actor.role]);
    }
    const result=rows.map(prescriptionView);
    await client.query('COMMIT');
    return result;
  } catch(err) {await client.query('ROLLBACK');throw err;} finally {client.release();}
}
async function listVisitPrescriptions(clinicId, actorUserId, visitId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  await requireMembership(clinicId, actorUserId, RX_READ_ROLES);
  return readPrescriptions(clinicId,actorUserId,`${PRESCRIPTION_SELECT}
      WHERE rx.clinic_id = $1 AND rx.visit_id = $2 AND rx.deleted_at IS NULL
        AND p.deleted_at IS NULL AND p.merged_into_patient_id IS NULL
      ORDER BY rx.created_at ASC`,[clinicId,visitId]);
}
async function listPendingPrescriptions(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, RX_READ_ROLES);
  return readPrescriptions(clinicId,actorUserId,`${PRESCRIPTION_SELECT}
      WHERE rx.clinic_id = $1 AND rx.deleted_at IS NULL
        AND p.deleted_at IS NULL AND p.merged_into_patient_id IS NULL
        AND rx.status IN ('pending','partially_dispensed') ORDER BY rx.created_at ASC`,[clinicId]);
}

function dispenseView(row,medicationId){
  return {id:row.id,operationId:row.operation_id||null,clinicId:row.clinic_id,
    prescriptionId:row.prescription_id,patientId:row.patient_id,medicationId,
    quantity:row.quantity,status:row.status,createdAt:row.created_at};
}

async function dispense(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, PHARMACY_ROLES);
  const operationId=assertUuid(input?.operationId,'operationId').toLowerCase();
  const quantity = positiveInt(input?.quantity, 'quantity');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,PHARMACY_ROLES,client);
    const today = await clinicLocalDate(client, clinicId);
    // Dispensing happens against a prescription only (second review
    // finding 15): the earlier direct path created stock-outs with
    // no visit link, which billing's auto-pull could never see, so
    // the medication left the shelf unbillable. An over-the-counter
    // sale flow can return later as its own billable design.
    if (!input?.prescriptionId) {
      throw new ClinicError(400, 'Dispensing requires a prescription');
    }
    let prescription = null;
    let patientId = null;
    let medicationId = null;
    if (input?.prescriptionId) {
      assertUuid(input.prescriptionId, 'prescriptionId');
      // Lock the prescription row first (review finding 21): the
      // remaining quantity is re-checked under the lock, so two
      // dispensers can never dispense past the prescribed amount.
      prescription=await lockPrescription(client,clinicId,input.prescriptionId);
      const {rows:prior}=await client.query('SELECT * FROM clinic_dispenses WHERE clinic_id=$1 AND operation_id=$2',[clinicId,operationId]);
      if(prior[0]){
        const old=prior[0];
        if(old.dispensed_by_user_id!==actorUserId || old.prescription_id!==prescription.id ||
          old.patient_id!==prescription.patient_id || Number(old.quantity)!==quantity)
          throw new ClinicError(409,'Dispense operation ID already belongs to a different request');
        const {rows:storedAllocations}=await client.query(
          `SELECT a.lot_id,a.quantity FROM clinic_dispense_allocations a
             JOIN clinic_stock_lots l ON l.id=a.lot_id AND l.clinic_id=$1 AND l.medication_id=$3
            WHERE a.dispense_id=$2 ORDER BY l.expires_on ASC NULLS LAST,l.created_at ASC,l.id ASC`,[clinicId,old.id,prescription.medication_id]);
        if(storedAllocations.reduce((n,r)=>n+Number(r.quantity),0)!==quantity)
          throw new ClinicError(409,'Dispense allocation evidence requires reconciliation');
        const {rows:full}=await client.query(`${PRESCRIPTION_SELECT} WHERE rx.id=$1 AND rx.clinic_id=$2`,[prescription.id,clinicId]);
        if(!full[0])throw new ClinicError(409,'Prescription evidence requires reconciliation');
        await clinicService._shared.writeAccess(client,clinicId,prescription.patient_id,actorUserId,actor.role,'dispense_replay_read');
        const response={dispense:dispenseView(old,prescription.medication_id),
          allocations:storedAllocations.map(r=>({lotId:r.lot_id,quantity:r.quantity})),
          prescription:prescriptionView(full[0]),replayed:true};
        await client.query('COMMIT');return response;
      }
      if (!['pending', 'partially_dispensed'].includes(prescription.status)) {
        throw new ClinicError(409, 'Prescription is not open for dispensing');
      }
      const remaining = prescription.quantity_prescribed - prescription.quantity_dispensed;
      if (quantity > remaining) {
        throw new ClinicError(400,
          `Only ${remaining} of this prescription remain to dispense`);
      }
      patientId = prescription.patient_id;
      medicationId = prescription.medication_id;
      const { rows: visits }=await client.query(
        `SELECT status FROM clinic_visits WHERE id=$1 AND clinic_id=$2 AND patient_id=$3 AND deleted_at IS NULL FOR UPDATE`,
        [prescription.visit_id,clinicId,patientId]);
      if(!visits[0]||['cancelled','no_show'].includes(visits[0].status))throw new ClinicError(409,'Prescription visit is unavailable for dispensing');
    }
    // FEFO allocation with the lot rows locked. Expired lots are
    // excluded by the date predicate, never by a flag a caller can set.
    const { rows: lots } = await client.query(
      `SELECT * FROM clinic_stock_lots
        WHERE clinic_id = $1 AND medication_id = $2 AND deleted_at IS NULL
          AND quantity_on_hand > 0
          AND (expires_on IS NULL OR expires_on >= $3)
        ORDER BY expires_on ASC NULLS LAST, created_at ASC, id ASC
        FOR UPDATE`,
      [clinicId, medicationId, today]
    );
    const available = lots.reduce((sum, lot) => sum + lot.quantity_on_hand, 0);
    if (available < quantity) {
      throw new ClinicError(409,
        `Not enough usable stock: ${available} available, ${quantity} requested`);
    }
    const { rows: dispenseRows } = await client.query(
      `INSERT INTO clinic_dispenses
         (clinic_id, prescription_id, patient_id, quantity, dispensed_by_user_id, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (clinic_id,operation_id) WHERE operation_id IS NOT NULL DO NOTHING
       RETURNING *`,
      [clinicId, prescription?.id || null, patientId, quantity, actorUserId,operationId]
    );
    const dispenseRow = dispenseRows[0];
    if(!dispenseRow)throw new ClinicError(409,'Dispense operation ID already belongs to a different request');
    let remainingToAllocate = quantity;
    const allocations = [];
    for (const lot of lots) {
      if (remainingToAllocate <= 0) break;
      const take = Math.min(lot.quantity_on_hand, remainingToAllocate);
      remainingToAllocate -= take;
      allocations.push({ lotId: lot.id, quantity: take });
      await client.query(
        `UPDATE clinic_stock_lots
            SET quantity_on_hand = quantity_on_hand - $1, updated_at = NOW()
          WHERE id = $2`,
        [take, lot.id]
      );
      await client.query(
        `INSERT INTO clinic_dispense_allocations (dispense_id, lot_id, quantity)
         VALUES ($1, $2, $3)`,
        [dispenseRow.id, lot.id, take]
      );
      await client.query(
        `INSERT INTO clinic_stock_movements
           (clinic_id, medication_id, lot_id, movement_type, quantity_delta,
            dispense_id, actor_user_id)
         VALUES ($1, $2, $3, 'dispense', $4, $5, $6)`,
        [clinicId, medicationId, lot.id, -take, dispenseRow.id, actorUserId]
      );
    }
    let updatedPrescription = null;
    if (prescription) {
      const newDispensed = prescription.quantity_dispensed + quantity;
      const newStatus = newDispensed >= prescription.quantity_prescribed
        ? 'dispensed' : 'partially_dispensed';
      const { rows: rxRows } = await client.query(
        `UPDATE clinic_prescriptions
            SET quantity_dispensed = $1, status = $2, updated_at = NOW()
          WHERE id = $3
          RETURNING id`,
        [newDispensed, newStatus, prescription.id]
      );
      const { rows: full } = await client.query(
        `${PRESCRIPTION_SELECT} WHERE rx.id = $1`, [rxRows[0].id]
      );
      updatedPrescription = prescriptionView(full[0]);
    }
    await clinicService._shared.writeAccess(client,clinicId,patientId,actorUserId,actor.role,'dispense_recorded');
    await client.query('COMMIT');
    return {
      dispense:dispenseView(dispenseRow,medicationId),
      allocations,
      prescription: updatedPrescription,
      replayed:false,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Read only the caller's own recorded operation after reauthorizing the
// exact active patient/prescription. No medication instructions or identity.
async function lookupDispenseOperation(clinicId,actorUserId,input){
  assertUuid(clinicId,'clinicId');const operationId=assertUuid(input?.operationId,'operationId').toLowerCase();
  await requireMembership(clinicId,actorUserId,PHARMACY_ROLES);
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,PHARMACY_ROLES,client);
    const {rows:hints}=await client.query('SELECT prescription_id FROM clinic_dispenses WHERE clinic_id=$1 AND operation_id=$2 AND dispensed_by_user_id=$3',[clinicId,operationId,actorUserId]);
    if(!hints[0]){await client.query('COMMIT');return {recorded:false};}
    const rx=await lockPrescription(client,clinicId,hints[0].prescription_id);
    const {rows}=await client.query('SELECT id,prescription_id,operation_id,quantity,status FROM clinic_dispenses WHERE clinic_id=$1 AND operation_id=$2 AND dispensed_by_user_id=$3 AND prescription_id=$4 AND patient_id=$5',[clinicId,operationId,actorUserId,rx.id,rx.patient_id]);
    if(!rows[0])throw new ClinicError(409,'Dispense record requires reconciliation');
    const row=rows[0];
    await clinicService._shared.writeAccess(client,clinicId,rx.patient_id,actorUserId,actor.role,'dispense_operation_read');
    await client.query('COMMIT');
    return {recorded:true,operationId:row.operation_id,kind:'dispense',status:row.status,intent:[row.prescription_id,Number(row.quantity)]};
  }catch(err){await client.query('ROLLBACK');throw err;}finally{client.release();}
}

async function voidDispense(clinicId, actorUserId, dispenseId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(dispenseId, 'dispenseId');
  await requireMembership(clinicId, actorUserId, PHARMACY_ROLES);
  const reason = input?.reason ? String(input.reason).trim() : null;
  if (!reason) throw new ClinicError(400, 'A reason is required to void a dispense');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,PHARMACY_ROLES,client);
    const { rows: before }=await client.query(
      `SELECT patient_id,prescription_id FROM clinic_dispenses WHERE id=$1 AND clinic_id=$2`,[dispenseId,clinicId]);
    if(!before[0])throw new ClinicError(404,'Dispense not found');
    const prior=before[0];
    if(!prior.patient_id||!prior.prescription_id)throw new ClinicError(409,'Legacy dispense requires reconciliation before returning stock');
    await lockActivePatient(client,clinicId,prior.patient_id);
    const { rows: prescriptions }=await client.query(
      `SELECT * FROM clinic_prescriptions WHERE id=$1 AND clinic_id=$2 AND patient_id=$3 AND deleted_at IS NULL FOR UPDATE`,
      [prior.prescription_id,clinicId,prior.patient_id]);
    const rx=prescriptions[0];
    if(!rx)throw new ClinicError(409,'Dispense prescription scope changed');
    const { rows }=await client.query(
      `SELECT * FROM clinic_dispenses WHERE id=$1 AND clinic_id=$2 FOR UPDATE`,[dispenseId,clinicId]);
    const dispenseRow=rows[0];
    if(!dispenseRow||dispenseRow.patient_id!==prior.patient_id||dispenseRow.prescription_id!==prior.prescription_id)
      throw new ClinicError(409,'Dispense changed; reload and retry');
    if (dispenseRow.status !== 'completed') {
      throw new ClinicError(409, 'Dispense is already voided');
    }
    // A billed dispense cannot quietly return to stock (second
    // review finding 4): its invoice line would keep charging for
    // medicine that went back on the shelf. Voided invoices delete
    // their lines, so any line still present belongs to a live
    // invoice and blocks the void with its number.
    const { rows: billed } = await client.query(
      `SELECT i.invoice_number,i.clinic_id AS invoice_clinic_id,l.clinic_id AS line_clinic_id
         FROM clinic_invoice_lines l
         JOIN clinic_invoices i ON i.id = l.invoice_id
        WHERE l.dispense_id = $1
        LIMIT 1`,
      [dispenseId]
    );
    if (billed[0]) {
      if(billed[0].invoice_clinic_id!==clinicId||billed[0].line_clinic_id!==clinicId)throw new ClinicError(409,'Dispense billing custody requires reconciliation');
      throw new ClinicError(409,
        `This dispense is billed on ${billed[0].invoice_number}; void that invoice before returning the stock`);
    }
    const { rows: allocations } = await client.query(
      `SELECT a.*, l.medication_id,l.clinic_id,l.deleted_at
         FROM clinic_dispense_allocations a
         JOIN clinic_stock_lots l ON l.id = a.lot_id
        WHERE a.dispense_id = $1
        ORDER BY l.expires_on ASC NULLS LAST,l.created_at ASC,l.id ASC
        FOR UPDATE OF l`,
      [dispenseId]
    );
    if(!allocations.length||allocations.some(a=>a.clinic_id!==clinicId||a.medication_id!==rx.medication_id||a.deleted_at!==null||!Number.isSafeInteger(a.quantity)||a.quantity<=0)||
       allocations.reduce((sum,a)=>sum+a.quantity,0)!==dispenseRow.quantity||rx.quantity_dispensed<dispenseRow.quantity)
      throw new ClinicError(409,'Dispense stock/custody evidence does not reconcile');
    for (const allocation of allocations) {
      await client.query(
        `UPDATE clinic_stock_lots
            SET quantity_on_hand = quantity_on_hand + $1, updated_at = NOW()
          WHERE id = $2`,
        [allocation.quantity, allocation.lot_id]
      );
      await client.query(
        `INSERT INTO clinic_stock_movements
           (clinic_id, medication_id, lot_id, movement_type, quantity_delta,
            reason, dispense_id, actor_user_id)
         VALUES ($1, $2, $3, 'void_return', $4, $5, $6, $7)`,
        [clinicId, allocation.medication_id, allocation.lot_id,
          allocation.quantity, reason, dispenseId, actorUserId]
      );
    }
    const { rows: updated } = await client.query(
      `UPDATE clinic_dispenses
          SET status = 'voided', voided_by_user_id = $1, void_reason = $2,
              updated_at = NOW()
        WHERE id = $3
        RETURNING *`,
      [actorUserId, reason, dispenseId]
    );
    let updatedPrescription = null;
    if (dispenseRow.prescription_id) {
      const newDispensed = rx.quantity_dispensed - dispenseRow.quantity;
      const newStatus = rx.status==='cancelled' ? 'cancelled' :
        newDispensed === 0 ? 'pending' : 'partially_dispensed';
      await client.query(
        `UPDATE clinic_prescriptions
            SET quantity_dispensed = $1, status = $2, updated_at = NOW()
          WHERE id = $3`,
        [newDispensed, newStatus, rx.id]
      );
      const { rows: full } = await client.query(
        `${PRESCRIPTION_SELECT} WHERE rx.id = $1`, [rx.id]
      );
      updatedPrescription = prescriptionView(full[0]);
    }
    await client.query('COMMIT');
    return {
      dispense: {
        id: updated[0].id,
        clinicId: updated[0].clinic_id,
        prescriptionId: updated[0].prescription_id,
        patientId: updated[0].patient_id,
        quantity: updated[0].quantity,
        status: updated[0].status,
        voidReason: updated[0].void_reason,
        createdAt: updated[0].created_at,
      },
      prescription: updatedPrescription,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function setMedicationPrice(clinicId, actorUserId, medicationId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(medicationId, 'medicationId');
  await requireMembership(clinicId, actorUserId, PHARMACY_ROLES);
  let salePrice = null;
  let saleCurrency = null;
  if (input?.salePrice !== undefined && input?.salePrice !== null && input?.salePrice !== '') {
    salePrice = Number(input.salePrice);
    if (!Number.isFinite(salePrice) || salePrice < 0) {
      throw new ClinicError(400, 'salePrice must be a number >= 0');
    }
    salePrice = Math.round(salePrice * 100) / 100;
    saleCurrency = input?.saleCurrency || 'HTG';
    if (!['HTG', 'USD'].includes(saleCurrency)) {
      throw new ClinicError(400, 'saleCurrency must be HTG or USD');
    }
  }
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,PHARMACY_ROLES,client);
    const { rows } = await client.query(
      `UPDATE clinic_medications
          SET sale_price = $1, sale_currency = $2, updated_at = NOW()
        WHERE id = $3 AND clinic_id = $4 AND deleted_at IS NULL
        RETURNING *`,
      [salePrice, saleCurrency, medicationId, clinicId]
    );
    if (!rows[0]) throw new ClinicError(404, 'Medication not found');
    const result=medicationView(rows[0]);
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;}
  finally{client.release();}
}

module.exports = {
  PHARMACY_ROLES,
  RX_READ_ROLES,
  MEDICATION_FORMS,
  createMedication,
  setMedicationPrice,
  listMedications,
  receiveStock,
  listLots,
  adjustStock,
  listExpiring,
  prescribe,
  cancelPrescription,
  listVisitPrescriptions,
  listPendingPrescriptions,
  dispense,
  lookupDispenseOperation,
  voidDispense,
};
