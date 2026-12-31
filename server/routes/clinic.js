'use strict';

const express = require('express');
const router = express.Router();
const clinicController = require('../controllers/clinicController');
const clinicPharmacyController = require('../controllers/clinicPharmacyController');
const clinicBillingController = require('../controllers/clinicBillingController');
const clinicLabController = require('../controllers/clinicLabController');
const clinicReminderController = require('../controllers/clinicReminderController');
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { noClinicCache, requireClinicRuntime, rejectClinicPracticeSession,
  clinicAvailability, availableToSession, clinicProvisioningUnavailable } = require('../middleware/clinicLaunchGate');

// Explicit default-OFF clinic runtime. The status probe is intentionally
// non-sensitive; no clinic controller runs before launch, authenticated
// standard non-impersonated session, and existing service membership checks.
router.use(noClinicCache);
router.get('/availability', clinicAvailability, authenticate, rejectImpersonated,
  rejectClinicPracticeSession, availableToSession);
router.use(requireClinicRuntime, authenticate, rejectImpersonated, rejectClinicPracticeSession);

// Self-service creation remains closed even if the runtime is enabled.
router.post('/', clinicProvisioningUnavailable);
router.get('/mine', clinicController.listMyClinics);
router.patch('/:clinicId/settings', clinicController.updateClinicSettings);
router.post('/:clinicId/transfer-ownership', clinicController.transferClinicOwnership);

router.post('/:clinicId/staff', clinicController.addStaffMember);
router.get('/:clinicId/staff', clinicController.listStaff);
router.delete('/:clinicId/staff/:userId', clinicController.deactivateStaffMember);

router.post('/:clinicId/patients', clinicController.registerPatient);
router.put('/:clinicId/patients/:patientId', clinicController.updatePatient);
router.get('/:clinicId/patients', clinicController.listPatients);
// Explicitly terminate old query-string lookup URLs before the generic
// patient-id GET can interpret them as a chart identifier.
const lookupPostOnly = (_req,res) => res.status(405).set('Allow','POST').json({code:'clinic_lookup_post_required'});
router.get('/:clinicId/patients/by-phone', lookupPostOnly);
router.get('/:clinicId/patients/by-code', lookupPostOnly);
router.post('/:clinicId/patients/by-phone', clinicController.findPatientByPhone);
router.post('/:clinicId/patients/by-code', clinicController.findPatientByCode);
router.get('/:clinicId/patients/:patientId', clinicController.getPatient);
router.delete('/:clinicId/patients/:patientId', clinicController.deletePatient);
router.post('/:clinicId/patients/:patientId/merge', clinicController.mergePatients);
router.get('/:clinicId/patients/:patientId/access-log', clinicController.listPatientAccessLog);
router.get('/:clinicId/patients/:patientId/visits', clinicController.listPatientVisits);

router.post('/:clinicId/mutation-receipts/lookup',clinicController.lookupMutationReceipt);
router.post('/:clinicId/appointments', clinicController.bookAppointment);
router.get('/:clinicId/appointments', clinicController.listAppointments);
router.get('/:clinicId/appointments/overdue', clinicController.listOverdueAppointments);
router.post('/:clinicId/appointments/:appointmentId/cancel', clinicController.cancelAppointment);
router.post('/:clinicId/appointments/:appointmentId/no-show', clinicController.noShowAppointment);
router.post('/:clinicId/appointments/:appointmentId/arrive', clinicController.arriveAppointment);

