'use strict';

const express = require('express');
const router = express.Router();
const clinicController = require('../controllers/clinicController');
const { authenticate } = require('../middleware/auth');

// Clinic module (Phase 1). Every route requires an OxSteed login; clinic
// membership and role checks run in the service layer against
// clinic_staff, so a login alone never grants access to a clinic's
// patients.
router.use(authenticate);

router.post('/', clinicController.createClinic);
router.get('/mine', clinicController.listMyClinics);

router.post('/:clinicId/staff', clinicController.addStaffMember);
router.get('/:clinicId/staff', clinicController.listStaff);
router.delete('/:clinicId/staff/:userId', clinicController.deactivateStaffMember);

router.post('/:clinicId/patients', clinicController.registerPatient);
router.put('/:clinicId/patients/:patientId', clinicController.updatePatient);
router.get('/:clinicId/patients', clinicController.listPatients);
router.get('/:clinicId/patients/by-phone', clinicController.findPatientByPhone);
router.get('/:clinicId/patients/by-code', clinicController.findPatientByCode);
router.get('/:clinicId/patients/:patientId', clinicController.getPatient);
router.get('/:clinicId/patients/:patientId/visits', clinicController.listPatientVisits);

router.post('/:clinicId/appointments', clinicController.bookAppointment);
router.get('/:clinicId/appointments', clinicController.listAppointments);
router.post('/:clinicId/appointments/:appointmentId/cancel', clinicController.cancelAppointment);
router.post('/:clinicId/appointments/:appointmentId/no-show', clinicController.noShowAppointment);
router.post('/:clinicId/appointments/:appointmentId/arrive', clinicController.arriveAppointment);

router.post('/:clinicId/visits', clinicController.checkInVisit);
router.get('/:clinicId/queue', clinicController.listQueue);
router.post('/:clinicId/visits/:visitId/transition', clinicController.transitionVisit);
router.put('/:clinicId/visits/:visitId/encounter', clinicController.recordEncounter);

module.exports = router;
