'use strict';

/**
 * Clinic Phase 4: billing (goal_9dcda01bcd86).
 *
 * Dual-currency invoices (HTG or USD, one currency per invoice),
 * explicit waivers and sliding-scale discounts with a required
 * reason, and three tenders at launch per Emile 2026-12-29: cash
 * (in either currency, matching the invoice). Credit remains unavailable
 * until an authoritative payment/settlement integration exists.
 *
 * Money rules, fail closed throughout:
 * - Line prices are snapshotted onto the line when it is created;
 *   catalog price changes never rewrite an existing bill.
 * - Payments never exceed the remaining balance, and every payment
 *   stores the tender amount, tender currency, and the exchange rate
 *   actually used, so the daily reconciliation is a read, not a
 *   recomputation.
 * - Reference-only Credit claims are not verified money. No new Credit
 *   settlement is accepted; historical manual records are disclosed separately.
 * - Invoice status is derived from completed payments inside the
 *   same transaction that records them, with the invoice row locked.
 */

const crypto = require('crypto');
const db = require('../db');
const clinicService = require('./clinicService');
const { clinic: privateLines, failure: privacyFailure } = require('../security/privateRecords');

const { ClinicError } = clinicService;
const { requireMembership, assertUuid, assertDateString, clinicLocalDate } = clinicService._shared;

// Front desk builds invoices; only money roles take or void money.
const INVOICE_WRITE_ROLES = Object.freeze(
  ['owner', 'admin', 'clinician', 'nurse', 'receptionist', 'cashier']);
const MONEY_ROLES = Object.freeze(['owner', 'admin', 'cashier']);
const TENDERS = Object.freeze(['cash_htg', 'cash_usd']);
const CROSS_SCOPE = "(EXISTS (SELECT 1 FROM clinic_payments p WHERE p.invoice_id=i.id AND p.clinic_id<>i.clinic_id) OR EXISTS (SELECT 1 FROM clinic_invoice_lines l WHERE l.invoice_id=i.id AND l.clinic_id<>i.clinic_id))";
const UNVERIFIED_CREDIT = "EXISTS (SELECT 1 FROM clinic_payments p WHERE p.invoice_id=i.id AND p.clinic_id=i.clinic_id AND p.tender='oxsteed_credit' AND p.status='completed')";
const LINE_TYPES = Object.freeze(['consultation', 'medication', 'lab', 'other']);

// All three line sources share the existing invoice transaction. Catalog
// lines normally have no RETURNING clause, manual lines already return a row.
async function insertLine(client, sql, params, session, manual = false) {
  const result = await client.query(session && !manual ? sql + ' RETURNING *' : sql, params);
  if (session) {
    if (result.rows.length !== 1) throw privacyFailure();
    const values = await session.insert(client, result.rows[0], {
      clinicId: params[0], invoiceId: params[1],
    });
    if (privateLines.strict) Object.assign(result.rows[0], values);
  }
  return result;
}

function decimal(value, label, places, max) {
  const num = Number(value);
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim()==='' ||
      !Number.isFinite(num) || num < 0 || num > max ||
      !new RegExp(`^\\d+(?:\\.\\d{1,${places}})?$`).test(String(value).trim())) {
    throw new ClinicError(400, `${label} must be a nonnegative number with at most ${places} decimal places`);
  }
  return num;
}
function money(value,label){return decimal(value,label,2,9999999999.99);}
function round2(num){return Math.round(num*100)/100;}
function cents(value){return BigInt(Math.round(Number(value)*100));}
function exactLineTotal(quantity,unitAmount){
  const result=Number((cents(quantity)*cents(unitAmount)+50n)/100n)/100;
  if(result>9999999999.99)throw new ClinicError(400,'Line total exceeds supported amount');
  return result;
}
function exactDiscount(subtotal,percent){
  return Number((cents(subtotal)*cents(percent)+5000n)/10000n)/100;
}

async function setCreditRate(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, ['owner', 'admin']);
  const rate = decimal(input?.creditUsdHtgRate,'creditUsdHtgRate',4,99999999.9999);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new ClinicError(400, 'creditUsdHtgRate must be a number above 0');
  }
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,['owner','admin'],client,{clinicWrite:true});
    const { rows } = await client.query(
      `UPDATE clinics SET credit_usd_htg_rate = $1, updated_at = NOW()
        WHERE id = $2 AND deleted_at IS NULL AND is_active=TRUE
        RETURNING id, credit_usd_htg_rate`,
      [rate, clinicId]
    );
    if (!rows[0]) throw new ClinicError(404, 'Clinic not found');
    await client.query('COMMIT');
    return { clinicId: rows[0].id, creditUsdHtgRate: Number(rows[0].credit_usd_htg_rate) };
  } catch(err){await client.query('ROLLBACK');throw err;}
  finally{client.release();}
}

