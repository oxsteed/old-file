'use strict';

const logger = require('../utils/logger');
const clinicService = require('../services/clinicService');
const pharmacy = require('../services/clinicPharmacyService');

function handle(res, promise, status = 200) {
  return promise
    .then((data) => res.status(status).json(data))
    .catch((err) => {
      if (err instanceof clinicService.ClinicError) {
        return res.status(err.status).json({ error: err.message });
      }
      // Database/crypto errors may contain clinical or patient input.
      logger.error('Clinic pharmacy request failed');
      return res.status(500).json({ error: 'Clinic pharmacy request failed' });
    });
}

function requireUser(req, res) {
  if (!req.user?.id) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  return req.user.id;
}

exports.createMedication = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    pharmacy.createMedication(req.params.clinicId, userId, req.body || {}), 201);
};

exports.listMedications = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.listMedications(req.params.clinicId, userId));
};

exports.receiveStock = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.receiveStock(
    req.params.clinicId, userId, req.params.medicationId, req.body || {}), 201);
};

exports.listLots = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.listLots(
    req.params.clinicId, userId, req.params.medicationId));
};

exports.adjustStock = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.adjustStock(
    req.params.clinicId, userId, req.params.lotId, req.body || {}));
};

exports.listExpiring = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.listExpiring(
    req.params.clinicId, userId, req.query.days || 30));
};

exports.prescribe = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.prescribe(
    req.params.clinicId, userId, req.params.visitId, req.body || {}), 201);
};

exports.listVisitPrescriptions = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.listVisitPrescriptions(
    req.params.clinicId, userId, req.params.visitId));
};

exports.listPendingPrescriptions = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.listPendingPrescriptions(req.params.clinicId, userId));
};

exports.dispense = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    pharmacy.dispense(req.params.clinicId, userId, req.body || {}), 201);
};

exports.cancelPrescription = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.cancelPrescription(
    req.params.clinicId, userId, req.params.prescriptionId));
};

exports.voidDispense = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.voidDispense(
    req.params.clinicId, userId, req.params.dispenseId, req.body || {}));
};

exports.lookupDispenseOperation = (req,res) => {
  const userId=requireUser(req,res);if(!userId)return;
  return handle(res,pharmacy.lookupDispenseOperation(req.params.clinicId,userId,req.body||{}));
};
