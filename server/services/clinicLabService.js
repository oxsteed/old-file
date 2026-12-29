'use strict';

/**
 * Clinic Phase 5: lab orders, samples, results (goal_9dcda01bcd86).
 *
 * The chain is deliberately strict: order on an open visit, collect
 * (the sample gets its printed code at collection, from the clinic
 * sequence), then result with a value and a closed flag. Every step
 * is a compare-and-swap on the current status, so two people cannot
 * collect or result the same order twice. Resulted orders bill onto
 * the visit invoice as lab lines in Phase 4's create-from-visit.
 */

const crypto = require('crypto');
const db = require('../db');
const clinicService = require('./clinicService');
const { classifyCiphertext } = require('../utils/encryption');

const { ClinicError, CLINICAL_WRITE_ROLES } = clinicService;
const {
  requireMembership, withClinicTransaction, writeAccess, encJson, decJson, assertUuid,
} = clinicService._shared;

// Who works the bench: the lab role, plus nurse and clinician cover
// in a small clinic, under owner/admin.
const LAB_ROLES = Object.freeze(['owner', 'admin', 'lab', 'nurse', 'clinician']);
// Lab result content is clinical. Front desk may coordinate appointment
// and collection but does not receive patient results, medication or PHI
// on a shared chart/login. Cashier and pharmacist also cannot read these.
const LAB_READ_ROLES = Object.freeze(
  ['owner', 'admin', 'lab', 'clinician', 'nurse']);
const RESULT_FLAGS = Object.freeze(
  ['normal', 'high', 'low', 'critical', 'positive', 'negative']);

const ORDER_TABLE = 'clinic_lab_orders';
const AMENDMENT_TABLE = 'clinic_lab_result_amendments';

// The lab migration has never shipped. Every value (including a closed
// flag, which can disclose a positive diagnosis), notes, and amendment
// reason is encrypted. This path must never accept unbound legacy v1,
// plaintext or a ciphertext copied from another row/column.
function clinicalText(input, label, limit, { required = true, number = false } = {}) {
  if (input == null || input === '') {
    if (!required) return null;
    throw new ClinicError(400, label + ' is required');
  }
  if (typeof input !== 'string' && !(number && typeof input === 'number' && Number.isFinite(input))) {
    throw new ClinicError(400, label + ' must be text');
  }
  const value = String(input).trim();
  if (!value) {
    if (!required) return null;
    throw new ClinicError(400, label + ' is required');
  }
  if (value.length > limit) throw new ClinicError(400, label + ' is too long');
  return value;
}
function labEvidenceError() {
  // No key ID, raw clinical data, malformed ciphertext or JSON parse
  // snippets in an exception returned to the controller or logs.
  return new ClinicError(500, 'Lab result evidence unavailable');
}
function encryptClinical(value, table, column, rowId, field, binding = {}) {
  if (value === null) return null;
  try {
    const cipher = encJson({ [field]: value, ...binding }, 'identity', table, column, rowId);
    const info = classifyCiphertext(cipher);
    if (info.format !== 'v2' || !info.wellFormed) throw labEvidenceError();
    return cipher;
  } catch (_) { throw labEvidenceError(); }
}
function decryptClinical(cipher, table, column, rowId, field, required = false, binding = {}) {
  if (cipher === null) {
    if (required) throw labEvidenceError();
    return null;
  }
  try {
    const info = classifyCiphertext(cipher);
    if (info.format !== 'v2' || !info.wellFormed) throw labEvidenceError();
    const decoded = decJson(cipher, 'identity', table, column, rowId);
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)
      || Object.keys(decoded).length !== 1 + Object.keys(binding).length
      || Object.entries(binding).some(([k, v]) => decoded[k] !== v)
      || typeof decoded[field] !== 'string' || !decoded[field].trim() || (field === 'flag' && !RESULT_FLAGS.includes(decoded[field]))) {
      throw labEvidenceError();
    }
    return decoded[field];
  } catch (_) { throw labEvidenceError(); }
}
function readResult(row) {
  if (row.status !== 'resulted') {
    if (row.result_value_encrypted !== null || row.result_flag_encrypted !== null
        || row.result_notes_encrypted !== null) throw labEvidenceError();
    return { value: null, flag: null, notes: null };
  }
  return {
    value: decryptClinical(row.result_value_encrypted, ORDER_TABLE, 'result_value_encrypted', row.id, 'value', true),
    flag: decryptClinical(row.result_flag_encrypted, ORDER_TABLE, 'result_flag_encrypted', row.id, 'flag', true),
    notes: decryptClinical(row.result_notes_encrypted, ORDER_TABLE, 'result_notes_encrypted', row.id, 'notes'),
  };
}