async function getBillingSettings(clinicId, actorUserId) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId);
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,undefined,client);
    const { rows } = await client.query(
      `SELECT id, default_currency, credit_usd_htg_rate FROM clinics
        WHERE id = $1 AND deleted_at IS NULL`,
      [clinicId]
    );
    if (!rows[0]) throw new ClinicError(404, 'Clinic not found');
    await client.query('COMMIT');
    return {
      clinicId: rows[0].id,
      defaultCurrency: rows[0].default_currency,
      creditSettlementAvailable: false,
      creditUsdHtgRate: rows[0].credit_usd_htg_rate === null
        ? null : Number(rows[0].credit_usd_htg_rate),
    };
  } catch(err){await client.query('ROLLBACK');throw err;}
  finally{client.release();}
}

function invoiceView(row) {
  if(row.has_cross_scope)throw new ClinicError(409,'Invoice custody scope requires reconciliation');
  const unverified = row.has_unverified_credit === true;
  return {
    id: row.id,
    clinicId: row.clinic_id,
    patientId: row.patient_id,
    patientCode: row.patient_code || null,
    visitId: row.visit_id,
    invoiceNumber: row.invoice_number,
    currency: row.currency,
    status: unverified ? 'requires_reconciliation' : row.status,
    recordedStatus: row.status,
    requiresReconciliation: unverified,
    settlementVerified: !unverified,
    subtotal: Number(row.subtotal),
    discountPercent: Number(row.discount_percent),
    discountAmount: Number(row.discount_amount),
    discountReason: row.discount_reason,
    total: Number(row.total),
    recordedAmountPaid: Number(row.amount_paid),
    amountPaid: unverified ? null : Number(row.amount_paid),
    balance: unverified ? null : round2(Number(row.total) - Number(row.amount_paid)),
    voidReason: row.void_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function lineView(row) {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    lineType: row.line_type,
    description: row.description,
    quantity: Number(row.quantity),
    unitAmount: Number(row.unit_amount),
    lineTotal: Number(row.line_total),
    dispenseId: row.dispense_id,
    medicationId: row.medication_id,
    createdAt: row.created_at,
  };
}

function paymentView(row) {
  return {
    id: row.id,
    operationId: row.operation_id || null,
    invoiceId: row.invoice_id,
    tender: row.tender,
    tenderAmount: Number(row.tender_amount),
    tenderCurrency: row.tender_currency,
    rateUsed: Number(row.rate_used),
    invoiceAmount: Number(row.invoice_amount),
    reference: row.reference,
    settlementVerified: row.tender !== 'oxsteed_credit' && row.status === 'completed',
    settlementMethod: row.tender === 'oxsteed_credit' ? 'manual_unverified' : 'cash_recorded',
    status: row.status,
    voidReason: row.void_reason,
    createdAt: row.created_at,
  };
}

async function recomputeInvoice(client, invoiceId) {
  const {rows:scope}=await client.query(`SELECT ${CROSS_SCOPE} AS has_cross_scope FROM clinic_invoices i WHERE i.id=$1`,[invoiceId]);
  if(!scope[0]||scope[0].has_cross_scope)throw new ClinicError(409,'Invoice custody scope requires reconciliation');
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(line_total), 0) AS subtotal
       FROM clinic_invoice_lines WHERE invoice_id = $1`,
    [invoiceId]
  );
  const { rows: invRows } = await client.query(
    'SELECT discount_percent FROM clinic_invoices WHERE id = $1', [invoiceId]
  );
  const subtotal = round2(Number(rows[0].subtotal));
  const discountAmount = exactDiscount(subtotal,invRows[0].discount_percent);
  const total = round2(subtotal - discountAmount);
  const { rows: payRows } = await client.query(
    `SELECT COALESCE(SUM(invoice_amount), 0) AS paid FROM clinic_payments
      WHERE invoice_id = $1 AND status = 'completed' AND tender IN ('cash_htg','cash_usd')`,
    [invoiceId]
  );
  const amountPaid = round2(Number(payRows[0].paid));
  const { rows: current } = await client.query(
    'SELECT status FROM clinic_invoices WHERE id = $1', [invoiceId]
  );
  let status = current[0].status;
  if (!['draft', 'voided'].includes(status)) {
    // A zero-total invoice (fully waived) is settled by definition.
    status = amountPaid >= total
      ? 'paid'
      : amountPaid > 0 ? 'partially_paid' : 'issued';
  }
  const { rows: updated } = await client.query(
    `UPDATE clinic_invoices
        SET subtotal = $1, discount_amount = $2, total = $3,
            amount_paid = $4, status = $5, updated_at = NOW()
      WHERE id = $6
      RETURNING *`,
    [subtotal, discountAmount, total, amountPaid, status, invoiceId]
  );
  const { rows: proof } = await client.query(
    `SELECT ${UNVERIFIED_CREDIT} AS has_unverified_credit FROM clinic_invoices i WHERE i.id=$1`, [invoiceId]);
  return { ...updated[0], ...proof[0] };
}

async function createInvoice(clinicId, actorUserId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(input?.patientId, 'patientId');
  await requireMembership(clinicId, actorUserId, INVOICE_WRITE_ROLES);
  const currency = input?.currency || null;
  if (currency && !['HTG', 'USD'].includes(currency)) {
    throw new ClinicError(400, 'currency must be HTG or USD');
  }
  if (input?.visitId) assertUuid(input.visitId, 'visitId');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,INVOICE_WRITE_ROLES,client,{clinicWrite:true});
    const { rows: patients } = await client.query(
      `SELECT id, patient_code FROM clinic_patients
        WHERE id = $1 AND clinic_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [input.patientId, clinicId]
    );
    if (!patients[0]) throw new ClinicError(404, 'Patient not found');
    if (input?.visitId) {
      const { rows: visits } = await client.query(
        `SELECT id FROM clinic_visits
          WHERE id = $1 AND clinic_id = $2 AND patient_id = $3 AND deleted_at IS NULL`,
        [input.visitId, clinicId, input.patientId]
      );
      if (!visits[0]) throw new ClinicError(404, 'Visit not found for this patient');
    }
    const { rows: clinics } = await client.query(
      `UPDATE clinics
          SET next_invoice_seq = next_invoice_seq + 1, updated_at = NOW()
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING next_invoice_seq, default_currency`,
      [clinicId]
    );
    if (!clinics[0]) throw new ClinicError(404, 'Clinic not found');
    const invoiceNumber = `INV-${String(clinics[0].next_invoice_seq).padStart(5, '0')}`;
    const { rows } = await client.query(
      `INSERT INTO clinic_invoices
         (id, clinic_id, patient_id, visit_id, invoice_number, currency, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [crypto.randomUUID(), clinicId, input.patientId, input?.visitId || null,
        invoiceNumber, currency || clinics[0].default_currency, actorUserId]
    );
    let invoice = rows[0];
    // Medication lines come from the visit's completed dispenses, one
    // per dispense, priced from the catalog at build time and frozen
    // on the line. A medication with no price blocks the build with a
    // named error rather than billing zero.
    if (input?.visitId) {
      const lineSession = privateLines.begin();
      const { rows: dispenses } = await client.query(
        `SELECT d.id AS dispense_id, d.quantity, m.id AS medication_id,
                m.name, m.strength, m.sale_price, m.sale_currency
           FROM clinic_dispenses d
           JOIN clinic_prescriptions rx ON rx.id = d.prescription_id AND rx.clinic_id=d.clinic_id AND rx.patient_id=d.patient_id
           JOIN clinic_medications m ON m.id = rx.medication_id AND m.clinic_id=d.clinic_id
          WHERE d.clinic_id = $1 AND rx.visit_id = $2 AND d.patient_id=$3 AND d.status = 'completed'
            AND NOT EXISTS (
              SELECT 1 FROM clinic_invoice_lines l WHERE l.dispense_id = d.id)
          ORDER BY d.created_at ASC, d.id ASC FOR UPDATE OF d`,
        [clinicId, input.visitId,input.patientId]
      );
      for (const d of dispenses) {
        if (d.sale_price === null) {
          throw new ClinicError(409,
            `No sale price set for ${d.name}${d.strength ? ` ${d.strength}` : ''}; set it in the pharmacy catalog first`);
        }
        if (d.sale_currency !== invoice.currency) {
          throw new ClinicError(409,
            `${d.name} is priced in ${d.sale_currency} but this invoice is in ${invoice.currency}`);
        }
        const unit = Number(d.sale_price);
        await insertLine(client,
          `INSERT INTO clinic_invoice_lines
             (clinic_id, invoice_id, line_type, description, quantity,
              unit_amount, line_total, dispense_id, medication_id)
           VALUES ($1, $2, 'medication', $3, $4, $5, $6, $7, $8)`,
          [clinicId, invoice.id,
            `${d.name}${d.strength ? ` ${d.strength}` : ''}`,
            d.quantity, unit, exactLineTotal(d.quantity,unit), d.dispense_id, d.medication_id], lineSession
        );
      }
      // Resulted lab orders bill the same way: priced from the test
      // catalog, frozen on the line, once ever.
      const { rows: labOrders } = await client.query(
        `SELECT o.id AS lab_order_id, t.name, t.price, t.price_currency
           FROM clinic_lab_orders o
           JOIN clinic_lab_tests t ON t.id = o.lab_test_id AND t.clinic_id=o.clinic_id
          WHERE o.clinic_id = $1 AND o.visit_id = $2 AND o.patient_id=$3 AND o.status = 'resulted'
            AND o.deleted_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM clinic_invoice_lines l WHERE l.lab_order_id = o.id)
          ORDER BY o.created_at ASC, o.id ASC FOR UPDATE OF o`,
        [clinicId, input.visitId,input.patientId]
      );
      for (const order of labOrders) {
        if (order.price === null) {
          throw new ClinicError(409,
            `No price set for lab test ${order.name}; set it in the lab catalog first`);
        }
        if (order.price_currency !== invoice.currency) {
          throw new ClinicError(409,
            `Lab test ${order.name} is priced in ${order.price_currency} but this invoice is in ${invoice.currency}`);
        }
        const unit = Number(order.price);
        await insertLine(client,
          `INSERT INTO clinic_invoice_lines
             (clinic_id, invoice_id, line_type, description, quantity,
              unit_amount, line_total, lab_order_id)
           VALUES ($1, $2, 'lab', $3, 1, $4, $4, $5)`,
          [clinicId, invoice.id, order.name, unit, order.lab_order_id], lineSession
        );
      }
      invoice = await recomputeInvoice(client, invoice.id);
    }
    await client.query('COMMIT');
    return invoiceView({ ...invoice, patient_code: patients[0].patient_code });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function lockActivePatient(client, clinicId, patientId) {
  const { rows } = await client.query(
    `SELECT id FROM clinic_patients WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL FOR UPDATE`,
    [patientId, clinicId]);
  if (!rows[0]) throw new ClinicError(404, 'Active patient not found');
}

async function loadInvoice(client, clinicId, invoiceId, lock = false) {
  let patientId;
  if (lock) {
    const { rows } = await client.query(
      `SELECT patient_id FROM clinic_invoices WHERE id=$1 AND clinic_id=$2 AND deleted_at IS NULL`, [invoiceId, clinicId]);
    if (!rows[0]) throw new ClinicError(404, 'Invoice not found');
    patientId=rows[0].patient_id;
    await lockActivePatient(client, clinicId, patientId);
  }
  const { rows } = await client.query(
    `SELECT i.*, p.patient_code, ${UNVERIFIED_CREDIT} AS has_unverified_credit, ${CROSS_SCOPE} AS has_cross_scope
       FROM clinic_invoices i
       JOIN clinic_patients p ON p.id = i.patient_id AND p.clinic_id=i.clinic_id
      WHERE i.id = $1 AND i.clinic_id = $2 AND i.deleted_at IS NULL
      ${lock ? 'FOR UPDATE OF i' : ''}`,
    [invoiceId, clinicId]
  );
  if (!rows[0]) throw new ClinicError(404, 'Invoice not found');
  if(rows[0].has_cross_scope)throw new ClinicError(409,'Invoice custody scope requires reconciliation');
  if (lock && rows[0].patient_id!==patientId) throw new ClinicError(409, 'Invoice patient changed; reload and retry');
  return rows[0];
}

function requireSettledEvidence(invoice) {
  if (invoice.has_unverified_credit) throw new ClinicError(409, 'Unverified Credit record requires reconciliation before this invoice can change');
}

async function lockDisclosurePatients(client,clinicId,patientIds) {
  const ids=[...new Set(patientIds)].sort();
  if (!ids.length) return;
  const {rows}=await client.query(
    `SELECT id FROM clinic_patients WHERE clinic_id=$1 AND id=ANY($2::uuid[])
       AND deleted_at IS NULL AND merged_into_patient_id IS NULL ORDER BY id FOR SHARE`,
    [clinicId,ids]);
  if(rows.length!==ids.length) throw new ClinicError(409,'Invoice patient scope changed; reload and retry');
}
async function auditBillingRead(client,clinicId,actorUserId,role,patientIds,action){
  for(const patientId of [...new Set(patientIds)].sort()) {
    await client.query(`INSERT INTO clinic_access_log(clinic_id,patient_id,actor_user_id,actor_role,action)
     VALUES($1,$2,$3,$4,$5)`,[clinicId,patientId,actorUserId,role,action]);
  }
}

async function getInvoice(clinicId, actorUserId, invoiceId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(invoiceId, 'invoiceId');
  // Money data is read by the roles that work billing (second review
  // finding 7); pharmacist and lab have no path to invoices,
  // payments, or Credit references.
  await requireMembership(clinicId, actorUserId, INVOICE_WRITE_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,INVOICE_WRITE_ROLES,client);
    const prior=await loadInvoice(client,clinicId,invoiceId);
    await lockDisclosurePatients(client,clinicId,[prior.patient_id]);
    const invoice=await loadInvoice(client,clinicId,invoiceId);
    if(invoice.patient_id!==prior.patient_id)throw new ClinicError(409,'Invoice patient scope changed; reload and retry');
    const lineSession = privateLines.strict ? privateLines.begin() : null;
    const { rows: lines } = await client.query(
      lineSession
        ? `SELECT s.*, ${privateLines.projection} FROM public.clinic_invoice_lines s ${privateLines.join}
            WHERE s.invoice_id=$1 AND s.clinic_id=$2 ORDER BY s.created_at ASC`
        : `SELECT * FROM clinic_invoice_lines WHERE invoice_id = $1 AND clinic_id=$2 ORDER BY created_at ASC`,
      [invoiceId,clinicId]
    );
    const { rows: payments } = await client.query(
      `SELECT * FROM clinic_payments WHERE invoice_id = $1 AND clinic_id=$2 ORDER BY created_at ASC`,
      [invoiceId,clinicId]
    );
    await auditBillingRead(client,clinicId,actorUserId,actor.role,[invoice.patient_id],'invoice_detail_read');
    const result={
      ...invoiceView(invoice),
      lines: lines.map(row => lineView(lineSession ? lineSession.read(row, { clinicId, invoiceId }) : row)),
      payments: payments.map(paymentView),
    };
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;} finally {
    client.release();
  }
}

async function listInvoices(clinicId, actorUserId, { status, limit = 50, after = null } = {}) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, INVOICE_WRITE_ROLES);
  const params = [clinicId];
  let where = 'i.clinic_id = $1 AND i.deleted_at IS NULL';
  if (status) {
    if (!['draft', 'issued', 'partially_paid', 'paid', 'voided','requires_reconciliation'].includes(status)) {
      throw new ClinicError(400, 'Unknown invoice status');
    }
    if(status==='requires_reconciliation') where+=` AND ${UNVERIFIED_CREDIT}`;
    else {params.push(status);where += ` AND i.status = $${params.length} AND NOT ${UNVERIFIED_CREDIT}`;}
  }
  if (after) { assertUuid(after, 'after'); params.push(after); where += ` AND EXISTS (SELECT 1 FROM clinic_invoices anchor WHERE anchor.clinic_id=$1 AND anchor.id=$${params.length} AND (i.created_at,i.id)<(anchor.created_at,anchor.id))`; }
  const safeLimit = Math.trunc(Math.min(Math.max(Number(limit) || 50, 1), 200));
  params.push(safeLimit);
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,INVOICE_WRITE_ROLES,client);
    const query=()=>client.query(
      `SELECT i.*, p.patient_code, ${UNVERIFIED_CREDIT} AS has_unverified_credit, ${CROSS_SCOPE} AS has_cross_scope
         FROM clinic_invoices i
         JOIN clinic_patients p ON p.id = i.patient_id AND p.clinic_id=i.clinic_id
        WHERE ${where}
        ORDER BY i.created_at DESC,i.id DESC
        LIMIT $${params.length}`,
      params
    );
    const prior=(await query()).rows;
    await lockDisclosurePatients(client,clinicId,prior.map(r=>r.patient_id));
    const {rows}=await query();
    const selected=prior.map(r=>r.id+':'+r.patient_id).sort().join(',');
    if(rows.map(r=>r.id+':'+r.patient_id).sort().join(',')!==selected)
      throw new ClinicError(409,'Invoice list changed; reload and retry');
    const result=rows.map(invoiceView);
    await auditBillingRead(client,clinicId,actorUserId,actor.role,rows.map(r=>r.patient_id),'invoice_list_read');
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;} finally{client.release();}
}

async function addLine(clinicId, actorUserId, invoiceId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(invoiceId, 'invoiceId');
  await requireMembership(clinicId, actorUserId, INVOICE_WRITE_ROLES);
  if (!LINE_TYPES.includes(input?.lineType) || input?.lineType === 'medication') {
    throw new ClinicError(400, 'Manual lines are consultation, lab, or other; medication lines come from dispenses');
  }
  const description = String(input?.description || '').trim();
  if (!description) throw new ClinicError(400, 'A line description is required');
  const quantity = input?.quantity === undefined ? 1 : decimal(input.quantity,'quantity',2,99999999.99);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new ClinicError(400, 'quantity must be above 0');
  }
  const unitAmount = money(input?.unitAmount, 'unitAmount');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,INVOICE_WRITE_ROLES,client);
    const invoice = await loadInvoice(client, clinicId, invoiceId, true);
    requireSettledEvidence(invoice);
    if (invoice.status !== 'draft') {
      throw new ClinicError(409, 'Lines can only change while the invoice is a draft');
    }
    const { rows } = await insertLine(client,
      `INSERT INTO clinic_invoice_lines
         (clinic_id, invoice_id, line_type, description, quantity, unit_amount, line_total)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [clinicId, invoiceId, input.lineType, description, quantity,
        unitAmount, exactLineTotal(quantity,unitAmount)], privateLines.begin(), true
    );
    const updated = await recomputeInvoice(client, invoiceId);
    await client.query('COMMIT');
    return { line: lineView(rows[0]), invoice: invoiceView(updated) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function removeLine(clinicId, actorUserId, invoiceId, lineId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(invoiceId, 'invoiceId');
  assertUuid(lineId, 'lineId');
  await requireMembership(clinicId, actorUserId, INVOICE_WRITE_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,INVOICE_WRITE_ROLES,client);
    const invoice = await loadInvoice(client, clinicId, invoiceId, true);
    requireSettledEvidence(invoice);
    if (invoice.status !== 'draft') {
      throw new ClinicError(409, 'Lines can only change while the invoice is a draft');
    }
    const { rows } = await client.query(
      `DELETE FROM clinic_invoice_lines
        WHERE id = $1 AND invoice_id = $2 AND dispense_id IS NULL AND lab_order_id IS NULL
        RETURNING id`,
      [lineId, invoiceId]
    );
    if (!rows[0]) {
      throw new ClinicError(404, 'Line not found, or it is tied to a dispense or lab order');
    }
    const updated = await recomputeInvoice(client, invoiceId);
    await client.query('COMMIT');
    return invoiceView(updated);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function setDiscount(clinicId, actorUserId, invoiceId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(invoiceId, 'invoiceId');
  await requireMembership(clinicId, actorUserId, MONEY_ROLES);
  const percent = decimal(input?.percent,'percent',2,100);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new ClinicError(400, 'percent must be between 0 and 100');
  }
  const reason = input?.reason ? String(input.reason).trim() : null;
  if (percent > 0 && !reason) {
    throw new ClinicError(400, 'A waiver or discount needs a reason');
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,MONEY_ROLES,client);
    const invoice = await loadInvoice(client, clinicId, invoiceId, true);
    requireSettledEvidence(invoice);
    if (['paid', 'voided'].includes(invoice.status)) {
      throw new ClinicError(409, 'A closed invoice cannot change its discount');
    }
    if (Number(invoice.amount_paid) > 0) {
      throw new ClinicError(409, 'Discount cannot change after a payment is recorded');
    }
    await client.query(
      `UPDATE clinic_invoices
          SET discount_percent = $1, discount_reason = $2, updated_at = NOW()
        WHERE id = $3`,
      [percent, reason, invoiceId]
    );
    const updated = await recomputeInvoice(client, invoiceId);
    await client.query('COMMIT');
    return invoiceView(updated);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function issueInvoice(clinicId, actorUserId, invoiceId) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(invoiceId, 'invoiceId');
  await requireMembership(clinicId, actorUserId, INVOICE_WRITE_ROLES);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,INVOICE_WRITE_ROLES,client);
    const invoice = await loadInvoice(client, clinicId, invoiceId, true);
    requireSettledEvidence(invoice);
    if (invoice.status !== 'draft') {
      throw new ClinicError(409, 'Only a draft can be issued');
    }
    const { rows } = await client.query(
      'SELECT COUNT(*)::int AS count FROM clinic_invoice_lines WHERE invoice_id = $1',
      [invoiceId]
    );
    if (rows[0].count === 0) {
      throw new ClinicError(400, 'An invoice needs at least one line to be issued');
    }
    await client.query(
      `UPDATE clinic_invoices SET status = 'issued', updated_at = NOW() WHERE id = $1`,
      [invoiceId]
    );
    const updated = await recomputeInvoice(client, invoiceId);
    await client.query('COMMIT');
    return invoiceView(updated);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function recordPayment(clinicId, actorUserId, invoiceId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(invoiceId, 'invoiceId');
  await requireMembership(clinicId, actorUserId, MONEY_ROLES);
  if (input?.tender === 'oxsteed_credit') {
    throw new ClinicError(409, 'OxSteed Credit settlement is unavailable; a manual reference is not verified payment');
  }
  if (!TENDERS.includes(input?.tender)) {
    throw new ClinicError(400, 'Unknown tender');
  }
  const operationId = assertUuid(input?.operationId, 'operationId').toLowerCase();
  const tenderAmount = money(input?.amount, 'amount');
  const reference = input?.reference || null;
  if(reference!==null && (typeof reference!=='string'||reference.length>512)) throw new ClinicError(400,'Invalid payment reference');
  if (tenderAmount <= 0) throw new ClinicError(400, 'amount must be above 0');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,MONEY_ROLES,client);
    const invoice = await loadInvoice(client, clinicId, invoiceId, true);
    const {rows:prior}=await client.query(
      'SELECT * FROM clinic_payments WHERE clinic_id=$1 AND operation_id=$2',[clinicId,operationId]);
    if(prior[0]){
      const old=prior[0];
      if(old.received_by_user_id!==actorUserId || old.invoice_id!==invoiceId ||
        old.tender!==input.tender || Number(old.tender_amount)!==tenderAmount ||
        (old.reference||null)!==reference)throw new ClinicError(409,'Payment operation ID already belongs to a different request');
      await auditBillingRead(client,clinicId,actorUserId,actor.role,[invoice.patient_id],'payment_replay_read');
      const response={payment:paymentView(old),invoice:invoiceView(invoice),replayed:true};
      await client.query('COMMIT');return response;
    }
    requireSettledEvidence(invoice);
    if (!['issued', 'partially_paid'].includes(invoice.status)) {
      throw new ClinicError(409, 'Payments are recorded against an issued invoice');
    }
    const balance = round2(Number(invoice.total) - Number(invoice.amount_paid));
    const tenderCurrency = input.tender === 'cash_htg' ? 'HTG' : 'USD';
    const rateUsed = 1;
    const invoiceAmount = tenderAmount;
    if (tenderCurrency !== invoice.currency) {
      throw new ClinicError(400,
        `This invoice is in ${invoice.currency}; record matching cash currency`);
    }
    if (invoiceAmount > balance) {
      throw new ClinicError(400,
        `Payment of ${invoiceAmount} ${invoice.currency} exceeds the remaining balance of ${balance}`);
    }
    const { rows } = await client.query(
      `INSERT INTO clinic_payments
         (clinic_id, invoice_id, tender, tender_amount, tender_currency,
          rate_used, invoice_amount, reference, received_by_user_id, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (clinic_id,operation_id) WHERE operation_id IS NOT NULL DO NOTHING
       RETURNING *`,
      [clinicId, invoiceId, input.tender, tenderAmount, tenderCurrency,
        rateUsed, invoiceAmount, reference, actorUserId,operationId]
    );
    if(!rows[0])throw new ClinicError(409,'Payment operation ID already belongs to a different request');
    const updated = await recomputeInvoice(client, invoiceId);
    await auditBillingRead(client,clinicId,actorUserId,actor.role,[invoice.patient_id],'payment_recorded');
    await client.query('COMMIT');
    return { payment: paymentView(rows[0]), invoice: invoiceView(updated), replayed:false };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Recovery of the caller's own operation is read-only, never a new payment.
async function lookupPaymentOperation(clinicId,actorUserId,input){
  assertUuid(clinicId,'clinicId');const operationId=assertUuid(input?.operationId,'operationId').toLowerCase();
  await requireMembership(clinicId,actorUserId,MONEY_ROLES);
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const actor=await requireMembership(clinicId,actorUserId,MONEY_ROLES,client);
    const {rows:hints}=await client.query('SELECT invoice_id FROM clinic_payments WHERE clinic_id=$1 AND operation_id=$2 AND received_by_user_id=$3',[clinicId,operationId,actorUserId]);
    if(!hints[0]){await client.query('COMMIT');return {recorded:false};}
    const invoice=await loadInvoice(client,clinicId,hints[0].invoice_id,true);
    const {rows}=await client.query('SELECT id,invoice_id,operation_id,tender,tender_amount,status FROM clinic_payments WHERE clinic_id=$1 AND operation_id=$2 AND received_by_user_id=$3 AND invoice_id=$4',[clinicId,operationId,actorUserId,invoice.id]);
    if(!rows[0]||!TENDERS.includes(rows[0].tender))throw new ClinicError(409,'Payment record requires reconciliation');
    const row=rows[0];
    await auditBillingRead(client,clinicId,actorUserId,actor.role,[invoice.patient_id],'payment_operation_read');
    await client.query('COMMIT');
    return {recorded:true,operationId:row.operation_id,kind:'payment',status:row.status,intent:[row.invoice_id,row.tender,Number(row.tender_amount)]};
  }catch(err){await client.query('ROLLBACK');throw err;}finally{client.release();}
}

