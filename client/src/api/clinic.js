import api from './axios';

// Clinic module (Phase 1/2): clinics, staff, patients, visits, queue.
// Patient identity and clinical text are decrypted server-side for
// clinic members only; the queue endpoint never returns names.

export async function listMyClinics() {
  const { data } = await api.get('/clinic/mine');
  return data;
}

export async function createClinic(payload) {
  const { data } = await api.post('/clinic', payload);
  return data;
}

export async function updateClinicSettings(clinicId, payload) {
  const { data } = await api.patch(`/clinic/${clinicId}/settings`, payload);
  return data;
}

export async function transferClinicOwnership(clinicId, newOwnerUserId) {
  const { data } = await api.post(`/clinic/${clinicId}/transfer-ownership`,
    { newOwnerUserId });
  return data;
}

export async function deletePatient(clinicId, patientId) {
  const { data } = await api.delete(`/clinic/${clinicId}/patients/${patientId}`);
  return data;
}

export async function mergePatients(clinicId, sourcePatientId, targetPatientId) {
  const { data } = await api.post(
    `/clinic/${clinicId}/patients/${sourcePatientId}/merge`, { targetPatientId });
  return data;
}

export async function addStaffMember(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/staff`, payload);
  return data;
}

export async function listStaff(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/staff`);
  return data;
}

export async function deactivateStaffMember(clinicId, userId) {
  const { data } = await api.delete(`/clinic/${clinicId}/staff/${userId}`);
  return data;
}

export async function bookAppointment(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments`, payload);
  return data;
}

export async function listAppointments(clinicId, date) {
  const { data } = await api.get(`/clinic/${clinicId}/appointments`, {
    params: date ? { date } : {},
  });
  return data;
}

export async function cancelAppointment(clinicId, appointmentId) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments/${appointmentId}/cancel`);
  return data;
}

export async function noShowAppointment(clinicId, appointmentId) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments/${appointmentId}/no-show`);
  return data;
}

export async function arriveAppointment(clinicId, appointmentId) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments/${appointmentId}/arrive`);
  return data;
}

export async function createMedication(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/medications`, payload);
  return data;
}

export async function listMedications(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/medications`);
  return data;
}

export async function receiveStock(clinicId, medicationId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/medications/${medicationId}/receive`, payload);
  return data;
}

export async function listLots(clinicId, medicationId) {
  const { data } = await api.get(`/clinic/${clinicId}/medications/${medicationId}/lots`);
  return data;
}

export async function adjustStock(clinicId, lotId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/lots/${lotId}/adjust`, payload);
  return data;
}

export async function listExpiring(clinicId, days = 30) {
  const { data } = await api.get(`/clinic/${clinicId}/pharmacy/expiring`, { params: { days } });
  return data;
}

export async function prescribe(clinicId, visitId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/visits/${visitId}/prescriptions`, payload);
  return data;
}

export async function listVisitPrescriptions(clinicId, visitId) {
  const { data } = await api.get(`/clinic/${clinicId}/visits/${visitId}/prescriptions`);
  return data;
}

export async function listPendingPrescriptions(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/pharmacy/pending`);
  return data;
}

export async function dispense(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/dispenses`, payload);
  return data;
}

export async function voidDispense(clinicId, dispenseId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/dispenses/${dispenseId}/void`, payload);
  return data;
}

export async function getBillingSettings(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/billing/settings`);
  return data;
}

export async function setCreditRate(clinicId, creditUsdHtgRate) {
  const { data } = await api.put(`/clinic/${clinicId}/billing/settings`, { creditUsdHtgRate });
  return data;
}

export async function getReconciliation(clinicId, date) {
  const { data } = await api.get(`/clinic/${clinicId}/billing/reconciliation`, {
    params: date ? { date } : {},
  });
  return data;
}

export async function setMedicationPrice(clinicId, medicationId, payload) {
  const { data } = await api.put(`/clinic/${clinicId}/medications/${medicationId}/price`, payload);
  return data;
}

export async function createInvoice(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/invoices`, payload);
  return data;
}

export async function listInvoices(clinicId, params = {}) {
  const { data } = await api.get(`/clinic/${clinicId}/invoices`, { params });
  return data;
}

export async function getInvoice(clinicId, invoiceId) {
  const { data } = await api.get(`/clinic/${clinicId}/invoices/${invoiceId}`);
  return data;
}

export async function addInvoiceLine(clinicId, invoiceId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/invoices/${invoiceId}/lines`, payload);
  return data;
}

export async function removeInvoiceLine(clinicId, invoiceId, lineId) {
  const { data } = await api.delete(`/clinic/${clinicId}/invoices/${invoiceId}/lines/${lineId}`);
  return data;
}

export async function setInvoiceDiscount(clinicId, invoiceId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/invoices/${invoiceId}/discount`, payload);
  return data;
}