// Every patient-dependent lab writer locks the active scoped patient
// before any visit/order child row. A merge/delete can change the
// preliminary identity: re-read under the patient lock and refuse
// if the child has moved or the patient is no longer active.
async function lockActivePatient(client, clinicId, patientId) {
  const { rows } = await client.query(
    `SELECT id FROM clinic_patients
       WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL AND merged_into_patient_id IS NULL FOR UPDATE`,
    [patientId, clinicId]);
  if (!rows[0]) throw new ClinicError(409, 'Patient is no longer active; refresh the chart');
}
async function lockOrder(client, clinicId, orderId) {
  const { rows: prior } = await client.query(
    `SELECT patient_id FROM clinic_lab_orders
       WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`, [orderId, clinicId]);
  if (!prior[0]) throw new ClinicError(404, 'Lab order not found');
  await lockActivePatient(client, clinicId, prior[0].patient_id);
  const { rows } = await client.query(
    `SELECT * FROM clinic_lab_orders
      WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL FOR UPDATE`, [orderId, clinicId]);
  if (!rows[0] || rows[0].patient_id !== prior[0].patient_id) {
    throw new ClinicError(409, 'Lab order changed; refresh the chart');
  }
  return rows[0];
}

async function createLabTest(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, ['owner', 'admin', 'lab']);
  const name = String(input?.name || '').trim();
  if (!name) throw new ClinicError(400, 'Lab test name is required');
  let price = null;
  let priceCurrency = null;
  if (input?.price !== undefined && input?.price !== null && input?.price !== '') {
    price = Number(input.price);
    if (!Number.isFinite(price) || price < 0) {
      throw new ClinicError(400, 'price must be a number >= 0');
    }
    price = Math.round(price * 100) / 100;
    priceCurrency = input?.priceCurrency || 'HTG';
    if (!['HTG', 'USD'].includes(priceCurrency)) {
      throw new ClinicError(400, 'priceCurrency must be HTG or USD');
    }
  }
  return withClinicTransaction(clinicId,actorUserId,['owner','admin','lab'],async client=>{
  const { rows: existing } = await client.query(
    `SELECT id FROM clinic_lab_tests
      WHERE clinic_id = $1 AND deleted_at IS NULL AND is_active = TRUE
        AND lower(name) = lower($2)`,
    [clinicId, name]
  );
  if (existing[0]) {
    throw new ClinicError(409, 'That lab test already exists in the catalog');
  }
  let rows;
  try {
    ({ rows } = await client.query(
      `INSERT INTO clinic_lab_tests
         (clinic_id, name, code, unit_label, reference_range, price,
          price_currency, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [clinicId, name,
        input?.code ? String(input.code).trim() : null,
        input?.unitLabel ? String(input.unitLabel).trim() : null,
        input?.referenceRange ? String(input.referenceRange).trim() : null,
        price, priceCurrency, actorUserId]
    ));
  } catch (err) {
    // The catalog unique index racing the dedupe check (second
    // review finding 14).
    if (err && err.code === '23505') {
      throw new ClinicError(409, 'That lab test already exists in the catalog');
    }
    throw err;
  }
  return labTestView(rows[0]);
  });
}

function labTestView(row) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    name: row.name,
    code: row.code,
    unitLabel: row.unit_label,
    referenceRange: row.reference_range,
    price: row.price === null ? null : Number(row.price),
    priceCurrency: row.price_currency,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

async function listLabTests(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  return withClinicTransaction(clinicId,actorUserId,null,async client=>{
  const { rows } = await client.query(
    `SELECT * FROM clinic_lab_tests
      WHERE clinic_id = $1 AND deleted_at IS NULL AND is_active = TRUE
      ORDER BY name ASC`,
    [clinicId]
  );
  return rows.map(labTestView);
  });
}

function amendmentView(row) {
  const binding = { labOrderId: row.lab_order_id, revision: row.revision };
  return {
    id: row.id,
    labOrderId: row.lab_order_id,
    previousValue: decryptClinical(row.previous_value_encrypted, AMENDMENT_TABLE, 'previous_value_encrypted', row.id, 'value', true, binding),
    previousFlag: decryptClinical(row.previous_flag_encrypted, AMENDMENT_TABLE, 'previous_flag_encrypted', row.id, 'flag', true, binding),
    previousNotes: decryptClinical(row.previous_notes_encrypted, AMENDMENT_TABLE, 'previous_notes_encrypted', row.id, 'notes', false, binding),
    reason: decryptClinical(row.reason_encrypted, AMENDMENT_TABLE, 'reason_encrypted', row.id, 'reason', true, binding),
    amendedByUserId: row.amended_by_user_id,
    createdAt: row.created_at,
  };
}

// Complete correction history is scoped to the exact clinic and ordered
// by a monotonic revision recorded under the patient's and order's locks.
async function attachAmendments(views, client = db) {
  if (!views.length) return views;
  const clinicId = views[0].clinicId;
  if (views.some(view => view.clinicId !== clinicId)) throw labEvidenceError();
  const ids = views.map((view) => view.id);
  const { rows } = await client.query(
    `SELECT * FROM clinic_lab_result_amendments
      WHERE clinic_id = $1 AND lab_order_id = ANY($2::uuid[])
      ORDER BY revision ASC`,
    [clinicId, ids]
  );
  const byOrder = new Map();
  for (const row of rows) {
    const list = byOrder.get(row.lab_order_id) || [];
    list.push(amendmentView(row));
    byOrder.set(row.lab_order_id, list);
  }
  for (const view of views) {
    view.amendments = byOrder.get(view.id) || [];
  }
  return views;
}

function labOrderView(row) {
  const result = readResult(row);
  return {
    id: row.id,
    clinicId: row.clinic_id,
    visitId: row.visit_id,
    patientId: row.patient_id,
    patientCode: row.patient_code || null,
    labTestId: row.lab_test_id,
    testName: row.test_name || null,
    testCode: row.test_code || null,
    unitLabel: row.unit_label || null,
    referenceRange: row.reference_range || null,
    status: row.status,
    sampleCode: row.sample_code,
    resultValue: result.value,
    resultFlag: result.flag,
    resultNotes: result.notes,
    collectedAt: row.collected_at,
    resultedAt: row.resulted_at,
    createdAt: row.created_at,
    amendments: [],
  };
}

const ORDER_SELECT = `
  SELECT o.*, t.name AS test_name, t.code AS test_code,
         t.unit_label, t.reference_range, p.patient_code
    FROM clinic_lab_orders o
    JOIN clinic_lab_tests t ON t.id = o.lab_test_id AND t.clinic_id = o.clinic_id
    JOIN clinic_patients p ON p.id = o.patient_id AND p.clinic_id = o.clinic_id AND p.deleted_at IS NULL AND p.merged_into_patient_id IS NULL
    JOIN clinic_visits v ON v.id = o.visit_id AND v.clinic_id = o.clinic_id AND v.patient_id = o.patient_id AND v.deleted_at IS NULL`;

async function readOrderInTransaction(client, clinicId, orderId) {
  const { rows } = await client.query(`${ORDER_SELECT}
    WHERE o.id = $1 AND o.clinic_id = $2 AND o.deleted_at IS NULL`, [orderId, clinicId]);
  if (!rows[0]) throw labEvidenceError();
  const [view] = await attachAmendments([labOrderView(rows[0])], client);
  return view;
}

async function orderLab(clinicId, actorUserId, visitId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  assertUuid(input?.labTestId, 'labTestId');
  await requireMembership(clinicId, actorUserId, CLINICAL_WRITE_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,CLINICAL_WRITE_ROLES,client);
    const { rows: prior } = await client.query(
      `SELECT patient_id FROM clinic_visits
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`, [visitId, clinicId]);
    if (!prior[0]) throw new ClinicError(404, 'Visit not found');
    await lockActivePatient(client, clinicId, prior[0].patient_id);
    const { rows: visits } = await client.query(
      `SELECT id, patient_id, status FROM clinic_visits
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL FOR UPDATE`, [visitId, clinicId]);
    const visit = visits[0];
    if (!visit || visit.patient_id !== prior[0].patient_id) {
      throw new ClinicError(409, 'Visit changed; refresh the chart');
    }
    if (['completed', 'cancelled', 'no_show'].includes(visit.status)) {
      throw new ClinicError(409, 'A closed visit cannot gain a lab order');
    }
    const { rows: tests } = await client.query(
      `SELECT id FROM clinic_lab_tests
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL AND is_active = TRUE FOR SHARE`,
      [input.labTestId, clinicId]);
    if (!tests[0]) throw new ClinicError(404, 'Lab test not found');
    const { rows } = await client.query(
      `INSERT INTO clinic_lab_orders
         (id, clinic_id, visit_id, patient_id, lab_test_id, ordered_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [crypto.randomUUID(), clinicId, visitId, visit.patient_id, input.labTestId, actorUserId]);
    await writeAccess(client,clinicId,visit.patient_id,actorUserId,actor.role,'lab_order_create');
    const view = await readOrderInTransaction(client, clinicId, rows[0].id);
    await client.query('COMMIT');
    return view;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }

}

async function listOrderSnapshot(clinicId, actorUserId, sql, values, worklist=false) {
  const client = await db.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const actor=await requireMembership(clinicId,actorUserId,LAB_READ_ROLES,client);
    const {rows}=await client.query(sql,values);
    for(const patientId of [...new Set(rows.map(r=>r.patient_id))].sort())
      await writeAccess(client,clinicId,patientId,actorUserId,actor.role,'lab_result_read');
    rows.sort((a,b)=>(worklist?Number(b.status==='sample_collected')-Number(a.status==='sample_collected'):0)||new Date(a.created_at)-new Date(b.created_at)||a.id.localeCompare(b.id));
    const views = await attachAmendments(rows.map(labOrderView), client);
    await client.query('COMMIT');
    return views;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }
}
async function listVisitLabOrders(clinicId, actorUserId, visitId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  await requireMembership(clinicId, actorUserId, LAB_READ_ROLES);
  return listOrderSnapshot(clinicId,actorUserId,`${ORDER_SELECT}
      WHERE o.clinic_id = $1 AND o.visit_id = $2 AND o.deleted_at IS NULL
      ORDER BY p.id,o.id FOR SHARE OF p`, [clinicId, visitId]);
}
async function listLabWorklist(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, LAB_READ_ROLES);
  return listOrderSnapshot(clinicId,actorUserId,`${ORDER_SELECT}
      WHERE o.clinic_id = $1 AND o.deleted_at IS NULL
        AND o.status IN ('ordered', 'sample_collected')
      ORDER BY p.id,o.id FOR SHARE OF p`, [clinicId],true);
}

async function transitionOrder(clinicId, actorUserId, orderId, fromStatus, action, update, clinicWrite=false) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,LAB_ROLES,client,{clinicWrite});
    const order = await lockOrder(client, clinicId, orderId);
    if (![].concat(fromStatus).includes(order.status)) {
      throw new ClinicError(409, 'Lab order status changed; refresh the chart');
    }
    await writeAccess(client,clinicId,order.patient_id,actorUserId,actor.role,action);
    const updated = await update(client, order);
    const view = await readOrderInTransaction(client, clinicId, updated.id);
    await client.query('COMMIT');
    return view;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function collectSample(clinicId, actorUserId, orderId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(orderId, 'orderId');
  await requireMembership(clinicId, actorUserId, LAB_ROLES);
  return transitionOrder(clinicId, actorUserId, orderId, 'ordered', 'lab_collect', async (client, order) => {
    const { rows: clinics } = await client.query(
      `UPDATE clinics SET next_lab_seq = next_lab_seq + 1, updated_at = NOW()
        WHERE id = $1
        RETURNING next_lab_seq`,
      [clinicId]
    );
    const sampleCode = `LAB-${String(clinics[0].next_lab_seq).padStart(5, '0')}`;
    const { rows } = await client.query(
      `UPDATE clinic_lab_orders
          SET status = 'sample_collected', sample_code = $1,
              collected_by_user_id = $2, collected_at = NOW(), updated_at = NOW()
        WHERE id = $3 AND clinic_id = $4 AND patient_id = $5
        RETURNING *`,
      [sampleCode, actorUserId, orderId, clinicId, order.patient_id]
    );
    return rows[0];
  },true);
}