async function voidPayment(clinicId, actorUserId, paymentId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(paymentId, 'paymentId');
  await requireMembership(clinicId, actorUserId, MONEY_ROLES);
  const reason = input?.reason ? String(input.reason).trim() : null;
  if (!reason) throw new ClinicError(400, 'A reason is required to void a payment');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,MONEY_ROLES,client);
    const { rows: before } = await client.query(
      `SELECT invoice_id FROM clinic_payments WHERE id=$1 AND clinic_id=$2`, [paymentId,clinicId]);
    if (!before[0]) throw new ClinicError(404, 'Payment not found');
    await loadInvoice(client, clinicId, before[0].invoice_id, true);
    const { rows } = await client.query(
      `SELECT * FROM clinic_payments WHERE id = $1 AND clinic_id = $2 FOR UPDATE`,
      [paymentId, clinicId]
    );
    const payment = rows[0];
    if (!payment || payment.invoice_id!==before[0].invoice_id) throw new ClinicError(409, 'Payment changed; reload and retry');
    if (payment.status !== 'completed') {
      throw new ClinicError(409, 'Payment is already voided');
    }
    const { rows: updated } = await client.query(
      `UPDATE clinic_payments
          SET status = 'voided', void_reason = $1, voided_by_user_id = $2, updated_at = NOW()
        WHERE id = $3
        RETURNING *`,
      [reason, actorUserId, paymentId]
    );
    const invoice = await recomputeInvoice(client, payment.invoice_id);
    await client.query('COMMIT');
    return { payment: paymentView(updated[0]), invoice: invoiceView(invoice) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function voidInvoice(clinicId, actorUserId, invoiceId, input) {
  assertUuid(clinicId, 'clinicId');
  assertUuid(invoiceId, 'invoiceId');
  await requireMembership(clinicId, actorUserId, MONEY_ROLES);
  const reason = input?.reason ? String(input.reason).trim() : null;
  if (!reason) throw new ClinicError(400, 'A reason is required to void an invoice');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,MONEY_ROLES,client);
    const invoice = await loadInvoice(client, clinicId, invoiceId, true);
    requireSettledEvidence(invoice);
    if (invoice.status === 'voided') {
      throw new ClinicError(409, 'Invoice is already voided');
    }
    if (Number(invoice.amount_paid) > 0) {
      throw new ClinicError(409, 'Void the payments first, then the invoice');
    }
    // Voiding releases the bill-once hold (second review finding 2):
    // the invoice's lines are deleted with it, so the dispenses and
    // lab orders it pulled become billable again on a corrected
    // invoice instead of being trapped as billed forever by a dead
    // document.
    await client.query(
      'DELETE FROM clinic_invoice_lines WHERE invoice_id = $1',
      [invoiceId]
    );
    const { rows } = await client.query(
      `UPDATE clinic_invoices
          SET status = 'voided', void_reason = $1, updated_at = NOW()
        WHERE id = $2
        RETURNING *`,
      [reason, invoiceId]
    );
    await client.query('COMMIT');
    return invoiceView(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function reconciliation(clinicId, actorUserId, date) {
  assertUuid(clinicId, 'clinicId');
  await requireMembership(clinicId, actorUserId, MONEY_ROLES);
  let day = date;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await requireMembership(clinicId,actorUserId,MONEY_ROLES,client);
    if (day) assertDateString(day, 'date');
    else day = await clinicLocalDate(client, clinicId);
    const { rows:bad }=await client.query(`SELECT i.id FROM clinic_invoices i WHERE i.clinic_id=$1 AND ${CROSS_SCOPE} LIMIT 1`,[clinicId]);
    if(bad[0])throw new ClinicError(409,'Invoice custody scope requires reconciliation');
    const { rows: tenders } = await client.query(
      `SELECT p.tender, p.tender_currency, i.currency AS invoice_currency,
              COUNT(*)::int AS payments,
              SUM(p.tender_amount) AS tender_total,
              SUM(p.invoice_amount) AS invoice_total
         FROM clinic_payments p JOIN clinic_invoices i ON i.id=p.invoice_id AND i.clinic_id=p.clinic_id
        WHERE p.clinic_id = $1 AND p.status = 'completed'
          AND (p.created_at AT TIME ZONE (
                SELECT timezone FROM clinics WHERE id = $1))::date = $2::date
        GROUP BY p.tender, p.tender_currency, i.currency
        ORDER BY p.tender,i.currency`,
      [clinicId, day]
    );
    const { rows: invoiceRows } = await client.query(
      `WITH flags AS (SELECT i.*, ${UNVERIFIED_CREDIT} AS has_unverified_credit FROM clinic_invoices i
         WHERE i.clinic_id=$1 AND i.deleted_at IS NULL
           AND (i.created_at AT TIME ZONE (SELECT timezone FROM clinics WHERE id=$1))::date=$2::date)
       SELECT currency,status,COUNT(*)::int AS count,COALESCE(SUM(total),0) AS total,
         COALESCE(SUM(amount_paid),0) AS paid,has_unverified_credit FROM flags
       GROUP BY currency,status,has_unverified_credit ORDER BY currency,status`,
      [clinicId, day]
    );
    const { rows: outstanding } = await client.query(
      `SELECT i.currency, COUNT(*)::int AS count,
              COALESCE(SUM(i.total - i.amount_paid), 0) AS balance
         FROM clinic_invoices i
        WHERE i.clinic_id = $1 AND i.deleted_at IS NULL
          AND i.status IN ('issued', 'partially_paid') AND NOT ${UNVERIFIED_CREDIT}
        GROUP BY i.currency
        ORDER BY currency`,
      [clinicId]
    );
    const { rows: unverifiedOutstanding }=await client.query(
      `SELECT i.currency,COUNT(*)::int AS count,COALESCE(SUM(i.total),0) AS recorded_total FROM clinic_invoices i
       WHERE i.clinic_id=$1 AND i.deleted_at IS NULL AND ${UNVERIFIED_CREDIT} GROUP BY i.currency ORDER BY i.currency`,[clinicId]);
    const result={
      date: day,
      unverifiedOutstanding: unverifiedOutstanding.map(row=>({currency:row.currency,count:row.count,recordedTotal:Number(row.recorded_total),balance:null,settlementVerified:false})),

      tenders: tenders.map((row) => ({
        tender: row.tender,
        tenderCurrency: row.tender_currency,
        invoiceCurrency: row.invoice_currency,
        settlementVerified: row.tender !== 'oxsteed_credit',
        settlementMethod: row.tender === 'oxsteed_credit' ? 'manual_unverified' : 'cash_recorded',
        payments: row.payments,
        tenderTotal: Number(row.tender_total),
        invoiceTotal: row.tender === 'oxsteed_credit' ? null : Number(row.invoice_total),
        recordedInvoiceTotal: Number(row.invoice_total),
      })),
      invoices: invoiceRows.map((row) => ({
        currency: row.currency,
        status: row.has_unverified_credit ? 'requires_reconciliation' : row.status,
        recordedStatus: row.status,
        settlementVerified: !row.has_unverified_credit,
        count: row.count,
        total: Number(row.total),
        paid: row.has_unverified_credit ? null : Number(row.paid),
        recordedPaid: Number(row.paid),
      })),
      outstanding: outstanding.map((row) => ({
        currency: row.currency,
        count: row.count,
        balance: Number(row.balance),
      })),
    };
    await client.query('COMMIT');
    return result;
  } catch(err){await client.query('ROLLBACK');throw err;} finally {
    client.release();
  }
}

module.exports = {
  INVOICE_WRITE_ROLES,
  MONEY_ROLES,
  TENDERS,
  setCreditRate,
  getBillingSettings,
  createInvoice,
  getInvoice,
  listInvoices,
  addLine,
  removeLine,
  setDiscount,
  issueInvoice,
  recordPayment,
  lookupPaymentOperation,
  voidPayment,
  voidInvoice,
  reconciliation,
};