router.post('/:clinicId/medications', clinicPharmacyController.createMedication);
router.get('/:clinicId/medications', clinicPharmacyController.listMedications);
router.post('/:clinicId/medications/:medicationId/receive', clinicPharmacyController.receiveStock);
router.get('/:clinicId/medications/:medicationId/lots', clinicPharmacyController.listLots);
router.post('/:clinicId/lots/:lotId/adjust', clinicPharmacyController.adjustStock);
router.get('/:clinicId/pharmacy/expiring', clinicPharmacyController.listExpiring);
router.get('/:clinicId/pharmacy/pending', clinicPharmacyController.listPendingPrescriptions);
router.post('/:clinicId/visits/:visitId/prescriptions', clinicPharmacyController.prescribe);
router.get('/:clinicId/visits/:visitId/prescriptions', clinicPharmacyController.listVisitPrescriptions);
router.post('/:clinicId/prescriptions/:prescriptionId/cancel', clinicPharmacyController.cancelPrescription);
router.post('/:clinicId/dispense-operations/lookup', clinicPharmacyController.lookupDispenseOperation);
router.post('/:clinicId/dispenses', clinicPharmacyController.dispense);
router.post('/:clinicId/dispenses/:dispenseId/void', clinicPharmacyController.voidDispense);

router.get('/:clinicId/billing/settings', clinicBillingController.getSettings);
router.put('/:clinicId/billing/settings', clinicBillingController.setCreditRate);
router.get('/:clinicId/billing/reconciliation', clinicBillingController.reconciliation);
router.put('/:clinicId/medications/:medicationId/price', clinicBillingController.setMedicationPrice);
router.post('/:clinicId/invoices', clinicBillingController.createInvoice);
router.get('/:clinicId/invoices', clinicBillingController.listInvoices);
router.get('/:clinicId/invoices/:invoiceId', clinicBillingController.getInvoice);
router.post('/:clinicId/invoices/:invoiceId/lines', clinicBillingController.addLine);
router.delete('/:clinicId/invoices/:invoiceId/lines/:lineId', clinicBillingController.removeLine);
router.post('/:clinicId/invoices/:invoiceId/discount', clinicBillingController.setDiscount);
router.post('/:clinicId/invoices/:invoiceId/issue', clinicBillingController.issueInvoice);
router.post('/:clinicId/payment-operations/lookup', clinicBillingController.lookupPaymentOperation);
router.post('/:clinicId/invoices/:invoiceId/payments', clinicBillingController.recordPayment);
router.post('/:clinicId/invoices/:invoiceId/void', clinicBillingController.voidInvoice);
router.post('/:clinicId/payments/:paymentId/void', clinicBillingController.voidPayment);

router.post('/:clinicId/lab/tests', clinicLabController.createLabTest);
router.get('/:clinicId/lab/tests', clinicLabController.listLabTests);
router.get('/:clinicId/lab/worklist', clinicLabController.listWorklist);
router.post('/:clinicId/visits/:visitId/lab-orders', clinicLabController.orderLab);
router.get('/:clinicId/visits/:visitId/lab-orders', clinicLabController.listVisitLabOrders);
router.post('/:clinicId/lab/orders/:orderId/collect', clinicLabController.collectSample);
router.post('/:clinicId/lab/orders/:orderId/result', clinicLabController.resultLab);
router.post('/:clinicId/lab/orders/:orderId/amend', clinicLabController.amendLabResult);
router.post('/:clinicId/lab/orders/:orderId/cancel', clinicLabController.cancelLabOrder);

router.post('/:clinicId/reminders', clinicReminderController.createReminder);
router.get('/:clinicId/reminders/due', clinicReminderController.listDue);
router.get('/:clinicId/patients/:patientId/reminders', clinicReminderController.listForPatient);
router.post('/:clinicId/reminders/:reminderId/sent', clinicReminderController.markSent);
router.post('/:clinicId/reminders/:reminderId/done', clinicReminderController.markDone);
router.post('/:clinicId/reminders/:reminderId/cancel', clinicReminderController.cancel);

router.post('/:clinicId/visits', clinicController.checkInVisit);
router.get('/:clinicId/queue', clinicController.listQueue);
router.get('/:clinicId/queue/stale', clinicController.listStaleVisits);
router.post('/:clinicId/visits/:visitId/transition', clinicController.transitionVisit);
router.put('/:clinicId/visits/:visitId/encounter', clinicController.recordEncounter);

module.exports = router;
