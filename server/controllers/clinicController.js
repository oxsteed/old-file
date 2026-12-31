'use strict';

const logger = require('../utils/logger');
const clinicService = require('../services/clinicService');

function handle(res, promise, status = 200) {
  return promise
    .then((data) => res.status(status).json(data))
    .catch((err) => {
      if (err instanceof clinicService.ClinicError) {
        const body = { error: err.message };
        if (err.code) body.code = err.code;
        if (err.details) body.details = err.details;
        return res.status(err.status).json(body);
      }
      logger.error('Clinic request failed');
      return res.status(500).json({ error: 'Clinic request failed' });
    });
}

function requireUser(req, res) {
  if (!req.user?.id) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  return req.user.id;
}

exports.createClinic = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.createClinic(userId, req.body || {}), 201);
};

exports.listMyClinics = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listMyClinics(userId));
};

exports.updateClinicSettings = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.updateClinicSettings(
    req.params.clinicId, userId, req.body || {}));
};

exports.transferClinicOwnership = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.transferClinicOwnership(
    req.params.clinicId, userId, (req.body || {}).newOwnerUserId));
};

exports.addStaffMember = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    clinicService.addStaffMember(req.params.clinicId, userId, req.body || {}), 201);
};

exports.listStaff = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listStaff(req.params.clinicId, userId));
};

exports.deactivateStaffMember = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.deactivateStaffMember(
    req.params.clinicId, userId, req.params.userId));
};

exports.updatePatient = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.updatePatient(
    req.params.clinicId, userId, req.params.patientId, req.body || {}));
};

exports.registerPatient = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    clinicService.registerPatient(req.params.clinicId, userId, req.body || {}), 201);
};

exports.getPatient = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    clinicService.getPatient(req.params.clinicId, userId, req.params.patientId));
};

exports.deletePatient = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.deletePatient(
    req.params.clinicId, userId, req.params.patientId));
};

exports.mergePatients = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.mergePatients(
    req.params.clinicId, userId, req.params.patientId,
    (req.body || {}).targetPatientId));
};

exports.listPatientAccessLog = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listPatientAccessLog(
    req.params.clinicId, userId, req.params.patientId));
};

exports.findPatientByPhone = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  if (!req.is('application/json') || Object.keys(req.query || {}).length
    || !req.body || Object.keys(req.body).length !== 1
    || typeof req.body.phone !== 'string' || !req.body.phone.trim() || req.body.phone.length > 64) {
    return res.status(400).json({code:'clinic_lookup_invalid'});
  }
  return handle(res, clinicService.findPatientByPhone(
    req.params.clinicId, userId, req.body.phone));
};

exports.findPatientByCode = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  if (!req.is('application/json') || Object.keys(req.query || {}).length
    || !req.body || Object.keys(req.body).length !== 1
    || typeof req.body.code !== 'string' || !req.body.code.trim() || req.body.code.length > 64) {
    return res.status(400).json({code:'clinic_lookup_invalid'});
  }
  return handle(res, clinicService.findPatientByCode(
    req.params.clinicId, userId, req.body.code));
};

exports.listPatients = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listPatients(req.params.clinicId, userId, {
    limit: req.query.limit, offset: req.query.offset, after: req.query.after,
  }));
};

exports.checkInVisit = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    clinicService.checkInVisit(req.params.clinicId, userId, req.body || {}), 201);
};

exports.listQueue = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listQueue(
    req.params.clinicId, userId, req.query.date || null));
};

exports.listStaleVisits = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listStaleVisits(
    req.params.clinicId, userId));
};

exports.transitionVisit = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.transitionVisit(
    req.params.clinicId, userId, req.params.visitId, req.body?.status));
};

exports.recordEncounter = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.recordEncounter(
    req.params.clinicId, userId, req.params.visitId, req.body || {}));
};

exports.bookAppointment = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    clinicService.bookAppointment(req.params.clinicId, userId, req.body || {}), 201);
};

exports.listAppointments = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listAppointments(
    req.params.clinicId, userId, req.query.date || null));
};

exports.listOverdueAppointments = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listOverdueAppointments(
    req.params.clinicId, userId));
};

exports.cancelAppointment = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.setAppointmentStatus(
    req.params.clinicId, userId, req.params.appointmentId, 'cancelled'));
};

exports.noShowAppointment = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.setAppointmentStatus(
    req.params.clinicId, userId, req.params.appointmentId, 'no_show'));
};

exports.arriveAppointment = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.arriveAppointment(
    req.params.clinicId, userId, req.params.appointmentId), 201);
};

exports.listPatientVisits = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, clinicService.listPatientVisits(
    req.params.clinicId, userId, req.params.patientId));
};

exports.lookupMutationReceipt=(req,res)=>{
 const userId=requireUser(req,res);
 if(!userId)return;
 return handle(res,clinicService.lookupMutationReceipt(req.params.clinicId,userId,req.body||{}));
};
