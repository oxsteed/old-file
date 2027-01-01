'use strict';

// Called only from the literal-gated owner maintenance repeatable-read
// transaction. A historical voided invoice should have no lines. A removed,
// merged or mismatched patient/invoice requires a retention/custody decision;
// never make a new private copy or silently omit it from the census.
// Writes follow the existing billing/merge parent-before-child lock order.
// The page already read a snapshot; REPEATABLE READ detects any concurrent
// changed row while obtaining the corresponding locks.
async function proveClinicInvoiceLinePage(client, page, write, failure) {
  if (page.length === 0) return;
  const need = value => { if (!value) throw failure(); };
  const distinct = values => [...new Set(values)].sort();
  const invoiceIds = distinct(page.map(line => line.invoice_id));
  const invoiceQuery = `SELECT id,clinic_id,patient_id FROM public.clinic_invoices
    WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND status<>'voided'
    ORDER BY id`;
  const { rows: invoices } = await client.query(invoiceQuery, [invoiceIds]);
  const byInvoice = new Map(invoices.map(row => [row.id,row]));
  need(invoices.length === invoiceIds.length);
  need(page.every(line => byInvoice.get(line.invoice_id)?.clinic_id === line.clinic_id));

  const patientIds = distinct(invoices.map(row => row.patient_id));
  const { rows: patients } = await client.query(
    `SELECT id,clinic_id FROM public.clinic_patients
      WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND merged_into_patient_id IS NULL
      ORDER BY id ${write ? 'FOR SHARE' : ''}`, [patientIds]);
  const byPatient = new Map(patients.map(row => [row.id,row]));
  need(patients.length === patientIds.length);
  need(invoices.every(invoice => byPatient.get(invoice.patient_id)?.clinic_id === invoice.clinic_id));

  if (write) {
    const { rows: locked } = await client.query(invoiceQuery + ' FOR SHARE', [invoiceIds]);
    need(locked.length === invoices.length);
    need(locked.every(row => byInvoice.get(row.id)?.clinic_id === row.clinic_id &&
      byInvoice.get(row.id)?.patient_id === row.patient_id));
    const ids = distinct(page.map(row => row.id));
    const { rows: lines } = await client.query(
      `SELECT id,clinic_id,invoice_id FROM public.clinic_invoice_lines
        WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids]);
    const byLine = new Map(page.map(row => [row.id,row]));
    need(lines.length === ids.length && ids.length === page.length);
    need(lines.every(row => byLine.get(row.id)?.clinic_id === row.clinic_id &&
      byLine.get(row.id)?.invoice_id === row.invoice_id));
  }
}

module.exports = { proveClinicInvoiceLinePage };