async function resultLab(clinicId, actorUserId, orderId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(orderId, 'orderId');
  await requireMembership(clinicId, actorUserId, LAB_ROLES);
  const resultValue = clinicalText(input?.resultValue, 'Result value', 4096, {number:true});
  const notes = clinicalText(input?.notes, 'Result notes', 12000, {required:false});
  if (!RESULT_FLAGS.includes(input?.resultFlag)) {
    throw new ClinicError(400, 'Unknown result flag');
  }
  return transitionOrder(clinicId, actorUserId, orderId, 'sample_collected', 'lab_result_write',
    async (client, order) => {
      const valueCipher = encryptClinical(resultValue, ORDER_TABLE, 'result_value_encrypted', order.id, 'value');
      const flagCipher = encryptClinical(input.resultFlag, ORDER_TABLE, 'result_flag_encrypted', order.id, 'flag');
      const notesCipher = encryptClinical(notes, ORDER_TABLE, 'result_notes_encrypted', order.id, 'notes');
      const { rows } = await client.query(
        `UPDATE clinic_lab_orders
            SET status = 'resulted', result_value_encrypted = $1, result_flag_encrypted = $2,
                result_notes_encrypted = $3, resulted_by_user_id = $4,
                resulted_at = NOW(), updated_at = NOW()
          WHERE id = $5 AND clinic_id = $6 AND patient_id = $7
          RETURNING *`,
        [valueCipher, flagCipher, notesCipher, actorUserId, orderId, clinicId, order.patient_id]
      );
      return rows[0];
    });
}