export async function issueInvoice(clinicId, invoiceId) {
  const { data } = await api.post(`/clinic/${clinicId}/invoices/${invoiceId}/issue`);
  return data;
}

export async function recordPayment(clinicId, invoiceId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/invoices/${invoiceId}/payments`, payload);
  return data;
}

export async function voidPayment(clinicId, paymentId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/payments/${paymentId}/void`, payload);
  return data;
}

export async function voidInvoice(clinicId, invoiceId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/invoices/${invoiceId}/void`, payload);
  return data;
}

export async function createLabTest(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/lab/tests`, payload);
  return data;
}

export async function listLabTests(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/lab/tests`);
  return data;
}

export async function orderLab(clinicId, visitId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/visits/${visitId}/lab-orders`, payload);
  return data;
}

export async function listVisitLabOrders(clinicId, visitId) {
  const { data } = await api.get(`/clinic/${clinicId}/visits/${visitId}/lab-orders`);
  return data;
}

export async function listLabWorklist(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/lab/worklist`);
  return data;
}

export async function collectSample(clinicId, orderId) {
  const { data } = await api.post(`/clinic/${clinicId}/lab/orders/${orderId}/collect`);
  return data;
}

export async function resultLab(clinicId, orderId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/lab/orders/${orderId}/result`, payload);
  return data;
}

export async function cancelLabOrder(clinicId, orderId) {
  const { data } = await api.post(`/clinic/${clinicId}/lab/orders/${orderId}/cancel`);
  return data;
}

export async function cancelPrescription(clinicId, prescriptionId) {
  const { data } = await api.post(`/clinic/${clinicId}/prescriptions/${prescriptionId}/cancel`);
  return data;
}

export async function amendLabResult(clinicId, orderId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/lab/orders/${orderId}/amend`, payload);
  return data;
}

export async function createReminder(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/reminders`, payload);
  return data;
}

export async function listDueReminders(clinicId, days = 7) {
  const { data } = await api.get(`/clinic/${clinicId}/reminders/due`, { params: { days } });
  return data;
}

export async function listPatientReminders(clinicId, patientId) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/${patientId}/reminders`);
  return data;
}

export async function markReminderSent(clinicId, reminderId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/reminders/${reminderId}/sent`, payload);
  return data;
}

export async function markReminderDone(clinicId, reminderId) {
  const { data } = await api.post(`/clinic/${clinicId}/reminders/${reminderId}/done`);
  return data;
}

export async function cancelReminder(clinicId, reminderId) {
  const { data } = await api.post(`/clinic/${clinicId}/reminders/${reminderId}/cancel`);
  return data;
}

export async function getPatientAccessLog(clinicId, patientId) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/${patientId}/access-log`);
  return data;
}

export async function updatePatient(clinicId, patientId, payload) {
  const { data } = await api.put(`/clinic/${clinicId}/patients/${patientId}`, payload);
  return data;
}

export async function registerPatient(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/patients`, payload);
  return data;
}

export async function listPatients(clinicId, params = {}) {
  const { data } = await api.get(`/clinic/${clinicId}/patients`, { params });
  return data;
}

export async function findPatientByPhone(clinicId, phone) {
  const { data } = await api.post(`/clinic/${clinicId}/patients/by-phone`, { phone });
  return data;
}

export async function findPatientByCode(clinicId, code) {
  const { data } = await api.post(`/clinic/${clinicId}/patients/by-code`, { code });
  return data;
}

export async function getPatient(clinicId, patientId) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/${patientId}`);
  return data;
}

export async function listPatientVisits(clinicId, patientId) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/${patientId}/visits`);
  return data;
}

export async function checkInVisit(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/visits`, payload);
  return data;
}

export async function listQueue(clinicId, date) {
  const { data } = await api.get(`/clinic/${clinicId}/queue`, {
    params: date ? { date } : {},
  });
  return data;
}

export async function listStaleVisits(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/queue/stale`);
  return data;
}

export async function listOverdueAppointments(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/appointments/overdue`);
  return data;
}

export async function transitionVisit(clinicId, visitId, status) {
  const { data } = await api.post(`/clinic/${clinicId}/visits/${visitId}/transition`, { status });
  return data;
}

export async function recordEncounter(clinicId, visitId, payload) {
  const { data } = await api.put(`/clinic/${clinicId}/visits/${visitId}/encounter`, payload);
  return data;
}


export async function lookupPaymentOperation(clinicId,operationId){
  const {data}=await api.post(`/clinic/${clinicId}/payment-operations/lookup`,{operationId});
  return data;
}
export async function lookupDispenseOperation(clinicId,operationId){
  const {data}=await api.post(`/clinic/${clinicId}/dispense-operations/lookup`,{operationId});
  return data;
}

export async function lookupMutationReceipt(clinicId,kind,operationId){
 const {data}=await api.post(`/clinic/${clinicId}/mutation-receipts/lookup`,{kind,operationId});
 return data;
}
