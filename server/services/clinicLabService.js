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

const { ClinicError, CLINICAL_WRITE_ROLES } = clinicService;
const {
  requireMembership, encJson, decJson, assertUuid,
} = clinicService._shared;

// Who works the bench: the lab role, plus nurse and clinician cover
// in a small clinic, under owner/admin.
const LAB_ROLES = Object.freeze(['owner', 'admin', 'lab', 'nurse', 'clinician']);
// Who may read results (second review finding 7): the bench, the
// clinical team, and the front desk that hands results to patients.
// Cashier and pharmacist have no path to lab values.
const LAB_READ_ROLES = Object.freeze(
  ['owner', 'admin', 'lab', 'clinician', 'nurse', 'receptionist']);
const RESULT_FLAGS = Object.freeze(
  ['normal', 'high', 'low', 'critical', 'positive', 'negative']);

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
  const { rows: existing } = await db.query(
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
    ({ rows } = await db.query(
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
  await requireMembership(clinicId, actorUserId);
  const { rows } = await db.query(
    `SELECT * FROM clinic_lab_tests
      WHERE clinic_id = $1 AND deleted_at IS NULL AND is_active = TRUE
      ORDER BY name ASC`,
    [clinicId]
  );
  return rows.map(labTestView);
}

function amendmentView(row) {
  const notes = row.previous_notes_encrypted
    ? decJson(row.previous_notes_encrypted, 'identity',
      'clinic_lab_orders', 'result_notes_encrypted', row.lab_order_id) || {}
    : {};
  return {
    id: row.id,
    labOrderId: row.lab_order_id,
    previousValue: row.previous_value,
    previousFlag: row.previous_flag,
    previousNotes: notes.notes || null,
    reason: row.reason,
    amendedByUserId: row.amended_by_user_id,
    createdAt: row.created_at,
  };
}

// Correction history rides along on every order read (second review
// finding 3): a resulted value that was amended must never look like
// an original entry, in the worklist, the chart, or anywhere else.
async function attachAmendments(views) {
  if (!views.length) return views;
  const ids = views.map((view) => view.id);
  const { rows } = await db.query(
    `SELECT * FROM clinic_lab_result_amendments
      WHERE lab_order_id = ANY($1::uuid[])
      ORDER BY created_at ASC`,
    [ids]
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
  const notes = row.result_notes_encrypted
    ? decJson(row.result_notes_encrypted, 'identity',
      'clinic_lab_orders', 'result_notes_encrypted', row.id) || {}
    : {};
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
    resultValue: row.result_value,
    resultFlag: row.result_flag,
    resultNotes: notes.notes || null,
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
    JOIN clinic_lab_tests t ON t.id = o.lab_test_id
    JOIN clinic_patients p ON p.id = o.patient_id`;

async function orderLab(clinicId, actorUserId, visitId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  assertUuid(input?.labTestId, 'labTestId');
  await requireMembership(clinicId, actorUserId, CLINICAL_WRITE_ROLES);
  const { rows: visits } = await db.query(
    `SELECT id, patient_id, status FROM clinic_visits
      WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`,
    [visitId, clinicId]
  );
  const visit = visits[0];
  if (!visit) throw new ClinicError(404, 'Visit not found');
  if (['completed', 'cancelled', 'no_show'].includes(visit.status)) {
    throw new ClinicError(409, 'A closed visit cannot gain a lab order');
  }
  const { rows: tests } = await db.query(
    `SELECT id FROM clinic_lab_tests
      WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL AND is_active = TRUE`,
    [input.labTestId, clinicId]
  );
  if (!tests[0]) throw new ClinicError(404, 'Lab test not found');
  const { rows } = await db.query(
    `INSERT INTO clinic_lab_orders
       (id, clinic_id, visit_id, patient_id, lab_test_id, ordered_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [crypto.randomUUID(), clinicId, visitId, visit.patient_id, input.labTestId, actorUserId]
  );
  const { rows: full } = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [rows[0].id]);
  return labOrderView(full[0]);
}

async function listVisitLabOrders(clinicId, actorUserId, visitId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(visitId, 'visitId');
  await requireMembership(clinicId, actorUserId, LAB_READ_ROLES);
  const { rows } = await db.query(
    `${ORDER_SELECT}
      WHERE o.clinic_id = $1 AND o.visit_id = $2 AND o.deleted_at IS NULL
      ORDER BY o.created_at ASC`,
    [clinicId, visitId]
  );
  return attachAmendments(rows.map(labOrderView));
}

async function listLabWorklist(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, LAB_READ_ROLES);
  const { rows } = await db.query(
    `${ORDER_SELECT}
      WHERE o.clinic_id = $1 AND o.deleted_at IS NULL
        AND o.status IN ('ordered', 'sample_collected')
      ORDER BY (o.status = 'sample_collected') DESC, o.created_at ASC`,
    [clinicId]
  );
  return attachAmendments(rows.map(labOrderView));
}

async function transitionOrder(clinicId, actorUserId, orderId, fromStatus, update) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM clinic_lab_orders
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [orderId, clinicId]
    );
    const order = rows[0];
    if (!order) throw new ClinicError(404, 'Lab order not found');
    if (order.status !== fromStatus) {
      throw new ClinicError(409,
        `Lab order in status ${order.status} cannot move from ${fromStatus}`);
    }
    const updated = await update(client, order);
    await client.query('COMMIT');
    const { rows: full } = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [updated.id]);
    const [view] = await attachAmendments([labOrderView(full[0])]);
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
  return transitionOrder(clinicId, actorUserId, orderId, 'ordered', async (client) => {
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
        WHERE id = $3
        RETURNING *`,
      [sampleCode, actorUserId, orderId]
    );
    return rows[0];
  });
}

async function resultLab(clinicId, actorUserId, orderId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(orderId, 'orderId');
  await requireMembership(clinicId, actorUserId, LAB_ROLES);
  const resultValue = String(input?.resultValue || '').trim();
  if (!resultValue) throw new ClinicError(400, 'A result value is required');
  if (!RESULT_FLAGS.includes(input?.resultFlag)) {
    throw new ClinicError(400, 'Unknown result flag');
  }
  return transitionOrder(clinicId, actorUserId, orderId, 'sample_collected',
    async (client, order) => {
      const notesEncrypted = input?.notes
        ? encJson({ notes: String(input.notes).trim() }, 'identity',
          'clinic_lab_orders', 'result_notes_encrypted', order.id)
        : null;
      const { rows } = await client.query(
        `UPDATE clinic_lab_orders
            SET status = 'resulted', result_value = $1, result_flag = $2,
                result_notes_encrypted = $3, resulted_by_user_id = $4,
                resulted_at = NOW(), updated_at = NOW()
          WHERE id = $5
          RETURNING *`,
        [resultValue, input.resultFlag, notesEncrypted, actorUserId, orderId]
      );
      return rows[0];
    });
}

async function cancelLabOrder(clinicId, actorUserId, orderId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(orderId, 'orderId');
  await requireMembership(clinicId, actorUserId, LAB_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE clinic_lab_orders
          SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL
          AND status IN ('ordered', 'sample_collected')
        RETURNING id`,
      [orderId, clinicId]
    );
    if (!rows[0]) {
      const { rows: existing } = await client.query(
        `SELECT id FROM clinic_lab_orders
          WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL`,
        [orderId, clinicId]
      );
      if (!existing[0]) throw new ClinicError(404, 'Lab order not found');
      throw new ClinicError(409, 'A resulted lab order cannot be cancelled');
    }
    await client.query('COMMIT');
    const { rows: full } = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
    const [view] = await attachAmendments([labOrderView(full[0])]);
    return view;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Correcting a resulted value (second review finding 3): the previous
// result is preserved in clinic_lab_result_amendments with the reason
// before the new value lands, so the chart always shows what the
// result is now and what it was before each correction.
async function amendLabResult(clinicId, actorUserId, orderId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(orderId, 'orderId');
  await requireMembership(clinicId, actorUserId, LAB_ROLES);
  const resultValue = String(input?.resultValue || '').trim();
  if (!resultValue) throw new ClinicError(400, 'A corrected result value is required');
  if (!RESULT_FLAGS.includes(input?.resultFlag)) {
    throw new ClinicError(400, 'Unknown result flag');
  }
  const reason = input?.reason ? String(input.reason).trim() : null;
  if (!reason) throw new ClinicError(400, 'A reason is required to correct a result');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM clinic_lab_orders
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [orderId, clinicId]
    );
    const order = rows[0];
    if (!order) throw new ClinicError(404, 'Lab order not found');
    if (order.status !== 'resulted') {
      throw new ClinicError(409, 'Only a resulted order can be corrected');
    }
    await client.query(
      `INSERT INTO clinic_lab_result_amendments
         (clinic_id, lab_order_id, previous_value, previous_flag,
          previous_notes_encrypted, reason, amended_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [clinicId, orderId, order.result_value, order.result_flag,
        order.result_notes_encrypted, reason, actorUserId]
    );
    const notesEncrypted = input?.notes !== undefined
      ? (input.notes
        ? encJson({ notes: String(input.notes).trim() }, 'identity',
          'clinic_lab_orders', 'result_notes_encrypted', orderId)
        : null)
      : order.result_notes_encrypted;
    await client.query(
      `UPDATE clinic_lab_orders
          SET result_value = $1, result_flag = $2,
              result_notes_encrypted = $3, resulted_by_user_id = $4,
              resulted_at = NOW(), updated_at = NOW()
        WHERE id = $5`,
      [resultValue, input.resultFlag, notesEncrypted, actorUserId, orderId]
    );
    await client.query('COMMIT');
    const { rows: full } = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
    const [view] = await attachAmendments([labOrderView(full[0])]);
    return view;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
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