async function cancelLabOrder(clinicId, actorUserId, orderId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(orderId, 'orderId');
  await requireMembership(clinicId, actorUserId, LAB_ROLES);
  return transitionOrder(clinicId, actorUserId, orderId, ['ordered', 'sample_collected'], 'lab_cancel', async (client, order) => {
    const { rows } = await client.query(
      `UPDATE clinic_lab_orders
          SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1 AND clinic_id = $2 AND patient_id = $3 RETURNING *`,
      [orderId, clinicId, order.patient_id]);
    return rows[0];
  });
}

// Correcting a resulted value (second review finding 3): the previous
// result is preserved in clinic_lab_result_amendments with the reason
// before the new value lands, so the chart always shows what the
// result is now and what it was before each correction.
async function amendLabResult(clinicId, actorUserId, orderId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(orderId, 'orderId');
  await requireMembership(clinicId, actorUserId, LAB_ROLES);
  const resultValue = clinicalText(input?.resultValue, 'Corrected result value', 4096, {number:true});
  if (!RESULT_FLAGS.includes(input?.resultFlag)) {
    throw new ClinicError(400, 'Unknown result flag');
  }
  const reason = clinicalText(input?.reason, 'Correction reason', 4000);
  const notes = input?.notes !== undefined
    ? clinicalText(input.notes, 'Result notes', 12000, {required:false}) : undefined;
  return transitionOrder(clinicId, actorUserId, orderId, 'resulted', 'lab_amend', async (client, order) => {
    // Authenticate and decode every old clinical field before writing any
    // record. Re-encrypt for the new immutable amendment's own UUID,
    // column and table; copying the order ciphertext is forbidden.
    const old = readResult(order);
    const amendmentId = crypto.randomUUID();
    const { rows: revisions } = await client.query(
      `SELECT COALESCE(MAX(revision), 0) + 1 AS next_revision
         FROM clinic_lab_result_amendments WHERE clinic_id = $1 AND lab_order_id = $2`,
      [clinicId, orderId]);
    const revision = revisions[0].next_revision;
    if (!Number.isSafeInteger(revision) || revision <= 0) throw labEvidenceError();
    // The actual parent and sequence are authenticated in the payload,
    // in addition to the conventional exact amendment row ID AAD.
    const binding = { labOrderId: order.id, revision };
    const previousValue = encryptClinical(old.value, AMENDMENT_TABLE, 'previous_value_encrypted', amendmentId, 'value', binding);
    const previousFlag = encryptClinical(old.flag, AMENDMENT_TABLE, 'previous_flag_encrypted', amendmentId, 'flag', binding);
    const previousNotes = encryptClinical(old.notes, AMENDMENT_TABLE, 'previous_notes_encrypted', amendmentId, 'notes', binding);
    const reasonCipher = encryptClinical(reason, AMENDMENT_TABLE, 'reason_encrypted', amendmentId, 'reason', binding);
    const valueCipher = encryptClinical(resultValue, ORDER_TABLE, 'result_value_encrypted', order.id, 'value');
    const flagCipher = encryptClinical(input.resultFlag, ORDER_TABLE, 'result_flag_encrypted', order.id, 'flag');
    const notesCipher = encryptClinical(notes === undefined ? old.notes : notes,
      ORDER_TABLE, 'result_notes_encrypted', order.id, 'notes');
    await client.query(
      `INSERT INTO clinic_lab_result_amendments
         (id, clinic_id, lab_order_id, revision, previous_value_encrypted, previous_flag_encrypted,
          previous_notes_encrypted, reason_encrypted, amended_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [amendmentId, clinicId, orderId, revision, previousValue, previousFlag, previousNotes, reasonCipher, actorUserId]);
    const { rows } = await client.query(
      `UPDATE clinic_lab_orders
          SET result_value_encrypted = $1, result_flag_encrypted = $2,
              result_notes_encrypted = $3, resulted_by_user_id = $4,
              resulted_at = NOW(), updated_at = NOW()
        WHERE id = $5 AND clinic_id = $6 AND patient_id = $7 RETURNING *`,
      [valueCipher, flagCipher, notesCipher, actorUserId, orderId, clinicId, order.patient_id]);
    return rows[0];
  });
}

module.exports = {
  LAB_ROLES,
  LAB_READ_ROLES,
  RESULT_FLAGS,
  createLabTest,
  listLabTests,
  orderLab,
  listVisitLabOrders,
  listLabWorklist,
  collectSample,
  resultLab,
  amendLabResult,
  cancelLabOrder,
};
